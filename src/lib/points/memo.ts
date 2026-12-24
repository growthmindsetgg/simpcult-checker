import "server-only";

/* Per-instance throttles and short caches, to keep Redis commands down (the free Upstash plan
   allows 500k a month). Each serverless instance keeps its own copy, so the worst case is one
   call per instance per window, which is still far fewer than one per request. */

declare global {
  var __simpMemo: Map<string, { at: number; value: Promise<unknown> }> | undefined;
  var __simpThrottle: Map<string, number> | undefined;
}

/** run `fn` at most once per `ms` on this instance; skipped calls do nothing */
export function throttled(key: string, ms: number, fn: () => Promise<unknown>): Promise<unknown> {
  const t = (globalThis.__simpThrottle ??= new Map());
  const now = Date.now();
  if (now - (t.get(key) ?? 0) < ms) return Promise.resolve(null);
  t.set(key, now);
  return fn();
}

/** reuse the last result of `fn` for `ms` (errors are not cached) */
export function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const m = (globalThis.__simpMemo ??= new Map());
  const now = Date.now();
  const hit = m.get(key);
  if (hit && now - hit.at < ms) return hit.value as Promise<T>;
  const value = fn();
  m.set(key, { at: now, value });
  value.catch(() => m.get(key)?.value === value && m.delete(key));
  if (m.size > 200) for (const [k, v] of m) if (now - v.at >= ms) m.delete(k);
  return value;
}
