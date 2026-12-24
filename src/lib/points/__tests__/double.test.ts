/** The holders' 2× on every check-in, and the 2× an admin can approve. One 2× at most, whatever its source. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { publicClient } = await import("@/lib/server/chain");
const { store } = await import("../store");
const { K } = await import("../keys");
const { POINTS_CONFIG, checkinReward, nextUtcMidnight, scaledReward, seasonAt } = await import("../config");
const { checkin } = await import("../checkin");
const { ledger } = await import("../ledger");
const { approve, submit } = await import("../submissions");
const { grantDoubleDay, revokeDoubleDay, simpDayStatus, startSimpDay } = await import("../simpday");

const T0 = Date.parse("2026-12-20T10:00:00.000Z");
const ADMIN = `0x${"ad".repeat(20)}`;
const CHECKIN = (streak = 1) => checkinReward(seasonAt(), streak);
let n = 0;

beforeEach(async () => {
  freshStores();
  mock.timers.enable({ apis: ["Date"], now: T0 });
  await store().set(K.owners(), {});
  for (const m of ["readContract", "getTransactionCount", "multicall"] as const) {
    mock.method(publicClient, m, async () => {
      throw new Error("no rpc in tests");
    });
  }
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

async function holder() {
  const a = wallet(0x6e00 + n++);
  await store().set(K.owners(), { [a]: [500 + n] });
  await store().set(K.txCount(a), "3");
  return a;
}
async function community() {
  const a = wallet(0x6d00 + n++);
  await store().set(K.txCount(a), "120");
  return a;
}
const latest = async (a: string, reason: string) => (await ledger(a)).find((e) => e.reason === reason)!;

describe("holders: 2× on every check-in", () => {
  it("applies on the check-in itself, with no post, and the ledger says why", async () => {
    const a = await holder();
    const c = await checkin(a);
    assert.equal(c.bonus, 2);
    assert.equal(c.simpDay, 1);
    assert.equal(c.units, CHECKIN() * 2);
    const e = await latest(a, "checkin");
    assert.equal(e.bucket, "active");
    assert.equal(e.meta?.bonus, 2);
    assert.equal(e.meta?.bonusWhy, "holder");
  });
  it("every day, on top of the streak", async () => {
    const a = await holder();
    await checkin(a);
    mock.timers.tick(nextUtcMidnight(T0) - T0 + 5_000);
    const c = await checkin(a);
    assert.equal(c.streak, 2);
    assert.equal(c.units, CHECKIN(2) * 2);
  });
  it("a simp day is the same 2×, never 4×", async () => {
    const a = await holder();
    await startSimpDay(a, { kind: "x_post", sub: "t" });
    const c = await checkin(a);
    assert.equal(c.units, CHECKIN() * 2);
  });
  it("a second check-in the same day pays nothing more", async () => {
    const a = await holder();
    const one = await checkin(a);
    const two = await checkin(a).catch(() => null);
    const paid = (await ledger(a)).filter((e) => e.reason === "checkin");
    assert.equal(paid.length, 1);
    assert.equal(paid[0].amount, one.entry.amount);
    if (two) assert.equal(two.duplicate, true);
  });
  it("other wallets stay at 1×", async () => {
    const c = await checkin(await community());
    assert.equal(c.bonus, 1);
    assert.equal(c.units, CHECKIN());
  });
});

describe("an admin's 2×", () => {
  const alpha = { kind: "alpha" as const, title: "A tool for the cult", note: "Built a tracker for the machine and shared it.", proof: ["https://example.com/x"] };
  it("on one alpha approval: 2× the chosen reward, marked on the slip and in the ledger", async () => {
    const a = await holder();
    const s = await submit(a, alpha as never);
    const base = scaledReward(POINTS_CONFIG.rewards.alpha.min, seasonAt());
    const done = await approve(s.id, { by: ADMIN, amount: base, double: true });
    assert.equal(done.double, true);
    const e = await latest(a, "alpha");
    assert.equal(e.meta?.units, base * 2);
    assert.equal(e.meta?.bonusWhy, "admin");
  });
  it("approving at 1× stays 1×, and 2× on a simp day is still 2×", async () => {
    const a = await holder();
    const base = scaledReward(POINTS_CONFIG.rewards.alpha.min, seasonAt());
    await approve((await submit(a, alpha as never)).id, { by: ADMIN, amount: base });
    assert.equal((await latest(a, "alpha")).meta?.units, base);
    const b = await holder();
    await startSimpDay(b, { kind: "x_post", sub: "t" });
    await approve((await submit(b, alpha as never)).id, { by: ADMIN, amount: base, double: true });
    assert.equal((await latest(b, "alpha")).meta?.units, base * 2);
  });
  it("a 2× day for one wallet: on for today only, once, and it can be taken back", async () => {
    const a = await community();
    assert.equal(await grantDoubleDay(a, ADMIN, "post X hid from us"), true);
    assert.equal(await grantDoubleDay(a, ADMIN, "again"), false);
    assert.equal((await checkin(a)).units, CHECKIN() * 2);
    assert.equal(await revokeDoubleDay(a), true);
    assert.equal((await simpDayStatus(a)).active, false);
  });
  it("never takes back a 2× the wallet's own post switched on", async () => {
    const a = await community();
    await startSimpDay(a, { kind: "simp_post", sub: "t" });
    assert.equal(await revokeDoubleDay(a), false);
    assert.equal((await simpDayStatus(a)).active, true);
  });
});
