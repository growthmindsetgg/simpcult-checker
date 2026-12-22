import "server-only";
import { kv } from "./store";
import { usage } from "./usage";
import { dayOf } from "./budget";
import { dayRefusal, gapFor, playMessage, PLAY, SLOW_MESSAGE } from "./playrules";

/**
 * Counts each wallet's rounds and answers whether the next may start (rules: playrules.ts).
 *
 * - The day's count is one atomic HINCRBY on `play:<day>` (field: the wallet), so requests sent side by
 *   side, or landing on different servers, can't slip past it. One command a round.
 * - The session pace is kept in this instance's memory: it only sets tempo, so a cold start may let a
 *   round through early, and a wallet over its day's rounds is refused from memory without a command.
 * - If the database doesn't answer, this instance's own count stands in.
 */
const TTL_SEC = 40 * 86_400;
/** a "busy day" refusal is asked again after this long: the owner may have raised the limit */
const BUSY_MS = 5 * 60_000;
const MAX_TRACKED = 5_000;

export const playKey = (day: string) => `play:${day}`;

type Seen = { day: string; n: number; last: number; run: number; no: { why: "daily" | "busy"; daily: number; until: number } | null };
declare global {
  var __simpPlay: Map<string, Seen> | undefined;
}
const seen = () => (globalThis.__simpPlay ??= new Map());

export type PlayAnswer =
  | { ok: true; left: number }
  | { ok: false; status: 409; body: { code: "resting"; error: string } }
  | { ok: false; status: 429; body: { code: "rate-limited"; error: string; retryAfterMs: number } };

const refused = (why: "daily" | "busy", daily: number): PlayAnswer => ({ ok: false, status: 409, body: { code: "resting", error: playMessage(why, daily) } });

/** `paced`: the game is played at the player's own tempo (not a scheduled live round) */
export async function startRound(address: string, opts: { paced: boolean; now?: number }): Promise<PlayAnswer> {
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
  const gap = opts.paced ? gapFor(run) : 0;
  if (since < gap) return { ok: false, status: 429, body: { code: "rate-limited", error: SLOW_MESSAGE, retryAfterMs: gap - since } };

  // taken before the first await: a second request arriving meanwhile sees this round
  if (opts.paced) {
    s.last = now;
    s.run = run + 1;
  }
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

/** today's busiest wallets, for the admin page */
export async function busiest(size = 8, now = Date.now()): Promise<{ address: string; rounds: number }[]> {
  const h = (await kv().hgetall<number>(playKey(dayOf(now)))) ?? {};
  return Object.entries(h)
    .map(([address, n]) => ({ address, rounds: Number(n) || 0 }))
    .sort((a, b) => b.rounds - a.rounds)
    .slice(0, size);
}
