#!/usr/bin/env node
/**
 * SIMP Points: real-store test harness.
 *
 *   node scripts/points-upstash-test.mjs            run every scenario against a real Upstash
 *                                                   database (UPSTASH_REDIS_REST_URL / _TOKEN
 *                                                   must be in the environment)
 *   node scripts/points-upstash-test.mjs --memory   the same scenarios against the in-memory twin
 *   node scripts/points-upstash-test.mjs --gate     production gate: the API answers a JSON 503
 *                                                   when storage / SESSION_SECRET are missing
 *
 * It loads the real TypeScript modules (src/lib/points/*, so the real Lua in
 * store.ts) through jiti, which is already in node_modules (via tailwind and
 * eslint). Only the chain reads (owners, Monad card, tx counts, historical
 * ownerOf), the Telegram link lookup and X's oEmbed are faked (a map of
 * replies, plus a "down" switch), and the clock
 * is pinned to fixed season times so results don't depend on today's date.
 * The Monad card is switched on (a fake contract address) so the 9% card
 * sub-pool is exercised; snapshot times come from a fixed test secret.
 *
 * Safety:
 *   - credentials are read from the environment only, never written, never
 *     printed (error text is scrubbed of them);
 *   - the site's other databases (POINTS_DB_*, SIMPDB_KV_*) are forgotten before
 *     anything is loaded: the site would take one of them before Upstash's;
 *   - every key lives under a fresh `test:<random>:` prefix (POINTS_KEY_PREFIX)
 *     and is deleted at the end, pass or fail.
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const args = new Set(process.argv.slice(2));
const MODE = args.has("--gate") ? "gate" : args.has("--memory") ? "memory" : "upstash";

// this process only: nothing but the Upstash database named above is ever asked
for (const k of Object.keys(process.env)) if (/^(POINTS_DB_|SIMPDB_KV_|KV_REST_API_|KV_URL$|REDIS_URL$)/.test(k)) delete process.env[k];

const URL_ENV = process.env.UPSTASH_REDIS_REST_URL ?? "";
const TOKEN_ENV = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";

/** strip the credentials out of anything we print */
function redact(v) {
  let s = typeof v === "string" ? v : v instanceof Error ? (v.stack ?? v.message) : String(v);
  for (const secret of [URL_ENV, TOKEN_ENV]) if (secret) s = s.split(secret).join("[redacted]");
  return s;
}

if (MODE === "upstash" && (!URL_ENV || !TOKEN_ENV)) {
  console.log(
    [
      "points-upstash-test: no Upstash credentials in the environment.",
      "",
      "  set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to run against a real database, e.g.",
      "    UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... node scripts/points-upstash-test.mjs",
      "  (or `vercel env pull` into your shell first; nothing is written or printed by this script)",
      "",
      "  without a database:",
      "    node scripts/points-upstash-test.mjs --memory   same scenarios on the in-memory twin",
      "    node scripts/points-upstash-test.mjs --gate     check the API's 503 'warming up' gate",
    ].join("\n"),
  );
  process.exit(2);
}

const require = createRequire(path.join(ROOT, "package.json"));
let createJiti;
try {
  ({ createJiti } = require("jiti"));
} catch {
  console.error("points-upstash-test: needs `jiti` (normally installed with tailwind / eslint). run npm install.");
  process.exit(2);
}

// ─────────────────────────── env + clock ───────────────────────────

const PREFIX = `test:${randomBytes(6).toString("hex")}:`;
process.env.POINTS_KEY_PREFIX = PREFIX;

// card sub-pool on (fake contract), deterministic snapshot schedule
process.env.NEXT_PUBLIC_MONAD_CARD_ADDRESS = "0x00000000000000000000000000000000000c4d01";
process.env.POINTS_SNAPSHOT_SECRET = "harness-snapshot-secret-0123456789";

if (MODE === "memory") {
  // this process only — the twin is chosen when the Upstash vars are absent
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.NODE_ENV = "test";
}

const realNow = Date.now.bind(Date);
let shift = 0;
Date.now = () => realNow() + shift;
const setNow = (ms) => {
  shift = ms - realNow();
};
const DAY = 86_400_000;

// ─────────────────────────── fakes ───────────────────────────

/** tokenId → owner, read by the fake chain module */
const chainOwners = new Map();
/** tokenId → owner at any historical block (the welcome bonus's 69-minute check) */
const pastOwners = new Map();
/** lowercase address → Monad tx count / Monad card balance */
const txCounts = new Map();
const cards = new Map();
/** lowercase addresses with a Telegram link (typed / "declared") */
const tgLinks = new Set();
/** lowercase addresses with a bot-verified Telegram link, and whether the bot is configured */
const tgBot = new Set();
let tgBotLive = false;
const tgName = (a) => `tg${String(a).toLowerCase().slice(2, 10)}`;
/** typed handles by address (default "harness") */
const tgHandles = new Map();
const chainCalls = { tx: 0, historical: 0 };
const flaky = { tx: false, historical: false };
const SUPPLY = 40;
const HEAD = 1_000_000n;
const MS_PER_BLOCK = 300;
const fakeChain = {
  erc721Abi: [],
  publicClient: {
    async readContract({ functionName, args }) {
      if (functionName === "totalSupply") return BigInt(SUPPLY);
      if (functionName === "balanceOf") return BigInt(cards.get(String(args[0]).toLowerCase()) ?? 0);
      throw new Error(`fake chain: ${functionName} not faked`);
    },
    async multicall({ contracts, blockNumber }) {
      if (blockNumber !== undefined) {
        chainCalls.historical++;
        if (flaky.historical) throw new Error("fake chain: historical state unavailable");
      }
      const book = blockNumber !== undefined ? pastOwners : chainOwners;
      return contracts.map((c) => {
        const o = book.get(Number(c.args[0]));
        return o ? { status: "success", result: o } : { status: "failure", error: new Error("no token") };
      });
    },
    async getTransactionCount({ address }) {
      chainCalls.tx++;
      if (flaky.tx) throw new Error("fake chain: rpc down");
      return txCounts.get(address.toLowerCase()) ?? 0;
    },
    async getBlock(opts = {}) {
      const number = opts.blockNumber ?? HEAD;
      const ms = Date.now() - Number(HEAD - number) * MS_PER_BLOCK;
      return { number, timestamp: BigInt(Math.floor(ms / 1000)) };
    },
  },
  async nftBalance(owner) {
    let n = 0;
    for (const o of chainOwners.values()) if (o === owner.toLowerCase()) n++;
    return n;
  },
};

/** status url → oEmbed reply; anything else answers 404 (deleted / protected) */
const oembed = new Map();
/** true: X's oEmbed answers 503 (down / rate-limited) */
let oembedDown = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (u.hostname === "publish.x.com") {
    if (oembedDown) return new Response("over capacity", { status: 503 });
    const hit = oembed.get(u.searchParams.get("url"));
    return hit
      ? new Response(JSON.stringify(hit), { status: 200, headers: { "content-type": "application/json" } })
      : new Response("not found", { status: 404 });
  }
  return realFetch(input, init);
};

const jiti = createJiti(path.join(ROOT, "scripts", "points-upstash-test.mjs"), {
  fsCache: false,
  alias: { "@": SRC },
  virtualModules: {
    "server-only": {},
    ...(MODE === "gate"
      ? {}
      : {
          "@/lib/server/chain": fakeChain,
          // the link store's read helper; keeps tg:* keys out of the real database
          "@/lib/server/telegram": {
            async telegramLink(a) {
              const k = String(a).toLowerCase();
              if (tgBot.has(k)) return { handle: tgName(k), method: "bot" };
              return tgLinks.has(k) ? { handle: tgHandles.get(k) ?? "harness", method: "declared" } : null;
            },
            async removeTelegram(a) {
              const k = String(a).toLowerCase();
              tgLinks.delete(k);
              tgBot.delete(k);
            },
            async declareHandle(a, h) {
              const k = String(a).toLowerCase();
              tgLinks.add(k);
              tgHandles.set(k, h);
              return { ok: true, link: { handle: h, method: "declared", at: Date.now() } };
            },
            botConfigured() {
              return tgBotLive;
            },
          },
        }),
  },
});
const load = (rel) => jiti.import(path.join(SRC, rel));

// ─────────────────────────── tiny runner ───────────────────────────

const results = [];
async function scenario(name, fn) {
  const t0 = realNow();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  pass  ${name}  (${realNow() - t0}ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}\n        ${redact(e).split("\n").slice(0, 6).join("\n        ")}`);
  }
}

/** awaits a promise that must reject with the given status / code */
async function rejects(p, want) {
  try {
    await p;
  } catch (e) {
    if (want.code !== undefined) assert.equal(e.code, want.code, `expected code ${want.code}, got ${e.code} (${e.message})`);
    if (want.status !== undefined) assert.equal(e.status, want.status, `expected status ${want.status}, got ${e.status}`);
    return e;
  }
  throw new assert.AssertionError({ message: `expected a rejection ${JSON.stringify(want)}` });
}

const addr = () => `0x${randomBytes(20).toString("hex")}`;

// ─────────────────────────── gate mode ───────────────────────────

async function runGate() {
  process.env.NODE_ENV = "production";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.SESSION_SECRET;
  console.log("production gate (NODE_ENV=production, no Upstash, no SESSION_SECRET)\n");
  const call = async (route, method = "GET") => {
    const m = await load(`app/api/${route}/route.ts`);
    const res = await m[method](new Request(`http://localhost/api/${route}`, { method }));
    return { status: res.status, body: await res.json() };
  };
  const expect503 = (code) => (r) => {
    assert.equal(r.status, 503);
    assert.equal(r.body.code, code);
  };
  for (const [route, method, code] of [
    ["points/season", "GET", "storage-unconfigured"],
    ["points/leaderboard", "GET", "storage-unconfigured"],
    ["points/me", "GET", "session-unconfigured"],
    ["points/ledger", "GET", "session-unconfigured"],
    ["points/checkin", "POST", "session-unconfigured"],
    ["points/submit", "POST", "session-unconfigured"],
    ["admin/points/queue", "GET", "session-unconfigured"],
  ]) {
    await scenario(`${method} /api/${route} → 503 ${code}`, async () => expect503(code)(await call(route, method)));
  }
  await scenario("shared kv() throws code storage-unconfigured", async () => {
    const { kv } = await load("lib/server/store.ts");
    const e = await rejects((async () => kv())(), { code: "storage-unconfigured" });
    assert.equal(e.name, "StorageUnconfiguredError");
  });
}

// ─────────────────────────── store scenarios ───────────────────────────

