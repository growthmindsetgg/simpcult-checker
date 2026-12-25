/** A forfeited wallet has no part in the day's split and gets no welcome bonus; nobody else loses by it. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { POINTS_CONFIG, seasonBounds } = await import("../config");
const { closeDay, paceDay, recordActivity } = await import("../pace");
const { welcomeStatus } = await import("../welcome");
const { getBalance } = await import("../ledger");
const { store } = await import("../store");
const { K } = await import("../keys");

const NOW = seasonBounds(1).start + 2 * 86_400_000 + 10 * 3_600_000;
const [OUT, IN] = [wallet(0xf1), wallet(0xf2)];
const { warn } = console;
let pts = freshStores().pts;

/** the list of forfeited wallets can't be read */
const unreadable = () => {
  const read = pts.smembers.bind(pts);
  pts.smembers = async (key: string) => {
    if (key === K.forfeitSet()) throw new Error("simulated timeout");
    return read(key);
  };
  return () => void (pts.smembers = read);
};

beforeEach(() => {
  pts = freshStores().pts;
  console.warn = () => {};
});
afterEach(() => void (console.warn = warn));

describe("the day's split", () => {
  const played = async () => {
    const day = await paceDay("active", NOW);
    await recordActivity(day, OUT, 9_000, 10);
    await recordActivity(day, IN, 1_000, 10);
    return day.day;
  };
  type Plan = { shares: [string, number][]; totalUnits: number; participants: number };

  it("is made without a forfeited wallet, before the units are added up", async () => {
    const day = await played();
    await store().saddEach(K.forfeitSet(), [OUT]);
    assert.equal(await closeDay(1, "active", day), true);
    const plan = (await store().get<Plan>(K.paceClose(1, "active", day)))!;
    assert.deepEqual(plan.shares.map(([a]) => a), [IN]);
    assert.deepEqual([plan.totalUnits, plan.participants], [1_000, 1]);
    assert.equal(await getBalance(OUT), 0);
    assert.equal(await getBalance(IN), plan.shares[0][1]);
  });

  it("waits while the list of forfeited wallets can't be read", async () => {
    const day = await played();
    const readable = unreadable();
    assert.equal(await closeDay(1, "active", day), false);
    assert.equal(await store().get(K.paceClose(1, "active", day)), null);
    readable();
    assert.equal(await closeDay(1, "active", day), true);
    assert.ok((await getBalance(OUT)) > 0 && (await getBalance(IN)) > 0);
  });

  it("that was made earlier doesn't pay a wallet forfeited since, and pays the others", async () => {
    const day = await played();
    // made, and out of time before the first payment
    assert.equal(await closeDay(1, "active", day, Date.now() - 1), false);
    await store().saddEach(K.forfeitSet(), [OUT]);
    assert.equal(await closeDay(1, "active", day), true);
    assert.equal(await getBalance(OUT), 0);
    assert.ok((await getBalance(IN)) > 0);
  });
});

describe("the welcome bonus", () => {
  const profile = { address: OUT, tokens: [7], missedSnapshot: false, card: false, txCount: 5, partner: null, category: "holder" as const };
  beforeEach(async (t) => {
    // in the season, with the token first seen long enough ago
    (t as unknown as { mock: { timers: { enable(o: unknown): void } } }).mock.timers.enable({ apis: ["Date"], now: NOW });
    await store().set(K.welcomeSeen(OUT), { 7: NOW - (POINTS_CONFIG.welcome.holdMinutes + 1) * 60_000 });
  });

  it("isn't paid to a forfeited wallet, and the token stays free for its next owner", async () => {
    await store().saddEach(K.forfeitSet(), [OUT]);
    assert.deepEqual(await welcomeStatus(profile), { status: "not_eligible", reason: "forfeited" });
    assert.equal(await getBalance(OUT), 0);
    assert.deepEqual(await store().smembers(K.welcomeTokens()), []);
  });

  it("waits while the list can't be read, and is paid on the next visit", async () => {
    const readable = unreadable();
    assert.equal((await welcomeStatus(profile)).status, "pending");
    assert.deepEqual(await store().smembers(K.welcomeTokens()), []);
    readable();
    assert.equal((await welcomeStatus(profile)).status, "granted");
    assert.equal(await getBalance(OUT), POINTS_CONFIG.welcome.holder);
  });
});
