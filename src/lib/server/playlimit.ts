import "server-only";
import { kv } from "./store";
import { usage } from "./usage";
import { dayOf } from "./budget";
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
/** fields: `<wallet>` (the day) and `<wallet>:<HH>` (the UTC hour) */
export const spinKey = (day: string) => `play:spins:${day}`;

type Seen = { day: string; n: number; last: number; run: number; no: { why: "daily" | "busy"; daily: number; until: number } | null };
/** `no`: spins are refused until then, from memory */
type SeenSpins = { slot: string; day: string; hourN: number; dayN: number; no: { why: "hour" | "day"; until: number } | null };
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

export type SpinAnswer = { ok: true; left: { hour: number; day: number } } | Extract<PlayAnswer, { status: 409 }>;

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

  const refuse = (why: "hour" | "day"): SpinAnswer => {
    const until = why === "day" ? Date.parse(`${day}T00:00:00Z`) + 86_400_000 : Date.parse(`${slot}:00:00Z`) + 3_600_000;
    s.no = { why, until };
    return { ok: false, status: 409, body: { code: "resting", error: spinMessage(why, until - now), retryAfterMs: until - now } };
  };
  if (s.no && now < s.no.until) return refuse(s.no.why);
  s.no = null;

  /** one more in the database, or in this instance's own count while it doesn't answer */
  const add = async (field: string, own: number) => {
    try {
      return await kv().hincr(spinKey(day), field, TTL_SEC);
    } catch {
      return own;
    }
  };
  // the hour first: a spin it refuses doesn't use one of the day's
  const hourN = await add(`${who}:${hh}`, ++s.hourN);
  if (hourN > PLAY.spins.hour) return refuse("hour");
  const dayN = await add(who, ++s.dayN);
  if (dayN > PLAY.spins.day) return refuse("day");
  return { ok: true, left: { hour: PLAY.spins.hour - hourN, day: PLAY.spins.day - dayN } };
}

/** today's busiest wallets, for the admin page */
export async function busiest(size = 8, now = Date.now()): Promise<{ address: string; rounds: number; spins: number }[]> {
  const day = dayOf(now);
  const [tables, slot] = await Promise.all([kv().hgetall<number>(playKey(day)), kv().hgetall<number>(spinKey(day))]);
  const by = new Map<string, { address: string; rounds: number; spins: number }>();
  const row = (address: string) => by.get(address) ?? by.set(address, { address, rounds: 0, spins: 0 }).get(address)!;
  for (const [a, n] of Object.entries(tables ?? {})) row(a).rounds = Number(n) || 0;
  for (const [a, n] of Object.entries(slot ?? {})) if (!a.includes(":")) row(a).spins = Math.min(PLAY.spins.day, Number(n) || 0);
  return [...by.values()].sort((a, b) => b.rounds + b.spins - (a.rounds + a.spins)).slice(0, size);
}
