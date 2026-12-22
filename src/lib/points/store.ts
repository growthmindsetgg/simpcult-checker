import "server-only";
import type { Redis } from "@upstash/redis";
import { redis } from "@/lib/server/redis";
import { scriptCost } from "@/lib/server/usage";
import { StorageUnconfiguredError } from "@/lib/server/store";

/**
 * Points storage. The shared `kv()` in src/lib/server/store.ts has no atomic
 * read-modify-write, which money-like balances need, so points get their own
 * thin layer:
 *   - Upstash Redis (UPSTASH_REDIS_REST_URL / _TOKEN). The balance-changing
 *     step is a single Lua script, so check + write is atomic.
 *   - In-memory twin for local dev (same semantics; JS is single-threaded so
 *     each `apply` runs to completion without interleaving). Production
 *     refuses it: `store()` throws when the Upstash vars are missing.
 *
 * Every key contains the hash tag `{pts}` so multi-key scripts stay in one
 * slot on any Redis topology. `POINTS_KEY_PREFIX` (optional, letters, digits,
 * `_ : -` only) is put in front of it — the Upstash test harness uses it to
 * keep its keys apart. Unset = plain `{pts}` keys, as always.
 */

function keyPrefix(): string {
  const raw = process.env.POINTS_KEY_PREFIX ?? "";
  if (!raw) return "";
  if (!/^[\w:-]{1,64}$/.test(raw)) throw new Error("POINTS_KEY_PREFIX may only use letters, digits, _ : -");
  return raw;
}

export const P = `${keyPrefix()}{pts}`;

/** `code: "storage-unconfigured"` — see src/lib/server/store.ts */
export { StorageUnconfiguredError };

/** true for the production "no Upstash credentials" error, from any store */
export function isStorageUnconfigured(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { code?: unknown }).code === "storage-unconfigured";
}

/** true when Upstash refuses commands because the plan's monthly command budget is used up */
export function isStorageLimit(e: unknown): boolean {
  return e instanceof Error && /max requests limit exceeded/i.test(e.message);
}

export type ApplyArgs = {
  /** balance key */
  balKey: string;
  /** idempotency key */
  refKey: string;
  /** seconds the idempotency key lives (omit = forever) */
  refTtl?: number;
  /** ledger list key */
  ledgerKey: string;
  /** signed integer delta */
  delta: number;
  /** JSON-serialised ledger entry */
  entry: string;
  /** pool-emitted counter key + cap (cap < 0 = no pool check) */
  poolKey?: string;
  poolCap?: number;
  /** season leaderboard zset + member (only for pool emissions) */
  lbKey?: string;
  lbMember?: string;
  /** per-bucket earned zset, same member and delta (instant emissions only) */
  lbBucketKey?: string;
  /** season stats hash + field to HINCRBY by delta */
  statsKey?: string;
  statsField?: string;
  /**
   * Display-only boards (game transfers / emissions): `gameKey` gets the delta
   * for `boardMember` on a game transfer; `totalKey` gets it whenever either
   * the season leaderboard or `gameKey` moves. Settlement never reads them.
   */
  gameKey?: string;
  totalKey?: string;
  boardMember?: string;
  /**
   * Weekly game board (2026-12-15): net game result for the UTC week and the
   * rounds played (bets), for the top-5 weekly bonus. Kept 60 days.
   */
  weekKey?: string;
  weekRoundsKey?: string;
  countRound?: boolean;
  /** ledger length to keep */
  keep: number;
};

export type ApplyResult =
  | { status: "ok"; balance: number }
  | { status: "duplicate"; balance: number; entry: string }
  | { status: "insufficient"; balance: number }
  /** a revoke larger than what the address earned in that season */
  | { status: "not_earned"; balance: number }
  | { status: "pool_exhausted"; balance: number };

