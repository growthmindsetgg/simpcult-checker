/**
 * Moves the points database: everything in it, exactly as it is, into the one on Cloudflare
 * (cloudflare/points-db). It only reads the source, and refuses a target that already has data.
 *
 *   node scripts/points-db-copy.mjs --rdb export.rdb --dry    what is in the file; changes nothing
 *   node scripts/points-db-copy.mjs --rdb export.rdb          copy, then read everything back and compare
 *   node scripts/points-db-copy.mjs --live                    the same from SIMPDB_KV_REST_API_* over REST
 *                                                             (only once that database answers again)
 *   --only-check   compare without copying     --resume   carry on after an interrupted copy
 *
 * Target: POINTS_DB_URL and POINTS_DB_TOKEN. The export holds players' data: keep it out of the repo.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const LEFT_BEHIND = /^(rl:|nonce:|usage:)/; // seconds-long counters, sign-in codes, the old plan's meter

/**
 * What moves: everything still valid, except LEFT_BEHIND and old slot receipts. Those are most of the
 * database (60,000 of 67,000 keys on 2026-12-22) and expire by themselves; the site never reads
 * `slot:spin:`, and a `ref` only stops a spin that broke off half way from being paid twice. So the
 * last two days' stay, and any that belongs to a spin still open (`slot:run:` / `slot:pending:`).
 */
const RECEIPT = /^(?:slot:spin:|\{pts\}:ref:[dc]:0x[0-9a-f]{40}:)slot-([0-9a-f]{32})$/i;
export function moving(entries, now = Date.now()) {
  const open = entries.filter((e) => /^slot:(run|pending):/.test(e.k)).map((e) => `${e.k} ${e.v}`).join("\n");
  return entries.filter((e) => {
    if (LEFT_BEHIND.test(e.k) || (e.x !== null && e.x <= now + 5_000)) return false;
    const id = RECEIPT.exec(e.k)?.[1];
    if (!id || open.includes(id)) return true;
    if (e.k.startsWith("slot:spin:")) return false;
    const at = Number(/"ts":(\d{13})/.exec(e.v)?.[1]);
    return !(at < now - 2 * 86_400_000); // no date on it: keep it
  });
}

// ── reading a Redis dump (RDB) ───────────────────────────────────────────
const CRC = (() => {
  // CRC-64/Jones, as Redis writes at the end of a dump
  const poly = 0x95ac9329ac4bc9b5n;
  return Array.from({ length: 256 }, (_, n) => {
    let c = BigInt(n);
    for (let i = 0; i < 8; i++) c = c & 1n ? (c >> 1n) ^ poly : c >> 1n;
    return [Number(c >> 32n), Number(c & 0xffffffffn)];
  });
})();
export function crc64(buf) {
  let hi = 0;
  let lo = 0;
  for (const b of buf) {
    const [h, l] = CRC[(lo ^ b) & 255];
    lo = (((lo >>> 8) | (hi << 24)) ^ l) >>> 0;
    hi = ((hi >>> 8) ^ h) >>> 0;
  }
  return (BigInt(hi) << 32n) | BigInt(lo);
}
export function lzf(src, size) {
  const out = Buffer.alloc(size);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const c = src[i++];
    if (c < 32) {
      src.copy(out, o, i, i + c + 1);
      i += c + 1;
      o += c + 1;
    } else {
      let len = c >> 5;
      if (len === 7) len += src[i++];
      let ref = o - ((c & 31) << 8) - src[i++] - 1;
      if (ref < 0) throw new Error("damaged file: bad compressed text");
      for (let n = len + 2; n > 0; n--) out[o++] = out[ref++];
    }
  }
  if (o !== size) throw new Error("damaged file: compressed text has the wrong length");
  return out;
}
const text = (b) => b.toString("utf8");
const signed = (b, at, n) => (n === 8 ? b.readBigInt64LE(at) : BigInt(b.readIntLE(at, n))).toString();

