import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/**
 * sPoints (bought points) in the ledger: they play like points and never touch a board; what they win
 * is paid as points; one ref covers both balances, so a retry can't move the other one.
 */
const points = await import("@/lib/points");
const { K } = await import("@/lib/points/keys");
const { gameWeekId, ledger } = await import("@/lib/points/ledger");
const { BUCKETS, seasonAt } = await import("@/lib/points/config");
const { seasonOverview } = await import("@/lib/points/season");
const { store } = await import("@/lib/points/store");
const { fullCopy } = await import("@/lib/points/mirror");

async function boards(addr: string) {
  const s = store();
  const now = Date.now();
  const season = seasonAt(now);
  const week = gameWeekId(now);
  const of = async (key: string) => (await s.zscore(key, addr)) ?? 0;
  return {
    season: await of(K.lb(season)),
    net: await of(K.gameNet(season)),
    total: await of(K.lbTotal(season)),
    week: await of(K.gameWeek(week)),
    rounds: await of(K.gameWeekRounds(week)),
  };
}
const NONE = { season: 0, net: 0, total: 0, week: 0, rounds: 0 };
/** what the season has counted: sales, the games' in and out, what the pools paid */
const tallies = () => store().hgetall(K.stats(seasonAt()));

test("bought sPoints land in their own balance, once per purchase, off every board", async () => {
  freshStores();
  const a = wallet(0x5a01);
  await points.creditSPoints(a, 500, "shop:0xabc", { mon: 10 });
  await points.creditSPoints(a, 500, "shop:0xabc", { mon: 10 });
  assert.deepEqual(await points.getPurse(a), { balance: 0, sPoints: 500 });
  assert.equal(await points.getBalance(a), 0, "the points balance is untouched");
  assert.deepEqual(await boards(a), NONE);
  const [entry, ...rest] = await ledger(a, 10);
  assert.equal(rest.length, 0, "one entry for the two calls");
  assert.equal(entry.reason, "shop:spoints");
  assert.equal(entry.amount, 500);
});

test("an sPoints stake and its win: the stake leaves sPoints, the win is paid in points, no board moves", async () => {
  freshStores();
  const a = wallet(0x5a02);
  await points.creditSPoints(a, 1_000, "shop:1");
  await points.debit(a, 400, "game:slot:bet", "spin-1", { sp: true });
  assert.deepEqual(await points.getPurse(a), { balance: 0, sPoints: 600 });
  await points.credit(a, 900, "game:slot:win", "spin-1", { sp: "win" });
  assert.deepEqual(await points.getPurse(a), { balance: 900, sPoints: 600 });
  assert.deepEqual(await boards(a), NONE, "bought play never reaches a leaderboard");
});

test("a stake handed back goes back to sPoints, not to points", async () => {
  freshStores();
  const a = wallet(0x5a03);
  await points.creditSPoints(a, 300, "shop:1");
  await points.debit(a, 300, "game:blackjack:bet", "hand-1", { sp: true });
  await points.credit(a, 300, "game:blackjack:win", "hand-1:push", { sp: "stake" });
  assert.deepEqual(await points.getPurse(a), { balance: 0, sPoints: 300 });
  assert.deepEqual(await boards(a), NONE);
});

test("one ref covers both balances: a retry on the other one moves nothing", async () => {
  freshStores();
  const a = wallet(0x5a04);
  await points.credit(a, 1_000, "test:fund", "fund");
  await points.creditSPoints(a, 1_000, "shop:1");
  await points.debit(a, 100, "game:slot:bet", "spin-1", { sp: true });
  await points.debit(a, 100, "game:slot:bet", "spin-1");
  assert.deepEqual(await points.getPurse(a), { balance: 1_000, sPoints: 900 });
  await points.debit(a, 100, "game:slot:bet", "spin-2");
  await points.debit(a, 100, "game:slot:bet", "spin-2", { sp: true });
  assert.deepEqual(await points.getPurse(a), { balance: 900, sPoints: 900 });
});

