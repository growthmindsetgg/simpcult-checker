/**
 * The points database on Cloudflare: the part of Redis this site uses, kept in one Durable Object's
 * SQLite. It answers the same REST calls as Upstash (worker.mjs), so the site talks to it with the
 * client it already has.
 *
 * One object runs one request at a time and every method here is synchronous, so each command, each
 * script and each pipeline is atomic, as on Redis.
 *
 * `sql(query, ...params)` returns an array of row objects. Nothing here knows about Cloudflare, so
 * the tests run it on Node's own SQLite.
 */

export const SCHEMA = [
  // strings; x = when it expires (ms), null = never
  "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, x INTEGER) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS h (k TEXT, f TEXT, v TEXT NOT NULL, PRIMARY KEY (k, f)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS z (k TEXT, m TEXT, s REAL NOT NULL, PRIMARY KEY (k, m)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS s (k TEXT, m TEXT, PRIMARY KEY (k, m)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS l (k TEXT, i INTEGER, v TEXT NOT NULL, PRIMARY KEY (k, i)) WITHOUT ROWID",
  // when a hash, sorted set, set or list expires (only those that do)
  "CREATE TABLE IF NOT EXISTS ttl (k TEXT PRIMARY KEY, x INTEGER NOT NULL) WITHOUT ROWID",
];
const COLLECTIONS = ["h", "z", "s", "l"];

/** rate-limit counters: they live a minute or so, so memory will do (losing one only resets a window) */
const FLEETING = /^rl:/;

const err = (m) => new Error(`ERR ${m}`);
const int = (v) => {
  const n = Number(v);
  if (!/^-?\d+$/.test(String(v)) || !Number.isSafeInteger(n)) throw err("value is not an integer or out of range");
  return n;
};
const float = (v) => {
  const n = Number(v);
  if (v === "" || !Number.isFinite(n)) throw err("value is not a valid float");
  return n;
};
/** Redis' start/stop (negatives count from the end) as offset and length */
const window = (start, stop, len) => {
  const a = Math.max(0, start < 0 ? len + start : start);
  const b = Math.min(len - 1, stop < 0 ? len + stop : stop);
  return [a, Math.max(0, b - a + 1)];
};

export class Engine {
  constructor(sql, clock = Date.now) {
    this.sql = sql;
    this.clock = clock;
    this.fleeting = new Map();
    this.boards = new Map();
    for (const q of SCHEMA) sql(q);
  }

  // ── strings ──────────────────────────────────────────────────────────
  raw(k) {
    if (FLEETING.test(k)) {
      const e = this.fleeting.get(k);
      return e && (e.x === null || e.x > this.clock()) ? e : null;
    }
    const [r] = this.sql("SELECT v, x FROM kv WHERE k = ?", k);
    return r && (r.x === null || r.x > this.clock()) ? r : null;
  }
  put(k, v, x) {
    if (FLEETING.test(k)) {
      if (this.fleeting.size > 5_000) for (const [q, e] of this.fleeting) if (e.x !== null && e.x <= this.clock()) this.fleeting.delete(q);
      this.fleeting.set(k, { v, x });
    } else this.sql("INSERT INTO kv (k, v, x) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v, x = excluded.x", k, v, x);
  }
  get(k) {
    return this.raw(k)?.v ?? null;
  }
  incrby(k, by) {
    const e = this.raw(k);
    const n = int(e?.v ?? "0") + by;
    if (!Number.isSafeInteger(n)) throw err("increment or decrement would overflow");
    this.put(k, String(n), e?.x ?? null);
    return n;
  }
  set(k, v, opts = []) {
    let nx = false;
    let x = null;
    for (let i = 0; i < opts.length; i++) {
      const o = String(opts[i]).toUpperCase();
      if (o === "NX") nx = true;
      else if (o === "EX" || o === "PX") {
        const n = int(opts[++i]);
        if (n <= 0) throw err("invalid expire time in 'set' command");
        x = this.clock() + n * (o === "EX" ? 1000 : 1);
      } else throw err("syntax error");
    }
    if (nx && this.exists(k)) return null;
    this.put(k, String(v), x);
    return "OK";
  }