export function listpack(b) {
  const out = [];
  let i = 6;
  while (b[i] !== 0xff) {
    const c = b[i];
    const at = i;
    const str = (skip, n) => (out.push(text(b.subarray(at + skip, at + skip + n))), (i = at + skip + n));
    const num = (n) => (out.push(signed(b, at + 1, n)), (i = at + 1 + n));
    if (c < 0x80) out.push(String(b[i++]));
    else if (c < 0xc0) str(1, c & 63);
    else if (c < 0xe0) {
      const v = ((c & 31) << 8) | b[i + 1];
      out.push(String(v >= 4096 ? v - 8192 : v));
      i += 2;
    } else if (c < 0xf0) str(2, ((c & 15) << 8) | b[i + 1]);
    else if (c === 0xf0) str(5, b.readUInt32LE(i + 1));
    else if (c >= 0xf1 && c <= 0xf4) num([2, 3, 4, 8][c - 0xf1]);
    else throw new Error(`damaged file: listpack byte ${c}`);
    const n = i - at; // then the entry's own length again, 7 bits a byte
    i += n < 128 ? 1 : n < 16384 ? 2 : n < 2097152 ? 3 : n < 268435456 ? 4 : 5;
    if (i >= b.length) throw new Error("damaged file: listpack has no end");
  }
  return out;
}
export function ziplist(b) {
  const out = [];
  let i = 10;
  while (b[i] !== 0xff) {
    i += b[i] < 254 ? 1 : 5;
    const c = b[i];
    const str = (skip, n) => (out.push(text(b.subarray(i + skip, i + skip + n))), (i += skip + n));
    const num = (n) => (out.push(signed(b, i + 1, n)), (i += 1 + n));
    if (c < 0x40) str(1, c);
    else if (c < 0x80) str(2, ((c & 63) << 8) | b[i + 1]);
    else if (c === 0x80) str(5, b.readUInt32BE(i + 1));
    else if (c === 0xc0) num(2);
    else if (c === 0xd0) num(4);
    else if (c === 0xe0) num(8);
    else if (c === 0xf0) num(3);
    else if (c === 0xfe) num(1);
    else if (c >= 0xf1 && c <= 0xfd) out.push(String((b[i++] & 15) - 1));
    else throw new Error(`damaged file: ziplist byte ${c}`);
    if (i >= b.length) throw new Error("damaged file: ziplist has no end");
  }
  return out;
}
function intset(b) {
  const w = b.readUInt32LE(0);
  return Array.from({ length: b.readUInt32LE(4) }, (_, i) => signed(b, 8 + i * w, w));
}
const pairs = (a) => a.flatMap((x, i) => (i % 2 ? [] : [[x, a[i + 1]]]));

/** every key in a dump: { k, type: "string"|"list"|"set"|"zset"|"hash", v, x: expiry ms or null } */
export function readRdb(buf) {
  if (buf.subarray(0, 5).toString() !== "REDIS") throw new Error("this isn't a Redis export (.rdb) file");
  const version = Number(buf.subarray(5, 9).toString());
  let i = 9;
  const need = (n) => {
    if (i + n > buf.length) throw new Error("the file is cut short: download it again");
    const at = i;
    i += n;
    return at;
  };
  const byte = () => buf[need(1)];
  const length = () => {
    const c = byte();
    if (c >> 6 === 0) return c & 63;
    if (c >> 6 === 1) return ((c & 63) << 8) | byte();
    if (c === 0x80) return buf.readUInt32BE(need(4));
    if (c === 0x81) return Number(buf.readBigUInt64BE(need(8)));
    return { special: c & 63 };
  };
  const raw = () => {
    const n = length();
    if (typeof n === "number") {
      const at = need(n);
      return buf.subarray(at, at + n);
    }
    if (n.special === 0) return Buffer.from(String(buf.readInt8(need(1))));
    if (n.special === 1) return Buffer.from(String(buf.readInt16LE(need(2))));
    if (n.special === 2) return Buffer.from(String(buf.readInt32LE(need(4))));
    if (n.special === 3) {
      const packed = length();
      const size = length();
      const at = need(packed);
      return lzf(buf.subarray(at, at + packed), size);
    }
    throw new Error(`text written in a way this tool doesn't know (${n.special})`);
  };
  const str = () => text(raw());
  const times = (n, f) => Array.from({ length: n }, f);
  const oldFloat = () => {
    const n = byte();
    if (n === 253) return NaN;
    if (n === 254) return Infinity;
    if (n === 255) return -Infinity;
    const at = need(n);
    return Number(buf.subarray(at, at + n).toString());
  };
  const zs = (a) => pairs(a).map(([m, s]) => [m, Number(s)]);
  const read = {
    0: () => ["string", str()],
    1: () => ["list", times(length(), str)],
    2: () => ["set", times(length(), str)],
    3: () => ["zset", times(length(), () => [str(), oldFloat()])],
    4: () => ["hash", times(length(), () => [str(), str()])],
    5: () => ["zset", times(length(), () => [str(), buf.readDoubleLE(need(8))])],
    10: () => ["list", ziplist(raw())],
    11: () => ["set", intset(raw())],
    12: () => ["zset", zs(ziplist(raw()))],
    13: () => ["hash", pairs(ziplist(raw()))],
    14: () => ["list", times(length(), () => ziplist(raw())).flat()],
    16: () => ["hash", pairs(listpack(raw()))],
    17: () => ["zset", zs(listpack(raw()))],
    18: () => ["list", times(length(), () => (length() === 1 ? [str()] : listpack(raw()))).flat()],
    20: () => ["set", listpack(raw())],
  };
  const out = [];
  let x = null;
  for (;;) {
    const op = byte();
    if (op === 0xff) break;
    if (op === 0xfa) times(2, raw);
    else if (op === 0xfb) times(2, length);
    else if (op === 0xfe) length();
    else if (op === 0xfd) x = buf.readUInt32LE(need(4)) * 1000;
    else if (op === 0xfc) x = Number(buf.readBigUInt64LE(need(8)));
    else if (op === 0xf8) length();
    else if (op === 0xf9) byte();
    else if (op === 0xf5) raw(); // a stored function library: the site has none
    else {
      if (!read[op]) throw new Error(`a kind of value this tool doesn't know (type ${op})`);
      const k = str();
      const [type, v] = read[op]();
      out.push({ k, type, v, x });
      x = null;
    }
  }
  if (version >= 5 && i + 8 <= buf.length) {
    const want = buf.readBigUInt64LE(i);
    if (want !== 0n && want !== crc64(buf.subarray(0, i))) throw new Error("the file is damaged (its checksum doesn't match): download it again");
  }
  return out;
}