export interface PointsStore {
  apply(a: ApplyArgs): Promise<ApplyResult>;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): Promise<boolean>;
  del(key: string): Promise<void>;
  incrby(key: string, by: number, ex?: number): Promise<number>;
  num(key: string): Promise<number>;
  /** many keys in ONE command (MGET), in order: what `get` / `num` would return for each */
  mget<T>(keys: string[]): Promise<(T | null)[]>;
  nums(keys: string[]): Promise<number[]>;
  lrange<T>(key: string, start: number, stop: number): Promise<T[]>;
  lpush(key: string, value: unknown, keep?: number): Promise<void>;
  zadd(key: string, score: number, member: string): Promise<void>;
  zrem(key: string, member: string): Promise<void>;
  /** highest scores first */
  zrevrange(key: string, start: number, stop: number): Promise<{ member: string; score: number }[]>;
  /** lowest scores first */
  zrange(key: string, start: number, stop: number): Promise<string[]>;
  zscore(key: string, member: string): Promise<number | null>;
  /** scores for many members in one round trip (null = not a member) */
  zscores(key: string, members: string[]): Promise<(number | null)[]>;
  zrevrank(key: string, member: string): Promise<number | null>;
  zcard(key: string): Promise<number>;
  /** returns how many members were newly added, per member, in order */
  saddEach(key: string, members: string[], ex?: number): Promise<boolean[]>;
  /** removes members from a set (used to hand back a lock when a step fails) */
  sremEach(key: string, members: string[]): Promise<void>;
  hgetall(key: string): Promise<Record<string, number>>;
  /** string hash fields (public display names) */
  hsetStr(key: string, field: string, value: string): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hmgetStr(key: string, fields: string[]): Promise<(string | null)[]>;
  zincrby(key: string, by: number, member: string): Promise<number>;
  smembers(key: string): Promise<string[]>;
  sismember(key: string, member: string): Promise<boolean>;
  /**
   * One atomic step: if `refKey` is absent, set it (expiring after `refTtl` s), add 1 to `member`
   * on the zset `zkey` and keep that zset for `zTtl` s. True when this call counted. A repeat with
   * the same refKey changes nothing (the weekly board's once-per-round count).
   */
  countOnce(a: { refKey: string; refTtl: number; zkey: string; member: string; zTtl: number }): Promise<boolean>;
  readonly persistent: boolean;
}

// ───────────────────────────── Upstash ─────────────────────────────

/*
 * KEYS: 1 bal, 2 ref, 3 ledger, 4 pool, 5 lb, 6 stats, 7 per-bucket lb,
 *       8 game-net board, 9 total board (display only)
 * ARGV: 1 delta, 2 entry, 3 poolCap (-1 = none), 4 lbMember ('' = none),
 *       5 keep, 6 statsField ('' = none), 7 refTtl seconds (0 = forever),
 *       8 '1' = also count on the per-bucket lb (KEYS[7]), '' = don't,
 *       9 board member for KEYS[8] ('' = not a game transfer),
 *       10 board member for KEYS[9] ('' = none)
 * Every redis.call is billed as a command (server/usage.ts), so nothing here runs without a need:
 * one MGET reads the balance and the ref; the ledger list is trimmed once it is 50 over `keep`
 * (readers ask for at most `keep`); a week board's TTL is set by a wallet's first entry on it.
 * Returns {code, balance, extra}: code 1 ok, 2 duplicate, 0 refused.
 * ARGV values arrive as strings — everything numeric goes through tonumber.
 */
