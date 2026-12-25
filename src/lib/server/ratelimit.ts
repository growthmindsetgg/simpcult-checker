import "server-only";
import { kv } from "./store";
import { isLimitError } from "./usage";

declare global {
  /** windows this instance has seen go over their limit: key → when the window ends (ms) */
  var __simpRlBlocked: Map<string, number> | undefined;
  /** per-instance counters for `localLimit`: key → count */
  var __simpRlLocal: Map<string, { n: number; until: number }> | undefined;
}

/** windows kept in memory: far above the callers one instance sees in ten minutes, the longest window it counts by itself */
const MAX_TRACKED = 20_000;

function prune<V>(m: Map<string, V>, until: (v: V) => number) {
  if (m.size <= MAX_TRACKED) return;
  const now = Date.now();
  for (const [k, v] of m) if (until(v) <= now) m.delete(k);
  // still too many live windows (a flood of distinct ids): drop the oldest tenth at once, so this doesn't run on every call
  if (m.size > MAX_TRACKED) for (const k of [...m.keys()].slice(0, MAX_TRACKED / 10)) m.delete(k);
}

/**
 * Fixed-window rate limit on the shared KV. The counter is one atomic
 * INCR + EXPIRE (`kv().incr`), so concurrent requests can't slip past it and
 * every key cleans itself up.
 *
 * The database keeps `rl:` keys in memory only, which is right for a window of
 * a minute. Longer windows count under `rlk:`, which it stores, so they go on
 * after it restarts.
 *
 * Once a window is over its limit on this instance, the rest of that window is
 * refused from memory without asking the database (the count can only grow
 * until the window ends, so the answer is the same): a flood of refused
 * requests costs nothing from the day's allowance.
 *
 * While the database refuses everything (its plan's limit), this instance's own
 * count stands in. A door that must not open on such a count passes `strict`
 * and gets the database's error instead.
 *
 * Returns true when the request is within `max` per `windowSec`.
 */
export async function rateLimit(scope: string, id: string, max: number, windowSec: number, { strict = false } = {}): Promise<boolean> {
  const window = Math.floor(Date.now() / (windowSec * 1000));
  const key = `${windowSec > 60 ? "rlk" : "rl"}:${scope}:${id}:${window}`;
  const blocked = (globalThis.__simpRlBlocked ??= new Map());
  const until = blocked.get(key);
  if (until !== undefined) {
    if (until > Date.now()) return false;
    blocked.delete(key);
  }
  let n: number;
  try {
    n = await kv().incr(key, windowSec + 5);
  } catch (e) {
    if (strict || !isLimitError(e)) throw e;
    return localLimit(`rl-${scope}`, id, max, windowSec);
  }
  if (n <= max) return true;
  blocked.set(key, (window + 1) * windowSec * 1000);
  prune(blocked, (v) => v);
  return false;
}

/**
 * Fixed-window limit kept in this instance's memory only: no database command at
 * all, so it can sit in front of hot read routes. Not a global guarantee (each
 * instance counts on its own); it stops one client hammering a route from
 * draining the store's allowance. True while within `max`.
 */
export function localLimit(scope: string, id: string, max: number, windowSec: number): boolean {
  const now = Date.now();
  const window = Math.floor(now / (windowSec * 1000));
  const key = `${scope}:${id}:${window}`;
  const m = (globalThis.__simpRlLocal ??= new Map());
  const e = m.get(key);
  if (e) {
    e.n++;
    return e.n <= max;
  }
  m.set(key, { n: 1, until: (window + 1) * windowSec * 1000 });
  prune(m, (v) => v.until);
  return max >= 1;
}

/** caller's IP as set by the platform proxy (Vercel overwrites these headers) */
export function clientIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "unknown";
}
