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
const { seasonAt } = await import("@/lib/points/config");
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
