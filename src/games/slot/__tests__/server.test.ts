import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

const { getState, spin, SpinError } = await import("@/games/slot/server");
const points = await import("@/lib/points");

/** spin until one pays (the slot hits often), clearing the pacing keys between spins */
async function spinUntilWin(addr: string, kv: ReturnType<typeof freshStores>["kv"], hash: string) {
  for (let i = 0; i < 400; i++) {
    await kv.del(`slot:last:${addr}`);
    for (const k of await kv.keys(`slot:rl:${addr}:`)) await kv.del(k);
    const r = await spin(addr, { bet: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash });
    if (r.totalWin > 0) return r;
    hash = r.nextServerSeedHash!;
  }
  throw new Error("no win in 400 spins");
}

test("slot: a win whose credit fails is kept and paid by the next state load, never dropped", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(1);
  await points.credit(addr, 100_000, "test:fund", "fund");
  let state = await getState(addr);

  // every credit fails until the switch is turned off (both in-request attempts included)
  pts.failCredits = 1_000;
  const before = await points.getBalance(addr);
  const won = await spinUntilWin(addr, kv, state.serverSeedHash!);
  assert.equal(won.creditPending, true, "the response says the win is still to come");
  const unpaid = await points.getBalance(addr);
  assert.ok(unpaid < before, "stakes were taken");

  // the spin is still open: no done record, the run is kept for the retry
  assert.equal(await kv.get(`slot:done:${addr}:${won.serverSeedHash}`), null);
  assert.ok(await kv.get(`slot:run:${addr}`), "run record kept");

  // a new spin can't start (and so can't overwrite the run) while the win is unpaid
  await kv.del(`slot:last:${addr}`);
  await assert.rejects(
    spin(addr, { bet: 10, clientSeed: "another-seed-1", serverSeedHash: won.nextServerSeedHash! }),
    (e: unknown) => e instanceof SpinError && (e.status === 409 || e.status === 503),
  );

  // points come back; the interrupted spin is finished on the next state load (once it's orphaned)
  pts.failCredits = 0;
  const run = (await kv.get<{ at: number }>(`slot:run:${addr}`))!;
  await kv.set(`slot:run:${addr}`, { ...run, at: Date.now() - 60_000 });
  state = await getState(addr);
  assert.equal(state.balance, unpaid + won.totalWin, "the win landed exactly once");
  assert.equal(await kv.get(`slot:run:${addr}`), null, "run cleared");
  assert.ok(state.serverSeedHash, "a fresh commitment is offered");
  assert.equal(state.recent[0]?.spinId, won.spinId);

  // a repeat of the original request replays it without paying again
  const again = await spin(addr, { bet: 10, clientSeed: won.clientSeed, serverSeedHash: won.serverSeedHash });
  assert.equal(again.replayed, true);
  assert.equal(await points.getBalance(addr), unpaid + won.totalWin);
});

test("slot: a win that pays at once is marked done and replays without paying twice", async () => {
  const { kv } = freshStores();
  const addr = wallet(2);
  await points.credit(addr, 100_000, "test:fund", "fund");
  const state = await getState(addr);
  const won = await spinUntilWin(addr, kv, state.serverSeedHash!);
  assert.equal(won.creditPending, undefined);
  assert.ok(await kv.get(`slot:done:${addr}:${won.serverSeedHash}`));
  assert.equal(await kv.get(`slot:run:${addr}`), null);
  const bal = await points.getBalance(addr);
  const again = await spin(addr, { bet: 10, clientSeed: won.clientSeed, serverSeedHash: won.serverSeedHash });
  assert.equal(again.replayed, true);
  assert.equal(await points.getBalance(addr), bal);
});

test("slot: a credit that keeps failing can't hold the machine for good: the run expires after a day", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(3);
  await points.credit(addr, 100_000, "test:fund", "fund");
  const state = await getState(addr);
  pts.failCredits = 1_000_000;
  const won = await spinUntilWin(addr, kv, state.serverSeedHash!);
  assert.equal(won.creditPending, true);
  assert.equal((await getState(addr)).serverSeedHash, null, "held while the win is unpaid");

  // a day later (RUN_TTL) the run record is gone: the player can spin again, and the unpaid win
  // is still on record for reconciliation
  const realNow = Date.now;
  try {
    const later = realNow() + 25 * 60 * 60 * 1000;
    Date.now = () => later;
    const after = await getState(addr);
    assert.ok(after.serverSeedHash, "a fresh commitment: the machine is free");
    assert.equal(await kv.get(`slot:run:${addr}`), null);
    const owed = await kv.get<{ address: string; amount: number }>(`slot:pending:${won.spinId}`);
    assert.equal(owed?.address, addr);
    assert.equal(owed?.amount, won.totalWin);
  } finally {
    Date.now = realNow;
  }
});

test("slot: a credit the ledger itself refuses is final (logged), not retried forever", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(4);
  await points.credit(addr, 100_000, "test:fund", "fund");
  const state = await getState(addr);
  pts.failWith = "refused";
  pts.failCredits = 1_000_000;
  const won = await spinUntilWin(addr, kv, state.serverSeedHash!);
  assert.equal(won.creditPending, true);
  assert.ok(await kv.get(`slot:done:${addr}:${won.serverSeedHash}`), "marked done");
  assert.equal(await kv.get(`slot:run:${addr}`), null, "the machine is free");
  assert.ok(await kv.get(`slot:pending:${won.spinId}`), "the unpaid win is on record");
  assert.ok((await getState(addr)).serverSeedHash);
});
