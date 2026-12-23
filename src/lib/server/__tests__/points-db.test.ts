import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Redis } from "@upstash/redis";
import "./harness";

/**
 * Our own points database (cloudflare/points-db): the site's real stores, through the real client,
 * against its engine on Node's SQLite; and the tool that moves the data into it.
 */
const { openSql } = await import("./sqlite.mjs");
const { Engine } = await import("../../../../cloudflare/points-db/engine.mjs");
const { UpstashStore, MemoryStore } = await import("../../points/store");
const { UpstashKV } = await import("../store");
const { copy, commandsFor, crc64, moving, readRdb, rest } = await import("../../../../scripts/points-db-copy.mjs");

type Cmd = (string | number)[];
function database(clock: () => number = Date.now) {
  const engine = new Engine(openSql(), clock);
  const b64 = (v: unknown): unknown => (typeof v === "string" ? (v === "OK" ? v : Buffer.from(v).toString("base64")) : Array.isArray(v) ? v.map(b64) : v);
  const answer = async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as Cmd | Cmd[];
    const enc = new Headers(init!.headers).get("upstash-encoding") === "base64" ? b64 : (v: unknown) => v;
    const one = (c: Cmd) => {
      try {
        return { result: enc(engine.run(c)) };
      } catch (e) {
        return { error: (e as Error).message };
      }
    };
    const many = /\/(pipeline|multi-exec)$/.test(String(url));
    const out = many ? (body as Cmd[]).map(one) : one(body as Cmd);
    return new Response(JSON.stringify(out), { status: !many && "error" in (out as object) ? 400 : 200 });
  };
  return { engine, answer };
}
async function through<T>(answer: ReturnType<typeof database>["answer"], fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = answer as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}
const client = () => new Redis({ url: "http://points.test", token: "t" });

test("points move exactly as they do on the reference store: 1,500 random moves, same answers and boards", async () => {
  const { answer } = database();
  await through(answer, async () => {
    const a = new UpstashStore(client());
    const b = new MemoryStore();
    let seed = 11;
    const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
    const kinds = new Set<string>();
    for (let i = 0; i < 1_500; i++) {
      const w = `0x${rnd(4)}`;
      const game = rnd(3) > 0;
      const move = {
        balKey: `bal:${w}`,
        refKey: `ref:${rnd(9) ? i : rnd(i + 1)}`,
        ledgerKey: `led:${w}`,
        delta: (rnd(3) ? 1 : -1) * (1 + rnd(400)),
        entry: JSON.stringify({ i, note: "é ✓" }),
        keep: 20,
        ...(game
          ? { statsKey: "stats", statsField: "house", gameKey: "net", weekKey: "week", weekRoundsKey: "rounds", totalKey: "total", boardMember: w, countRound: rnd(2) === 0, refTtl: 900 }
          : { poolKey: "pool", poolCap: 1_500, lbKey: "lb", lbMember: w, lbBucketKey: "bucket", totalKey: "total", boardMember: w, statsKey: "stats", statsField: "emitted" }),
      };
      const [x, y] = [await a.apply(move), await b.apply(move)];
      assert.deepEqual(x, y, JSON.stringify(move));
      kinds.add(x.status);
    }
    assert.ok(["ok", "duplicate", "insufficient", "pool_exhausted"].every((k) => kinds.has(k)), [...kinds].join());
    for (const z of ["lb", "bucket", "net", "total", "week", "rounds"]) assert.deepEqual(await a.zrevrange(z, 0, -1), await b.zrevrange(z, 0, -1), z);
    assert.deepEqual(await a.hgetall("stats"), await b.hgetall("stats"));
  });
});

test("sign-in codes, locks and bets: single use, conditional writes, expiry", async () => {
  let now = Date.UTC(2026, 11, 23);
  const { answer } = database(() => now);
  await through(answer, async () => {
    const kv = new UpstashKV(client());
    await kv.set("nonce:a", { c: "x" }, 300);
    assert.deepEqual(await kv.take("nonce:a"), { c: "x" });
    assert.equal(await kv.take("nonce:a"), null, "only once");
    await kv.set("nonce:b", { c: "y" }, 300);
    now += 300_000;
    assert.equal(await kv.get("nonce:b"), null, "expired");
    assert.equal(await kv.setnx("lock", "me", 10), true);
    assert.equal(await kv.setnx("lock", "you", 10), false);
    now += 10_000;
    assert.equal(await kv.setnx("lock", "you", 10), true, "free again once it has run out");
    assert.equal(await kv.incr("rl:x", 60), 1);
    assert.equal(await kv.incr("rl:x", 60), 2);
    now += 61_000;
    assert.equal(await kv.incr("rl:x", 60), 1, "a new window");
  });
});

