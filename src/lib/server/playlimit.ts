import "server-only";
import { randomUUID } from "node:crypto";
import { kv } from "./store";
import { usage } from "./usage";
import { dayOf } from "./budget";
import { hasSpinPerk } from "./spinperk";
import { addSpins, takeSpin } from "./spinbank";
import { dayRefusal, gapFor, playMessage, PLAY, SLOW_MESSAGE, spinMessage } from "./playrules";

/**
 * Counts each wallet's rounds and answers whether the next may start (rules: playrules.ts).
 *
 * - The counts are atomic HINCRBYs (tables: one field per wallet a day; the slot: one per wallet and
 *   hour, then one per wallet a day), so requests sent side by side, or landing on different servers,
 *   can't slip past them.
 * - The session pace is kept in this instance's memory: it only sets tempo, so a cold start may let a
 *   round through early, and a wallet over its day's rounds is refused from memory without a command.
 * - If the database doesn't answer, this instance's own count stands in.
 */
const TTL_SEC = 40 * 86_400;
/** a "busy day" refusal is asked again after this long: the owner may have raised the limit */
const BUSY_MS = 5 * 60_000;
const MAX_TRACKED = 5_000;

export const playKey = (day: string) => `play:tables:${day}`;
/** fields: `<wallet>` (the day), `<wallet>:<HH>` (the UTC hour) and `<wallet>:+` (bought spins used that day) */
export const spinKey = (day: string) => `play:spins:${day}`;

type Seen = { day: string; n: number; last: number; run: number; no: { why: "daily" | "busy"; daily: number; until: number } | null };
type NoSpins = "hour" | "day" | "most";
/**
 * `no`: spins are refused until then, from memory. The player may buy or stake for more meanwhile, on
 * another server, so at `look` the extra ones are asked for again, at longer and longer pauses.
 */
type SeenSpins = { slot: string; day: string; hourN: number; dayN: number; no: { why: NoSpins; until: number; look: number; pause: number } | null };
const LOOK_MS = 8_000;
const LOOK_MAX_MS = 4 * 60_000;
declare global {
  var __simpPlay: Map<string, Seen> | undefined;
  var __simpSpins: Map<string, SeenSpins> | undefined;
}
const seen = () => (globalThis.__simpPlay ??= new Map());

export type PlayAnswer =
  | { ok: true; left: number }
  | { ok: false; status: 409; body: { code: "resting"; error: string; retryAfterMs?: number } }
  | { ok: false; status: 429; body: { code: "rate-limited"; error: string; retryAfterMs: number } };

const refused = (why: "daily" | "busy", daily: number): PlayAnswer => ({ ok: false, status: 409, body: { code: "resting", error: playMessage(why, daily) } });

/** a round at a solo table other than the slot */
export async function startRound(address: string, opts: { now?: number } = {}): Promise<PlayAnswer> {
  const now = opts.now ?? Date.now();
  const day = dayOf(now);
  const who = address.toLowerCase();
  const m = seen();
  let s = m.get(who);
  if (!s || s.day !== day) s = { day, n: 0, last: s?.last ?? 0, run: s?.run ?? 0, no: null };
  m.delete(who); // re-added last, so the oldest is dropped first
  m.set(who, s);
  if (m.size > MAX_TRACKED) m.delete(m.keys().next().value!);

  if (s.no && now < s.no.until) return refused(s.no.why, s.no.daily);
  s.no = null;

  const since = now - s.last;
  const run = since >= PLAY.restMs ? 0 : s.run;
  const gap = gapFor(run);
  if (since < gap) return { ok: false, status: 429, body: { code: "rate-limited", error: SLOW_MESSAGE, retryAfterMs: gap - since } };

  // taken before the first await: a second request arriving meanwhile sees this round
  s.last = now;
  s.run = run + 1;
  let n: number;
  try {
    n = await kv().hincr(playKey(day), who, TTL_SEC);
  } catch {
    n = s.n + 1;
  }
  s.n = Math.max(s.n, n);

  let daily: number = PLAY.daily;
  let used = 0;
  try {
    const { cfg, budget } = await usage({ now });
    daily = cfg.rounds;
    used = budget.todayShare ? budget.usedToday / budget.todayShare : 0;
  } catch {
    // the meter can't be read: the standard rules
  }
  const why = dayRefusal(n, daily, used);
  if (why) {
    s.no = { why, daily, until: Math.min(now + BUSY_MS, Date.parse(`${day}T00:00:00Z`) + 86_400_000) };
    return refused(why, daily);
  }
  return { ok: true, left: daily - n };
}