const APPLY_LUA = `
local got = redis.call('MGET', KEYS[2], KEYS[1])
local prev = got[1]
local bal = tonumber(got[2] or '0')
if prev then return {2, bal, prev} end
local delta = tonumber(ARGV[1])
if delta < 0 and bal + delta < 0 then return {0, bal, 'insufficient'} end
local cap = tonumber(ARGV[3])
if cap >= 0 then
  local em = tonumber(redis.call('GET', KEYS[4]) or '0')
  if delta > 0 and em + delta > cap then return {0, bal, 'pool_exhausted'} end
  if delta < 0 and ARGV[4] ~= '' then
    local earned = tonumber(redis.call('ZSCORE', KEYS[5], ARGV[4]) or '0')
    if earned + delta < 0 then return {0, bal, 'not_earned'} end
    if ARGV[8] ~= '' then
      local inBucket = tonumber(redis.call('ZSCORE', KEYS[7], ARGV[4]) or '0')
      if inBucket + delta < 0 then return {0, bal, 'not_earned'} end
    end
  end
  redis.call('INCRBY', KEYS[4], delta)
end
bal = redis.call('INCRBY', KEYS[1], delta)
local ttl = tonumber(ARGV[7])
if ttl > 0 then
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ttl)
else
  redis.call('SET', KEYS[2], ARGV[2])
end
local len = redis.call('LPUSH', KEYS[3], ARGV[2])
if len >= tonumber(ARGV[5]) + 50 then redis.call('LTRIM', KEYS[3], 0, tonumber(ARGV[5]) - 1) end
if ARGV[4] ~= '' then redis.call('ZINCRBY', KEYS[5], delta, ARGV[4]) end
if ARGV[4] ~= '' and ARGV[8] ~= '' then redis.call('ZINCRBY', KEYS[7], delta, ARGV[4]) end
if ARGV[6] ~= '' then redis.call('HINCRBY', KEYS[6], ARGV[6], delta) end
if ARGV[9] ~= '' then redis.call('ZINCRBY', KEYS[8], delta, ARGV[9]) end
if ARGV[10] ~= '' then redis.call('ZINCRBY', KEYS[9], delta, ARGV[10]) end
if ARGV[11] ~= '' then
  local w = redis.call('ZINCRBY', KEYS[10], delta, ARGV[11])
  if tonumber(w) == delta then redis.call('EXPIRE', KEYS[10], 5184000) end
  if ARGV[12] ~= '' then
    local n = redis.call('ZINCRBY', KEYS[11], 1, ARGV[11])
    if tonumber(n) == 1 then redis.call('EXPIRE', KEYS[11], 5184000) end
  end
end
return {1, bal, ''}
`;

/** what one run of APPLY_LUA is billed: the script itself plus the calls its branch makes */
scriptCost(APPLY_LUA, (a, r) => {
  const code = Number((r as unknown[] | undefined)?.[0] ?? 1);
  if (code === 2) return 2;
  const on = (i: number) => ((a[i - 1] ?? "") !== "" ? 1 : 0);
  const capped = Number(a[2]) >= 0;
  const revoke = capped && Number(a[0]) < 0 && on(4) ? 1 + on(8) : 0;
  if (code === 0) return 2 + (capped ? 1 : 0) + revoke;
  return 2 + (capped ? 2 : 0) + revoke + 3 + on(4) + (on(4) && on(8)) + on(6) + on(9) + on(10) + on(11) + (on(11) && on(12));
});

/** KEYS: 1 ref, 2 zset   ARGV: 1 ref ttl, 2 member, 3 zset ttl → 1 counted, 0 already counted */
const COUNT_ONCE_LUA = `
if not redis.call('SET', KEYS[1], '1', 'NX', 'EX', tonumber(ARGV[1])) then return 0 end
redis.call('ZINCRBY', KEYS[2], 1, ARGV[2])
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))
return 1
`;

scriptCost(COUNT_ONCE_LUA, (_a, r) => (Number(r) === 1 ? 4 : 2));

const asString = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

export class UpstashStore implements PointsStore {
  readonly persistent = true;
  private r: Redis;
  constructor(r: Redis) {
    this.r = r;
  }

