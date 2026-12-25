import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

const { getState, dealHand, takeAction, TableError } = await import("@/games/blackjack/server");
const points = await import("@/lib/points");

type KV = ReturnType<typeof freshStores>["kv"];
type Hand = Awaited<ReturnType<typeof dealHand>>;

async function unpace(kv: KV) {
  for (const k of await kv.keys("rl:bj-")) await kv.del(k);
  globalThis.__simpRlBlocked?.clear();
}

/** deal and stand until a hand pays something back (a win or a push) */
async function playUntilPaid(addr: string, kv: KV, hash: string, nonce: number): Promise<Hand> {
  for (let i = 0; i < 200; i++) {
    await unpace(kv);
    let h = await dealHand(addr, { bet: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash, nonce });
    while (h.table.phase !== "done") h = await takeAction(addr, { handId: h.handId, seq: h.table.seq, action: "stand" });
    if (h.table.hands.some((x) => (x.payout ?? 0) > 0)) return h;
    hash = h.nextServerSeedHash!;
    nonce = h.nextNonce!;
  }
  throw new Error("no paid hand in 200 deals");
}

test("blackjack: a payout whose credit fails keeps the hand on the table until it is paid", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(31);
  await points.credit(addr, 100_000, "test:fund", "fund");
  let state = await getState(addr);
  pts.failCredits = 1_000;

  const paid = await playUntilPaid(addr, kv, state.serverSeedHash!, state.nonce!);
  assert.equal(paid.creditPending, true);
  const owed = paid.table.hands.reduce((a, x) => a + (x.payout ?? 0), 0);
  const unpaid = await points.getBalance(addr);
  assert.equal(await kv.get(`bj:done:${addr}:${paid.handId}`), null, "not marked done");
  assert.ok(await kv.hget(`bj:table:${addr}`, "live"), "the hand stays live");

  // no new hand over the unpaid one
  await unpace(kv);
  await assert.rejects(
    dealHand(addr, { bet: 10, clientSeed: "another-seed-1", serverSeedHash: paid.nextServerSeedHash!, nonce: paid.nextNonce! }),
    (e: unknown) => e instanceof TableError && e.status === 409,
  );
  assert.equal(await points.getBalance(addr), unpaid, "still unpaid while credits fail");

  pts.failCredits = 0;
  state = await getState(addr);
  assert.equal(state.balance, unpaid + owed, "paid exactly once");
  assert.equal(await kv.hget(`bj:table:${addr}`, "live"), null, "table cleared");
  assert.ok(await kv.get(`bj:done:${addr}:${paid.handId}`), "now done");
  state = await getState(addr);
  assert.equal(state.balance, unpaid + owed, "a second load pays nothing more");
});

test("blackjack: a payout that keeps failing can't hold the table for good: the hand expires", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(32);
  await points.credit(addr, 100_000, "test:fund", "fund");
  const state = await getState(addr);
  pts.failCredits = 1_000_000;
  const paid = await playUntilPaid(addr, kv, state.serverSeedHash!, state.nonce!);
  assert.equal(paid.creditPending, true);
  const realNow = Date.now;
  try {
    // the live hand's TTL (7 days after the deal) clears the table; the payout stays on record
    const later = realNow() + 8 * 24 * 60 * 60 * 1000;
    Date.now = () => later;
    const after = await getState(addr);
    assert.equal(after.hand, null);
    assert.ok(after.serverSeedHash, "a fresh commitment: the table is free");
    assert.ok(await kv.get(`bj:pending:${paid.handId}:p0`) || await kv.get(`bj:pending:${paid.handId}:p1`), "the unpaid payout is on record");
  } finally {
    Date.now = realNow;
  }
});

const live = (kv: KV, addr: string) => kv.hget<Record<string, unknown>>(`bj:table:${addr}`, "live");

/** a funded wallet with a hand on the table that still waits for its first move */
async function openHand(addr: string, kv: KV): Promise<Hand> {
  await points.credit(addr, 100_000, "test:fund", `fund:${addr}`);
  let { serverSeedHash: hash, nonce } = await getState(addr);
  for (let i = 0; i < 200; i++) {
    await unpace(kv);
    const h = await dealHand(addr, { bet: 10, clientSeed: `open-${i}-abcdef`, serverSeedHash: hash!, nonce: nonce! });
    if (h.table.phase !== "done") return h;
    hash = h.nextServerSeedHash!;
    nonce = h.nextNonce!;
  }
  throw new Error("no open hand in 200 deals");
}

const stand = (addr: string, h: Hand, ip?: string) => takeAction(addr, { handId: h.handId, seq: h.table.seq, action: "stand", ip });
const refused = (status: number, code: string) => (e: unknown) => e instanceof TableError && e.status === status && e.body.code === code;

/** run `fn` with the clock standing still at `at` */
async function atTime(at: number, fn: () => Promise<void>) {
  const realNow = Date.now;
  Date.now = () => at;
  try {
    await fn();
  } finally {
    Date.now = realNow;
  }
}

