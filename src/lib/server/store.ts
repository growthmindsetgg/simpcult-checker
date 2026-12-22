import "server-only";
import type { Redis } from "@upstash/redis";
import { redis } from "./redis";
import { scriptCost } from "./usage";

/**
 * Key/value store.
 *  - Production: Upstash Redis (set UPSTASH_REDIS_REST_URL / _TOKEN — Vercel
 *    Marketplace → Upstash creates these for you).
 *  - Local dev without Redis: in-memory Map (NOT safe on serverless — nonces
 *    and Telegram links won't persist between invocations). Production
 *    refuses to start on it: `kv()` throws when the Upstash vars are missing.
 */
/**
 * Thrown (per request) when production has no Upstash credentials. Carries
 * `code: "storage-unconfigured"` so route handlers can answer a clean 503
 * instead of crashing. Points' own store throws the same error.
 */
export class StorageUnconfiguredError extends Error {
  readonly code = "storage-unconfigured";
  constructor() {
    super("UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN must be set in production");
    this.name = "StorageUnconfiguredError";
  }
}

export interface KV {
  get<T = string>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSec?: number): Promise<void>;
  del(key: string): Promise<void>;
  /** get-and-delete (atomic on Redis) — used to consume single-use nonces */
  take<T = string>(key: string): Promise<T | null>;
  /** set only if the key is absent (atomic on Redis). True when this call wrote it. */
  setnx(key: string, value: unknown, ttlSec?: number): Promise<boolean>;
  /** atomic INCR; the TTL is set when the key is created (fixed window) */
  incr(key: string, ttlSec: number): Promise<number>;
  /** atomic HINCRBY by one; the hash gets its TTL when a field is first counted */
  hincr(key: string, field: string, ttlSec: number): Promise<number>;
  keys(prefix: string): Promise<string[]>;
  /** hash field set only if absent (atomic on Redis). True when this call wrote it. */
  hsetnx(key: string, field: string, value: unknown): Promise<boolean>;
  hset(key: string, field: string, value: unknown): Promise<void>;
  hget<T = string>(key: string, field: string): Promise<T | null>;
  /** every field of a hash (null when the hash doesn't exist) */
  hgetall<T = unknown>(key: string): Promise<Record<string, T> | null>;
  hdel(key: string, field: string): Promise<void>;
  expire(key: string, ttlSec: number): Promise<void>;
  /**
   * Delete `key` only while it still holds `value` (one atomic step on Redis): releases a lock
   * without ever deleting a successor's. `value` is a string token. True when this call deleted it.
   */
  delIf(key: string, value: string): Promise<boolean>;
  /**
   * A hash write fenced by a lock: applied only while `lock` holds `token`, in one atomic step on
   * Redis, so a request that lost its lock (stalled past the TTL, or the lock was taken over) can
   * never write. `value` null deletes the field; `nx` writes only if the field is absent.
   * "ok": written (or deleted); "exists": `nx` and the field was there; "lost": the lock isn't
   * held by `token` (nothing written). The lock key must sit in the hash's cluster slot: name it
   * with the hash's key as its hash tag (`{<hash key>}:…`).
   */
  hwriteIf(lock: string, token: string, key: string, field: string, value: unknown, opts?: { nx?: boolean }): Promise<"ok" | "exists" | "lost">;
}

