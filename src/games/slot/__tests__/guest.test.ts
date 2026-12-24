import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { verifySpin } from "../fair";
import { guestSlot } from "../ui/guestSlot";
import { createGuestStore, finishGuestRound, guestPhase, startGuest, type StorageLike } from "../../shared/guest";

/**
 * The machine for a guest (ui/guestSlot.ts): the real engine on a local seed, one spin recorded
 * with its result, the spin verifiable like a real one, and no request made.
 */
const T0 = 1_750_000_000_000;
const SEED = "guest-seed-0001";

function table(name = "Reel Simp") {
  const map = new Map<string, string>();
  const st: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  const store = createGuestStore(() => st);
  const r = store.update((s) => startGuest(s, name, T0));
  assert.ok(r.ok);
  return { st, store, api: guestSlot(store, () => T0 + 1) };
}

const calls: unknown[][] = [];
let realFetch: typeof fetch;
beforeEach(() => {
  calls.length = 0;
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (...a: unknown[]) => {
    calls.push(a);
    throw new Error("no network in guest mode");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  assert.deepEqual(calls, [], "the guest machine made a request");
});

describe("guest slot", () => {
  it("one spin: real outcome, verifiable, recorded with its result, nothing credited", async () => {
    const { store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    assert.equal(s.data.balance, 1_000);
    assert.match(s.data.serverSeedHash ?? "", /^[0-9a-f]{64}$/);
    const r = await api.spin(100, SEED, s.data.serverSeedHash!);
    assert.ok(r.ok);
    const v = await verifySpin({ serverSeed: r.data.serverSeed, serverSeedHash: r.data.serverSeedHash, clientSeed: SEED, bet: 100, stops: r.data.stops, totalWin: r.data.totalWin });
    assert.ok(v.hashOk && v.outcomeOk, "the guest's spin verifies like a real one");
    assert.equal(r.data.balance, 900 + r.data.totalWin, "the readout adds the win up");
    const g = store.get();
    assert.equal(guestPhase(g), "settled");
    assert.equal(g?.round?.game, "slot");
    assert.equal(g?.round?.id, r.data.spinId);
    assert.equal(g?.round?.returned, r.data.totalWin);
    assert.equal(g?.balance, 900, "the stored points never get it");
  });

  it("three spins on fresh seeds, none while a result is up, then locked, a reload included", async () => {
    const { st, store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    const r = await api.spin(50, SEED, s.data.serverSeedHash!);
    assert.ok(r.ok);
    const again = await api.spin(50, SEED, r.data.nextServerSeedHash!);
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.err.error, /last result is still up/);
    assert.ok(store.update((x) => finishGuestRound(x, T0 + 5)).ok);
    const seeds = new Set([r.data.serverSeed]);
    let next = r.data.nextServerSeedHash!;
    for (let k = 2; k <= 3; k++) {
      const x = await api.spin(50, SEED, next);
      assert.ok(x.ok, `try ${k}`);
      seeds.add(x.data.serverSeed);
      next = x.data.nextServerSeedHash!;
      assert.ok(store.update((y) => finishGuestRound(y, T0 + 5 + k)).ok);
    }
    assert.equal(seeds.size, 3);
    assert.equal(guestPhase(store.get()), "locked");
    const locked = await api.spin(50, SEED, next);
    assert.equal(locked.ok, false);
    // the page reloads: a new machine over the same storage
    const reloaded = guestSlot(createGuestStore(() => st));
    const s2 = await reloaded.state();
    assert.ok(s2.ok);
    const fourth = await reloaded.spin(50, SEED, s2.data.serverSeedHash!);
    assert.equal(fourth.ok, false);
    assert.equal(store.get()?.round?.stakes.length, 1);
  });

  it("a stale commitment or a bad request writes nothing and keeps the try", async () => {
    const { store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    const stale = await api.spin(100, SEED, "00".repeat(32));
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.err.code, "stale-commit");
    assert.equal((await api.spin(100, "short", s.data.serverSeedHash!)).ok, false);
    assert.equal((await api.spin(2_500, SEED, s.data.serverSeedHash!)).ok, false);
    assert.equal((await api.spin(15, SEED, s.data.serverSeedHash!)).ok, false);
    assert.equal(guestPhase(store.get()), "ready");
    assert.equal(store.get()?.balance, 1_000);
  });

  it("no guest session: nothing to spin", async () => {
    const map = new Map<string, string>();
    const store = createGuestStore(() => ({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }));
    const api = guestSlot(store);
    const s = await api.state();
    assert.ok(s.ok);
    const r = await api.spin(10, SEED, s.data.serverSeedHash!);
    assert.equal(r.ok, false);
    assert.equal(map.size, 0);
  });
});