  // ── every kind of key ────────────────────────────────────────────────
  /** drops a hash, sorted set, set or list whose time is up; call before touching one */
  fresh(k) {
    const [r] = this.sql("SELECT x FROM ttl WHERE k = ?", k);
    if (r && r.x <= this.clock()) this.drop(k);
  }
  drop(k) {
    for (const t of COLLECTIONS) this.sql(`DELETE FROM ${t} WHERE k = ?`, k);
    this.sql("DELETE FROM ttl WHERE k = ?", k);
    this.boards.delete(k);
  }
  held(k) {
    return COLLECTIONS.some((t) => this.sql(`SELECT 1 AS y FROM ${t} WHERE k = ? LIMIT 1`, k).length > 0);
  }
  exists(k) {
    if (this.raw(k)) return true;
    this.fresh(k);
    return this.held(k);
  }
  del(k) {
    const had = this.exists(k);
    if (FLEETING.test(k)) this.fleeting.delete(k);
    else {
      this.sql("DELETE FROM kv WHERE k = ?", k);
      if (had) this.drop(k);
    }
    return had ? 1 : 0;
  }
  /** a hash, set, sorted set or list that has just lost its last member is gone, and its time with it */
  emptied(k) {
    if (!this.held(k)) this.sql("DELETE FROM ttl WHERE k = ?", k);
  }
  expire(k, sec) {
    const x = this.clock() + sec * 1000;
    const e = this.raw(k);
    if (e) {
      if (sec <= 0) this.del(k);
      else this.put(k, e.v, x);
      return 1;
    }
    this.fresh(k);
    if (!this.held(k)) return 0;
    if (sec <= 0) this.drop(k);
    else this.sql("INSERT INTO ttl (k, x) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET x = excluded.x", k, x);
    return 1;
  }
  pttl(k) {
    const e = this.raw(k);
    if (e) return e.x === null ? -1 : e.x - this.clock();
    this.fresh(k);
    if (!this.held(k)) return -2;
    const [r] = this.sql("SELECT x FROM ttl WHERE k = ?", k);
    return r ? r.x - this.clock() : -1;
  }
  /** every key that starts with `prefix` (the one pattern the site asks for) */
  keys(pattern) {
    if (!pattern.endsWith("*") || /[*?[\]\\]/.test(pattern.slice(0, -1))) throw err("only prefix* patterns are supported");
    const p = pattern.slice(0, -1);
    const to = p + "\u{10ffff}";
    const found = new Set();
    for (const { k } of this.sql("SELECT k FROM kv WHERE k >= ? AND k < ? AND (x IS NULL OR x > ?)", p, to, this.clock())) found.add(k);
    for (const t of COLLECTIONS)
      for (const { k } of this.sql(`SELECT DISTINCT k FROM ${t} WHERE k >= ? AND k < ?`, p, to)) {
        this.fresh(k);
        if (this.held(k)) found.add(k);
      }
    for (const k of this.fleeting.keys()) if (k.startsWith(p) && this.raw(k)) found.add(k);
    return [...found];
  }
  /** delete what has expired (the daily alarm): reads never return it, this only frees the room */
  sweep(max = 5_000) {
    const now = this.clock();
    const old = this.sql("SELECT k FROM kv WHERE x IS NOT NULL AND x <= ? LIMIT ?", now, max);
    for (const { k } of old) this.sql("DELETE FROM kv WHERE k = ?", k);
    for (const { k } of this.sql("SELECT k FROM ttl WHERE x <= ? LIMIT 500", now)) this.drop(k);
    return old.length;
  }