export class MemoryKV implements KV {
  private m = new Map<string, { v: unknown; exp: number }>();
  /** the clock TTLs run on (tests and sims pass their own); the default reads Date.now at each call, so a test that swaps Date.now still moves it */
  private clock: () => number;
  constructor(clock: () => number = () => Date.now()) {
    this.clock = clock;
  }
  private live(k: string) {
    const e = this.m.get(k);
    if (!e) return null;
    if (e.exp && e.exp < this.clock()) {
      this.m.delete(k);
      return null;
    }
    return e;
  }
  async get<T>(k: string) {
    return (this.live(k)?.v as T) ?? null;
  }
  async set(k: string, v: unknown, ttl?: number) {
    this.m.set(k, { v, exp: ttl ? this.clock() + ttl * 1000 : 0 });
  }
  async del(k: string) {
    this.m.delete(k);
  }
  async take<T>(k: string) {
    // no await between read and delete, so two concurrent takes can't both win
    const v = (this.live(k)?.v as T) ?? null;
    this.m.delete(k);
    return v;
  }
  async setnx(k: string, v: unknown, ttl?: number) {
    // no await between check and write, so two concurrent calls can't both win
    if (this.live(k)) return false;
    this.m.set(k, { v, exp: ttl ? this.clock() + ttl * 1000 : 0 });
    return true;
  }
  async incr(k: string, ttl: number) {
    const e = this.live(k);
    const n = Number(e?.v ?? 0) + 1;
    this.m.set(k, { v: n, exp: e ? e.exp : this.clock() + ttl * 1000 });
    return n;
  }
  async hincr(k: string, f: string, ttl: number) {
    const h = this.hash(k, true)!;
    const n = Number(h.get(f) ?? 0) + 1;
    h.set(f, n);
    if (n === 1) await this.expire(k, ttl);
    return n;
  }
  async keys(prefix: string) {
    return [...this.m.keys()].filter((k) => k.startsWith(prefix));
  }
  private hash(k: string, create: boolean): Map<string, unknown> | null {
    const e = this.live(k);
    if (e) return e.v as Map<string, unknown>;
    if (!create) return null;
    const h = new Map<string, unknown>();
    this.m.set(k, { v: h, exp: 0 });
    return h;
  }
  async hsetnx(k: string, f: string, v: unknown) {
    const h = this.hash(k, true)!;
    if (h.has(f)) return false;
    h.set(f, structuredClone(v));
    return true;
  }
  async hset(k: string, f: string, v: unknown) {
    this.hash(k, true)!.set(f, structuredClone(v));
  }
  async hget<T>(k: string, f: string) {
    const v = this.hash(k, false)?.get(f);
    return v === undefined ? null : (structuredClone(v) as T);
  }
  async hgetall<T>(k: string) {
    const h = this.hash(k, false);
    return h && h.size ? (Object.fromEntries([...h].map(([f, v]) => [f, structuredClone(v)])) as Record<string, T>) : null;
  }
  async hdel(k: string, f: string) {
    this.hash(k, false)?.delete(f);
  }
  async expire(k: string, ttl: number) {
    const e = this.live(k);
    if (e) e.exp = this.clock() + ttl * 1000;
  }
  async delIf(k: string, v: string) {
    // no await between the check and the delete (atomic, like the Lua on Redis)
    if (this.live(k)?.v !== v) return false;
    this.m.delete(k);
    return true;
  }
  async hwriteIf(lock: string, token: string, k: string, f: string, v: unknown, opts?: { nx?: boolean }): Promise<"ok" | "exists" | "lost"> {
    if (this.live(lock)?.v !== token) return "lost";
    if (v === null) {
      this.hash(k, false)?.delete(f);
      return "ok";
    }
    const h = this.hash(k, true)!;
    if (opts?.nx && h.has(f)) return "exists";
    h.set(f, structuredClone(v));
    return "ok";
  }
}

/** KEYS: 1 key   ARGV: 1 the value it must still hold */
const DEL_IF_LUA = `-- simp:del-if
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

/**
 * KEYS: 1 lock, 2 hash   ARGV: 1 token, 2 mode ('set' | 'nx' | 'del'), 3 field, 4 value
 * → 1 written / deleted, 0 nx and the field exists, -1 the lock isn't held by the token
 */
const HWRITE_IF_LUA = `-- simp:hwrite-if
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return -1 end
if ARGV[2] == 'del' then
  redis.call('HDEL', KEYS[2], ARGV[3])
  return 1
