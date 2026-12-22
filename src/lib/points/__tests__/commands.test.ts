/**
 * What the Points page costs in Redis commands. The database plan has a monthly command budget, and
 * running through it takes the whole site down (2026-12-22), so these ceilings are part of the
 * contract: a change that adds commands per view has to raise the number here on purpose.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { MemoryStore, type PointsStore } from "../store";
import { K } from "../keys";
import { SHARE_BUCKETS, endPot, previousUtcDay, seasonAt, seasonBounds, utcDay } from "../config";
import { getBalance } from "../ledger";
import { checkinStatus } from "../checkin";
import { walletProfile } from "../eligibility";
import { holdingStatus } from "../holding";
import { closeDueDays, paceDay, quote, todayPool } from "../pace";
import { maybeSnapshot, snapshotCount } from "../snapshots";
import { capsLeft, mySubmissions, seasonPostStatus } from "../submissions";
import { leaderboard, myRank, projection, seasonOverview } from "../season";
import { publicNameInfo, telegramStanding } from "../telegram";
import { forfeitedSet } from "../forfeit";
import { welcomeStatus } from "../welcome";
import { simpDayStatus } from "../simpday";
import { getHandle, verifiedHandle } from "../xhandle";

const A = `0x${"a1".repeat(20)}`;
let calls: string[] = [];
let mem: MemoryStore;

/** counts what Upstash bills (saddEach: one per member, + 1 to expire; a script: itself + its calls) */
function counting(m: MemoryStore): PointsStore {
  return new Proxy(m, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        const n = p === "saddEach" ? (args[1] as string[]).length + (args[2] ? 1 : 0) : p === "apply" ? 12 : p === "countOnce" ? 4 : p === "lpush" ? 2 : 1;
        for (let i = 0; i < n; i++) calls.push(`${String(p)} ${String(args[0])}`);
        return (v as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}
async function cost(name: string, fn: () => Promise<unknown>): Promise<number> {
  calls = [];
  await fn();
  if (process.env.SHOW_COST) console.log(`COST ${name}: ${calls.length}`);
  return calls.length;
}

const POSTERS = 200;

beforeEach(async () => {
  mem = new MemoryStore();
  globalThis.__simpPointsStore = counting(mem);
  const s = seasonAt();
  await mem.set(K.owners(), { [A]: [7, 8] });
  await mem.set(K.txCount(A), "120");
  await mem.set(K.ref("e", A, `welcome:${A}`), { amount: 1, ts: 1 });
  await mem.zadd(K.lbBucket(s, "active"), 500, A);
  await mem.incrby(K.pool(s, "active"), 50_000);
  for (let i = 0; i < POSTERS; i++) {
    const p = `0x${i.toString(16).padStart(40, "0")}`;
    await mem.saddEach(K.seasonPosters(s), [p]);
    await mem.zadd(K.lbBucket(s, "active"), 100, p);
  }
  for (let i = 0; i < 20; i++) {
    await mem.zadd(K.subsUser(A), i, `sub-${i}`);
    await mem.set(K.sub(`sub-${i}`), { id: `sub-${i}`, kind: "x_post", status: "approved", season: s, createdAt: i });
  }
  let d = utcDay();
  for (const b of SHARE_BUCKETS) await paceDay(b);
  for (let i = 0; i < 3; i++) {
    d = previousUtcDay(d);
    if (Date.parse(`${d}T00:00:00Z`) < seasonBounds(s).start) break;
    for (const b of SHARE_BUCKETS) {
      await mem.set(K.paceDay(s, b, d), { season: s, bucket: b, day: d, allowance: 100 });
      await mem.set(K.paceClose(s, b, d), { done: true, shares: [] });
    }
  }
});

/** what GET /api/points/me reads for a holder (src/app/api/points/me/route.ts) */
async function meReads() {
  const s = seasonAt();
  const p = await walletProfile(A, { withTx: true });
  await welcomeStatus(p);
  await Promise.all([
    getBalance(A), checkinStatus(A), getHandle(A), verifiedHandle(A), capsLeft(A), mySubmissions(A, 20), myRank(A),
    telegramStanding(A), seasonPostStatus(A, s), holdingStatus(A, s), snapshotCount(s), projection(A, s), simpDayStatus(A),
  ]);
  await Promise.all([todayPool("active", A), quote("active", 10, A), quote("active", 10, A)]);
}

describe("Redis commands per view", { skip: seasonAt() < 1 }, () => {
  it("season meters: a handful, once a minute for everyone (the CDN keeps the answer)", async () => {
    await seasonOverview();
    assert.ok((await cost("season", () => seasonOverview())) <= 10);
  });

  it("the board: three, however many wallets are on it", async () => {
    const n = await cost("board", async () => {
      const rows = await leaderboard();
      await forfeitedSet();
      await publicNameInfo(rows.map((r) => r.address));
    });
    assert.ok(n <= 4, `${n}`);
  });

  it("the signed-in desk: under 40, and no more with 200 posters than with none", async () => {
    await meReads(); // a fresh instance also reads the day's pot record, once
    const withPosters = await cost("me, 200 posters", meReads);
    await mem.del(K.seasonPosters(seasonAt()));
    const without = await cost("me, no posters", meReads);
    assert.ok(withPosters <= 40, `${withPosters}: ${calls.join(", ")}`);
    assert.ok(withPosters - without <= 1, `${withPosters} vs ${without}`);
  });

  it("closed days and taken snapshots are never read twice on one instance", async () => {
    await closeDueDays();
    assert.equal(await cost("closeDueDays, again", () => closeDueDays()), 0);
    await mem.incrby(K.snapCount(seasonAt()), 1_000);
    globalThis.__simpSnapCheckedAt = undefined;
    await maybeSnapshot();
    globalThis.__simpSnapCheckedAt = undefined;
    assert.equal(await cost("maybeSnapshot, again", () => maybeSnapshot()), 0);
  });

  it("an open day is still closed after an earlier pass saw the others done", async () => {
    await closeDueDays();
    const s = seasonAt();
    const y = previousUtcDay(utcDay());
    if (Date.parse(`${y}T00:00:00Z`) < seasonBounds(s).start) return;
    globalThis.__simpPointsStore = counting(mem); // a new instance: nothing remembered
    await mem.del(K.paceClose(s, "active", y));
    assert.deepEqual(await closeDueDays(), { closed: 1, pending: 0 });
    assert.deepEqual(await closeDueDays(), { closed: 0, pending: 0 });
  });

  it("batched reads give the same numbers: the projection splits the pot by share of the basis", async () => {
    const s = seasonAt();
    const p = await projection(A);
    assert.equal(p.posters, POSTERS);
    assert.equal(p.earned.active, 500);
    // 500 of 500 + 200 × 100
    assert.equal(p.share.active, Math.floor((endPot("active", s, 50_000) * 500) / 20_500));
    const o = await seasonOverview();
    assert.equal(o.buckets.find((b) => b.bucket === "active")?.instantPaid, 50_000);
    assert.equal((await mySubmissions(A, 20)).length, 20);
  });

  it("mget and nums answer what get and num would, missing keys included", async () => {
    await mem.set("t:n", "5");
    await mem.set("t:o", { a: 1 });
    await mem.set("t:s", "2026-12-22");
    const keys = ["t:n", "t:missing", "t:o", "t:s"];
    assert.deepEqual(await mem.mget(keys), await Promise.all(keys.map((k) => mem.get(k))));
    assert.deepEqual(await mem.nums(["t:n", "t:missing"]), [5, 0]);
    assert.deepEqual(await mem.mget([]), []);
  });
});

describe("when the database refuses everything (monthly command limit)", () => {
  it("answers 503 storage-limit, which the site shows as a pause, not a crash", async () => {
    const { fail } = await import("../http");
    const e = new Error('ERR max requests limit exceeded. Limit: 500000, Usage: 500000. command was: ["get","x"]');
    const log = console.error;
    console.error = () => {};
    try {
      const r = fail(e);
      assert.equal(r.status, 503);
      assert.equal(((await r.json()) as { code: string }).code, "storage-limit");
      assert.equal(fail(new Error("anything else")).status, 500);
    } finally {
      console.error = log;
    }
  });
});

describe("reads at the same moment", () => {
  it("travel as one MGET, each caller gets its own values, and a read after a write sees it", async () => {
    const { UpstashStore } = await import("../store");
    const m = new Map<string, unknown>([["a", 1], ["b", { x: 2 }]]);
    const sent: string[] = [];
    const fake = {
      get: async (k: string) => (sent.push("GET"), m.get(k) ?? null),
      mget: async (...k: string[]) => (sent.push("MGET"), k.map((x) => m.get(x) ?? null)),
      set: async (k: string, v: unknown) => (sent.push("SET"), m.set(k, v), "OK"),
    };
    const s = new UpstashStore(fake as never);
    const [a, two, b, none, n] = await Promise.all([s.get("a"), s.mget(["b", "nope"]), s.get("b"), s.get("gone"), s.num("a")]);
    assert.deepEqual([a, two, b, none, n], [1, [{ x: 2 }, null], { x: 2 }, null, 1]);
    assert.deepEqual(sent, ["MGET"]);
    await s.set("a", "9");
    assert.equal(await s.get("a"), "9");
    assert.deepEqual(sent, ["MGET", "SET", "GET"]);
  });
  it("a refused read reaches every caller", async () => {
    const { UpstashStore } = await import("../store");
    const no = async () => {
      throw new Error("ERR max requests limit exceeded");
    };
    const s = new UpstashStore({ get: no, mget: no } as never);
    const r = await Promise.allSettled([s.get("a"), s.get("b"), s.num("c")]);
    assert.ok(r.every((x) => x.status === "rejected"));
    await assert.rejects(s.get("a"), /limit exceeded/);
  });
});