  async apply(a: ApplyArgs): Promise<ApplyResult> {
    const keys = [
      a.balKey,
      a.refKey,
      a.ledgerKey,
      a.poolKey ?? `${P}:none`,
      a.lbKey ?? `${P}:none`,
      a.statsKey ?? `${P}:none`,
      a.lbBucketKey ?? `${P}:none`,
      a.gameKey ?? `${P}:none`,
      a.totalKey ?? `${P}:none`,
      a.weekKey ?? `${P}:none`,
      a.weekRoundsKey ?? `${P}:none`,
    ];
    const args = [
      String(a.delta),
      a.entry,
      String(a.poolKey && a.poolCap !== undefined ? a.poolCap : -1),
      a.lbKey && a.lbMember ? a.lbMember : "",
      String(a.keep),
      a.statsKey && a.statsField ? a.statsField : "",
      String(a.refTtl ?? 0),
      a.lbKey && a.lbMember && a.lbBucketKey ? "1" : "",
      a.gameKey && a.boardMember ? a.boardMember : "",
      a.totalKey && a.boardMember ? a.boardMember : "",
      a.weekKey && a.weekRoundsKey && a.boardMember ? a.boardMember : "",
      a.weekKey && a.weekRoundsKey && a.boardMember && a.countRound ? "1" : "",
    ];
    const [code, bal, extra] = await this.r.eval<string[], [number, number, unknown]>(APPLY_LUA, keys, args);
    const balance = Number(bal);
    if (Number(code) === 1) return { status: "ok", balance };
    if (Number(code) === 2) return { status: "duplicate", balance, entry: asString(extra) };
    if (extra === "pool_exhausted" || extra === "not_earned") return { status: extra, balance };
    return { status: "insufficient", balance };
  }

  /**
   * Reads asked for at the same moment travel as one MGET, which is billed as one command however
   * many keys it names (a Points page visit asks for about twenty). Reads that run side by side have
   * no order among themselves, so nothing can tell the difference; a read after an awaited write
   * still comes after it.
   */
  private waiting: { keys: string[]; out: Promise<unknown[]> } | null = null;
  private read(keys: string[]): Promise<unknown[]> {
    if (!this.waiting) {
      const all: string[] = [];
      const out = new Promise<void>((r) => setImmediate(r)).then(async () => {
        this.waiting = null;
        return all.length === 1 ? [await this.r.get(all[0])] : await this.r.mget<unknown[]>(...all);
      });
      this.waiting = { keys: all, out };
    }
    const w = this.waiting;
    const from = w.keys.length;
    w.keys.push(...keys);
    return w.out.then((v) => v.slice(from, from + keys.length));
  }