  // ── hashes ───────────────────────────────────────────────────────────
  hget(k, f) {
    this.fresh(k);
    return this.sql("SELECT v FROM h WHERE k = ? AND f = ?", k, f)[0]?.v ?? null;
  }
  hset(k, f, v) {
    const had = this.hget(k, f) !== null;
    this.sql("INSERT INTO h (k, f, v) VALUES (?, ?, ?) ON CONFLICT (k, f) DO UPDATE SET v = excluded.v", k, f, String(v));
    return had ? 0 : 1;
  }
  hsetnx(k, f, v) {
    return this.hget(k, f) === null ? this.hset(k, f, v) : 0;
  }
  hdel(k, fs) {
    let n = 0;
    for (const f of fs)
      if (this.hget(k, f) !== null) {
        this.sql("DELETE FROM h WHERE k = ? AND f = ?", k, f);
        n++;
      }
    if (n) this.emptied(k);
    return n;
  }
  hincrby(k, f, by) {
    const n = int(this.hget(k, f) ?? "0") + by;
    this.hset(k, f, String(n));
    return n;
  }

  // ── sorted sets ──────────────────────────────────────────────────────
  /**
   * A sorted set as this object remembers it. Ranking needs every score, and rows read are limited
   * too (5 million a day): so the first look reads the set, and until the object goes to sleep every
   * other one is answered from memory. Writes go to both.
   */
  zs(k) {
    this.fresh(k);
    let c = this.boards.get(k);
    if (!c) {
      if (this.boards.size >= 200) this.boards.clear();
      c = { by: new Map(this.sql("SELECT m, s FROM z WHERE k = ?", k).map((r) => [r.m, r.s])), up: null };
      this.boards.set(k, c);
    }
    return c;
  }
  /** what memory holds may be from a change that was undone: read it again */
  forget() {
    this.boards.clear();
  }
  /** members by score, then by name, lowest first */
  up(k) {
    const c = this.zs(k);
    return (c.up ??= [...c.by].sort((p, q) => p[1] - q[1] || (p[0] < q[0] ? -1 : 1)));
  }
  zscore(k, m) {
    return this.zs(k).by.get(m) ?? null;
  }
  zset(k, m, s) {
    const c = this.zs(k);
    this.sql("INSERT INTO z (k, m, s) VALUES (?, ?, ?) ON CONFLICT (k, m) DO UPDATE SET s = excluded.s", k, m, s);
    c.by.set(m, s);
    c.up = null;
  }
  zrem(k, m) {
    const c = this.zs(k);
    if (!c.by.has(m)) return 0;
    this.sql("DELETE FROM z WHERE k = ? AND m = ?", k, m);
    c.by.delete(m);
    c.up = null;
    return 1;
  }
  zincrby(k, by, m) {
    const s = (this.zscore(k, m) ?? 0) + by;
    this.zset(k, m, s);
    return s;
  }
  zcard(k) {
    return this.zs(k).by.size;
  }
  zrevrank(k, m) {
    if (this.zscore(k, m) === null) return null;
    const up = this.up(k);
    return up.length - 1 - up.findIndex((r) => r[0] === m);
  }
  zrange(k, start, stop, opts) {
    const o = opts.map((x) => String(x).toUpperCase());
    if (o.some((x) => x !== "REV" && x !== "WITHSCORES")) throw err("syntax error");
    const [from, n] = window(start, stop, this.zcard(k));
    if (n === 0) return [];
    const up = this.up(k);
    const rows = o.includes("REV") ? up.slice(up.length - from - n, up.length - from).reverse() : up.slice(from, from + n);
    return o.includes("WITHSCORES") ? rows.flatMap(([m, s]) => [m, String(s)]) : rows.map((r) => r[0]);
  }

  // ── lists (i grows downwards, so the newest entry has the smallest) ──
  lpush(k, vs) {
    this.fresh(k);
    let i = this.sql("SELECT MIN(i) AS i FROM l WHERE k = ?", k)[0].i ?? 0;
    for (const v of vs) this.sql("INSERT INTO l (k, i, v) VALUES (?, ?, ?)", k, --i, String(v));
    return this.llen(k);
  }
  /** ltrim keeps an unbroken run of numbers, so the ends give the length without counting */
  llen(k) {
    const [r] = this.sql("SELECT (SELECT MIN(i) FROM l WHERE k = ?) AS a, (SELECT MAX(i) FROM l WHERE k = ?) AS b", k, k);
    return r.a === null ? 0 : r.b - r.a + 1;
  }
  lrange(k, start, stop) {
    this.fresh(k);
    const [from, n] = window(start, stop, this.llen(k));
    return n === 0 ? [] : this.sql("SELECT v FROM l WHERE k = ? ORDER BY i LIMIT ? OFFSET ?", k, n, from).map((r) => r.v);
  }
  ltrim(k, start, stop) {
    this.fresh(k);
    const [from, n] = window(start, stop, this.llen(k));
    if (n === 0) this.drop(k);
    else {
      const first = this.sql("SELECT MIN(i) AS i FROM l WHERE k = ?", k)[0].i + from;
      this.sql("DELETE FROM l WHERE k = ? AND (i < ? OR i >= ?)", k, first, first + n);
    }
    return "OK";
  }

