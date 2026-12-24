/**
 * What an action pays on the spot (owner, 2026-12-23): the per-wallet cap belongs to the midnight
 * share only. Before, a wallet at 5% of the day's pot got 1 point for every action until 00:00 UTC,
 * and so did everyone once a quarter of the pot had gone out; players took it for a ban.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { POINTS_CONFIG } = await import("../config");
const { closeDay, instantFor, paceDay, quote, recordActivity, todayPool, walletCap } = await import("../pace");
const { store } = await import("../store");
const { K } = await import("../keys");

// in season 1, on the third UTC day after it started
const { seasonBounds } = await import("../config");
const NOW = seasonBounds(1).start + 2 * 86_400_000 + 10 * 3_600_000;
const p = POINTS_CONFIG.pace;

beforeEach(() => void freshStores());

describe("on-the-spot payouts (pure)", () => {
  const day = { allowance: 40_000, rate: 0.5 };

  it("a quiet day pays units × rate, never more than the units", () => {
    assert.deepEqual(instantFor(1_000, day, 0), { instant: 500, throttled: false });
    assert.equal(instantFor(1_000, { ...day, rate: 1 }, 0).instant, 1_000);
  });

  it("past a quarter of the pot it pays a reduced amount, not a token point", () => {
    const spent = day.allowance * p.instantFraction;
    assert.deepEqual(instantFor(1_000, day, spent), { instant: Math.floor(500 * p.slowShare), throttled: true });
    assert.equal(instantFor(1_000, day, spent - 1).throttled, false);
  });

  it("never pays past the day's pot, and an action is always worth at least its receipt", () => {
    assert.equal(instantFor(1_000, day, day.allowance - 60).instant, 60);
    assert.equal(instantFor(1_000, day, day.allowance).instant, 1);
    assert.equal(instantFor(1_000, day, day.allowance + 500).instant, 1);
    assert.equal(instantFor(1, { ...day, rate: 0.01 }, 0).instant, 1);
  });
});

describe("the wallet cap and the day share", () => {
  for (const bucket of ["active", "amu"] as const) {
    it(`${bucket}: a wallet at its cap keeps earning on the spot; only its midnight share stops`, async () => {
      const day = await paceDay(bucket, NOW);
      const cap = walletCap(day.allowance);
      const [busy, other] = [wallet(1), wallet(2)];
      const before = await quote(bucket, 20_000, NOW);
      await recordActivity(day, busy, 20_000, cap);
      await recordActivity(day, other, 1_000, 10);

      const after = await quote(bucket, 20_000, NOW);
      assert.ok(cap > 1 && before.instant > 1);
      assert.equal(after.throttled, false, "one wallet's cap is far below a quarter of the pot");
      assert.equal(after.instant, before.instant, "the next action pays what the first did, not 1 point");

      const pool = await todayPool(bucket, busy, NOW);
      assert.equal(pool.mine?.roomLeft, 0);
      assert.equal(pool.mine?.provisional, 0);

      assert.equal(await closeDay(1, bucket, day.day), true);
      const plan = await store().get<{ shares: [string, number][] }>(K.paceClose(1, bucket, day.day));
      const share = (a: string) => plan!.shares.find(([x]) => x === a)?.[1] ?? 0;
      assert.equal(share(busy), 0);
      assert.ok(share(other) > 0 && share(other) <= cap);
    });
  }
});