async function runStore() {
  const config = await load("lib/points/config.ts");
  const { store, isStorageUnconfigured } = await load("lib/points/store.ts");
  const { K } = await load("lib/points/keys.ts");
  const L = await load("lib/points/ledger.ts");
  const chain = await load("lib/points/chain.ts");
  const checkin = await load("lib/points/checkin.ts");
  const subs = await load("lib/points/submissions.ts");
  const xh = await load("lib/points/xhandle.ts");
  const x = await load("lib/points/x.ts");
  const season = await load("lib/points/season.ts");
  const holding = await load("lib/points/holding.ts");
  const snaps = await load("lib/points/snapshots.ts");
  const elig = await load("lib/points/eligibility.ts");
  const welcome = await load("lib/points/welcome.ts");
  const pace = await load("lib/points/pace.ts");
  const activity = await load("lib/points/activity.ts");
  const settlement = await load("lib/points/settlement.ts");
  const merkle = await load("lib/points/merkle.ts");

  const s = store();
  assert.equal(s.persistent, MODE === "upstash", "picked the wrong store");
  assert.ok(K.bal("0xabc").startsWith(PREFIX), "keys are not under the test prefix");
  assert.equal(isStorageUnconfigured({ code: "storage-unconfigured" }), true);
  console.log(`${MODE === "upstash" ? "Upstash" : "in-memory twin"} · key prefix ${PREFIX}\n`);

  const S1 = config.SEASON1_START_MS;
  const s1Day2 = S1 + 2 * DAY + 12 * 3600_000; // noon on day 3 of season 1
  setNow(s1Day2);

  /** point the fake chain at a new owner map and refresh the 60s owner cache */
  const own = async (map) => {
    chainOwners.clear();
    for (const [id, o] of Object.entries(map)) chainOwners.set(Number(id), o.toLowerCase());
    await chain.ownerMap({ fresh: true });
  };
  // the low 22 bits (worker + sequence) keep ids made in the same millisecond apart
  let seq = 0;
  const snowflake = (ts) => (((BigInt(ts) - 1288834974657n) << 22n) + BigInt(++seq & 0x3fffff)).toString();
  const tx = (a, n) => txCounts.set(a.toLowerCase(), n);
  const tag = () => randomBytes(4).toString("hex");
  /** give a wallet a verified X handle and return it */
  const verified = async (a, prefix = "h") => {
    const h = `${prefix}${tag()}`;
    await s.set(K.xHandle(a), { handle: h, verified: true, code: "simp-000000", at: Date.now() });
    await s.set(K.xOwner(h), a);
    return h;
  };
  /** a fresh post url from `h`, with what oEmbed will say about it */
  const postFrom = (h, text, agoMs = 60_000) => {
    const url = `https://x.com/${h}/status/${snowflake(Date.now() - agoMs)}`;
    oembed.set(url, { author_url: `https://twitter.com/${h}`, html: `<p>${text}</p>` });
    return url;
  };
  /** a post whose link names `pathHandle` but which X says `author` wrote */
  const postAs = (pathHandle, author, text, agoMs = 60_000) => {
    const url = `https://x.com/${pathHandle}/status/${snowflake(Date.now() - agoMs)}`;
    oembed.set(url, { author_url: `https://x.com/${author}`, html: `<p>${text}</p>` });
    return url;
  };
  const M = 1_000_000;

  await scenario("season maths: 1B, 69/21/10, S1 = 500M, halving; 10/90 rule; community 9/1", async () => {
    assert.equal(config.POINTS_CONFIG.supply, 1000 * M);
    assert.deepEqual(
      config.POOLS.map((p) => config.poolBudget(p, 1)),
      [345 * M, 105 * M, 50 * M],
    );
    assert.equal(config.seasonBudget(1), 500 * M);
    assert.deepEqual(
      config.POOLS.map((p) => config.poolBudget(p, 2)),
      [172.5 * M, 52.5 * M, 25 * M],
    );
    assert.equal(config.seasonBudget(2), 250 * M);
    assert.equal(config.seasonBudget(3), 125 * M);
    let total = 0;
    for (let n = 1; n <= 80; n++) total += config.seasonBudget(n);
    assert.ok(total <= 1000 * M && total > 999 * M, `geometric sum ${total}`);
    assert.equal(config.seasonAt(S1 - 1), 0);
    assert.equal(config.seasonAt(S1), 1);
    assert.equal(config.seasonAt(S1 + 42 * DAY - 1), 1);
    assert.equal(config.seasonAt(S1 + 42 * DAY), 2);
    assert.equal(config.checkinReward(1, 1), 1000);
    assert.equal(config.checkinReward(1, 2), 1100);
    assert.equal(config.checkinReward(1, 11), 2000);
    assert.equal(config.checkinReward(1, 40), 2000);
    assert.equal(config.checkinReward(2, 1), 500);
    // buckets: active, holding, card (9%), amu (1%)
    assert.deepEqual(config.BUCKETS, ["active", "holding", "card", "amu"]);
    assert.deepEqual(
      config.BUCKETS.map((b) => config.bucketBudget(b, 1)),
      [345 * M, 105 * M, 45 * M, 5 * M],
    );
    assert.deepEqual(
      config.BUCKETS.map((b) => config.instantCap(b, 1)),
      [34.5 * M, 0, 4.5 * M, 0.5 * M],
      "10% instant, holding none",
    );
    assert.deepEqual(
      config.BUCKETS.map((b) => config.endPot(b, 1)),
      [310.5 * M, 105 * M, 40.5 * M, 4.5 * M],
      "90% at season end, holding 100%",
    );
    assert.equal(config.endPot("holding", 1, 7000), 105 * M - 7000, "legacy daily holding payouts come off the drop");
    const w = config.finalWindow(1);
    assert.equal(w.end, S1 + 42 * DAY);
    assert.equal(w.end - w.start, 48 * 3600_000);
    assert.equal(config.MONAD_CARD_ENABLED, true, "harness runs with the card sub-pool on");
  });

  await scenario("credit / debit: atomic, insufficient refused, inputs validated", async () => {
    const a = addr();
    assert.equal((await L.credit(a, 1000, "game:test:win", "c1")).balance, 1000);
    assert.equal((await L.debit(a, 400, "game:test:bet", "d1")).balance, 600);
    const e = await rejects(L.debit(a, 601, "game:test:bet", "d2"), { code: "insufficient_balance" });
    assert.equal(e.balance, 600);
    assert.equal(await L.getBalance(a), 600);
    await rejects(L.credit(a, 0, "x", "r0"), { code: "invalid_amount" });
    await rejects(L.credit(a, 1.5, "x", "r1"), { code: "invalid_amount" });
    await rejects(L.debit(a, -3, "x", "r2"), { code: "invalid_amount" });
    await rejects(L.credit("0xnope", 1, "x", "r3"), { code: "invalid_address" });
    await rejects(L.credit(a, 1, "x", ""), { code: "invalid_ref" });
    const rows = await L.ledger(a);
    assert.deepEqual(
      rows.map((r) => r.amount),
      [-400, 1000],
      "ledger is newest-first and a refused debit leaves no row",
    );
    assert.equal(await L.getBalance(a.toUpperCase().replace("0X", "0x")), 600, "addresses are case-insensitive");
  });

  await scenario("idempotent refIds: replays are no-ops, credit/debit namespaces apart", async () => {
    const a = addr();
    const first = await L.credit(a, 250, "game:test:win", "spin-1");
    const again = await L.credit(a, 250, "game:test:win", "spin-1");
    assert.equal(again.duplicate, true);
    assert.equal(again.balance, 250);
    assert.equal(again.entry.ts, first.entry.ts);
    const bet = await L.debit(a, 100, "game:test:bet", "spin-1");
    assert.equal(bet.duplicate, false);
    assert.equal((await L.debit(a, 100, "game:test:bet", "spin-1")).duplicate, true);
    assert.equal(await L.getBalance(a), 150);
    assert.equal((await L.ledger(a)).length, 2);
    const grant = await L.emit("active", a, 77, "admin:grant", "admin:once");
    assert.equal((await L.emit("active", a, 77, "admin:grant", "admin:once")).duplicate, true);
    assert.equal(grant.balance, 227);
    assert.equal(grant.entry.bucket, "active");
    assert.equal(await L.getBalance(a), 227);
    assert.equal(await s.zscore(K.lbBucket(1, "active"), a), 77, "instant emissions count on the bucket board");
  });

  await scenario("store wrappers: get JSON, set nx, incrby, sets, zsets, hashes", async () => {
    const k = (x) => `${PREFIX}{pts}:wrap:${x}`;
    assert.equal(await s.set(k("obj"), { a: 1, b: "two" }), true);
    assert.deepEqual(await s.get(k("obj")), { a: 1, b: "two" });
    assert.equal(await s.set(k("obj"), { a: 2 }, { nx: true }), false);
    assert.equal(await s.set(k("addr"), "0xabc"), true);
    assert.equal(await s.get(k("addr")), "0xabc");
    assert.equal(await s.get(k("missing")), null);
    assert.equal(await s.incrby(k("n"), 1, 60), 1);
    assert.equal(await s.incrby(k("n"), 4), 5);
    assert.equal(await s.num(k("n")), 5);
    assert.deepEqual(await s.saddEach(k("set"), ["1", "2", "1"], 60), [true, true, false]);
    await s.sremEach(k("set"), ["1"]);
    assert.deepEqual(await s.saddEach(k("set"), ["1", "2"]), [true, false]);
    assert.deepEqual((await s.smembers(k("set"))).sort(), ["1", "2"]);
    assert.equal(await s.sismember(k("set"), "2"), true);
    assert.equal(await s.sismember(k("set"), "9"), false);
    await s.zadd(k("z"), 5, "b");
    await s.zadd(k("z"), 9, "a");
    await s.zadd(k("z"), 1, "c");
    assert.deepEqual(await s.zrevrange(k("z"), 0, -1), [
      { member: "a", score: 9 },
      { member: "b", score: 5 },
      { member: "c", score: 1 },
    ]);
    assert.deepEqual(await s.zrange(k("z"), 0, 1), ["c", "b"]);
    assert.equal(await s.zrevrank(k("z"), "c"), 2);
    assert.equal(await s.zscore(k("z"), "b"), 5);
    assert.equal(await s.zcard(k("z")), 3);
    await s.zrem(k("z"), "b");
    assert.equal(await s.zcard(k("z")), 2);
    assert.equal(await s.zincrby(k("zi"), 2, "m"), 2);
    assert.equal(await s.zincrby(k("zi"), 3, "m"), 5);
    await s.lpush(k("l"), { i: 1 }, 2);
    await s.lpush(k("l"), { i: 2 }, 2);
    await s.lpush(k("l"), { i: 3 }, 2);
    assert.deepEqual(await s.lrange(k("l"), 0, -1), [{ i: 3 }, { i: 2 }]);
    const stats = await s.hgetall(K.stats(1));
    assert.ok(typeof stats.house_out === "number" && stats.house_out > 0, "stats hash holds numbers");
    assert.ok(typeof stats.house_in === "number" && stats.house_in < 0);
  });

  await scenario("concurrent debits: 10 racing bets of 100 on 300 → exactly 3 win", async () => {
    const a = addr();
    await L.credit(a, 300, "game:test:win", "seed");
    const out = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => L.debit(a, 100, "game:test:bet", `race-${i}`)),
    );
    const won = out.filter((o) => o.status === "fulfilled").length;
    const refused = out.filter((o) => o.status === "rejected" && o.reason.code === "insufficient_balance").length;
    assert.equal(won, 3);
    assert.equal(refused, 7);
    assert.equal(await L.getBalance(a), 0);
    const dup = await Promise.all(Array.from({ length: 5 }, () => L.credit(a, 40, "game:test:win", "same-ref")));
    assert.equal(dup.filter((r) => !r.duplicate).length, 1, "one of 5 racing identical refIds applies");
    assert.equal(await L.getBalance(a), 40);
  });

  // shared cast for the check-in / submission scenarios (D: no NFT, no card, 0 txs)
  const A = addr(), B = addr(), C = addr(), D = addr();

  await scenario("check-in: once per wallet per UTC day, each tokenId powers one per day", async () => {
    await own({ 1: A, 2: A, 3: C });
    const r = await checkin.checkin(A);
    assert.equal(r.amount ?? r.entry.amount, 1000);
    assert.equal(r.streak, 1);
    assert.equal(r.entry.bucket, "active");
    await rejects(checkin.checkin(A), { status: 409, code: "already" });
    const st = await checkin.checkinStatus(A);
    assert.deepEqual(st, { checkedInToday: true, streak: 1, nextReward: 1100 });
    // token 1 moves to B — it already powered A's check-in today
    await own({ 1: B, 2: A, 3: C });
    await rejects(checkin.checkin(B), { status: 409, code: "tokens_used" });
    // C gets token 2 (used) next to 3 (fresh): fine
    await own({ 1: B, 2: C, 3: C });
    assert.equal((await checkin.checkin(C)).streak, 1);
    await rejects(checkin.checkin(D), { status: 403, code: "not_eligible" });
    assert.equal((await checkin.checkinStatus(B)).checkedInToday, false);
  });

  await scenario("check-in streaks: next day +10%, a missed day resets", async () => {
    await own({ 1: B, 2: A, 3: C });
    setNow(s1Day2 + DAY);
    await own({ 1: B, 2: A, 3: C });
    const a2 = await checkin.checkin(A);
    assert.equal(a2.streak, 2);
    assert.equal(a2.entry.amount, 1100);
    assert.equal((await checkin.checkin(B)).streak, 1, "token 1 is free again on a new day");
    setNow(s1Day2 + 3 * DAY); // skipped a day
    await own({ 1: B, 2: A, 3: C });
    const a3 = await checkin.checkin(A);
    assert.equal(a3.streak, 1);
    assert.equal(a3.entry.amount, 1000);
    const pool = await s.num(K.pool(1, "active"));
    assert.ok(pool >= 1000 + 1000 + 1100 + 1000 + 1000, "check-ins come out of the active pool");
  });

  await scenario("eligibility: no NFT/card/50 txs → 403 not_eligible; community wallets earn in their sub-pool", async () => {
    await own({ 1: B, 2: A, 3: C });
    const U = addr(), Cd = addr(), N = addr(), R = addr();
    tx(U, 60);
    tx(N, 49);
    cards.set(Cd, 1);
    await rejects(checkin.checkin(N), { status: 403, code: "not_eligible" });
    await rejects(subs.submit(N, { kind: "simp_post", url: "https://x.com/a/status/1" }), { status: 403, code: "not_eligible" });
    await rejects(subs.submit(D, { kind: "season_post", url: "https://x.com/a/status/1" }), { status: 403, code: "not_eligible" });
    assert.equal((await elig.walletProfile(N)).category, "none");
    assert.equal((await elig.walletProfile(U)).category, "active_monad");
    assert.equal((await elig.walletProfile(Cd)).category, "card");
    assert.equal((await elig.walletProfile(A)).category, "holder");

    const amu0 = await s.num(K.pool(1, "amu"));
    const ru = await checkin.checkin(U);
    assert.equal(ru.entry.bucket, "amu");
    assert.equal(ru.entry.pool, "monad", "the community pool keeps its stable id");
    // auto-paced: the 1% sub-pool's small allowance pays a slice now, the weight counts for the day close
    assert.equal(ru.entry.meta.units, config.checkinReward(1, 1));
    assert.ok(ru.entry.amount >= 1 && ru.entry.amount <= ru.entry.meta.units);
    assert.equal((await s.num(K.pool(1, "amu"))) - amu0, ru.entry.amount, "paid from the 1% sub-pool");
    assert.equal(await s.zscore(K.lbBucket(1, "amu"), U), ru.entry.amount);
    const rc = await checkin.checkin(Cd);
    assert.equal(rc.entry.bucket, "card", "card holders from the 9% sub-pool");

    // active Monad users post about simp: simp posts yes, alpha / cult x posts no
    const hu = await verified(U, "u");
    const sp = await subs.submit(U, { kind: "simp_post", url: postFrom(hu, "simping on monad all day") });
    assert.equal(sp.status, "approved");
    assert.equal(sp.bucket, "amu");
    assert.ok(sp.reward >= 1 && sp.reward <= 2500, "paced, never above the table");
    await rejects(subs.submit(U, { kind: "alpha", title: "some alpha", proof: ["https://example.com/a"] }), {
      status: 403,
      code: "not_holder",
    });
    await rejects(subs.submit(U, { kind: "x_post", url: postFrom(hu, "simp cult") }), { status: 403, code: "not_holder" });
    // card holders can bring alpha too (the "tasks" bonus), paid from the card sub-pool
    const ca = await subs.submit(Cd, { kind: "alpha", title: "card alpha", proof: ["https://example.com/c"] });
    assert.equal(ca.bucket, "card");
    // a holder without a card has no community path
    await rejects(subs.submit(A, { kind: "simp_post", url: "https://x.com/a/status/1" }), { status: 403, code: "not_community" });

    // tx counts: ≥50 is cached for good; an RPC failure is a 503, never "not eligible"
    const calls = chainCalls.tx;
    tx(U, 0);
    assert.equal((await elig.walletProfile(U)).category, "active_monad");
    assert.equal(chainCalls.tx, calls, "cached");
    flaky.tx = true;
    await rejects(checkin.checkin(R), { status: 503, code: "chain_unavailable" });
    flaky.tx = false;
  });

  await scenario("telegram 3x: every activity payout triples, base + multiplier on the entry", async () => {
    const T = addr();
    await own({ 1: B, 2: A, 3: C, 4: T });
    tgLinks.add(T);
    const r = await checkin.checkin(T);
    assert.equal(r.multiplier, 3);
    assert.equal(r.entry.amount, 3 * config.checkinReward(1, 1));
    assert.deepEqual([r.entry.meta.base, r.entry.meta.multiplier], [1000, 3]);
    const h = await verified(T, "g");
    const xp = await subs.submit(T, { kind: "x_post", url: postFrom(h, "simp cult forever") });
    assert.equal(xp.status, "approved");
    assert.equal(xp.reward, 15_000);
    const al = await subs.submit(T, { kind: "alpha", title: "tg alpha", proof: ["https://example.com/t"] });
    const ok = await subs.approve(al.id, { by: addr(), amount: 30_000 });
    const alEntry = (await L.ledger(T))[0];
    assert.deepEqual([alEntry.meta.base, alEntry.meta.units], [30_000, 90_000], "admin picks the base, the bonus triples its weight");
    // the instant slice stops at the wallet's 5% daily cap; the weight still counts at day close
    const cap = pace.walletCap((await pace.paceDay("active")).allowance);
    assert.equal(ok.reward, Math.max(1, Math.min(90_000, cap - 3000 - 15_000)));
    assert.equal(await L.getBalance(T), 3000 + 15_000 + ok.reward);
    // admin grants are not activities
    const g = await L.emit("active", T, 500, "admin:grant", "admin:tg");
    assert.equal(g.entry.amount, 500);
  });

  const A2 = addr(), B2 = addr();
  let alphaIds = [];

  await scenario("submission caps: 3 alpha per wallet per day, and per NFT across wallets", async () => {
    await own({ 1: B, 2: A, 3: C, 5: A2 });
    const proof = ["https://example.com/thread"];
    await rejects(subs.submit(A2, { kind: "alpha", title: "no", proof }), { status: 400 });
    for (let i = 0; i < 3; i++) {
      const sub = await subs.submit(A2, { kind: "alpha", title: `alpha drop ${i}`, note: "gm", proof });
      assert.equal(sub.status, "pending");
      alphaIds.push(sub.id);
    }
    await rejects(subs.submit(A2, { kind: "alpha", title: "alpha drop 4", proof }), { status: 429, code: "cap" });
    assert.equal((await subs.capsLeft(A2)).alpha, 0);
    // the NFT walks to B2: its 3 slots are spent today, whoever holds it
    await own({ 1: B, 2: A, 3: C, 5: B2 });
    await rejects(subs.submit(B2, { kind: "alpha", title: "alpha drop 5", proof }), { status: 429, code: "tokens_used" });
    assert.equal((await subs.capsLeft(B2)).alpha, 3, "a refused slot hands the wallet counter back");
    await rejects(subs.submit(D, { kind: "alpha", title: "not a holder", proof }), { status: 403, code: "not_eligible" });
  });

  const A3 = addr(), A4 = addr(), B3 = addr();
  const h3 = `t${randomBytes(4).toString("hex")}`;
  const h4 = `v${randomBytes(4).toString("hex")}`;

  await scenario("simp matcher: simp / simps / simping / $simp / #simp / @monadsimpcult yes; simple / simply / simplify no", async () => {
    const yes = [
      "simp", "Simps everywhere", "SIMPING hard", "she simped", "simpcult forever", "the simpmachine", "$SIMP", "#simp", "#SimpCult",
      "gm @monadsimpcult", "follow @MonadSimpCult", "simp.", "(simp)", "simp-4f2a9c", "simp\nline two", "𝐬𝐢𝐦𝐩 in bold", "ｓｉｍｐ wide",
    ];
    const no = ["simple", "simply the best", "simplify it", "simpleton", "a gimp", "oversimp", "asimp", "simpl", "no keyword here", ""];
    for (const t of yes) assert.equal(x.hasSimp(t), true, `should count: ${JSON.stringify(t)}`);
    for (const t of no) assert.equal(x.hasSimp(t), false, `should not count: ${JSON.stringify(t)}`);
    // oEmbed html: only the post's own <p>; entities decoded, link text kept, hrefs and the byline ignored
    const html = (p, by = "Simp Lord (@someone)") =>
      `<blockquote class="twitter-tweet"><p lang="en" dir="ltr">${p}</p>&mdash; ${by} <a href="https://x.com/someone/status/1">Nov 28, 2026</a></blockquote>`;
    assert.equal(x.oembedText(html("gm &amp; gn&#39;s &#x24;SIMP&nbsp;ok<br>two")), "gm & gn's $SIMP ok\ntwo");
    assert.equal(x.hasSimp(x.oembedText(html("gm nads"))), false, "the byline's display name doesn't count");
    assert.equal(x.hasSimp(x.oembedText(html('gm <a href="https://x.com/monadsimpcult">link</a>'))), false, "an href doesn't count");
    assert.equal(x.hasSimp(x.oembedText(html('gm <a href="https://twitter.com/hashtag/SimpCult?src=hash">#SimpCult</a>'))), true);
    assert.equal(x.hasKeyword("simp szn: next season loading", ["season"]), true);
    assert.equal(x.hasKeyword("seasonal simp", ["season"]), false);
  });

  await scenario("x profile: claim → code → post it → verified via oEmbed (author + code); the code post is burnt", async () => {
    await own({ 1: B, 2: A, 3: C, 5: B2, 6: A3, 7: B3, 8: A4 });
    const claim = await xh.claimHandle(A3, `@${h3}`);
    assert.equal(claim.verified, false);
    assert.match(claim.code, /^simp-[0-9a-f]{6}$/);
    assert.equal(await xh.verifiedHandle(A3), null);
    // verification post by someone else → not_your_handle
    await rejects(xh.verifyHandle(A3, postAs(h3, "someone_else", `my code ${claim.code}`)), { status: 400, code: "not_your_handle" });
    // right author, no code → code_missing
    await rejects(xh.verifyHandle(A3, postFrom(h3, "gm simp")), { status: 400, code: "code_missing" });
    // X down → cant_read (retryable), nothing changes
    const good = postFrom(h3, `verifying my simp profile ${claim.code}`);
    oembedDown = true;
    await rejects(xh.verifyHandle(A3, good), { status: 503, code: "cant_read" });
    oembedDown = false;
    assert.equal((await xh.getHandle(A3)).verified, false);
    assert.equal(await s.get(K.xOwner(h3)), null);
    // the real thing
    const v = await xh.verifyHandle(A3, good);
    assert.equal(v.verified, true);
    assert.equal(await s.get(K.xOwner(h3)), A3.toLowerCase());
    assert.equal((await xh.verifiedHandle(A3)).handle, h3);
    // the code post says "simp-…": it can't be cashed in as a post
    await rejects(subs.submit(A3, { kind: "x_post", url: good }), { status: 409, code: "already_used" });
    // a wallet out of the season can't reserve a handle
    const Z = addr();
    await xh.claimHandle(Z, `z${tag()}`);
    await rejects(xh.verifyHandle(Z, "https://x.com/z/status/1"), { status: 403, code: "not_eligible" });
  });

  await scenario("x profile: a verified handle is exclusive; release frees it after a 7-day cooldown", async () => {
    const t0 = Date.now();
    // B3 can't claim A3's verified handle
    await rejects(xh.claimHandle(B3, h3), { status: 409, code: "handle_taken" });
    // A3 releases: the handle is free, but cooling for other wallets
    await xh.releaseHandle(A3);
    assert.equal(await xh.getHandle(A3), null);
    assert.equal(await s.get(K.xOwner(h3)), null);
    await rejects(subs.submit(A3, { kind: "x_post", url: postFrom(h3, "simp cult") }), { status: 403, code: "profile_required" });
    await rejects(xh.claimHandle(B3, h3), { status: 409, code: "handle_cooling" });
    // the same wallet can take it straight back
    const again = await xh.claimHandle(A3, h3);
    assert.equal((await xh.verifyHandle(A3, postFrom(h3, `back ${again.code}`))).verified, true);
    await xh.releaseHandle(A3);
    await rejects(xh.releaseHandle(A3), { status: 400, code: "no_handle" });
    // 8 days later another wallet can verify it
    setNow(t0 + 8 * DAY);
    const c = await xh.claimHandle(B3, h3);
    assert.equal((await xh.verifyHandle(B3, postFrom(h3, `hi ${c.code}`))).verified, true);
    assert.equal(await s.get(K.xOwner(h3)), B3.toLowerCase());
    await rejects(xh.claimHandle(A3, h3), { status: 409, code: "handle_taken" });
    setNow(t0);
  });

  await scenario("x posts need a verified profile: unverified → profile_required, nothing stored", async () => {
    // A3 has no handle now; give it an unverified claim
    const hu = `w${tag()}`;
    await xh.claimHandle(A3, hu);
    const caps0 = await subs.capsLeft(A3);
    const url = postFrom(hu, "simp cult forever");
    await rejects(subs.submit(A3, { kind: "x_post", url }), { status: 403, code: "profile_required" });
    const fresh = addr();
    tx(fresh, 80);
    await rejects(subs.submit(fresh, { kind: "simp_post", url }), { status: 403, code: "profile_required" });
    assert.deepEqual(await subs.capsLeft(A3), caps0);
    assert.equal((await subs.mySubmissions(A3)).length, 0);
    assert.equal(await s.get(K.tweet(url.split("/").pop())), null);
    assert.equal((await subs.pendingQueue()).filter((q) => q.kind !== "alpha").length, 0, "no X slip ever waits for a human");
  });

  await scenario("x posts auto-verified: simp → paid at once; simple → no_simp; other author; dupes; too_old; cant_read stores nothing", async () => {
    await own({ 1: B, 2: A, 3: C, 5: B2, 6: A3, 7: B3, 8: A4 });
    await s.set(K.xHandle(A4), { handle: h4, verified: true, code: "simp-000000", at: Date.now() });
    await s.set(K.xOwner(h4), A4);
    const pending0 = (await subs.pendingQueue()).length;
    const url = `https://x.com/${h4}/status/${snowflake(Date.now() - 60_000)}`;
    oembed.set(url, { author_url: `https://twitter.com/${h4}`, html: "<p>gm <a href='https://x.com/monadsimpcult'>@monadsimpcult</a> &amp; friends</p>" });
    const before = await L.getBalance(A4);
    const sub = await subs.submit(A4, { kind: "x_post", url: `${url}?s=20` });
    assert.deepEqual([sub.status, sub.auto, sub.reward, sub.handleVerified], ["approved", true, 5000, true]);
    assert.equal(await L.getBalance(A4), before + 5000);
    assert.equal((await subs.pendingQueue()).length, pending0, "nothing lands in the pile");
    assert.equal((await subs.mySubmissions(A4))[0].id, sub.id);
    const id = url.split("/").pop();
    // the same status id, ever again: same wallet, other path handle, other wallet, other kind
    await rejects(subs.submit(A4, { kind: "x_post", url }), { status: 409, code: "already_used" });
    await rejects(subs.submit(A4, { kind: "x_post", url: `https://twitter.com/whoever/status/${id}` }), { code: "already_used" });
    await rejects(subs.submit(B3, { kind: "x_post", url: `https://x.com/${h3}/status/${id}` }), { status: 409, code: "already_used" });
    const Uc = addr();
    tx(Uc, 75);
    await verified(Uc, "c");
    await rejects(subs.submit(Uc, { kind: "simp_post", url }), { status: 409, code: "already_used" });

    const caps0 = (await subs.capsLeft(A4)).x_post;
    assert.equal(caps0, 2);
    // "simple" only → no_simp
    await rejects(subs.submit(A4, { kind: "x_post", url: postFrom(h4, "just a simple post, simply put. simplify!", 30_000) }), {
      status: 400,
      code: "no_simp",
    });
    // the byline says simp but the post doesn't
    const by = `https://x.com/${h4}/status/${snowflake(Date.now() - 20_000)}`;
    oembed.set(by, { author_url: `https://x.com/${h4}`, html: `<blockquote><p>gm nads</p>&mdash; Simp Lord (@${h4})</blockquote>` });
    await rejects(subs.submit(A4, { kind: "x_post", url: by }), { code: "no_simp" });
    // another author (the link's path names our handle; oEmbed is the truth)
    const other = postAs(h4, "not_me_at_all", "simp cult forever", 25_000);
    await rejects(subs.submit(A4, { kind: "x_post", url: other }), { status: 400, code: "not_your_handle" });
    // too old: before the season, and past the 7-day window
    await rejects(subs.submit(A4, { kind: "x_post", url: `https://x.com/${h4}/status/${snowflake(S1 - DAY)}` }), { code: "too_old" });
    const t0 = Date.now();
    setNow(t0 + 20 * DAY);
    await rejects(subs.submit(A4, { kind: "x_post", url: postFrom(h4, "simp", 8 * DAY) }), { status: 400, code: "too_old" });
    setNow(t0);
    // X down → cant_read (503), deleted → cant_read (422); nothing stored either way
    const down = postFrom(h4, "simping through the outage", 15_000);
    const downId = down.split("/").pop();
    oembedDown = true;
    const e = await rejects(subs.submit(A4, { kind: "x_post", url: down }), { status: 503, code: "cant_read" });
    assert.match(e.message, /try again in a minute/i);
    oembedDown = false;
    await rejects(subs.submit(A4, { kind: "x_post", url: `https://x.com/${h4}/status/${snowflake(Date.now() - 5_000)}` }), {
      status: 422,
      code: "cant_read",
    });
    assert.equal(await s.get(K.tweet(downId)), null, "status id not taken");
    assert.equal((await subs.capsLeft(A4)).x_post, caps0, "no daily slot used by a refusal");
    assert.equal((await subs.mySubmissions(A4)).length, 1, "no slip stored for a refusal");
    assert.equal((await subs.pendingQueue()).length, pending0);
    // X is back: the same link now pays
    assert.equal((await subs.submit(A4, { kind: "x_post", url: down })).status, "approved");
    // entities: &#x24;SIMP
    const ent = `https://x.com/${h4}/status/${snowflake(Date.now() - 10_000)}`;
    oembed.set(ent, { author_url: `https://twitter.com/${h4}`, html: "<p>&#x24;SIMP to the moon &amp; back</p>" });
    assert.equal((await subs.submit(A4, { kind: "x_post", url: ent })).status, "approved");
    // three a day, and the cap is checked before X is called
    await rejects(subs.submit(A4, { kind: "x_post", url: postFrom(h4, "#SimpCult", 2_000) }), { status: 429, code: "cap" });
    // B3 (verified h3) posts a hashtag
    const tagged = `https://x.com/${h3}/status/${snowflake(Date.now() - 3_000)}`;
    oembed.set(tagged, { author_url: `https://x.com/${h3}`, html: '<p>gm <a href="https://twitter.com/hashtag/SimpCult?src=hash">#SimpCult</a></p>' });
    assert.equal((await subs.submit(B3, { kind: "x_post", url: tagged })).status, "approved");
  });

  await scenario("x posts: a refused payout hands the status id and the slot back (per-NFT slots too)", async () => {
    // token 8 already backed A4's 3 posts today: it walks to a fresh verified wallet
    const N8 = addr();
    await own({ 1: B, 2: A, 3: C, 5: B2, 6: A3, 7: B3, 8: N8 });
    const hn = await verified(N8, "n");
    const u = postFrom(hn, "simp cult", 4_000);
    await rejects(subs.submit(N8, { kind: "x_post", url: u }), { status: 429, code: "tokens_used" });
    assert.equal(await s.get(K.tweet(u.split("/").pop())), null, "status id handed back");
    assert.equal((await subs.capsLeft(N8)).x_post, 3, "wallet slot handed back");
    await own({ 1: B, 2: A, 3: C, 5: B2, 6: A3, 7: B3, 8: A4 });
  });

  await scenario("admin review: alpha only; approve within bounds, reject, one payout per slip", async () => {
    const admin = addr();
    await rejects(subs.approve(alphaIds[2], { by: admin, amount: 10 }), { status: 400 });
    const ok = await subs.approve(alphaIds[0], { by: admin, amount: 30_000, note: "nice find" });
    assert.equal(ok.status, "approved");
    assert.equal(ok.reward, 30_000);
    await rejects(subs.approve(alphaIds[0], { by: admin }), { status: 409 });
    assert.equal((await subs.reject(alphaIds[1], { by: admin, note: "dupe alpha" })).status, "rejected");
    assert.equal(await L.getBalance(A2), 30_000);
    const done = (await subs.recentlyReviewed()).map((r) => r.id);
    assert.ok(done.includes(alphaIds[0]) && done.includes(alphaIds[1]));
    assert.ok(!(await subs.pendingQueue()).some((q) => q.id === alphaIds[0]));
    const pile = await subs.adminPile();
    assert.ok(pile.alpha.every((q) => q.kind === "alpha") && pile.alpha.some((q) => q.id === alphaIds[2]));
    assert.equal(pile.legacy.length, 0, "X posts never reach the pile");
    assert.ok((await subs.recentlyReviewed()).every((r) => !r.auto), "auto-paid posts stay out of the reviewed list");
  });

  await scenario("holding: NFT-days count once per token per UTC day; nothing pays daily", async () => {
    const dead = "0x000000000000000000000000000000000000dead";
    await own({ 1: B, 2: A, 3: C, 5: B2, 6: A3, 7: B3, 8: A4, 9: A4, 10: dead });
    const bal = await L.getBalance(A4);
    const before = await s.num(K.nftDaysTotal(1));
    const run = await holding.runHoldingAccrual();
    // 8 live tokens (1-3, 5-9); the dead address is skipped
    assert.equal(run.tokensCounted, 8);
    assert.deepEqual(run.errors, []);
    assert.equal(await L.getBalance(A4), bal, "no daily payout any more");
    assert.equal((await s.num(K.nftDaysTotal(1))) - before, 8);
    assert.equal((await holding.holdingStatus(A4, 1)).nftDays, 2, "two NFTs, two NFT-days");
    const again = await holding.runHoldingAccrual();
    assert.equal(again.tokensCounted, 0);
    assert.equal(again.skippedAlreadyCounted, 8);
    assert.equal((await holding.lastHoldingRun()).tokensCounted, 0);
    assert.equal(await s.num(K.pool(1, "holding")), 0, "the holding pool pays nothing instantly");
    await rejects(L.emit("holding", A4, 1, "admin:grant", "admin:hold"), { code: "pool_exhausted" });
  });

  const whale = addr();
  await scenario("instant cap: card sub-pool stops at 4.5M (10%); revokes hand back, per bucket", async () => {
    const other = addr();
    const cap = config.instantCap("card", 1);
    assert.equal(cap, 4.5 * M);
    await L.emit("card", whale, cap - (await s.num(K.pool(1, "card"))), "admin:grant", "admin:fill");
    await rejects(L.emit("card", other, 1, "admin:grant", "admin:over"), { code: "pool_exhausted" });
    assert.equal(await L.getBalance(other), 0);
    await L.revokeEmission("card", whale, 1000, "admin:revoke", "admin:back", undefined, 1);
    await L.emit("card", other, 1000, "admin:grant", "admin:refill");
    await rejects(L.emit("card", other, 1, "admin:grant", "admin:over2"), { code: "pool_exhausted" });
    await L.credit(other, 5000, "game:test:win", "house"); // spendable, but not earned from the pool
    await rejects(L.revokeEmission("card", other, 1001, "admin:revoke", "admin:toomuch", undefined, 1), {
      code: "not_earned",
    });
    // points earned in the active pool can't be revoked out of the card bucket
    await L.emit("active", other, 5000, "admin:grant", "admin:act");
    await rejects(L.revokeEmission("card", other, 2000, "admin:revoke", "admin:cross", undefined, 1), { code: "not_earned" });
    assert.equal(await s.num(K.pool(1, "card")), cap);
    // an X post that passes every check but can't be paid (budget used up) hands everything back
    const Cp = addr();
    cards.set(Cp, 1);
    const hp = await verified(Cp, "k");
    const pu = postFrom(hp, "simping for the card", 7_000);
    // a PointsError: the route answers it as 409
    await rejects(subs.submit(Cp, { kind: "simp_post", url: pu }), { code: "pool_exhausted" });
    assert.equal(await s.get(K.tweet(pu.split("/").pop())), null, "status id handed back");
    assert.equal((await subs.capsLeft(Cp)).simp_post, 3, "slot handed back");
    assert.equal((await subs.mySubmissions(Cp)).length, 0, "no slip stored");
    await L.revokeEmission("card", whale, 50_000, "admin:revoke", "admin:room-x", undefined, 1);
    const paid = await subs.submit(Cp, { kind: "simp_post", url: pu });
    assert.deepEqual([paid.status, paid.bucket], ["approved", "card"], "the same link pays once there's budget");
    // fill the card budget back up: later scenarios expect it spent
    await L.emit("card", whale, cap - (await s.num(K.pool(1, "card"))), "admin:grant", "admin:refill-x");
    assert.equal(await s.num(K.pool(1, "card")), cap);
    // the amu sub-pool has its own, smaller cap
    assert.equal(config.instantCap("amu", 1), 0.5 * M);
  });

  await scenario("instant cap with 3x: the multiplied payout must fit; the check-in lock comes back", async () => {
    const sink = addr(), E = addr(), F = addr();
    await own({ 11: E, 12: F });
    tgLinks.add(E);
    const base = config.checkinReward(1, 1);
    const left = config.instantCap("active", 1) - (await s.num(K.pool(1, "active")));
    await L.emit("active", sink, left - 2 * base, "admin:grant", "admin:drain"); // room for 2× base
    await rejects(checkin.checkin(E), { code: "pool_exhausted" }); // 3× doesn't fit
    assert.equal((await checkin.checkin(F)).entry.amount, base, "1× still fits");
    await L.revokeEmission("active", sink, left - 2 * base, "admin:revoke", "admin:undrain", undefined, 1);
    const r = await checkin.checkin(E);
    assert.equal(r.entry.amount, 3 * base, "token 11 was not burned by the failed attempt");
  });

  await scenario("welcome bonus: 1,000 after 69 min holding (once per wallet and per NFT), 100 for community", async () => {
    setNow(s1Day2 + 5 * DAY);
    const W1 = addr(), W2 = addr(), W3 = addr(), W4 = addr(), W5 = addr(), WU = addr(), WC = addr(), WN = addr();
    tx(WU, 70);
    tx(W5, 80);
    cards.set(WC, 1);
    tgLinks.add(W1);
    const book = () => ({ 20: W1, 21: W3, 22: W4, 23: W5 });
    await own(book());
    pastOwners.clear();
    pastOwners.set(21, W3);
    const st = async (a) => welcome.welcomeStatus(await elig.walletProfile(a));

    // just bought: the on-chain check says no → pending with an ETA, chain asked once per 5 min
    const h0 = chainCalls.historical;
    const p1 = await st(W1);
    assert.equal(p1.status, "pending");
    assert.equal(p1.reason, "holding_time");
    assert.ok(Math.abs(p1.eta - (Date.now() + 69 * 60_000)) < 5000, "eta = first seen + 69 min");
    assert.equal(chainCalls.historical, h0 + 1);
    await st(W1);
    assert.equal(chainCalls.historical, h0 + 1, "on-chain check is rate-limited");
    // 70 minutes later, still holding the same NFT → granted, flat, no Telegram 3x
    setNow(Date.now() + 70 * 60_000);
    await own(book());
    const g1 = await st(W1);
    assert.equal(g1.status, "granted");
    assert.equal(g1.amount, 1000);
    assert.equal(await L.getBalance(W1), 1000);
    assert.equal((await st(W1)).status, "granted");
    assert.equal(await L.getBalance(W1), 1000, "one time only");
    assert.equal((await L.ledger(W1))[0].bucket, "active");
    // that NFT already brought a welcome: passing it on brings none
    await own({ ...book(), 20: W2 });
    assert.deepEqual(await st(W2), { status: "not_eligible", reason: "tokens_used" });
    // on-chain proof: owned at a block 69+ min old and still owns → right away
    const g3 = await st(W3);
    assert.equal(g3.status, "granted");
    // historical state unavailable → falls back to first-seen
    flaky.historical = true;
    assert.equal((await st(W4)).status, "pending");
    flaky.historical = false;
    // a holder with 50+ txs waits for its 1,000 and never takes the 100
    const p5 = await st(W5);
    assert.equal(p5.status, "pending");
    assert.equal(p5.amount, 1000);
    assert.equal(await L.getBalance(W5), 0);
    // community wallets: 100 at once, from their own sub-pool
    const amu0 = await s.num(K.pool(1, "amu"));
    assert.equal((await st(WU)).amount, 100);
    assert.equal((await s.num(K.pool(1, "amu"))) - amu0, 100);
    // an empty instant budget leaves the bonus pending (the card sub-pool is full from the cap test)
    assert.deepEqual(await st(WC), { status: "pending", amount: 100, eta: null, reason: "budget" });
    await L.revokeEmission("card", whale, 10_000, "admin:revoke", "admin:room", undefined, 1);
    assert.equal((await st(WC)).status, "granted");
    assert.equal((await L.ledger(WC))[0].bucket, "card");
    assert.equal(await L.getBalance(WC), 100);
    assert.deepEqual(await st(WN), { status: "not_eligible", reason: "not_in_season" });
  });

  await scenario("season rollover: S2 pays half, keeps its own pools and board", async () => {
    setNow(S1 + 42 * DAY + 3600_000);
    assert.equal(config.seasonAt(), 2);
    await own({ 2: A });
    const s1Active = await s.num(K.pool(1, "active"));
    const r = await checkin.checkin(A);
    assert.equal(r.entry.season, 2);
    assert.equal(r.entry.meta.units, 500, "S2 check-in weighs half the S1 rate");
    assert.ok(r.entry.amount >= 1 && r.entry.amount <= 500);
    assert.equal(await s.num(K.pool(2, "active")), r.entry.amount);
    assert.equal(await s.num(K.pool(1, "active")), s1Active, "S1 pool untouched");
    const o2 = await season.seasonOverview(2);
    assert.equal(o2.live, true);
    assert.deepEqual(
      o2.pools.map((p) => p.budget),
      [172_500_000, 52_500_000, 25_000_000],
    );
    assert.deepEqual(
      o2.buckets.map((b) => [b.bucket, b.instantCap, b.endPot]),
      [
        ["active", 17_250_000, 155_250_000],
        ["holding", 0, 52_500_000],
        ["card", 2_250_000, 20_250_000],
        ["amu", 250_000, 2_250_000],
      ],
    );
    assert.equal(o2.simps, 1);
    assert.equal((await season.seasonOverview(1)).live, false, "a past season is not live");
    assert.equal((await season.myRank(A, 2)).rank, 1);
  });

  await scenario("settlement S1: nobody posted in the final 48h → each pot burnt (no poster), proofs verify", async () => {
    const snap = await settlement.freezeSeason(1, "harness"); // closes every S1 day first (daily shares)
    const earners = await season.seasonEarners(1);
    const sum = earners.reduce((x, e) => x + e.points, 0);
    assert.equal(snap.shares.length, 0);
    assert.equal(snap.total, sum);
    assert.ok(snap.total <= config.seasonBudget(1));
    for (const b of ["active", "card", "amu", "holding"]) {
      assert.equal(snap.drops[b].paid, 0);
      assert.equal(snap.drops[b].burnt, snap.drops[b].pot, `${b}: nothing paid, all burnt`);
    }
    assert.equal((await settlement.freezeSeason(1, "someone else")).frozenAt, snap.frozenAt, "frozen once, forever");
    const p = await settlement.proofFor(A, 1);
    const leaf = merkle.leafHash(A, 1n, BigInt(p.amount));
    assert.ok(p.amount > 0);
    assert.equal(merkle.verifyProof(p.proof, snap.root, leaf), true);
    const nobody = await settlement.proofFor(addr(), 1);
    assert.equal(nobody.amount, 0);
    await rejects(settlement.freezeSeason(2, "harness"), { code: "season_live" });
  });

  await scenario("leaderboard: season-earned order, ranks, house moves don't count", async () => {
    setNow(S1 + 84 * DAY + 3600_000); // season 3: a clean board
    assert.equal(config.seasonAt(), 3);
    const w = [addr(), addr(), addr(), addr()];
    const pts = [300, 100, 400, 200];
    for (let i = 0; i < 4; i++) await L.emit("active", w[i], pts[i], "admin:grant", `admin:lb${i}`);
    await L.credit(w[1], 10_000, "game:test:win", "big-win"); // spendable, not season-earned
    const rows = await season.leaderboard(3);
    assert.deepEqual(
      rows.map((r) => [r.rank, r.address, r.points]),
      [
        [1, w[2], 400],
        [2, w[0], 300],
        [3, w[3], 200],
        [4, w[1], 100],
      ],
    );
    assert.deepEqual(await season.myRank(w[3], 3), { rank: 3, points: 200, games: 0, gamesRank: 4 });
    assert.deepEqual(await season.myRank(addr(), 3), { rank: null, points: 0, games: 0, gamesRank: null });
    await L.revokeEmission("active", w[0], 300, "admin:revoke", "admin:lbrevoke", undefined, 3);
    assert.equal((await season.leaderboard(3)).length, 3, "zeroed simps drop off the board");
  });

  await scenario("leaderboard: game wins show (game net + 'with games' board) but never reach settlement", async () => {
    setNow(S1 + 8 * 42 * DAY + 3600_000); // season 9: untouched counters
    const s7 = config.seasonAt();
    assert.equal(s7, 9);
    const [a, b, c, d] = [addr(), addr(), addr(), addr()];
    await L.emit("active", a, 500, "admin:grant", "admin:g7a");
    await L.emit("active", b, 300, "admin:grant", "admin:g7b");
    await L.emit("active", c, 100, "admin:grant", "admin:g7c");
    // b wins big at a game, c loses, d only ever plays (never earned)
    await L.debit(b, 100, "game:slot:bet", "g7-b1");
    await L.credit(b, 1_100, "game:slot:win", "g7-b1");
    await L.debit(c, 60, "game:roulette:bet", "g7-c1");
    await L.credit(d, 50, "game:blackjack:win", "g7-d1"); // house credit to a wallet with no emissions
    // replays are no-ops on every board
    await L.credit(b, 1_100, "game:slot:win", "g7-b1");
    await L.debit(c, 60, "game:roulette:bet", "g7-c1");
    // non-game house moves don't count as game results
    await L.credit(a, 999, "refund:test", "g7-a-refund");

    const seasonRows = await season.leaderboard(s7);
    assert.deepEqual(
      seasonRows.map((r) => [r.address, r.points, r.games, r.total]),
      [
        [a, 500, 0, 500],
        [b, 300, 1_000, 1_300],
        [c, 100, -60, 40],
      ],
      "season board still ranks by earned points; game net rides along",
    );
    const gameRows = await season.leaderboard(s7, undefined, "games");
    assert.deepEqual(
      gameRows.map((r) => [r.rank, r.address, r.points, r.games, r.total]),
      [
        [1, b, 300, 1_000, 1_300],
        [2, a, 500, 0, 500],
        [3, d, 0, 50, 50],
        [4, c, 100, -60, 40],
      ],
      "the 'with games' board counts game wins (and losses)",
    );
    assert.deepEqual(await season.myRank(b, s7), { rank: 2, points: 300, games: 1_000, gamesRank: 1 });
    assert.equal(await s.zscore(K.lb(s7), b), 300, "game wins never touch the settlement board");
    assert.equal(await s.zscore(K.lb(s7), d), null, "a games-only wallet has no season-earned points");
    assert.equal(await s.zscore(K.lbBucket(s7, "active"), b), 300, "nor the bucket board (pro-rata basis)");
    assert.equal(await s.num(K.pool(s7, "active")), 900, "nor the pool budget");
    // a revoke moves the 'with games' total too
    await L.revokeEmission("active", a, 200, "admin:revoke", "admin:g7a-rev", undefined, s7);
    assert.equal(await s.zscore(K.lbTotal(s7), a), 300);
    // season-end payouts are not instant emissions: they stay off both display boards
    assert.equal(await s.zscore(K.gameNet(s7), a), null);
  });

  // ── a whole season, start to settlement (season 4: clean counters) ──
  const S4 = S1 + 126 * DAY;
  const end4 = S4 + 42 * DAY;
  const H1 = addr(), H2 = addr(), H3 = addr(), X = addr(), U1 = addr(), U2 = addr(), C1 = addr();
  let sched;

  await scenario("snapshots: 5 secret HMAC times per season; a counted holder missing at one loses the drop", async () => {
    sched = snaps.snapshotSchedule(4);
    assert.equal(sched.length, 5);
    assert.deepEqual(snaps.snapshotSchedule(4), sched, "every instance agrees without storing anything");
    assert.ok(sched.every((t, i) => i === 0 || t >= sched[i - 1]), "ascending");
    assert.ok(sched.every((t) => t >= S4 + 12 * 3600_000 && t <= end4 - 26 * 3600_000), "inside the window");
    assert.notDeepEqual(snaps.snapshotSchedule(5).map((t) => t - 42 * DAY), sched, "a different draw each season");
    tx(H1, 5);
    tx(H2, 3);
    tx(H3, 0);
    tx(X, 1);
    tx(U1, 80);
    tx(U2, 55);
    cards.set(C1, 1);

    setNow(S4 + 3600_000); // before any snapshot can be due
    await own({ 30: H1, 31: H1, 32: H2, 33: H3 });
    const r1 = await holding.runHoldingAccrual();
    assert.equal(r1.season, 4);
    assert.equal(r1.tokensCounted, 4);
    assert.equal(r1.snapshotsTaken, 0);
    // instant earnings in each share bucket
    await L.emit("active", H1, 1000, "admin:grant", "admin:s4h1");
    await L.emit("active", H2, 3000, "admin:grant", "admin:s4h2");
    await L.emit("amu", U1, 100, "admin:grant", "admin:s4u1");
    await L.emit("amu", U2, 300, "admin:grant", "admin:s4u2");
    await L.emit("card", C1, 500, "admin:grant", "admin:s4c1");

    // H2 sells to X before the first snapshot
    await own({ 30: H1, 31: H1, 32: X, 33: H3 });
    setNow(sched[0] + 60_000);
    const t1 = await snaps.maybeSnapshot({ force: true });
    assert.ok(t1.length >= 1);
    assert.equal(t1[0].scheduledAt, sched[0]);
    assert.ok(t1[0].missing.includes(H2) && !t1[0].missing.includes(H1));
    assert.equal(t1[0].owners[X].length, 1, "the snapshot logs every owner");
    assert.equal(await s.sismember(K.holdOut(4), H2), true);
    // buying back in doesn't undo it: H2 now earns as community (3 txs, no card → out of the season)
    await own({ 30: H1, 31: H1, 32: X, 33: H3, 34: H2 });
    const p2 = await elig.walletProfile(H2);
    assert.deepEqual([p2.category, p2.missedSnapshot, p2.tokens.length], ["none", true, 1]);
    await rejects(checkin.checkin(H2), { status: 403, code: "not_eligible" });
    assert.equal((await elig.walletProfile(H1)).category, "holder");
    await own({ 30: H1, 31: H1, 32: X, 33: H3 });
    assert.equal((await snaps.maybeSnapshot({ force: true })).length, 0, "a taken snapshot isn't retaken");

    // much later (another day): every snapshot taken; X is only checked from its first counted day
    setNow(sched[4] + 60_000);
    await own({ 30: H1, 31: H1, 32: X, 33: H3 });
    const r2 = await holding.runHoldingAccrual();
    assert.notEqual(r2.day, r1.day);
    assert.equal(r2.tokensCounted, 4);
    assert.deepEqual(await snaps.snapshotCount(4), { taken: 5, total: 5 });
    assert.equal((await snaps.takenSnapshots(4)).length, 5);
    assert.equal(await s.sismember(K.holdOut(4), X), false);
    const st = await holding.holdingStatus(H2, 4);
    assert.deepEqual(st, { nftDays: 1, totalNftDays: 8, missedSnapshot: true });
  });

  let pendingPost;
  await scenario("final-48h season post: window enforced, checked on the spot, no season → refused", async () => {
    setNow(end4 - 49 * 3600_000);
    await own({ 30: H1, 31: H1, 32: X, 33: H3 });
    const hH1 = await verified(H1, "p");
    await rejects(subs.submit(H1, { kind: "season_post", url: postFrom(hH1, "simp cult season 5") }), {
      status: 409,
      code: "window_closed",
    });
    assert.equal((await subs.seasonPostStatus(H1, 4)).open, false);

    setNow(end4 - 24 * 3600_000);
    // a post from before the window doesn't count
    await rejects(subs.submit(H1, { kind: "season_post", url: postFrom(hH1, "simp cult season 5", 30 * 3600_000) }), {
      code: "too_old",
    });
    const p1 = await subs.submit(H1, { kind: "season_post", url: postFrom(hH1, "season 5 of simp cult, see you there") });
    assert.equal(p1.status, "approved");
    assert.equal(p1.reward, 0, "the post itself pays nothing");
    assert.equal((await subs.seasonPostStatus(H1, 4)).state, "approved");
    await rejects(subs.submit(H1, { kind: "season_post", url: postFrom(hH1, "simp season again") }), { code: "already" });
    // an active Monad user and a card holder post too; U2 and H2 don't
    const hU1 = await verified(U1, "q");
    assert.equal((await subs.submit(U1, { kind: "season_post", url: postFrom(hU1, "simp szn: next season loading") })).status, "approved");
    const hC1 = await verified(C1, "r");
    assert.equal((await subs.submit(C1, { kind: "season_post", url: postFrom(hC1, "simp cult season five") })).status, "approved");
    // no season mention → refused on the spot (never a pile); no "simp" → no_simp
    const hH3 = await verified(H3, "s");
    await rejects(subs.submit(H3, { kind: "season_post", url: postFrom(hH3, "gm simp cult") }), { status: 400, code: "no_season" });
    await rejects(subs.submit(H3, { kind: "season_post", url: postFrom(hH3, "next season, simply the best") }), { code: "no_simp" });
    assert.equal((await subs.capsLeft(H3)).season_post, 3, "refused tries don't use up season post tries");
    assert.equal((await subs.seasonPostStatus(H3, 4)).state, "none");
    // a season post left pending from before auto-checking still blocks the freeze until an admin clears it
    pendingPost = {
      id: randomUUID(),
      kind: "season_post",
      address: H3.toLowerCase(),
      status: "pending",
      createdAt: Date.now(),
      season: 4,
      bucket: "active",
      url: `https://x.com/${hH3}/status/${snowflake(Date.now() - 60_000)}`,
      handle: hH3,
      handleVerified: false,
    };
    await s.set(K.sub(pendingPost.id), pendingPost);
    await s.zadd(K.subsPending(), pendingPost.createdAt, pendingPost.id);
    await s.zadd(K.subsUser(pendingPost.address), pendingPost.createdAt, pendingPost.id);
    const ps = await subs.seasonPostStatus(H3, 4);
    assert.deepEqual([ps.open, ps.state], [true, "pending"]);
    assert.equal((await subs.adminPile()).legacy.length, 1, "listed apart as an older X slip");
  });

  await scenario("season close: posters split the whole 90% pot; holding drop by NFT-days + tx; merkle + payout", async () => {
    setNow(end4 + 3600_000);
    await rejects(settlement.freezeSeason(4, "harness"), { status: 409, code: "pending_season_posts" });
    await subs.reject(pendingPost.id, { by: addr(), note: "no season in it" });
    const snap = await settlement.freezeSeason(4, "harness");
    const pick = (d) => [d.pot, d.basis, d.recipients, d.paid, d.burntIneligible, d.burnt];
    // active: pot 38,812,500 shared among posters only → H1 (posted) takes it all, H2 (didn't) nothing, nothing burnt
    // + the unspent instant budget: 4,312,500 − 4,000 paid = 4,308,500
    assert.equal(snap.drops.active.instantLeftover, 4_308_500);
    assert.deepEqual(pick(snap.drops.active), [43_121_000, 1000, 1, 43_121_000, 0, 0]);
    // community 1%: U1 posted, U2 didn't → U1 takes the whole 562,500
    assert.deepEqual(pick(snap.drops.amu), [562_500 + 62_100, 100, 1, 624_600, 0, 0]);
    // community 9%: C1 alone
    assert.deepEqual(pick(snap.drops.card), [5_062_500 + 562_000, 500, 1, 5_624_500, 0, 0]);
    assert.equal(snap.drops.holding.instantLeftover, 0);
    // holding: 13,125,000 over 8 NFT-days → H1 4, X 1 paid; H2 1 (missed a snapshot) and H3 2 (0 txs) burnt
    assert.deepEqual(pick(snap.drops.holding), [13_125_000, 8, 2, 8_203_125, 4_921_875, 4_921_875]);
    assert.equal(snap.burnt, 4_921_875, "only the holding rules burn when every share pool has a poster");
    assert.equal(snap.posters, 3);
    assert.deepEqual(snap.snapshots, { taken: 5, total: 5 });
    const xp = Object.fromEntries(snap.entries);
    assert.equal(xp[H1], 1000 + 43_121_000 + 6_562_500);
    assert.equal(xp[X], 1_640_625);
    assert.equal(xp[H2], 3000, "a non-poster keeps what it earned instantly");
    assert.equal(xp[H3], undefined);
    assert.ok(snap.total <= config.seasonBudget(4));
    const p = await settlement.proofFor(H1, 4);
    assert.equal(p.amount, xp[H1]);
    assert.equal(merkle.verifyProof(p.proof, snap.root, merkle.leafHash(H1, 4n, BigInt(p.amount))), true);
    assert.deepEqual(p.shares.map((x) => x.bucket).sort(), ["active", "holding"]);

    // payout: credits the frozen shares to balances, once
    const bal = await L.getBalance(H1);
    const pay = await settlement.payoutSeason(4);
    assert.deepEqual([pay.done, pay.total], [true, 5]);
    assert.equal((await L.getBalance(H1)) - bal, 43_121_000 + 6_562_500);
    await settlement.payoutSeason(4);
    await s.del(K.payoutCursor(4)); // even with the cursor lost, nothing pays twice
    await settlement.payoutSeason(4);
    assert.equal((await L.getBalance(H1)) - bal, 43_121_000 + 6_562_500);
    assert.equal(await s.num(K.poolEnd(4, "holding")), 8_203_125);
    const drop = (await L.ledger(X))[0];
    assert.deepEqual([drop.reason, drop.season, drop.bucket, drop.amount], ["holding_drop", 4, "holding", 1_640_625]);
    assert.equal(await L.getBalance(U2), 300, "a non-poster gets no season share");
    assert.equal(await L.getBalance(U1), 100 + 624_600);
    // the frozen season takes no late season posts
    const late = await subs.submit(H3, { kind: "season_post", url: "https://x.com/a/status/1" }).catch((e) => e);
    assert.ok(late instanceof Error);
  });
  // ── auto-pace: the daily split (season 5: clean counters in both modes) ──
  const S5 = S1 + 168 * DAY;
  const Q = addr(), P1 = addr(), P2 = addr(), P3 = addr();
  let day0Allowance = 0;
  let day1Plan;

  await scenario("daily split: a quiet day's lone poster gets the 5% wallet cap; the rest rolls forward", async () => {
    setNow(S5 + 3600_000);
    const d0 = await pace.paceDay("active");
    day0Allowance = d0.allowance;
    assert.equal(d0.allowance, Math.floor(config.instantCap("active", 5) / 42), "allowance = remaining ÷ days left");
    const r = await activity.payActivity("active", Q, config.scaledReward(5000, 5), "x_post", "sub:quiet");
    assert.ok(r.entry.amount >= 1 && r.entry.amount <= r.units, "small instant slice, never above the table");
    const t = await pace.todayPool("active", Q);
    assert.deepEqual([t.participants, t.mine.units], [1, r.units]);
    assert.equal(t.walletCap, pace.walletCap(d0.allowance));
    assert.equal(t.mine.provisional, t.walletCap - r.entry.amount, "provisional share stops at the wallet cap");
    setNow(S5 + DAY + 3600_000);
    assert.equal((await pace.closeDueDays()).closed >= 1, true);
    assert.equal(await L.getBalance(Q), pace.walletCap(d0.allowance), "instant + day share = 5% of the day");
    const plan0 = await s.get(K.paceClose(5, "active", d0.day));
    assert.equal(plan0.rolled, plan0.leftover - plan0.sharesTotal);
    assert.ok(plan0.rolled > d0.allowance * 0.9, "the other ~95% isn't paid that day");
    assert.ok((await pace.paceDay("active")).allowance > d0.allowance, "…and lifts the next allowances");
    const share = (await L.ledger(Q))[0];
    assert.deepEqual([share.reason, share.season, share.bucket], ["dayshare", 5, "active"]);
  });

  await scenario("daily split: a busy day splits by weight, Telegram 3x weighs 3x; shares feed the 90% basis", async () => {
    tgLinks.add(P3);
    const base = config.scaledReward(5000, 5);
    for (const [w, ref] of [[P1, "b1"], [P2, "b2"], [P3, "b3"]]) await activity.payActivity("active", w, base, "x_post", `sub:${ref}`);
    // 100 more posters, so nobody here reaches the 5% cap
    for (let i = 0; i < 100; i++) await activity.payActivity("active", addr(), base, "x_post", `sub:fill${i}`);
    const d1 = await pace.paceDay("active");
    setNow(S5 + 2 * DAY + 3600_000);
    // a close stops at its 25s deadline and resumes on the next call; a slow link
    // (local → Upstash) can need several calls
    for (let i = 0; i < 20 && !(await pace.closeDay(5, "active", d1.day)); i++);
    await pace.closeDueDays();
    day1Plan = await s.get(K.paceClose(5, "active", d1.day));
    assert.equal(day1Plan.done, true);
    assert.equal(day1Plan.participants, 103);
    assert.equal(day1Plan.capped, 0);
    assert.ok(day1Plan.instantPaid + day1Plan.sharesTotal <= d1.allowance, "never more than the day's allowance");
    const sh = Object.fromEntries(day1Plan.shares);
    assert.equal(sh[P1], sh[P2]);
    assert.ok(Math.abs(sh[P3] - 3 * sh[P1]) <= 3, "3x weight, 3x share");
    const p1Total = await L.getBalance(P1);
    assert.ok(pace.walletCap(day0Allowance) > 2 * p1Total, "the quiet day paid its poster far more than a busy day pays each");
    assert.equal(await s.zscore(K.lbBucket(5, "active"), P1), p1Total, "daily shares count toward the season-end basis");
  });

  await scenario("daily split: an empty day rolls into later allowances; close is idempotent", async () => {
    const d2 = await pace.paceDay("active"); // touched, nobody acts
    setNow(S5 + 3 * DAY + 3600_000);
    const before = await L.getBalance(P3);
    await pace.closeDueDays();
    const d3 = await pace.paceDay("active");
    assert.ok(d3.allowance > d2.allowance, "unspent budget lifts the next allowance");
    assert.equal((await s.get(K.paceClose(5, "active", d2.day))).shares.length, 0);
    // replay the busy day's close with its cursor lost: refIds make it a no-op
    await s.del(K.paceCursor(5, "active", day1Plan.day));
    await s.set(K.paceClose(5, "active", day1Plan.day), { ...day1Plan, done: false });
    let closedAgain = false;
    for (let i = 0; i < 20 && !closedAgain; i++) closedAgain = await pace.closeDay(5, "active", day1Plan.day);
    assert.equal(closedAgain, true);
    await pace.closeDueDays();
    assert.equal(await L.getBalance(P3), before, "no share paid twice");
  });

  await scenario("water-filling: capped wallets get their room, the excess re-splits, the rest rolls", async () => {
    assert.deepEqual(pace.waterFill(100, [{ units: 1, room: 50 }, { units: 1, room: 50 }, { units: 8, room: 10 }]), [45, 45, 10]);
    assert.deepEqual(pace.waterFill(100, [{ units: 1, room: 20 }, { units: 1, room: 20 }, { units: 1, room: 20 }]), [20, 20, 20], "everyone capped: 40 rolls");
    // cascade: 7 caps first, then 2, then 1 → all capped, 10 rolls
    assert.deepEqual(pace.waterFill(100, [{ units: 1, room: 30 }, { units: 2, room: 30 }, { units: 7, room: 30 }]), [30, 30, 30]);
    assert.deepEqual(pace.waterFill(90, [{ units: 1, room: 100 }, { units: 2, room: 100 }]), [30, 60], "no cap binding: plain pro-rata");
    assert.deepEqual(pace.waterFill(50, [{ units: 5, room: 0 }, { units: 1, room: 100 }]), [0, 50], "no room left: no share");
    const big = pace.waterFill(1_000_000, Array.from({ length: 50 }, (_, i) => ({ units: i + 1, room: 30_000 })));
    assert.ok(big.every((v) => v <= 30_000) && big.reduce((a, v) => a + v, 0) <= 1_000_000);
    assert.ok(big[0] < big[10] && big[48] === 30_000, "pro-rata below the cap, capped at the top");
  });

  await scenario("daily split: one whale alpha counts, but the 5% cap bounds it; the rest share its excess", async () => {
    setNow(S5 + 5 * DAY + 3600_000);
    const d = await pace.paceDay("active");
    const whale = addr();
    tgLinks.add(whale);
    await activity.payActivity("active", whale, config.scaledReward(250_000, 5), "alpha", "sub:whale"); // max alpha × 3
    const small = Array.from({ length: 30 }, () => addr());
    for (const [i, w] of small.entries()) await activity.payActivity("active", w, config.scaledReward(5000, 5), "x_post", `sub:sm${i}`);
    setNow(S5 + 6 * DAY + 3600_000);
    await pace.closeDueDays();
    const plan = await s.get(K.paceClose(5, "active", d.day));
    const sh = Object.fromEntries(plan.shares);
    const whaleTotal = (await L.ledger(whale)).reduce((a, e) => a + e.amount, 0);
    assert.ok(whaleTotal <= plan.walletCap, `whale ${whaleTotal} ≤ cap ${plan.walletCap}`);
    assert.ok(whaleTotal >= plan.walletCap - 1, "…and gets the full cap");
    const others = small.map((w) => sh[w]);
    assert.ok(Math.max(...others) - Math.min(...others) <= 1, "the small posters split the rest evenly");
    // without the cap the whale's weight (3 × 15,625 vs 30 × 312) would have taken ~83% of the pool
    assert.ok(others[0] > (plan.leftover * config.scaledReward(5000, 5)) / plan.totalUnits, "they get more than plain pro-rata");
    assert.ok(plan.sharesTotal + plan.instantPaid <= d.allowance);
  });

  await scenario("daily split: a surge can't spend more than a quarter of the day instantly", async () => {
    const d = await pace.paceDay("active");
    const big = config.scaledReward(30_000, 5);
    let ones = 0;
    for (let i = 0; i < 400; i++) {
      const r = await activity.payActivity("active", addr(), big, "alpha", `sub:surge${i}`);
      if (r.entry.amount === 1) ones++;
    }
    const spent = await s.num(K.paceSpent(5, "active", d.day));
    assert.ok(ones > 0, "past the instant quarter, actions pay 1 point now");
    assert.ok(spent <= d.allowance * 0.25 + big + 400, `instant spend ${spent} vs allowance ${d.allowance}`);
    setNow(S5 + 7 * DAY + 3600_000);
    await pace.closeDueDays();
    const plan = await s.get(K.paceClose(5, "active", d.day));
    assert.ok(plan.instantPaid + plan.sharesTotal <= d.allowance);
    assert.ok(plan.sharesTotal >= d.allowance * 0.7, "the rest still reaches the day's participants at close");
  });

  await scenario("daily split: last day of a season — a welcome paid that day can't make the close drop shares", async () => {
    setNow(S5 + 41 * DAY + 3600_000);
    const last = await pace.paceDay("active");
    assert.equal(last.remainingDays, 1);
    const L1 = addr(), L2 = addr(), W = addr();
    await activity.payActivity("active", L1, config.scaledReward(5000, 5), "x_post", "sub:last1");
    await activity.payActivity("active", L2, config.scaledReward(5000, 5), "x_post", "sub:last2");
    await L.emit("active", W, 1000, "welcome", `welcome:${W}`); // draws on the same instant budget, after the allowance was fixed
    setNow(S5 + 42 * DAY + 3600_000); // season 6
    await pace.closeDueDays();
    const plan = await s.get(K.paceClose(5, "active", last.day));
    assert.equal(plan.done, true);
    assert.equal(plan.shares.length, 2, "both posters get their share");
    assert.ok(Math.abs(plan.shares[0][1] - plan.shares[1][1]) <= 1, "pro-rata");
    for (const [a, v] of plan.shares) assert.equal((await L.ledger(a))[0].amount, v, "every planned share was credited");
    assert.ok((await s.num(K.pool(5, "active"))) <= config.instantCap("active", 5), "the cap holds");
  });

  await scenario("unspent daily budget joins the season pot: a small community's posters get it at close", async () => {
    const S7 = S1 + 6 * 42 * DAY;
    const end7 = S7 + 42 * DAY;
    setNow(S7 + 3600_000);
    const us = [addr(), addr(), addr()];
    for (const u of us) tx(u, 60);
    const base = config.scaledReward(2500, 7);
    for (const [i, u] of us.entries()) await activity.payActivity("amu", u, base, "simp_post", `sub:s7-${i}`);
    // only U1 and U2 post in the final 48h
    await s.saddEach(K.seasonPosters(7), [us[0], us[1]]);
    setNow(end7 + 3600_000);
    const snap = await settlement.freezeSeason(7, "harness"); // closes all 42 days first
    const cap = config.instantCap("amu", 7);
    const paid = await s.num(K.pool(7, "amu"));
    const d = snap.drops.amu;
    assert.ok(paid < cap * 0.1, `the 3-wallet community used little of its daily budget (${paid} of ${cap})`);
    assert.equal(d.instantLeftover, cap - paid);
    assert.equal(d.pot, config.endPot("amu", 7) + d.instantLeftover);
    assert.equal(d.recipients, 2);
    assert.ok(d.burnt <= 2, "posters take it all (only rounding dust)");
    const sh = Object.fromEntries(snap.shares.filter(([, b]) => b === "amu").map(([a, , v]) => [a, v]));
    assert.equal(sh[us[2]], undefined, "the non-poster gets no season share");
    assert.ok(Math.abs(sh[us[0]] - sh[us[1]]) <= 1);
    assert.equal(paid + d.paid + d.burnt, config.bucketBudget("amu", 7), "the sub-pool's whole season budget is accounted for");
    // a sub-pool with no posters burns pot + leftover
    assert.equal(snap.drops.active.burnt, snap.drops.active.pot);
    assert.equal(snap.drops.active.instantLeftover, config.instantCap("active", 7));
  });

  // ── Telegram on the leaderboard (2026-12-15): live only once the bot runs ──
  await scenario("telegram rule: shown 3x / hidden 1.5x / unproven or none 0.5x; names only when shown; pool accounting holds", async () => {
    const tgm = await load("lib/points/telegram.ts");
    const S10 = S1 + 9 * 42 * DAY; // season 10: untouched counters
    setNow(S10 + 3600_000);
    const [U, D, H, Sh] = [addr(), addr(), addr(), addr()];
    tgLinks.add(D);
    tgBot.add(H);
    tgBot.add(Sh);
    const mults = () => Promise.all([U, D, H, Sh].map((w) => tgm.telegramMultiplierFor(w)));
    try {
      // before the bot runs: today's rules, nothing public, the choice is closed
      tgBotLive = false;
      assert.deepEqual(await mults(), [1, 3, 3, 3]);
      assert.deepEqual(await tgm.publicNames([Sh]), [null]);

      tgBotLive = true;
      assert.deepEqual(await tgm.setShowTelegram(U, true), { ok: false, reason: "no_link" }, "nothing to show without a handle");
      assert.equal((await tgm.setShowTelegram(Sh, true)).ok, true, "the first choice is free");
      assert.equal((await tgm.setShowTelegram(Sh, true)).ok, true, "same choice again is a no-op");
      assert.equal((await tgm.setShowTelegram(Sh, false)).reason, "cooldown", "one change a day");
      assert.deepEqual(await mults(), [0.5, 0.5, 1.5, 3]);

      const base = config.scaledReward(5000, 10);
      const units = [];
      for (const [i, w] of [U, D, H, Sh].entries()) units.push((await activity.payActivity("active", w, base, "x_post", `tgrule:${i}`)).units);
      assert.deepEqual(units, [0.5, 0.5, 1.5, 3].map((m) => Math.max(1, Math.round(base * m))), "weight = base × multiplier, whole units");
      // 100 more posters (no Telegram: 0.5x), so nobody here reaches the 5% cap
      for (let i = 0; i < 100; i++) await activity.payActivity("active", addr(), base, "x_post", `tgfill:${i}`);

      // names: only the shown wallet; a hidden wallet's handle never reaches the board JSON
      assert.deepEqual(await tgm.publicNames([U, D, H, Sh]), [null, null, null, tgName(Sh)]);
      const rows = await season.leaderboard(10, 500);
      const nm = await tgm.publicNames(rows.map((r) => r.address));
      const json = JSON.stringify(rows.map((r, i) => (nm[i] ? { ...r, name: nm[i] } : r)));
      assert.ok(json.includes(tgName(Sh)), "shown handle is on the board");
      assert.ok(!json.includes(tgName(H)), "hidden handle is not");
      assert.ok(!json.includes("harness"), "typed handle is not");

      // close the day: shares split by weight, everything stays inside the allowance and the pool
      const d = await pace.paceDay("active");
      setNow(S10 + DAY + 3600_000);
      for (let i = 0; i < 20 && !(await pace.closeDay(10, "active", d.day)); i++);
      const plan = await s.get(K.paceClose(10, "active", d.day));
      assert.equal(plan.done, true);
      assert.equal(plan.participants, 104);
      assert.equal(plan.capped, 0);
      assert.ok(plan.instantPaid + plan.sharesTotal <= d.allowance, "never more than the day's allowance");
      const sh = Object.fromEntries(plan.shares);
      assert.ok(Math.abs(sh[U] - sh[D]) <= 1, "typed handle = no Telegram");
      assert.ok(Math.abs(sh[H] - 3 * sh[U]) <= 3, "hidden (1.5x) weighs 3x an unproven wallet (0.5x)");
      assert.ok(Math.abs(sh[Sh] - 6 * sh[U]) <= 6, "shown (3x) weighs 6x an unproven wallet");
      const pool = await s.num(K.pool(10, "active"));
      const lbSum = (await s.zrevrange(K.lb(10), 0, -1)).reduce((t, r) => t + r.score, 0);
      const lbbSum = (await s.zrevrange(K.lbBucket(10, "active"), 0, -1)).reduce((t, r) => t + r.score, 0);
      assert.equal(pool, plan.instantPaid + plan.sharesTotal, "pool = instant + day shares");
      assert.equal(lbSum, pool, "season board sums to the pool");
      assert.equal(lbbSum, pool, "season-end basis sums to the pool");
      assert.ok(pool <= config.instantCap("active", 10));

      // toggling: a day later the shown wallet can hide; its name leaves the board and its weight halves
      assert.equal((await tgm.setShowTelegram(Sh, false)).ok, true);
      assert.deepEqual(await tgm.publicNames([Sh]), [null]);
      assert.equal(await tgm.telegramMultiplierFor(Sh), 1.5);
      assert.equal((await tgm.setShowTelegram(Sh, true)).reason, "cooldown");
      // a shown wallet whose bot link drops: back to 0.5x, and its next payout takes the name down
      assert.equal((await tgm.setShowTelegram(H, true)).ok, true);
      assert.deepEqual(await tgm.publicNames([H]), [tgName(H)]);
      tgBot.delete(H);
      assert.equal(await tgm.telegramMultiplierFor(H), 0.5);
      await activity.payActivity("active", H, base, "x_post", "tgrule:h2");
      assert.deepEqual(await tgm.publicNames([H]), [null], "a dropped bot link leaves the board on the next read");
    } finally {
      tgBotLive = false;
      tgBot.clear();
      tgLinks.delete(D);
    }
  });

  await scenario("audit fixes: a payout whose pacing bookkeeping fails still counts as paid; force-freeze of a live season adds no leftover", async () => {
    const S11 = S1 + 10 * 42 * DAY; // season 11: untouched counters
    setNow(S11 + 3600_000);
    const w = addr();
    const base = config.scaledReward(5000, 11);
    const orig = s.incrby.bind(s);
    let faulted = 0;
    s.incrby = async (key, by, ex) => {
      if (key.includes(":pace") && faulted === 0) {
        faulted++;
        throw new Error("injected store fault");
      }
      return orig(key, by, ex);
    };
    let r;
    try {
      r = await activity.payActivity("active", w, base, "x_post", "audit:m3");
    } finally {
      s.incrby = orig;
    }
    assert.equal(faulted, 1, "the fault fired inside the pacing bookkeeping");
    assert.equal(r.duplicate, false);
    const bal = await L.getBalance(w);
    assert.equal(bal, r.entry.amount, "paid once, and the call resolved (so the caller keeps the post as paid)");
    const again = await activity.payActivity("active", w, base, "x_post", "audit:m3");
    assert.equal(again.duplicate, true);
    assert.equal(await L.getBalance(w), bal);

    const snap = await settlement.freezeSeason(11, "harness", { force: true });
    for (const b of Object.keys(snap.drops)) {
      if (snap.drops[b].instantLeftover !== undefined) assert.equal(snap.drops[b].instantLeftover, 0, `${b}: no leftover while the season runs`);
    }
    assert.ok(snap.total <= config.seasonBudget(11));
  });

  // ── weekly game board, admin forfeit, admin-confirmed Telegram (2026-12-15) ──
  await scenario("weekly game board: an admin approves the top 5 qualifying by net profit, who get 100k/50k/25k/10k/10k once; min rounds, ties, eligibility", async () => {
    const gw = await load("lib/points/gameweek.ts");
    const S2 = S1 + 42 * DAY; // season 2 (budget big enough for the prizes; nothing else pays there)
    // a Monday 06:00 UTC inside season 2
    let t = S2 + 3 * DAY;
    while (new Date(t).getUTCDay() !== 1) t += DAY;
    t = t - (t % DAY) + 6 * 3600_000;
    setNow(t);
    const week = L.gameWeekId();
    assert.equal(new Date(`${week}T00:00:00Z`).getUTCDay(), 1, "weeks start on Monday");
    const [A, B, C, D, E, F, G, H] = Array.from({ length: 8 }, () => addr());
    for (const w of [A, B, C, D, E, G]) tx(w, 60);
    tx(H, 60);
    // F: no NFT, no card, no transactions → not eligible
    let n = 0;
    const play = async (w, rounds, net) => {
      await L.credit(w, 100_000, "harness:seed", `seed:${n++}`);
      for (let i = 0; i < rounds; i++) {
        const ref = `wk:${n++}`;
        await L.debit(w, 10, "game:slot:bet", ref);
        const win = i === rounds - 1 ? 10 + net : 10;
        if (win > 0) await L.credit(w, win, "game:slot:win", ref);
      }
    };
    await play(A, 30, 5_000);
    await play(B, 30, 3_000);
    await play(C, 40, 3_000); // ties B on profit, more rounds → ahead
    await play(D, 1, 50_000); // one lucky spin: under the minimum rounds
    await play(E, 30, -100); // a loss never places
    await play(F, 30, 9_000); // ineligible wallet: skipped at the close
    await play(G, 30, 500);
    await play(H, 25, 100); // exactly the minimum
    const board = await gw.weekBoard(week);
    assert.deepEqual(board.slice(0, 6).map((r) => r.address), [F, A, C, B, G, H], "qualifying first, by profit, ties by rounds");
    assert.equal(board.find((r) => r.address === D).qualifies, false);
    assert.equal(board.find((r) => r.address === D).rounds, 1);
    assert.equal(board.find((r) => r.address === A).net, 5_000);
    assert.equal(await gw.prepareGameWeek(week), null, "a running week doesn't close");

    const before = await Promise.all([A, B, C, G, H, F].map((w) => L.getBalance(w)));
    setNow(gw.weekEndMs(week) + 7 * 3600_000);
    const waiting = await gw.closeDueGameWeeks();
    assert.equal(waiting.week, week);
    assert.equal(waiting.done, false);
    assert.deepEqual(waiting.candidates.map((c) => c.address), [A, C, B, G, H]);
    await gw.closeDueGameWeeks();
    assert.deepEqual(await Promise.all([A, B, C, G, H, F].map((w) => L.getBalance(w))), before, "nothing is paid before an admin approves");
    const plan = await gw.approveGameWeek(week, [A, C, B, G, H], "harness");
    assert.equal(plan.done, true);
    assert.deepEqual(plan.winners.map((w) => [w.address, w.prize]), [[A, 100_000], [C, 50_000], [B, 25_000], [G, 10_000], [H, 10_000]]);
    const after = await Promise.all([A, B, C, G, H, F].map((w) => L.getBalance(w)));
    assert.deepEqual(after.map((v, i) => v - before[i]), [100_000, 25_000, 50_000, 10_000, 10_000, 0]);
    await gw.closeDueGameWeeks();
    await gw.approveGameWeek(week, [A, C, B, G, H], "harness");
    assert.deepEqual(await Promise.all([A, B, C, G, H].map((w) => L.getBalance(w))), after.slice(0, 5), "a second close or approval pays nothing");
    const entry = (await L.ledger(A))[0];
    assert.deepEqual([entry.reason, entry.bucket, entry.amount], ["game_week", "active", 100_000]);
    assert.equal(await s.zscore(K.lb(2), A), 100_000, "the bonus is earned points (inside the active pool's budget)");
  });

  await scenario("admin forfeit takes every point (pool, boards, house), blocks earning and the season share; restore pays it back once", async () => {
    const ff = await load("lib/points/forfeit.ts");
    const S3 = S1 + 2 * 42 * DAY; // season 3: untouched counters
    setNow(S3 + 3600_000);
    const W = addr();
    tx(W, 60);
    const base = config.scaledReward(5000, 3);
    const r = await activity.payActivity("active", W, base, "x_post", "ff:1");
    await activity.payActivity("active", addr(), base, "x_post", "ff:other"); // someone else earns too
    await L.credit(W, 7_000, "game:slot:win", "ff:win");
    const earned = r.entry.amount;
    const bal0 = await L.getBalance(W);
    const pool0 = await s.num(K.pool(3, "active"));
    const rec = await ff.forfeitWallet(W, "0xadmin", "telegram not in the group");
    assert.equal(await L.getBalance(W), 0);
    assert.deepEqual(rec.revoked, [["active", earned]]);
    assert.equal(rec.house, bal0 - earned);
    assert.equal(await s.num(K.pool(3, "active")), pool0 - earned, "earned points go back to the pool");
    assert.equal((await s.zscore(K.lbBucket(3, "active"), W)) ?? 0, 0, "off the season-end basis");
    assert.equal(await ff.isForfeited(W), true);
    assert.equal((await ff.forfeitWallet(W, "0xadmin", "again")).id, rec.id, "forfeit is idempotent");
    await rejects(activity.payActivity("active", W, base, "x_post", "ff:2"), { code: "forfeited" });
    const snap = await settlement.freezeSeason(3, "harness", { force: true });
    assert.ok(!snap.entries.some(([a]) => a === W), "no XP for a forfeited wallet");
    const back = await ff.restoreWallet(W, "0xadmin");
    assert.ok(back.restoredAt);
    assert.equal(await L.getBalance(W), bal0, "restore pays every part back");
    assert.equal(await ff.isForfeited(W), false);
    await ff.restoreWallet(W, "0xadmin");
    assert.equal(await L.getBalance(W), bal0, "restore is idempotent");
  });

  await scenario("telegram before the bot: typed handles show at once (unverified); confirm adds the mark; team handles wait; admin remove + undo", async () => {
    const tgm = await load("lib/points/telegram.ts");
    const [Dw, Rw, Ow] = [addr(), addr(), addr()];
    tgLinks.add(Dw);
    tgLinks.add(Rw);
    tgHandles.set(Rw.toLowerCase(), "CryptoDurgesh");
    try {
      tgBotLive = false;
      assert.deepEqual(await tgm.publicNames([Dw]), [null], "not opted in: hidden");
      assert.equal((await tgm.setShowTelegram(Dw, true)).ok, true, "a typed handle can be shown right away");
      assert.deepEqual(await tgm.publicNameInfo([Dw]), [{ name: "harness", verified: false }]);
      assert.equal(await tgm.telegramMultiplierFor(Dw), 3, "today's 3x stays until the bot runs");
      await tgm.confirmTelegram(Dw, "0xadmin");
      assert.deepEqual(await tgm.publicNameInfo([Dw]), [{ name: "harness", verified: true }], "confirmed: verified mark");
      await tgm.unconfirmTelegram(Dw);
      assert.deepEqual(await tgm.publicNameInfo([Dw]), [{ name: "harness", verified: false }]);

      // a team handle can be linked but not shown until an admin confirms it
      assert.deepEqual(await tgm.setShowTelegram(Rw, true), { ok: false, reason: "reserved" });
      await tgm.confirmTelegram(Rw, "0xadmin");
      assert.equal((await tgm.setShowTelegram(Rw, true)).ok, true);
      assert.deepEqual(await tgm.publicNameInfo([Rw]), [{ name: "CryptoDurgesh", verified: true }]);

      // admin removes a wrong handle: off the board, the wallet sees why; undo puts it back
      const rec = await tgm.removeHandle(Dw, "0xadmin", "not in the Simp Cult group");
      assert.equal(rec.handle, "harness");
      assert.deepEqual(await tgm.publicNames([Dw]), [null]);
      const st = await tgm.telegramStanding(Dw);
      assert.equal(st.link, null);
      assert.equal(st.removed.reason, "not in the Simp Cult group");
      assert.equal(await tgm.isHandleBlocked(Dw, "HARNESS"), true, "the wallet can't type the removed handle back in (any case)");
      assert.equal(await tgm.isHandleBlocked(Ow, "harness"), false, "only that wallet is blocked");
      // it adds another handle: notice cleared, the block stays
      await tgm.clearRemoved(Dw);
      assert.equal((await tgm.telegramStanding(Dw)).removed, null, "notice hidden once cleared");
      assert.equal(await tgm.isHandleBlocked(Dw, "harness"), true, "switching handles doesn't lift the block");
      assert.equal(await tgm.undoRemoveHandle(Ow, "0xadmin"), "none");
      assert.equal(await tgm.undoRemoveHandle(Dw, "0xadmin"), "restored");
      assert.equal(await tgm.isHandleBlocked(Dw, "harness"), false, "undo lifts the block");
      assert.deepEqual(await tgm.publicNames([Dw]), ["harness"], "undo: the handle (still opted in) is back");
      // a confirmed handle removed and put back keeps its confirmation
      await tgm.confirmTelegram(Dw, "0xadmin");
      await tgm.removeHandle(Dw, "0xadmin", "test");
      assert.equal(await tgm.undoRemoveHandle(Dw, "0xadmin"), "restored");
      assert.deepEqual(await tgm.publicNameInfo([Dw]), [{ name: "harness", verified: true }], "undo restores the confirmation");
      // the wallet added another handle meanwhile: undo only unblocks
      await tgm.removeHandle(Dw, "0xadmin", "test");
      tgLinks.add(Dw);
      tgHandles.set(Dw.toLowerCase(), "otherhandle");
      assert.equal(await tgm.undoRemoveHandle(Dw, "0xadmin"), "unblocked");
      assert.equal(await tgm.isHandleBlocked(Dw, "harness"), false);
      assert.equal((await tgm.telegramStanding(Dw)).removed, null);
    } finally {
      tgLinks.delete(Dw);
      tgLinks.delete(Rw);
      tgHandles.clear();
    }
  });

  // ── arena games (2026-12-15): the real server path, memory mode only ──
  // arena keys (arena:<game>:*) aren't under POINTS_KEY_PREFIX, so never run this on a real database
  if (MODE === "memory")
    await scenario("arena games: bets and wins move points once, verify, count on the season and weekly game boards, rate-limited", async () => {
      const { arenaFor, ArenaPlayError } = await load("games/arena/server.ts");
      const { verifyRound } = await load("games/arena/fair.ts");
      const gw = await load("lib/points/gameweek.ts");
      const S8 = S1 + 7 * 42 * DAY; // season 8: untouched counters
      let t = S8 + 3 * DAY + 3600_000;
      setNow(t);
      const week = L.gameWeekId();
      for (const game of ["chog-fight", "moncock-fight", "molandak-race"]) {
        const W = addr();
        await L.credit(W, 10_000, "harness:seed", `arena-seed:${game}`);
        const arena = arenaFor(game);
        let st = await arena.getState(W);
        assert.equal(st.balance, 10_000);
        assert.match(st.serverSeedHash, /^[0-9a-f]{64}$/);
        assert.ok(st.lineup.entrants.length === (game === "molandak-race" ? 6 : 2));
        let hash = st.serverSeedHash;
        let net = 0;
        let rounds = 0;
        const seen = { win: 0, loss: 0 };
        for (let i = 0; i < 40 && (seen.win === 0 || seen.loss === 0); i++) {
          t += 3_100; // past the 2 s gap
          setNow(t);
          const req = { pick: i % 2, stake: 100, clientSeed: `harness_${game}_${i}`, serverSeedHash: hash };
          const before = await L.getBalance(W);
          const r = await arena.play(W, req);
          rounds++;
          net += r.win - r.stake;
          assert.equal(await L.getBalance(W), before - 100 + r.win, `${game}: balance moves by -stake +win`);
          assert.equal(r.balance, before - 100 + r.win);
          if (r.win > 0) {
            seen.win++;
            assert.equal(r.winner, r.pick);
            assert.equal(r.win, Math.floor(100 * r.multiplier));
          } else {
            seen.loss++;
            assert.notEqual(r.winner, r.pick);
          }
          const v = await verifyRound({ ...r, serverSeedHash: hash }, r.lineup);
          assert.ok(v.hashOk && v.outcomeOk, `${game}: the round verifies`);
          // the same request again replays the same round: no second debit or credit
          const again = await arena.play(W, req);
          assert.equal(again.replayed, true);
          assert.equal(again.roundId, r.roundId);
          assert.equal(await L.getBalance(W), before - 100 + r.win, `${game}: a replay moves nothing`);
          const reasons = (await L.ledger(W)).filter((e) => e.refId === r.roundId).map((e) => e.reason).sort();
          assert.deepEqual(reasons, r.win > 0 ? [`game:${game}:bet`, `game:${game}:win`] : [`game:${game}:bet`]);
          hash = r.nextServerSeedHash;
        }
        assert.ok(seen.win > 0 && seen.loss > 0, `${game}: saw both a win and a loss`);
        // too fast: the 2 s gap answers 429 and moves nothing
        const bal = await L.getBalance(W);
        t += 3_100;
        setNow(t);
        const paced = await arena.play(W, { pick: 0, stake: 10, clientSeed: `harness_${game}_fast1`, serverSeedHash: hash });
        hash = paced.nextServerSeedHash;
        net += paced.win - paced.stake;
        rounds++;
        const fast = await rejects(arena.play(W, { pick: 0, stake: 10, clientSeed: `harness_${game}_fast2`, serverSeedHash: hash }), { status: 429 });
        assert.ok(fast instanceof ArenaPlayError);
        assert.equal(fast.body.code, "rate-limited");
        // a stake that isn't a step is refused before anything moves
        t += 3_100;
        setNow(t);
        const odd = await rejects(arena.play(W, { pick: 0, stake: 33, clientSeed: `harness_${game}_odd`, serverSeedHash: hash }), { status: 400 });
        assert.equal(odd.body.code, "bad-request");
        const balAfter = await L.getBalance(W);
        assert.equal(balAfter - bal, paced.win - 10, "only the paced round moved points; the 429 and the bad stake moved nothing");
        // boards: season "with games" net and the weekly game board
        assert.equal((await season.myRank(W, 8)).games, net, `${game}: season game net`);
        const row = (await gw.weekBoard(week, 100)).find((x) => x.address === W.toLowerCase() || x.address === W);
        assert.ok(row, `${game}: on the weekly board`);
        assert.equal(row.net, net);
        assert.equal(row.rounds, rounds);
      }
    });

  // ── 42-day simulations on a fresh in-memory store (memory mode only: ~100k payouts) ──
  async function simulate(n, label, { surgeDay = -1 } = {}) {
    const { MemoryStore } = await load("lib/points/store.ts");
    const saved = globalThis.__simpPointsStore;
    globalThis.__simpPointsStore = new MemoryStore();
    const st = store();
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const wallets = Array.from({ length: n }, () => addr());
    wallets.forEach((w, i) => (i % 2 === 0 ? tgLinks.add(w) : tgLinks.delete(w)));
    const cap = config.instantCap("active", 1);
    const days = [];
    let exhausted = 0;
    try {
      for (let d = 0; d < 42; d++) {
        setNow(S1 + d * DAY + 3600_000);
        await pace.closeDueDays({ deadline: Date.now() + 600_000 });
        const pd = await pace.paceDay("active");
        const ck = config.checkinReward(1, Math.min(d + 1, 11));
        const post = config.scaledReward(5000, 1);
        let sample = 0;
        for (let i = 0; i < n; i++) {
          const w = wallets[i];
          const surge = d === surgeDay;
          const acts = [];
          if (surge || rnd() < 0.8) acts.push(["checkin", ck]);
          const posts = surge ? 3 : Math.floor(rnd() * 3); // 0–2 a day, everyone ×3 on a surge
          for (let k = 0; k < posts; k++) acts.push(["x_post", post]);
          if (rnd() < 1 / 30) acts.push(["alpha", 30_000]);
          for (let j = 0; j < acts.length; j++) {
            const [reason, base] = acts[j];
            try {
              const r = await activity.payActivity("active", w, base, reason, `sim:${d}:${i}:${j}`);
              if (i === 1) sample += r.entry.amount;
            } catch (e) {
              if (e.code === "pool_exhausted") exhausted++;
              else throw e;
            }
          }
        }
        days.push({ d: d + 1, day: pd.day, allowance: pd.allowance, rate: pd.rate, sampleInstant: sample, sampleWallet: wallets[1] });
      }
      setNow(S1 + 42 * DAY + 3600_000);
      await pace.closeDueDays({ deadline: Date.now() + 600_000 });
      for (const x of days) {
        const plan = await st.get(K.paceClose(1, "active", x.day));
        x.participants = plan.participants;
        x.paid = plan.instantPaid + plan.sharesTotal;
        x.capped = plan.capped;
        x.walletCap = plan.walletCap;
        assert.ok(plan.shares.every(([, v]) => v <= plan.walletCap), `day ${x.d}: no share above the 5% cap`);
        const shareRow = plan.shares.find(([a]) => a === x.sampleWallet);
        x.sampleTotal = x.sampleInstant + (shareRow ? shareRow[1] : 0);
      }
      const paid = await st.num(K.pool(1, "active"));
      return { label, n, cap, paid, exhausted, days };
    } finally {
      globalThis.__simpPointsStore = saved;
    }
  }

  const fmt = (v) => Math.round(v).toLocaleString("en-US");
  const sims = {};
  for (const [n, opts] of [[100, {}], [421, { surgeDay: 20 }], [1000, {}]]) {
    await scenario(`42-day pace sim, ${n} wallets (half Telegram 3x${opts.surgeDay ? ", a surge on day 21" : ""}): budget lasts, cap holds`, async () => {
      if (MODE !== "memory") return console.log("        (skipped on Upstash: ~100k payouts)");
      const r = await simulate(n, `${n}`, opts);
      sims[n] = r;
      assert.equal(r.exhausted, 0, "never pool_exhausted");
      assert.ok(r.paid <= r.cap, `paid ${r.paid} ≤ cap ${r.cap}`);
      assert.ok(r.paid >= r.cap * 0.97, `uses the budget: ${r.paid} of ${r.cap}`);
      for (const x of r.days) {
        assert.ok(x.paid <= x.allowance, `day ${x.d}: paid ${x.paid} ≤ allowance ${x.allowance}`);
        assert.ok(x.allowance > 0 && x.paid > 0, `day ${x.d} still pays`);
      }
      const spread = Math.max(...r.days.map((x) => x.allowance)) / Math.min(...r.days.map((x) => x.allowance));
      assert.ok(spread < 1.2, `allowance stays level across the season (max/min ${spread.toFixed(2)})`);
      if (opts.surgeDay >= 0) {
        const s0 = r.days[opts.surgeDay - 1], s1 = r.days[opts.surgeDay];
        assert.ok(s1.participants >= s0.participants && s1.paid <= s1.allowance, "the surge day still pays only its allowance");
        assert.ok(r.days[opts.surgeDay + 1].rate < s1.rate, "the day after a surge pays a smaller instant slice");
      }
    });
  }
  for (const n of [100, 1000]) {
    if (sims[n]) {
      const c = sims[n].days.reduce((a, x) => a + x.capped, 0);
      console.log(`        ${n} wallets: used ${((sims[n].paid / sims[n].cap) * 100).toFixed(2)}% of the instant budget, ${c} wallet-days capped`);
    }
  }
  if (sims[421]) {
    console.log("\n        421 wallets, active pool, season 1 (sample wallet = one Telegram-free holder):");
    for (const x of sims[421].days.filter((d) => [1, 2, 7, 21, 22, 35, 42].includes(d.d))) {
      console.log(
        `        day ${String(x.d).padStart(2)}: allowance ${fmt(x.allowance)} · max/wallet ${fmt(x.walletCap)} · ${x.participants} simps (${x.capped} capped) · paid ${fmt(x.paid)} · rate ${x.rate.toFixed(4)} · sample ${fmt(x.sampleInstant)} now + share = ${fmt(x.sampleTotal)}`,
      );
    }
  }

}