  // ── sets ─────────────────────────────────────────────────────────────
  sismember(k, m) {
    this.fresh(k);
    return this.sql("SELECT 1 AS y FROM s WHERE k = ? AND m = ?", k, m).length;
  }
  sadd(k, ms) {
    let n = 0;
    for (const m of ms)
      if (!this.sismember(k, m)) {
        this.sql("INSERT INTO s (k, m) VALUES (?, ?)", k, m);
        n++;
      }
    return n;
  }
  srem(k, ms) {
    let n = 0;
    for (const m of ms)
      if (this.sismember(k, m)) {
        this.sql("DELETE FROM s WHERE k = ? AND m = ?", k, m);
        n++;
      }
    if (n) this.emptied(k);
    return n;
  }

  // ── the site's scripts, by the name on their first line (`-- simp:<name>`) ──
  eval(lua, K, A) {
    const name = /^\s*-- simp:([a-z-]+)/.exec(lua)?.[1];
    const a = (i) => String(A[i - 1] ?? "");
    const key = (i) => K[i - 1];
    if (name === "apply") return this.apply(key, a);
    if (name === "count-once") {
      if (this.set(key(1), "1", ["NX", "EX", a(1)]) === null) return 0;
      this.zincrby(key(2), 1, a(2));
      this.expire(key(2), int(a(3)));
      return 1;
    }
    if (name === "del-if") return this.get(key(1)) === a(1) ? this.del(key(1)) : 0;
    if (name === "hwrite-if") {
      if (this.get(key(1)) !== a(1)) return -1;
      if (a(2) === "del") {
        this.hdel(key(2), [a(3)]);
        return 1;
      }
      if (a(2) === "nx") return this.hsetnx(key(2), a(3), a(4));
      this.hset(key(2), a(3), a(4));
      return 1;
    }
    throw err("unknown script");
  }
  /** APPLY_LUA in src/lib/points/store.ts, line by line: every movement of points goes through it */
  apply(key, a) {
    const bal = int(this.get(key(1)) ?? "0");
    const prev = this.get(key(2));
    if (prev !== null) return [2, bal, prev];
    const delta = int(a(1));
    if (delta < 0 && bal + delta < 0) return [0, bal, "insufficient"];
    const cap = float(a(3));
    if (cap >= 0) {
      const em = int(this.get(key(4)) ?? "0");
      if (delta > 0 && em + delta > cap) return [0, bal, "pool_exhausted"];
      if (delta < 0 && a(4) !== "") {
        if ((this.zscore(key(5), a(4)) ?? 0) + delta < 0) return [0, bal, "not_earned"];
        if (a(8) !== "" && (this.zscore(key(7), a(4)) ?? 0) + delta < 0) return [0, bal, "not_earned"];
      }
      this.incrby(key(4), delta);
    }
    const now = this.incrby(key(1), delta);
    const ttl = int(a(7));
    this.set(key(2), a(2), ttl > 0 ? ["EX", ttl] : []);
    const keep = int(a(5));
    if (this.lpush(key(3), [a(2)]) >= keep + 50) this.ltrim(key(3), 0, keep - 1);
    if (a(4) !== "") this.zincrby(key(5), delta, a(4));
    if (a(4) !== "" && a(8) !== "") this.zincrby(key(7), delta, a(4));
    if (a(6) !== "") this.hincrby(key(6), a(6), delta);
    if (a(9) !== "") this.zincrby(key(8), delta, a(9));
    if (a(10) !== "") this.zincrby(key(9), delta, a(10));
    if (a(11) !== "") {
      if (this.zincrby(key(10), delta, a(11)) === delta) this.expire(key(10), 5184000);
      if (a(12) !== "" && this.zincrby(key(11), 1, a(11)) === 1) this.expire(key(11), 5184000);
    }
    return [1, now, ""];
  }