test("neither balance covers for the other", async () => {
  freshStores();
  const a = wallet(0x5a05);
  await points.credit(a, 50, "test:fund", "fund");
  await points.creditSPoints(a, 5_000, "shop:1");
  await assert.rejects(points.debit(a, 100, "game:slot:bet", "spin-1"), { code: "insufficient_balance" });
  await points.debit(a, 5_000, "game:slot:bet", "spin-2", { sp: true });
  await assert.rejects(points.debit(a, 10, "game:slot:bet", "spin-3", { sp: true }), { code: "insufficient_balance" });
  assert.deepEqual(await points.getPurse(a), { balance: 50, sPoints: 0 });
});

test("the daily copy holds a wallet that only ever bought sPoints", async () => {
  freshStores();
  const a = wallet(0x5a06);
  await points.creditSPoints(a, 750, "shop:1");
  const copy = await fullCopy();
  assert.deepEqual(
    copy.wallets.map((w) => [w.address, w.balance, w.sPoints]),
    [[a, 0, 750]],
  );
});

/* the Points that come with bought sPoints (shop/prices.ts, OFFER) */
const withSPoints = (addr: string, n: number, ref: string) => points.credit(addr, n, "shop:bonus", ref, { keepRef: true });

test("the Points that come with sPoints move no board and no pool, and are counted on their own", async () => {
  freshStores();
  const a = wallet(0x5a07);
  await points.creditSPoints(a, 750, "shop:1");
  for (const again of [1, 2]) assert.equal((await withSPoints(a, 750, "shop:1:points")).balance, 750, `time ${again}`);
  assert.deepEqual(await points.getPurse(a), { balance: 750, sPoints: 750 });
  assert.deepEqual(await boards(a), NONE);
  const season = seasonAt();
  for (const b of BUCKETS) assert.equal((await store().zscore(K.lbBucket(season, b), a)) ?? 0, 0, `earned board: ${b}`);
  assert.deepEqual(await store().nums(BUCKETS.flatMap((b) => [K.pool(season, b), K.poolEnd(season, b)])), BUCKETS.flatMap(() => [0, 0]), "no pool paid them");
  assert.deepEqual(await tallies(), { sp_sold: 750, shop_bonus: 750 });
  assert.deepEqual((await fullCopy()).wallets.map((w) => [w.address, w.balance, w.sPoints]), [[a, 750, 750]], "the daily copy has both");
});

test("once there they are Points like any others: a bet with them counts, and so do the games' in and out", async () => {
  freshStores();
  const a = wallet(0x5a08);
  await withSPoints(a, 750, "shop:1:points");
  await points.debit(a, 500, "game:slot:bet", "spin-1");
  await points.credit(a, 800, "game:slot:win", "spin-1");
  assert.deepEqual(await points.getPurse(a), { balance: 1_050, sPoints: 0 });
  assert.deepEqual(await boards(a), { season: 0, net: 300, total: 300, week: 300, rounds: 1 });
  // any other house credit is counted where it always was
  await points.credit(a, 10, "test:fund", "fund");
  assert.deepEqual(await tallies(), { shop_bonus: 750, house_out: 810, house_in: -500 });
});

test("the admin sees the sPoints sold and the Points given with them, apart from the games", async () => {
  freshStores();
  const a = wallet(0x5a09);
  assert.deepEqual((await seasonOverview()).shop, { sPoints: 0, points: 0 });
  await points.creditSPoints(a, 16_500, "shop:1");
  await points.creditSPoints(a, 750, "shop:2");
  await withSPoints(a, 750, "shop:2:points");
  await points.debit(a, 100, "game:slot:bet", "spin-1", { sp: true });
  await points.debit(a, 40, "game:slot:bet", "spin-2");
  const { shop, house } = await seasonOverview();
  assert.deepEqual(shop, { sPoints: 17_250, points: 750 });
  assert.deepEqual(house, { out: 0, in: 40 });
});