  async get<T>(key: string) {
    return ((await this.read([key]))[0] ?? null) as T | null;
  }
  async set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) {
    const v = typeof value === "string" ? value : JSON.stringify(value);
    let res: unknown;
    if (opts?.nx && opts.ex) res = await this.r.set(key, v, { nx: true, ex: opts.ex });
    else if (opts?.nx) res = await this.r.set(key, v, { nx: true });
    else if (opts?.ex) res = await this.r.set(key, v, { ex: opts.ex });
    else res = await this.r.set(key, v);
    return res === "OK" || res === true;
  }
  async del(key: string) {
    await this.r.del(key);
  }
  async incrby(key: string, by: number, ex?: number) {
    const n = await this.r.incrby(key, by);
    if (ex && n === by) await this.r.expire(key, ex);
    return n;
  }
  async num(key: string) {
    return Number((await this.get<number | string>(key)) ?? 0);
  }
  async mget<T>(keys: string[]) {
    if (keys.length === 0) return [];
    const rows = await this.read(keys);
    return keys.map((_, i) => (rows[i] ?? null) as T | null);
  }
  async nums(keys: string[]) {
    return (await this.mget<number | string>(keys)).map((v) => Number(v ?? 0));
  }
  async lrange<T>(key: string, start: number, stop: number) {
    const rows = await this.r.lrange<unknown>(key, start, stop);
    return rows.map((r) => (typeof r === "string" ? (JSON.parse(r) as T) : (r as T)));
  }
  async lpush(key: string, value: unknown, keep?: number) {
    await this.r.lpush(key, asString(value));
    if (keep) await this.r.ltrim(key, 0, keep - 1);
  }
  async zadd(key: string, score: number, member: string) {
    await this.r.zadd(key, { score, member });
  }
  async zrem(key: string, member: string) {
    await this.r.zrem(key, member);
  }
  async zrevrange(key: string, start: number, stop: number) {
    const flat = await this.r.zrange<(string | number)[]>(key, start, stop, { rev: true, withScores: true });
    const out: { member: string; score: number }[] = [];
    for (let i = 0; i < flat.length; i += 2) out.push({ member: String(flat[i]), score: Number(flat[i + 1]) });
    return out;
  }
  async zrange(key: string, start: number, stop: number) {
    const rows = await this.r.zrange<(string | number)[]>(key, start, stop);
    return rows.map(String);
  }
  async zscore(key: string, member: string) {
    const s = await this.r.zscore(key, member);
    return s === null || s === undefined ? null : Number(s);
  }
  async zscores(key: string, members: string[]) {
    if (members.length === 0) return [];
    const r = (await this.r.zmscore(key, members)) as (number | string | null)[] | null;
    return members.map((_, i) => (r?.[i] === null || r?.[i] === undefined ? null : Number(r[i])));
  }
  async zrevrank(key: string, member: string) {
    const r = await this.r.zrevrank(key, member);
    return r === null || r === undefined ? null : Number(r);
  }
  async zcard(key: string) {
    return Number(await this.r.zcard(key));
  }
  async saddEach(key: string, members: string[], ex?: number) {
    if (members.length === 0) return [];
    const p = this.r.pipeline();
    for (const m of members) p.sadd(key, m);
    if (ex) p.expire(key, ex);
    const res = (await p.exec()) as unknown[];
    return members.map((_, i) => Number(res[i]) === 1);
  }
  async sremEach(key: string, members: string[]) {
    if (members.length > 0) await this.r.srem(key, ...members);
  }
  async hgetall(key: string) {
    const h = (await this.r.hgetall<Record<string, number | string>>(key)) ?? {};
    return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, Number(v)]));
  }
  async hsetStr(key: string, field: string, value: string) {
    await this.r.hset(key, { [field]: value });
  }
  async hdel(key: string, field: string) {
    await this.r.hdel(key, field);
  }
  async hmgetStr(key: string, fields: string[]) {
    if (fields.length === 0) return [];
    const r = (await this.r.hmget<Record<string, unknown>>(key, ...fields)) ?? {};
    return fields.map((f) => (r[f] === null || r[f] === undefined ? null : String(r[f])));
  }
  async zincrby(key: string, by: number, member: string) {
    return Number(await this.r.zincrby(key, by, member));
  }
  async smembers(key: string) {
    return (await this.r.smembers<string[]>(key)).map(String);
  }
  async sismember(key: string, member: string) {
    return Number(await this.r.sismember(key, member)) === 1;
  }
  async countOnce(a: { refKey: string; refTtl: number; zkey: string; member: string; zTtl: number }) {
    return Number(await this.r.eval<string[], number>(COUNT_ONCE_LUA, [a.refKey, a.zkey], [String(a.refTtl), a.member, String(a.zTtl)])) === 1;
  }
}

// ───────────────────────────── memory ─────────────────────────────

type Entry = { v: unknown; exp: number };

export class MemoryStore implements PointsStore {
  readonly persistent = false;
  private m = new Map<string, Entry>();

