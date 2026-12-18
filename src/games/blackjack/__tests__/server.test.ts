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
  assert.ok(await kv.get(`bj:live:${addr}`), "the hand stays live");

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
  assert.equal(await kv.get(`bj:live:${addr}`), null, "table cleared");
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
    // the live hand's TTL (7 days after its last move) clears the table; the payout stays on record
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