  /** one command, answered as Redis would (scores are strings, a missing value is null) */
  run(cmd) {
    const op = String(cmd[0]).toUpperCase();
    const c = cmd.slice(1).map(String);
    const [k, a1, a2] = c;
    const score = (s) => (s === null ? null : String(s));
    switch (op) {
      case "PING": return "PONG";
      case "GET": return this.get(k);
      case "MGET": return c.map((x) => this.get(x));
      case "SET": return this.set(k, a1, c.slice(2));
      case "GETDEL": {
        const v = this.get(k);
        if (v !== null) this.del(k);
        return v;
      }
      case "DEL": return c.reduce((n, x) => n + this.del(x), 0);
      case "EXISTS": return c.filter((x) => this.exists(x)).length;
      case "EXPIRE": return this.expire(k, int(a1));
      case "PTTL": return this.pttl(k);
      case "INCR": return this.incrby(k, 1);
      case "INCRBY": return this.incrby(k, int(a1));
      case "HGET": return this.hget(k, a1);
      case "HMGET": return c.slice(1).map((f) => this.hget(k, f));
      case "HGETALL": {
        this.fresh(k);
        return this.sql("SELECT f, v FROM h WHERE k = ?", k).flatMap((r) => [r.f, r.v]);
      }
      case "HSET": {
        if (c.length < 3 || c.length % 2 === 0) throw err("wrong number of arguments for 'hset' command");
        let n = 0;
        for (let i = 1; i < c.length; i += 2) n += this.hset(k, c[i], c[i + 1]);
        return n;
      }
      case "HSETNX": return this.hsetnx(k, a1, a2);
      case "HDEL": return this.hdel(k, c.slice(1));
      case "HINCRBY": return this.hincrby(k, a1, int(a2));
      case "LPUSH": return this.lpush(k, c.slice(1));
      case "LRANGE": return this.lrange(k, int(a1), int(a2));
      case "LTRIM": return this.ltrim(k, int(a1), int(a2));
      case "SADD": return this.sadd(k, c.slice(1));
      case "SREM": return this.srem(k, c.slice(1));
      case "SISMEMBER": return this.sismember(k, a1);
      case "SMEMBERS": {
        this.fresh(k);
        return this.sql("SELECT m FROM s WHERE k = ?", k).map((r) => r.m);
      }
      case "ZADD": {
        if (c.length < 3 || c.length % 2 === 0) throw err("syntax error");
        let n = 0;
        for (let i = 1; i < c.length; i += 2) {
          if (this.zscore(k, c[i + 1]) === null) n++;
          this.zset(k, c[i + 1], float(c[i]));
        }
        return n;
      }
      case "ZREM": {
        const n = c.slice(1).reduce((a, m) => a + this.zrem(k, m), 0);
        if (n) this.emptied(k);
        return n;
      }
      case "ZINCRBY": return score(this.zincrby(k, float(a1), a2));
      case "ZSCORE": return score(this.zscore(k, a1));
      case "ZMSCORE": return c.slice(1).map((m) => score(this.zscore(k, m)));
      case "ZCARD": return this.zcard(k);
      case "ZREVRANK": return this.zrevrank(k, a1);
      case "ZRANGE": return this.zrange(k, int(a1), int(a2), c.slice(3));
      case "SCAN": {
        const i = c.findIndex((x) => x.toUpperCase() === "MATCH");
        return ["0", this.keys(i < 0 ? "*" : c[i + 1])];
      }
      case "EVAL": {
        const n = int(a1);
        return this.eval(cmd[1], c.slice(2, 2 + n), c.slice(2 + n));
      }
      default: throw err(`unknown command '${op}'`);
    }
  }
}