end
if ARGV[2] == 'nx' then return redis.call('HSETNX', KEYS[2], ARGV[3], ARGV[4]) end
redis.call('HSET', KEYS[2], ARGV[3], ARGV[4])
return 1
`;

scriptCost(DEL_IF_LUA, (_a, r) => (Number(r) === 1 ? 3 : 2));
scriptCost(HWRITE_IF_LUA, (_a, r) => (Number(r) < 0 ? 2 : 3));

/**
 * Pacing marks (the slot's gap between spins and its per-minute count): they live seconds and
 * guard nothing but tempo (the single-use seed and the idempotent ledger refs guard the points), so
 * each instance keeps its own copy in memory instead of spending four commands a spin on them.
 */
const LOCAL_KEY = /^slot:(last|rl):/;

/** how @upstash/redis stores a value (its default serializer), so a value written by Lua reads back like one written by HSET */
const asStored = (v: unknown): string | number | boolean => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v));

export class UpstashKV implements KV {
  private r: Redis;
  private local = new MemoryKV();
  private localWrites = 0;
  constructor(r: Redis) {
    this.r = r;
  }
  async get<T>(k: string) {
    if (LOCAL_KEY.test(k)) return this.local.get<T>(k);
    return (await this.r.get<T>(k)) ?? null;
  }
  async set(k: string, v: unknown, ttl?: number) {
    if (LOCAL_KEY.test(k)) {
      // expired marks go only when read again: start afresh now and then so they can't pile up
      if (++this.localWrites % 5_000 === 0) this.local = new MemoryKV();
      return this.local.set(k, v, ttl);
    }
    if (ttl) await this.r.set(k, v, { ex: ttl });
    else await this.r.set(k, v);
  }
  async del(k: string) {
    await this.r.del(k);
  }
  async take<T>(k: string) {
    return (await this.r.getdel<T>(k)) ?? null;
  }
  async setnx(k: string, v: unknown, ttl?: number) {
    const r = ttl ? await this.r.set(k, v, { nx: true, ex: ttl }) : await this.r.set(k, v, { nx: true });
    return r === "OK";
  }
  async incr(k: string, ttl: number) {
    // INCR is atomic on its own; the TTL is set by whoever created the key. If that second step is
    // lost the key outlives its window, which changes nothing: window keys carry the window's number
    const n = await this.r.incr(k);
    if (n === 1) await this.r.expire(k, ttl);
    return n;
  }
  async hincr(k: string, f: string, ttl: number) {
    const n = await this.r.hincrby(k, f, 1);
    if (n === 1) await this.r.expire(k, ttl);
    return n;
  }
  async keys(prefix: string) {
    const out: string[] = [];
    let cursor = "0";
    do {
      const [next, batch] = await this.r.scan(cursor, { match: `${prefix}*`, count: 200 });
      out.push(...batch);
      cursor = String(next);
    } while (cursor !== "0");
    return out;
  }
  async hsetnx(k: string, f: string, v: unknown) {
    return Number(await this.r.hsetnx(k, f, v)) === 1;
  }
  async hset(k: string, f: string, v: unknown) {
    await this.r.hset(k, { [f]: v });
  }
  async hget<T>(k: string, f: string) {
    return ((await this.r.hget<T>(k, f)) ?? null) as T | null;
  }
  async hgetall<T>(k: string) {
    return ((await this.r.hgetall<Record<string, T>>(k)) ?? null) as Record<string, T> | null;
  }
  async hdel(k: string, f: string) {
    await this.r.hdel(k, f);
  }
  async expire(k: string, ttl: number) {
    await this.r.expire(k, ttl);
  }
  async delIf(k: string, v: string) {
    return Number(await this.r.eval<string[], number>(DEL_IF_LUA, [k], [v])) === 1;
  }
  async hwriteIf(lock: string, token: string, k: string, f: string, v: unknown, opts?: { nx?: boolean }): Promise<"ok" | "exists" | "lost"> {
    const mode = v === null ? "del" : opts?.nx ? "nx" : "set";
    const r = Number(await this.r.eval<(string | number | boolean)[], number>(HWRITE_IF_LUA, [lock, k], [token, mode, f, v === null ? "" : asStored(v)]));
    return r < 0 ? "lost" : r === 0 ? "exists" : "ok";
  }
}

declare global {
  var __simpKV: KV | undefined;
}

export function kv(): KV {
  const cached = globalThis.__simpKV;
  // the newest method: a store built by an older version of this module lacks it
  if (cached && typeof cached.hincr === "function") return cached;
  if (cached instanceof Object && "m" in cached) {
    // dev hot reload only: an in-memory store built by an older version of this
    // module keeps its data but gains the current methods
    const next = new MemoryKV();
    Object.assign(next, { m: (cached as unknown as { m: unknown }).m });
    globalThis.__simpKV = next;
    return next;
  }
  const r = redis();
  if (r) {
    globalThis.__simpKV = new UpstashKV(r);
  } else {
    // called per request, never at import time, so `next build` is unaffected
    if (process.env.NODE_ENV === "production") throw new StorageUnconfiguredError();
    globalThis.__simpKV = new MemoryKV();
  }
  return globalThis.__simpKV;
}
