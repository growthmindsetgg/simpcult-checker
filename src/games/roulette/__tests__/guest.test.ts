import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { verifySpin } from "../fair";
import { guestRoulette } from "../ui/guestRoulette";
import { createGuestStore, finishGuestRound, guestPhase, startGuest, type StorageLike } from "../../shared/guest";

/**
 * Roulette for a guest (ui/guestRoulette.ts): the server's layout rules and wheel on a local seed,
 * one spin recorded with its result, at most 1,000 pretend points on the felt, no request made.
 */
const T0 = 1_750_000_000_000;
const SEED = "guest-seed-0002";

function table() {
  const map = new Map<string, string>();
  const st: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
  const store = createGuestStore(() => st);
  assert.ok(store.update((s) => startGuest(s, "Wheel Simp", T0)).ok);
  return { st, store, api: guestRoulette(store, () => T0 + 1) };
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
  assert.deepEqual(calls, [], "the guest table made a request");
});

describe("guest roulette", () => {
  it("one spin: real pocket and payouts, verifiable, recorded, nothing credited", async () => {
    const { store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    const bets = [
      { spot: "red", amount: 100 },
      { spot: "dozen:2", amount: 25 },
    ];
    const r = await api.spin(bets, SEED, s.data.serverSeedHash!);
    assert.ok(r.ok);
    const v = await verifySpin({ serverSeed: r.data.serverSeed, serverSeedHash: r.data.serverSeedHash, clientSeed: SEED, nonce: r.data.nonce, bets: r.data.bets, pocket: r.data.pocket, totalWin: r.data.totalWin });
    assert.ok(v.hashOk && v.outcomeOk);
    assert.equal(r.data.total, 125);
    assert.equal(r.data.balance, 875 + r.data.totalWin, "the readout adds the win up");
    assert.equal(store.get()?.balance, 875, "the stored points never get it");
    const g = store.get();
    assert.equal(guestPhase(g), "settled");
    assert.equal(g?.round?.returned, r.data.totalWin);
    assert.ok(store.update((x) => finishGuestRound(x, T0 + 5)).ok);
    // tries two and three: a fresh seed each spin (so no number is carried over), then locked
    const seeds = new Set([r.data.serverSeed]);
    let next = r.data.nextServerSeedHash!;
    for (let k = 2; k <= 3; k++) {
      const x = await api.spin([{ spot: "black", amount: 1_000 }], SEED, next);
      assert.ok(x.ok, `try ${k} on the full 1,000`);
      seeds.add(x.data.serverSeed);
      next = x.data.nextServerSeedHash!;
      assert.ok(store.update((y) => finishGuestRound(y, T0 + 5 + k)).ok);
    }
    assert.equal(seeds.size, 3);
    const again = await api.spin([{ spot: "black", amount: 10 }], SEED, next);
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.err.error, /guest tries here are used/);
  });

  it("more than 1,000 on the felt is refused (the table's own 10,000 limit is higher)", async () => {
    const { store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    const r = await api.spin(
      [
        { spot: "red", amount: 1_000 },
        { spot: "low", amount: 10 },
      ],
      SEED,
      s.data.serverSeedHash!,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.err.error, /more than your 1,000 pretend points/);
    assert.equal(guestPhase(store.get()), "ready");
    const max = await api.spin([{ spot: "red", amount: 1_000 }], SEED, s.data.serverSeedHash!);
    assert.ok(max.ok);
    assert.equal(max.data.balance, max.data.totalWin);
    assert.equal(store.get()?.balance, 0);
  });

  it("a reload after the spin can't buy another", async () => {
    const { st, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    assert.ok((await api.spin([{ spot: "red", amount: 10 }], SEED, s.data.serverSeedHash!)).ok);
    const reloaded = guestRoulette(createGuestStore(() => st));
    const s2 = await reloaded.state();
    assert.ok(s2.ok);
    assert.equal((await reloaded.spin([{ spot: "red", amount: 10 }], SEED, s2.data.serverSeedHash!)).ok, false);
  });

  it("a bad layout or stale commitment writes nothing", async () => {
    const { store, api } = table();
    const s = await api.state();
    assert.ok(s.ok);
    assert.equal((await api.spin([], SEED, s.data.serverSeedHash!)).ok, false);
    assert.equal((await api.spin([{ spot: "nowhere", amount: 10 }], SEED, s.data.serverSeedHash!)).ok, false);
    const stale = await api.spin([{ spot: "red", amount: 10 }], SEED, "11".repeat(32));
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.err.code, "stale-commit");
    assert.equal(guestPhase(store.get()), "ready");
  });
});