// ── writing and comparing ────────────────────────────────────────────────
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
/** requests small enough for the few milliseconds of computing Cloudflare's free plan gives each one */
export function batches(cmds, values = 400) {
  const out = [];
  let size = Infinity;
  for (const c of cmds) {
    if (size + c.length > values) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(c);
    size += c.length;
  }
  return out;
}
/** the commands that recreate a key */
export function commandsFor({ k, type, v, x }, now = Date.now()) {
  const sec = x === null ? null : Math.max(1, Math.round((x - now) / 1000));
  if (type === "string") return [["SET", k, v, ...(sec ? ["EX", sec] : [])]];
  const out = chunk(v, 100).map((c) =>
    type === "hash" ? ["HSET", k, ...c.flat()] : type === "zset" ? ["ZADD", k, ...c.flatMap(([m, s]) => [s, m])] : type === "set" ? ["SADD", k, ...c] : c,
  );
  const made = type === "list" ? out.reverse().map((c) => ["LPUSH", k, ...c.reverse()]) : out;
  return sec ? [...made, ["EXPIRE", k, sec]] : made;
}
const READ = { string: (k) => ["GET", k], list: (k) => ["LRANGE", k, 0, -1], set: (k) => ["SMEMBERS", k], zset: (k) => ["ZRANGE", k, 0, -1, "WITHSCORES"], hash: (k) => ["HGETALL", k] };
const order = (a) => [...a].sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0));
const plain = (type, v) => {
  if (type === "string" || type === "list") return JSON.stringify(v);
  if (type === "set") return JSON.stringify([...v].sort());
  return JSON.stringify(order(type === "zset" ? v.map(([m, s]) => [m, Number(s)]) : v));
};
const answered = (type, r) => (r === null ? null : type === "zset" || type === "hash" ? plain(type, pairs(r)) : plain(type, r));