test("the database knows every script the site sends, and refuses any other", () => {
  const names: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) {
        if (f.name !== "__tests__") walk(p);
      } else if (/\.tsx?$/.test(f.name))
        for (const m of readFileSync(p, "utf8").matchAll(/_LUA = `([^\n]*)/g)) {
          assert.match(m[1], /^-- simp:[a-z-]+\r?$/, `${p}: a script's first line names it for cloudflare/points-db`);
          names.push(m[1].trim().slice(8));
        }
    }
  };
  walk("src");
  const known = readFileSync("cloudflare/points-db/engine.mjs", "utf8");
  assert.ok(names.length >= 4);
  for (const n of names) assert.ok(known.includes(`name === "${n}"`), n);
  assert.throws(() => database().engine.run(["EVAL", "return 1", 0]), /unknown script/);
});

test("moving the data: every kind of key arrives, is read back and compared, and nothing is overwritten", async () => {
  const now = Date.now();
  const list = Array.from({ length: 250 }, (_, i) => `entry ${i} ✓`);
  const src = [
    { k: "{pts}:bal:0xa", type: "string", v: "34050", x: null },
    { k: "slot:seed", type: "string", v: "s", x: now + 900_000 },
    { k: "led", type: "list", v: list, x: null },
    { k: "lb", type: "zset", v: Array.from({ length: 230 }, (_, i) => [`0x${i}`, i * 1.5 - 20]), x: now + 5_000_000 },
    { k: "days", type: "set", v: ["b", "a"], x: null },
    { k: "bets", type: "hash", v: [["f", "{\"a\":1}"], ["g", ""]], x: now + 600_000 },
    { k: "rl:1", type: "string", v: "9", x: now + 60_000 },
    { k: "old", type: "string", v: "9", x: now - 1 },
  ];
  const { engine, answer } = database();
  const to = rest("http://points.test", "t", answer as typeof fetch);
  const r = await copy(src, to);
  assert.deepEqual(r, { keys: 6, different: [] });
  assert.deepEqual(engine.run(["LRANGE", "led", 0, -1]), list);
  assert.equal(engine.run(["GET", "rl:1"]), null, "short counters stay behind");
  await assert.rejects(copy(src, to), /already holds 6 keys/);
  // an interrupted copy: half a list and a missing balance are put right, the rest is left alone
  engine.run(["LTRIM", "led", 0, 99]);
  engine.run(["DEL", "{pts}:bal:0xa"]);
  assert.equal((await copy(src, to, { onlyCheck: true })).different.length, 2);
  assert.deepEqual((await copy(src, to, { resume: true })).different, []);
  engine.run(["SET", "someone-new", "1"]);
  await assert.rejects(copy(src, to, { resume: true }), /already using it/);
  assert.equal(commandsFor(src[2]).length, 3);
});

test("moving the data: old finished spin receipts stay in the file; recent and open ones, and all else, move", () => {
  const now = Date.UTC(2026, 11, 22, 9);
  const id = (c: string) => c.repeat(32);
  const ref = (kind: string, c: string, days: number) => ({ k: `{pts}:ref:${kind}:0x${"a".repeat(40)}:slot-${id(c)}`, type: "string", v: JSON.stringify({ amount: -50, ts: now - days * 86_400_000 }), x: now + 9e8 });
  const kept = [
    ref("d", "1", 1),
    ref("d", "2", 9),
    ref("c", "3", 9),
    { k: "slot:run:0xa", type: "string", v: JSON.stringify({ commit: { hash: id("2") + "ffff" } }), x: now + 9e8 },
    { k: `slot:pending:slot-${id("3")}`, type: "string", v: "{}", x: null },
    { ...ref("d", "4", 9), v: "no date" },
    { ...ref("d", "5", 9), k: `{pts}:ref:d:0x${"a".repeat(40)}:live-chog-fight-12` },
    { k: "{pts}:bal:0xa", type: "string", v: "5", x: null },
  ];
  const left = [ref("d", "6", 3), ref("c", "7", 20), { k: `slot:spin:slot-${id("8")}`, type: "string", v: "{}", x: now + 9e8 }, { k: "gone", type: "string", v: "1", x: now }];
  assert.deepEqual(moving([...kept, ...left], now), kept);
});

test("reading an export: a damaged or cut file is refused, never half read", () => {
  const body = Buffer.concat([Buffer.from("REDIS0009"), Buffer.from([0xfe, 0, 0, 3]), Buffer.from("key"), Buffer.from([0xc1, 0xe8, 0x03, 0xff])]);
  const sum = Buffer.alloc(8);
  sum.writeBigUInt64LE(crc64(body));
  const good = Buffer.concat([body, sum]);
  assert.equal(crc64(Buffer.from("123456789")), 0xe9c6d914c4b8d9can, "the check value Redis documents");
  assert.deepEqual(readRdb(good), [{ k: "key", type: "string", v: "1000", x: null }]);
  const bad = Buffer.from(good);
  bad[17] ^= 1;
  assert.throws(() => readRdb(bad), /checksum/);
  assert.throws(() => readRdb(good.subarray(0, 16)), /cut short/);
  assert.throws(() => readRdb(Buffer.from("<html>not it")), /isn't a Redis export/);
});