  private read<T>(k: string): T | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (e.exp && e.exp < Date.now()) {
      this.m.delete(k);
      return undefined;
    }
    return e.v as T;
  }
  private write(k: string, v: unknown, ex?: number) {
    const prev = this.m.get(k);
    this.m.set(k, { v, exp: ex ? Date.now() + ex * 1000 : (prev?.exp ?? 0) });
  }
  private zset(k: string): Map<string, number> {
    let z = this.read<Map<string, number>>(k);
    if (!z) {
      z = new Map();
      this.write(k, z);
    }
    return z;
  }
  /** Redis order: by score, ties by member bytes — both reversed for ZREV* */
  private sorted(k: string, rev: boolean) {
    const z = this.read<Map<string, number>>(k) ?? new Map<string, number>();
    const lex = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
    return [...z.entries()].sort((a, b) => (rev ? b[1] - a[1] || lex(b[0], a[0]) : a[1] - b[1] || lex(a[0], b[0])));
  }

  async apply(a: ApplyArgs): Promise<ApplyResult> {
    const bal = Number(this.read(a.balKey) ?? 0);
    const prev = this.read<string>(a.refKey);
    if (prev !== undefined) return { status: "duplicate", balance: bal, entry: prev };
    if (a.delta < 0 && bal + a.delta < 0) return { status: "insufficient", balance: bal };
    if (a.poolKey && a.poolCap !== undefined && a.poolCap >= 0) {
      const em = Number(this.read(a.poolKey) ?? 0);
      if (a.delta > 0 && em + a.delta > a.poolCap) return { status: "pool_exhausted", balance: bal };
      if (a.delta < 0 && a.lbKey && a.lbMember) {
        const earned = this.read<Map<string, number>>(a.lbKey)?.get(a.lbMember) ?? 0;
        if (earned + a.delta < 0) return { status: "not_earned", balance: bal };
        if (a.lbBucketKey) {
          const inBucket = this.read<Map<string, number>>(a.lbBucketKey)?.get(a.lbMember) ?? 0;
          if (inBucket + a.delta < 0) return { status: "not_earned", balance: bal };
        }
      }
      this.write(a.poolKey, em + a.delta);
    }
    const next = bal + a.delta;
    this.write(a.balKey, next);
    this.write(a.refKey, a.entry, a.refTtl);
    await this.lpush(a.ledgerKey, a.entry, a.keep);
    if (a.lbKey && a.lbMember) {
      const z = this.zset(a.lbKey);
      z.set(a.lbMember, (z.get(a.lbMember) ?? 0) + a.delta);
      if (a.lbBucketKey) {
        const zb = this.zset(a.lbBucketKey);
        zb.set(a.lbMember, (zb.get(a.lbMember) ?? 0) + a.delta);
      }
    }
    if (a.statsKey && a.statsField) {
      const h = this.read<Record<string, number>>(a.statsKey) ?? {};
      h[a.statsField] = (h[a.statsField] ?? 0) + a.delta;
      this.write(a.statsKey, h);
    }
    for (const k of [a.gameKey, a.totalKey]) {
      if (!k || !a.boardMember) continue;
      const z = this.zset(k);
      z.set(a.boardMember, (z.get(a.boardMember) ?? 0) + a.delta);
    }
    if (a.weekKey && a.weekRoundsKey && a.boardMember) {
      const z = this.zset(a.weekKey);
      z.set(a.boardMember, (z.get(a.boardMember) ?? 0) + a.delta);
      if (a.countRound) {
        const n = this.zset(a.weekRoundsKey);
        n.set(a.boardMember, (n.get(a.boardMember) ?? 0) + 1);
      }
    }
    return { status: "ok", balance: next };
  }

  async get<T>(key: string) {
    const v = this.read<unknown>(key);
    if (v === undefined) return null;
    if (typeof v === "string") {
      try {
        return JSON.parse(v) as T;
      } catch {
        return v as T;
      }
    }
    return v as T;
  }
  async set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) {
    if (opts?.nx && this.read(key) !== undefined) return false;
    this.write(key, typeof value === "string" ? value : JSON.stringify(value), opts?.ex);
    return true;
  }
  async del(key: string) {
    this.m.delete(key);
  }
  async incrby(key: string, by: number, ex?: number) {
    const fresh = this.read(key) === undefined;
    const n = Number(this.read(key) ?? 0) + by;
    this.write(key, n, fresh ? ex : undefined);
    return n;
  }
  async num(key: string) {
    return Number(this.read(key) ?? 0);
  }
  async mget<T>(keys: string[]) {
    return Promise.all(keys.map((k) => MemoryStore.prototype.get.call(this, k) as Promise<T | null>));
  }
  async nums(keys: string[]) {
    return keys.map((k) => Number(this.read(k) ?? 0));
  }
  async lrange<T>(key: string, start: number, stop: number) {
    const l = this.read<string[]>(key) ?? [];
    const end = stop < 0 ? l.length + stop + 1 : stop + 1;
    return l.slice(start, end).map((s) => JSON.parse(s) as T);
  }
  async lpush(key: string, value: unknown, keep?: number) {
    const l = [asString(value), ...(this.read<string[]>(key) ?? [])];
    this.write(key, keep ? l.slice(0, keep) : l);
  }
  async zadd(key: string, score: number, member: string) {
    this.zset(key).set(member, score);
  }
  async zrem(key: string, member: string) {
    this.zset(key).delete(member);
  }
  async zrevrange(key: string, start: number, stop: number) {
    const rows = this.sorted(key, true);
    const end = stop < 0 ? rows.length + stop + 1 : stop + 1;
    return rows.slice(start, end).map(([member, score]) => ({ member, score }));
  }
  async zrange(key: string, start: number, stop: number) {
    const rows = this.sorted(key, false);
    const end = stop < 0 ? rows.length + stop + 1 : stop + 1;
    return rows.slice(start, end).map(([m]) => m);
  }
  async zscore(key: string, member: string) {
    return this.read<Map<string, number>>(key)?.get(member) ?? null;
  }
  async zscores(key: string, members: string[]) {
    const z = this.read<Map<string, number>>(key);
    return members.map((m) => z?.get(m) ?? null);
  }
  async zrevrank(key: string, member: string) {
    const i = this.sorted(key, true).findIndex(([m]) => m === member);
    return i < 0 ? null : i;
  }
  async zcard(key: string) {
    return this.read<Map<string, number>>(key)?.size ?? 0;
  }
  async saddEach(key: string, members: string[], ex?: number) {
    let s = this.read<Set<string>>(key);
    if (!s) {
      s = new Set();
      this.write(key, s, ex);
    }
    return members.map((m) => {
      if (s.has(m)) return false;
      s.add(m);
      return true;
    });
  }
  async sremEach(key: string, members: string[]) {
    const s = this.read<Set<string>>(key);
    if (s) for (const m of members) s.delete(m);
  }
  async hgetall(key: string) {
    return { ...(this.read<Record<string, number>>(key) ?? {}) };
  }
  async hsetStr(key: string, field: string, value: string) {
    this.write(key, { ...(this.read<Record<string, string>>(key) ?? {}), [field]: value });
  }
  async hdel(key: string, field: string) {
    const h = { ...(this.read<Record<string, string>>(key) ?? {}) };
    delete h[field];
    this.write(key, h);
  }
  async hmgetStr(key: string, fields: string[]) {
    const h = this.read<Record<string, string>>(key) ?? {};
    return fields.map((f) => h[f] ?? null);
  }
  async zincrby(key: string, by: number, member: string) {
    const z = this.zset(key);
    const n = (z.get(member) ?? 0) + by;
    z.set(member, n);
    return n;
  }
  async smembers(key: string) {
    return [...(this.read<Set<string>>(key) ?? new Set<string>())];
  }
  async sismember(key: string, member: string) {
    return this.read<Set<string>>(key)?.has(member) ?? false;
  }
  async countOnce(a: { refKey: string; refTtl: number; zkey: string; member: string; zTtl: number }) {
    // no await between the check and the writes (atomic, like the Lua)
    if (this.read(a.refKey) !== undefined) return false;
    this.write(a.refKey, "1", a.refTtl);
    const z = this.zset(a.zkey);
    z.set(a.member, (z.get(a.member) ?? 0) + 1);
    this.write(a.zkey, z, a.zTtl);
    return true;
  }
}

declare global {
  var __simpPointsStore: PointsStore | undefined;
}

export function store(): PointsStore {
  if (globalThis.__simpPointsStore) return globalThis.__simpPointsStore;
  const r = redis();
  if (r) {
    globalThis.__simpPointsStore = new UpstashStore(r);
  } else {
    // called per request, never at import time, so `next build` is unaffected
    // production refuses to run on memory; routes turn this into a 503
    if (process.env.NODE_ENV === "production") throw new StorageUnconfiguredError();
    globalThis.__simpPointsStore = new MemoryStore();
  }
  return globalThis.__simpPointsStore;
}