export function rest(url, token, fetcher = fetch) {
  return async (cmds) => {
    const res = await fetcher(`${url.replace(/\/$/, "")}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmds) });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {}
    if (!Array.isArray(body)) throw new Error(`the database answered ${res.status}: ${body?.error ?? (text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "nothing readable")}`);
    const bad = body.find((r) => r.error);
    if (bad) throw new Error(bad.error);
    return body.map((r) => r.result);
  };
}

export async function copy(entries, to, { resume = false, onlyCheck = false, now = Date.now, log = () => {} } = {}) {
  const live = moving(entries, now());
  if (!onlyCheck) {
    const there = (await to([["SCAN", 0, "MATCH", "*", "COUNT", 1000]]))[0][1].filter((k) => !LEFT_BEHIND.test(k));
    if (there.length && !resume) throw new Error(`the target already holds ${there.length} keys: nothing was copied`);
    const want = new Set(live.map((e) => e.k));
    if (there.some((k) => !want.has(k))) throw new Error("the target holds keys that aren't in the source (is the site already using it?): nothing was copied");
    // an interrupted copy may have left half a key: start each one that isn't whole again
    const again = resume ? new Set((await compare(live, to)).map((d) => d.k)) : null;
    const todo = again ? live.filter((e) => again.has(e.k)) : live;
    const cmds = todo.flatMap((e) => (again && there.includes(e.k) ? [["DEL", e.k]] : []).concat(commandsFor(e, now())));
    let done = 0;
    for (const [i, c] of batches(cmds).entries()) {
      await to(c);
      done += c.length;
      if (i % 50 === 0 || done === cmds.length) log(`${done} of ${cmds.length} written`);
    }
  }
  return { keys: live.length, different: await compare(live, to) };
}
async function compare(entries, to) {
  const out = [];
  for (const part of chunk(entries, 50)) {
    const got = await to(part.map((e) => READ[e.type](e.k)));
    const ttl = await to(part.map((e) => ["PTTL", e.k]));
    part.forEach((e, i) => {
      if (answered(e.type, got[i]) !== plain(e.type, e.v)) out.push({ k: e.k, why: got[i] === null ? "missing" : "different" });
      else if ((e.x === null) !== (ttl[i] === -1)) out.push({ k: e.k, why: "expiry" });
    });
  }
  return out;
}

/** the source over REST, for when it answers again */
export async function readLive(from) {
  const keys = [];
  let cur = "0";
  do {
    const [[next, found]] = await from([["SCAN", cur, "MATCH", "*", "COUNT", 1000]]);
    keys.push(...found);
    cur = String(next);
  } while (cur !== "0");
  const out = [];
  for (const part of chunk([...new Set(keys)], 100)) {
    const types = await from(part.map((k) => ["TYPE", k]));
    const known = part.map((k, i) => ({ k, type: types[i] })).filter((e) => e.type !== "none");
    if (!known.length) continue;
    const got = await from(known.flatMap((e) => [READ[e.type](e.k), ["PTTL", e.k]]));
    known.forEach((e, i) => {
      const r = got[i * 2];
      const ttl = got[i * 2 + 1];
      if (r === null || ttl === -2) return;
      const v = e.type === "zset" ? pairs(r).map(([m, s]) => [m, Number(s)]) : e.type === "hash" ? pairs(r) : r;
      out.push({ ...e, v, x: ttl < 0 ? null : Date.now() + ttl });
    });
  }
  return out;
}

/** counts only: this may be read out loud, so no wallet is named */
export function summary(entries, now = Date.now()) {
  const kinds = {};
  let rows = 0;
  let points = 0;
  let wallets = 0;
  const live = moving(entries, now);
  for (const e of live) {
    kinds[e.type] = (kinds[e.type] ?? 0) + 1;
    rows += e.type === "string" ? 1 : e.v.length + (e.x === null ? 0 : 1);
    if (e.type === "string" && /\{pts\}:bal:/.test(e.k)) {
      wallets++;
      points += Number(e.v);
    }
  }
  return { keys: live.length, kinds, rowsToWrite: rows, wallets, points, leftInTheFile: entries.length - live.length };
}

async function main() {
  const has = (f) => process.argv.includes(f);
  const file = has("--rdb") ? process.argv[process.argv.indexOf("--rdb") + 1] : null;
  const env = (n) => process.env[n] ?? (() => { throw new Error(`${n} isn't set`); })();
  if (!file && !has("--live")) throw new Error("say where from: --rdb <file> or --live");
  const entries = file ? readRdb(fs.readFileSync(file)) : await readLive(rest(env("SIMPDB_KV_REST_API_URL"), env("SIMPDB_KV_REST_API_TOKEN")));
  const s = summary(entries);
  console.log("In the source:", JSON.stringify(s));
  if (s.rowsToWrite > 90_000) console.log("That is more than one day of Cloudflare's free writes (100,000): run it again with --resume after 00:00 UTC.");
  if (has("--dry")) return;
  const r = await copy(entries, rest(env("POINTS_DB_URL"), env("POINTS_DB_TOKEN")), { resume: has("--resume"), onlyCheck: has("--only-check"), log: console.log });
  if (r.different.length) {
    const why = {};
    for (const d of r.different) why[d.why] = (why[d.why] ?? 0) + 1;
    console.log(`NOT the same: ${r.different.length} of ${r.keys} keys`, JSON.stringify(why));
    process.exitCode = 1;
  } else console.log(`Done: all ${r.keys} keys are there and match the source exactly.`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => { console.error("Stopped:", e.message); process.exitCode = 1; });