/** `extra`: bought spins still waiting, on an answer that used one; no hour: no hourly limit */
export type SpinAnswer = { ok: true; left: { hour: number; day: number; extra?: number } } | Extract<PlayAnswer, { status: 409 }>;

/** a slot spin */
export async function startSpin(address: string, now = Date.now()): Promise<SpinAnswer> {
  const day = dayOf(now);
  const hh = new Date(now).toISOString().slice(11, 13);
  const slot = `${day}T${hh}`;
  const who = address.toLowerCase();
  const m = (globalThis.__simpSpins ??= new Map());
  const old = m.get(who);
  const s: SeenSpins =
    old?.slot === slot ? old : { slot, day, hourN: 0, dayN: old?.day === day ? old.dayN : 0, no: old?.no && now < old.no.until ? old.no : null };
  m.delete(who);
  m.set(who, s);
  if (m.size > MAX_TRACKED) m.delete(m.keys().next().value!);

  const midnight = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  const refuse = (why: NoSpins): SpinAnswer => {
    const until = why === "hour" ? Date.parse(`${slot}:00:00Z`) + 3_600_000 : midnight;
    if (s.no?.why !== why || s.no.until !== until) s.no = { why, until, look: now + LOOK_MS, pause: LOOK_MS };
    return { ok: false, status: 409, body: { code: "resting", error: spinMessage(why, until - now), retryAfterMs: until - now } };
  };
  /** one more in the database, or in this instance's own count while it doesn't answer */
  const add = async (field: string, own: number) => {
    try {
      return await kv().hincr(spinKey(day), field, TTL_SEC);
    } catch {
      return own;
    }
  };

  /** the free ones are used up: a staked NFT's spins, then a bought one */
  const more = async (why: "hour" | "day", dayN?: number): Promise<SpinAnswer> => {
    if (await hasSpinPerk(who, now)) {
      const n = dayN ?? (await add(who, ++s.dayN));
      if (n > PLAY.spins.most) return refuse("most");
      return { ok: true, left: { hour: PLAY.spins.most - n, day: PLAY.spins.most - n } };
    }
    try {
      const left = await takeSpin(who);
      if (left === null) return refuse(why);
      // counted after the spin is taken, so a wallet without any leaves the day's count alone
      const n = await kv().hincr(spinKey(day), `${who}:+`, TTL_SEC);
      if (n <= PLAY.spins.extra) return { ok: true, left: { hour: 0, day: 0, extra: left } };
      await addSpins(who, 1, `back:${randomUUID()}`);
      return refuse(why === "hour" ? "hour" : "most");
    } catch {
      return refuse(why); // the bank can't be read: nothing is used up, and it is asked again soon
    }
  };

  if (s.no && now < s.no.until) {
    if (s.no.why === "most" || now < s.no.look) return refuse(s.no.why);
    s.no.pause = Math.min(LOOK_MAX_MS, s.no.pause * 2);
    s.no.look = now + s.no.pause;
    const r = await more(s.no.why);
    if (r.ok) s.no.look = 0; // the next one looks at once
    return r;
  }
  s.no = null;

  // the hour first: a spin it refuses doesn't use one of the day's
  const hourN = await add(`${who}:${hh}`, ++s.hourN);
  if (hourN > PLAY.spins.hour) return more("hour");
  const dayN = await add(who, ++s.dayN);
  if (dayN > PLAY.spins.day) return more("day", dayN);
  return { ok: true, left: { hour: PLAY.spins.hour - hourN, day: PLAY.spins.day - dayN } };
}

/** today's busiest wallets, for the admin page */
export async function busiest(size = 8, now = Date.now()): Promise<{ address: string; rounds: number; spins: number }[]> {
  const day = dayOf(now);
  const [tables, slot] = await Promise.all([kv().hgetall<number>(playKey(day)), kv().hgetall<number>(spinKey(day))]);
  const by = new Map<string, { address: string; rounds: number; spins: number }>();
  const row = (address: string) => by.get(address) ?? by.set(address, { address, rounds: 0, spins: 0 }).get(address)!;
  for (const [a, n] of Object.entries(tables ?? {})) row(a).rounds = Number(n) || 0;
  for (const [a, n] of Object.entries(slot ?? {})) if (!a.includes(":")) row(a).spins = Math.min(PLAY.spins.most, Number(n) || 0);
  return [...by.values()].sort((a, b) => b.rounds + b.spins - (a.rounds + a.spins)).slice(0, size);
}