test("blackjack: a slow request saves nothing once the table has passed to the next one", async () => {
  const { kv } = freshStores();
  const addr = wallet(33);
  const h = await openHand(addr, kv);

  const write = kv.hwriteIf.bind(kv);
  let go = () => {};
  let reached = () => {};
  const gate = new Promise<void>((r) => (go = r));
  const waiting = new Promise<void>((r) => (reached = r));
  kv.hwriteIf = async (...a) => {
    kv.hwriteIf = write;
    reached();
    await gate;
    return write(...a);
  };
  const slow = assert.rejects(stand(addr, h), refused(409, "busy"));
  await waiting;
  await kv.del(`{bj:table:${addr}}:lock`); // its time ran out

  const over = await stand(addr, h);
  assert.equal(over.table.phase, "done");
  const paid = await points.getBalance(addr);
  go();
  await slow;
  assert.equal(await live(kv, addr), null, "the finished hand stays off the table");
  const state = await getState(addr);
  assert.equal(state.hand, null);
  assert.equal(state.balance, paid);
});

test("blackjack: a hand dealt before the table moved is played to its end, a settled one doesn't return", async () => {
  await atTime(Date.UTC(2027, 0, 5), async () => {
    const { kv } = freshStores();
    const addr = wallet(34);
    const h = await openHand(addr, kv);
    const old = await live(kv, addr);
    await kv.del(`bj:table:${addr}`);
    await kv.set(`bj:live:${addr}`, old, 1_000);

    const state = await getState(addr);
    assert.equal(state.hand?.handId, h.handId);
    assert.equal(await kv.get(`bj:live:${addr}`), null, "moved over");
    const over = await stand(addr, h);
    assert.equal(over.table.phase, "done");
    const paid = await points.getBalance(addr);

    await kv.set(`bj:live:${addr}`, old, 1_000);
    const after = await getState(addr);
    assert.equal(after.hand, null);
    assert.equal(after.balance, paid);
    assert.equal(await kv.get(`bj:live:${addr}`), null, "dropped");
  });
});

test("blackjack: a hand in the old place moves only under its old lock, and as it stands then", async () => {
  await atTime(Date.UTC(2027, 0, 5), async () => {
    const { kv } = freshStores();
    const addr = wallet(77);
    const h = await openHand(addr, kv);
    const old = await live(kv, addr);
    await kv.del(`bj:table:${addr}`);
    await kv.set(`bj:live:${addr}`, old, 1_000);

    // the earlier version is on a move: the hand stays where it is
    await kv.set(`bj:lock:${addr}`, "theirs", 8);
    await assert.rejects(stand(addr, h), (e: unknown) => e instanceof TableError && e.status === 409 && e.body.code === "busy");
    assert.ok(await kv.get(`bj:live:${addr}`));
    assert.equal(await live(kv, addr), null);
    assert.equal(await kv.get(`bj:lock:${addr}`), "theirs", "their lock is left alone");
    await kv.del(`bj:lock:${addr}`);

    // it ended there just before the lock was free: nothing moves
    const setnx = kv.setnx.bind(kv);
    kv.setnx = async (k: string, v: unknown, ttl?: number) => {
      if (k === `bj:lock:${addr}`) await kv.del(`bj:live:${addr}`);
      return setnx(k, v, ttl);
    };
    await stand(addr, h).catch(() => {});
    kv.setnx = setnx;
    assert.equal(await live(kv, addr), null);
    assert.equal(await kv.get(`bj:lock:${addr}`), null, "and the lock is free again");

    await kv.set(`bj:live:${addr}`, old, 1_000);
    assert.equal((await stand(addr, h)).table.phase, "done");
    assert.equal(await kv.get(`bj:lock:${addr}`), null);
  });
});

test("blackjack: moves that don't fit the table are answered from memory after a while, the next right move always counts", async () => {
  await atTime(Date.UTC(2027, 0, 5), async () => {
    const { kv, total } = freshStores();
    const addr = wallet(35);
    const h = await openHand(addr, kv);
    const other = { ...h, handId: `bj-${"0".repeat(32)}` };

    for (let i = 0; i < 31; i++) await assert.rejects(stand(addr, other, "10.0.0.1"), refused(409, "no-hand"));
    await assert.rejects(stand(addr, other, "10.0.0.1"), refused(409, "no-hand"), "one more is looked up");
    const before = total();
    for (let i = 0; i < 50; i++) await assert.rejects(stand(addr, other, "10.0.0.1"), refused(429, "rate-limited"));
    assert.equal(total(), before, "nothing asked of the store");

    const over = await stand(addr, h, "10.0.0.1");
    assert.equal(over.table.phase, "done");
    // and the next hand starts clean
    await unpace(kv);
    const next = await dealHand(addr, { bet: 10, clientSeed: "next-abcdef", serverSeedHash: over.nextServerSeedHash!, nonce: over.nextNonce! });
    if (next.table.phase !== "done") assert.equal((await stand(addr, next, "10.0.0.1")).table.phase, "done");
  });
});

test("blackjack: a busy address never stands in the way of another wallet on it", async () => {
  await atTime(Date.UTC(2027, 0, 5), async () => {
    const { kv } = freshStores();
    const ip = "10.0.0.2";
    const none = { handId: `bj-${"0".repeat(32)}`, table: { seq: 0 } } as Hand;
    for (let n = 0; n < 16; n++) for (let i = 0; i < 20; i++) await assert.rejects(stand(wallet(500 + n), none, ip));
    const addr = wallet(36);
    const h = await openHand(addr, kv);
    // one slip of its own, then the right move
    await assert.rejects(takeAction(addr, { handId: h.handId, seq: 5, action: "stand", ip }), refused(409, "stale-seq"));
    assert.equal((await stand(addr, h, ip)).table.phase, "done");
  });
});