// ─────────────────────────── cleanup ───────────────────────────

async function cleanupUpstash() {
  assert.ok(/^test:[0-9a-f]{12}:$/.test(PREFIX), "refusing to clean up without a test prefix");
  const { Redis } = require("@upstash/redis");
  const r = new Redis({ url: URL_ENV, token: TOKEN_ENV });
  let cursor = "0";
  let deleted = 0;
  do {
    const [next, keys] = await r.scan(cursor, { match: `${PREFIX}*`, count: 500 });
    const mine = keys.filter((k) => k.startsWith(PREFIX));
    if (mine.length) deleted += await r.del(...mine);
    cursor = String(next);
  } while (cursor !== "0");
  const [, left] = await r.scan("0", { match: `${PREFIX}*`, count: 500 });
  console.log(`\ncleanup: deleted ${deleted} test keys under ${PREFIX}${left.length ? ` (${left.length} still listed)` : ""}`);
}

// ─────────────────────────── main ───────────────────────────

let crashed = false;
try {
  if (MODE === "gate") await runGate();
  else await runStore();
} catch (e) {
  crashed = true;
  console.error(`\nharness crashed: ${redact(e)}`);
} finally {
  if (MODE === "upstash") {
    try {
      await cleanupUpstash();
    } catch (e) {
      console.error(`cleanup failed: ${redact(e)} — delete keys matching ${PREFIX}* by hand`);
    }
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed${failed ? `, ${failed} failed` : ""} (${MODE})`);
process.exit(crashed || failed ? 1 : 0);
