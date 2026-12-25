/**
 * The weekly board's prizes: a finished week's list waits for an admin, who can leave wallets out;
 * only an approval pays, once per wallet, and only the list the admin saw.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { publicClient } = await import("@/lib/server/chain");
const { store } = await import("../store");
const { K } = await import("../keys");
const { POINTS_CONFIG, seasonAt } = await import("../config");
const { emitInSeason, getBalance, ledger } = await import("../ledger");
const { approveGameWeek, closeDueGameWeeks, GameWeekError, prepareGameWeek, openPrizeWeeks, previousWeek, refreshGameWeek, skipGameWeek, weekBoard, weekEndMs, weekReadyMs, weekStartMs, weekWaiting, weekWinners } = await import("../gameweek");
const settlement = await import("../settlement");
type WeekClose = import("../gameweek").WeekClose;

const WEEK = "2026-12-21";
const NEXT = Date.parse("2026-12-28T06:00:00.000Z");
const PRIZES = POINTS_CONFIG.gameWeek.prizes;
const ADMIN = wallet(999);
const w = (n: number) => wallet(n);
let pts: ReturnType<typeof freshStores>["pts"];

/** n wallets that qualify, wallet 1 first */
async function board(n: number, week = WEEK) {
  for (let i = 1; i <= n; i++) {
    await store().set(K.txCount(w(i)), "120");
    await store().zincrby(K.gameWeek(week), (n - i + 1) * 1000, w(i));
    await store().zincrby(K.gameWeekRounds(week), 40, w(i));
  }
}
const balances = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => getBalance(w(i + 1))));
const names = (p: WeekClose | null) => weekWinners(p!).map((x) => x.address);
const first = (n: number) => Array.from({ length: n }, (_, i) => w(i + 1));
const refused = (code: string) => (e: unknown) => e instanceof GameWeekError && e.code === code;

beforeEach(async () => {
  ({ pts } = freshStores());
  mock.timers.enable({ apis: ["Date"], now: NEXT });
  await store().set(K.owners(), {});
  for (const m of ["readContract", "getTransactionCount", "multicall"] as const) {
    mock.method(publicClient, m, async () => {
      throw new Error("no rpc in tests");
    });
  }
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

describe("weekly prizes wait for an admin", () => {
  it("pays nobody when the week closes, however often the board is read", async () => {
    await board(8);
    for (let i = 0; i < 3; i++) {
      const plan = await closeDueGameWeeks();
      assert.equal(weekWaiting(plan!), true);
      assert.deepEqual(plan!.winners, []);
      assert.equal(plan!.done, false);
    }
    assert.deepEqual(await balances(8), Array(8).fill(0));
  });

  it("has no list while the week runs", async () => {
    await board(3);
    assert.equal(await prepareGameWeek(WEEK, weekEndMs(WEEK) - 1), null);
    await assert.rejects(approveGameWeek(WEEK, first(3), ADMIN, weekEndMs(WEEK) - 1), refused("not_over"));
  });

  it("makes the list six hours after the week ends, not before", async () => {
    await board(3);
    assert.equal(new Date(weekReadyMs(WEEK)).toISOString(), "2026-12-28T06:00:00.000Z");
    assert.equal(await prepareGameWeek(WEEK, weekEndMs(WEEK)), null);
    assert.equal(await closeDueGameWeeks(weekReadyMs(WEEK) - 1), null);
    assert.equal(await store().get(K.gameWeekClose(WEEK)), null);
    await assert.rejects(approveGameWeek(WEEK, first(3), ADMIN, weekReadyMs(WEEK) - 1), refused("not_over"));
    assert.deepEqual(names(await closeDueGameWeeks(weekReadyMs(WEEK))), first(3));
  });

  it("a list written before it was due is made again, once, from the whole board", async () => {
    await board(3);
    const early: WeekClose = { week: WEEK, at: weekEndMs(WEEK) + 60_000, candidates: [{ address: w(3), net: 5, rounds: 40 }], skipped: [{ address: w(2), by: ADMIN, at: 1 }], approved: null, winners: [], paid: [], failed: [], done: false };
    await store().set(K.gameWeekClose(WEEK), early);
    await assert.rejects(approveGameWeek(WEEK, [w(3)], ADMIN), refused("changed"));
    const plan = await prepareGameWeek(WEEK);
    assert.equal(plan!.at, NEXT);
    assert.deepEqual(names(plan), [w(1), w(3)], "who was left out stays left out");
    await store().zincrby(K.gameWeek(WEEK), 90_000, w(3));
    assert.deepEqual(names(await prepareGameWeek(WEEK, NEXT + 1000)), [w(1), w(3)], "now it is fixed");
  });

  it("an early list that was approved, or that is being decided on, is left alone", async () => {
    await board(3);
    const early: WeekClose = { week: WEEK, at: weekEndMs(WEEK), candidates: [{ address: w(3), net: 5, rounds: 40 }], skipped: [], approved: null, winners: [], paid: [], failed: [], done: false };
    await store().set(K.gameWeekClose(WEEK), early);
    await store().set(K.gameWeekLock(WEEK), "somebody else");
    assert.deepEqual(names(await prepareGameWeek(WEEK)), [w(3)]);
    await assert.rejects(approveGameWeek(WEEK, [w(3)], ADMIN), refused("busy"));
    await store().del(K.gameWeekLock(WEEK));
    const approved = { ...early, approved: { by: ADMIN, at: 1 }, winners: [{ address: w(3), net: 5, rounds: 40, prize: PRIZES[0] }] };
    await store().set(K.gameWeekClose(WEEK), approved);
    assert.deepEqual(await prepareGameWeek(WEEK), approved);
  });

  it("approving pays the five prizes once, on record in the ledger", async () => {
    await board(8);
    const plan = await approveGameWeek(WEEK, first(5), ADMIN);
    assert.equal(plan.done, true);
    assert.equal(plan.approved?.by, ADMIN);
    assert.deepEqual(await balances(8), [...PRIZES, 0, 0, 0]);
    await approveGameWeek(WEEK, first(5), ADMIN);
    await closeDueGameWeeks();
    assert.deepEqual(await balances(8), [...PRIZES, 0, 0, 0]);
    const [entry] = await ledger(w(1));
    assert.deepEqual([entry.reason, entry.refId, entry.amount], ["game_week", `gweek:${WEEK}:${w(1)}`, PRIZES[0]]);
  });

  it("a skipped wallet gets nothing and everyone behind it moves up; putting it back restores the list", async () => {
    await board(8);
    assert.deepEqual(names(await skipGameWeek(WEEK, w(2).toUpperCase().replace("0X", "0x"), true, ADMIN)), [w(1), w(3), w(4), w(5), w(6)]);
    assert.deepEqual(names(await skipGameWeek(WEEK, w(2), false, ADMIN)), first(5));
    await skipGameWeek(WEEK, w(1), true, ADMIN);
    await skipGameWeek(WEEK, w(3), true, ADMIN);
    await approveGameWeek(WEEK, [w(2), w(4), w(5), w(6), w(7)], ADMIN);
    assert.deepEqual(await balances(8), [0, PRIZES[0], 0, PRIZES[1], PRIZES[2], PRIZES[3], PRIZES[4], 0]);
  });

  it("refuses to pay a list other than the one the admin saw", async () => {
    await board(8);
    await skipGameWeek(WEEK, w(2), true, ADMIN);
    await assert.rejects(approveGameWeek(WEEK, first(5), ADMIN), refused("changed"));
    await assert.rejects(approveGameWeek(WEEK, [], ADMIN), refused("changed"));
    assert.deepEqual(await balances(8), Array(8).fill(0));
  });

  it("the list is fixed at the close, and skips end with the approval", async () => {
    await board(6);
    await closeDueGameWeeks();
    await store().zincrby(K.gameWeek(WEEK), 1_000_000, w(6));
    assert.deepEqual(names(await prepareGameWeek(WEEK)), first(5));
    await assert.rejects(skipGameWeek(WEEK, w(77), true, ADMIN), refused("not_listed"));
    await approveGameWeek(WEEK, first(5), ADMIN);
    await assert.rejects(skipGameWeek(WEEK, w(1), true, ADMIN), refused("approved"));
  });

  it("a prize that couldn't be paid is retried, the others are not paid again", async () => {
    await board(5);
    await closeDueGameWeeks();
    pts.failCredits = 1;
    const plan = await approveGameWeek(WEEK, first(5), ADMIN);
    assert.equal(plan.done, false);
    assert.deepEqual(plan.failed.map((x) => x.address), [w(1)]);
    assert.deepEqual(await balances(5), [0, ...PRIZES.slice(1)]);
    const again = await approveGameWeek(WEEK, first(5), ADMIN);
    assert.equal(again.done, true);
    assert.deepEqual(await balances(5), [...PRIZES]);
  });

  it("two approvals at once pay once", async () => {
    await board(5);
    await closeDueGameWeeks();
    const r = await Promise.allSettled([approveGameWeek(WEEK, first(5), ADMIN), approveGameWeek(WEEK, first(5), ADMIN)]);
    assert.ok(r.some((x) => x.status === "fulfilled"));
    for (const x of r) if (x.status === "rejected") assert.ok(refused("busy")(x.reason));
    assert.deepEqual(await balances(5), [...PRIZES]);
  });

  it("an approval after the season's end is booked to the season the week closed in", async () => {
    // the last whole week of season 1 closes on 2027-01-04; the season ends a day later
    const week = "2026-12-28";
    await board(5, week);
    const late = weekEndMs(week) + 3 * 86_400_000;
    const [then, now] = [seasonAt(weekEndMs(week)), seasonAt(late)];
    assert.notEqual(then, now);
    mock.timers.setTime(late);
    await approveGameWeek(week, first(5), ADMIN, late);
    assert.equal(await store().zscore(K.lb(then), w(1)), PRIZES[0]);
    assert.equal((await store().zscore(K.lb(now), w(1))) ?? 0, 0);
  });

  it("a week nobody qualified in is closed without an approval", async () => {
    const plan = await closeDueGameWeeks();
    assert.deepEqual([plan!.done, weekWaiting(plan!), plan!.winners.length], [true, false, 0]);
  });

  it("a week with everyone skipped can be closed without paying", async () => {
    await board(2);
    await skipGameWeek(WEEK, w(1), true, ADMIN);
    await skipGameWeek(WEEK, w(2), true, ADMIN);
    const plan = await approveGameWeek(WEEK, [], ADMIN);
    assert.equal(plan.done, true);
    assert.deepEqual(await balances(2), [0, 0]);
  });

  it("weeks paid before approvals existed stay as they are", async () => {
    await board(5);
    const old: WeekClose = { week: WEEK, at: 1, winners: [{ address: w(1), net: 5000, rounds: 40, prize: PRIZES[0] }], paid: [w(1)], failed: [], done: true };
    await store().set(K.gameWeekClose(WEEK), old);
    assert.deepEqual(await closeDueGameWeeks(), old);
    assert.equal(weekWaiting(old), false);
    assert.deepEqual(names(old), [w(1)]);
    assert.deepEqual(await balances(5), [0, 0, 0, 0, 0]);
  });

  it("week helpers: Monday to Monday", () => {
    assert.equal(weekEndMs(WEEK) - weekStartMs(WEEK), 7 * 86_400_000);
    assert.equal(previousWeek("2026-12-28"), WEEK);
  });
});

describe("Admin → Prizes data", () => {
  it("shows the waiting list with who's next, then the paid one, and the running week", async () => {
    const { prizeWeeks } = await import("@/lib/server/prizeWeeks");
    await board(10);
    await board(3, "2026-12-28");
    let v = await prizeWeeks();
    assert.equal(v.weeks[0].status, "waiting");
    assert.deepEqual(v.weeks[0].wallets.map((x) => x.prize), [...PRIZES, 0, 0, 0]);
    assert.equal(v.current.status, "running");
    assert.deepEqual(v.current.wallets.map((x) => x.prize), PRIZES.slice(0, 3));
    await skipGameWeek(WEEK, w(1), true, ADMIN);
    v = await prizeWeeks();
    assert.deepEqual(v.weeks[0].wallets.slice(0, 3).map((x) => [x.address, x.skipped, x.prize]), [[w(1), true, 0], [w(2), false, PRIZES[0]], [w(3), false, PRIZES[1]]]);
    await approveGameWeek(WEEK, [2, 3, 4, 5, 6].map(w), ADMIN);
    v = await prizeWeeks();
    assert.equal(v.weeks[0].status, "paid");
    assert.deepEqual(v.weeks[0].wallets.map((x) => x.paid), [false, true, true, true, true, true]);
  });

  it("the public board names nobody until the approval", async () => {
    await board(5);
    const { boardView } = await import("../shared");
    const last = async () => ((await boardView(seasonAt(), "week")) as { lastWeek: { checking?: boolean; winners: { address: string }[] } | null }).lastWeek;
    await closeDueGameWeeks();
    assert.deepEqual([(await last())?.checking, (await last())?.winners], [true, []]);
    await approveGameWeek(WEEK, first(5), ADMIN);
    assert.deepEqual([(await last())?.checking, (await last())?.winners.map((x) => x.address)], [undefined, first(5)]);
  });
});

/** wallets (numbers) without enough transactions: they can't place */
const tooNew = (...ns: number[]) => Promise.all(ns.flatMap((n) => [store().set(K.txCount(w(n)), "3"), store().set(K.partner(w(n)), [])]));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => w(from + i));
const plan = () => store().get<WeekClose>(K.gameWeekClose(WEEK));
const forfeit = (...ns: number[]) => store().saddEach(K.forfeitSet(), ns.map(w));
/** the list of taken-away wallets can't be read */
function unreadable() {
  const s = store();
  const real = s.smembers.bind(s);
  return mock.method(s, "smembers", async (k: string) => {
    if (k === K.forfeitSet()) throw new Error("database away");
    return real(k);
  });
}

describe("a week's list is filled up from its board", () => {
  it("leaving wallets out brings in the next ones, also from beyond the first list", async () => {
    await board(40);
    assert.deepEqual((await prepareGameWeek(WEEK))!.candidates!.map((c) => c.address), first(15));
    for (let i = 1; i <= 15; i++) await skipGameWeek(WEEK, w(i), true, ADMIN);
    const p = (await plan())!;
    assert.deepEqual(names(p), range(16, 20));
    assert.deepEqual(p.candidates!.map((c) => c.address), first(30), "in board order, nobody twice");
    const paid = await approveGameWeek(WEEK, range(16, 20), ADMIN);
    assert.deepEqual(paid.paid, range(16, 20));
  });

  it("reads past any number of wallets that can't place", async () => {
    await board(230);
    await tooNew(...Array.from({ length: 220 }, (_, i) => i + 1));
    const p = (await prepareGameWeek(WEEK))!;
    assert.deepEqual(p.candidates!.map((c) => c.address), range(221, 230));
    assert.deepEqual([p.done, p.end], [false, true]);
  });

  it("equal results at a page's edge keep the board's order (more rounds first)", async () => {
    for (let i = 1; i <= 205; i++) {
      await (i <= 190 ? tooNew(i) : store().set(K.txCount(w(i)), "120"));
      await store().zincrby(K.gameWeek(WEEK), i <= 190 ? 5000 : 1000, w(i));
      await store().zincrby(K.gameWeekRounds(WEEK), 100 + i, w(i));
    }
    assert.deepEqual(names(await prepareGameWeek(WEEK)), [205, 204, 203, 202, 201].map(w));
  });

  it("an empty list is only final once the board has nobody else", async () => {
    await board(3);
    // as the live version leaves it
    await store().set(K.gameWeekClose(WEEK), { week: WEEK, at: NEXT, candidates: [], skipped: [], approved: null, winners: [], paid: [], failed: [], done: true });
    const p = await closeDueGameWeeks();
    assert.deepEqual(names(p), first(3));
    assert.equal(p!.done, false);
    freshStores();
    const none = await prepareGameWeek(WEEK);
    assert.deepEqual([none!.done, none!.end, none!.candidates], [true, true, []]);
  });

  it("a week paid without an approval stays as it is", async () => {
    const old = { week: "2026-12-14", at: 1, winners: [], paid: [w(1)], failed: [], done: true };
    await store().set(K.gameWeekClose("2026-12-14"), old);
    await board(3, "2026-12-14");
    assert.deepEqual(await prepareGameWeek("2026-12-14"), old);
  });

  it("a chain error while filling up keeps the skip; the approval waits for the rest", async () => {
    await board(17);
    await prepareGameWeek(WEEK);
    await tooNew(16, 17);
    await store().del(K.txCount(w(16)));
    mock.method(console, "error", () => {});
    for (let i = 1; i <= 12; i++) await skipGameWeek(WEEK, w(i), true, ADMIN);
    assert.equal((await plan())!.skipped!.length, 12);
    await assert.rejects(approveGameWeek(WEEK, range(13, 15), ADMIN));
    assert.equal((await plan())!.approved, null);
    await store().set(K.txCount(w(16)), "120");
    assert.deepEqual(names(await refreshGameWeek(WEEK)), range(13, 16));
  });
});

describe("a wallet forfeited after the list was made", () => {
  it("isn't paid: the list counts as changed, and the next wallet moves up", async () => {
    await board(8);
    await prepareGameWeek(WEEK);
    await forfeit(2);
    await assert.rejects(approveGameWeek(WEEK, first(5), ADMIN), refused("changed"));
    assert.deepEqual(await balances(8), Array(8).fill(0));
    const p = await approveGameWeek(WEEK, [1, 3, 4, 5, 6].map(w), ADMIN);
    assert.equal(p.done, true);
    assert.deepEqual(await balances(7), [PRIZES[0], 0, PRIZES[1], PRIZES[2], PRIZES[3], PRIZES[4], 0]);
  });

  it("is passed over when it happens between the approval and its payment, and can be paid once restored", async () => {
    await board(5);
    pts.failCredits = 1_000;
    const p = await approveGameWeek(WEEK, first(5), ADMIN);
    assert.equal(p.done, false);
    await forfeit(1);
    pts.failCredits = 0;
    const paid = await closeDueGameWeeks();
    assert.equal(paid!.done, true);
    assert.deepEqual(paid!.failed, [{ address: w(1), error: "forfeited" }]);
    assert.deepEqual(await balances(5), [0, ...PRIZES.slice(1)]);
    await store().sremEach(K.forfeitSet(), [w(1)]);
    await approveGameWeek(WEEK, first(5), ADMIN);
    assert.deepEqual(await balances(5), [...PRIZES]);
  });

  it("nothing is listed, decided or paid while the list of forfeited wallets can't be read", async () => {
    await board(8);
    let away = unreadable();
    await assert.rejects(prepareGameWeek(WEEK), /database away/);
    assert.equal(await plan(), null);
    away.mock.restore();
    await prepareGameWeek(WEEK);
    away = unreadable();
    await assert.rejects(approveGameWeek(WEEK, first(5), ADMIN), /database away/);
    assert.equal((await plan())!.approved, null);
    away.mock.restore();
    pts.failCredits = 1_000;
    await approveGameWeek(WEEK, first(5), ADMIN);
    pts.failCredits = 0;
    away = unreadable();
    await assert.rejects(closeDueGameWeeks(), /database away/);
    assert.deepEqual(await balances(8), Array(8).fill(0));
    away.mock.restore();
    assert.equal((await closeDueGameWeeks())!.done, true);
    assert.deepEqual(await balances(8), [...PRIZES, 0, 0, 0]);
  });
});

describe("closing a season waits for its weekly prizes", () => {
  const AFTER = Date.parse("2027-01-06T12:00:00Z");
  const LAST = "2026-12-28"; // the last week that ends inside season 1
  const { freezeSeason } = settlement;
  const openPrizes = (e: unknown) => (e as { code?: string }).code === "open_prizes" && /2026-12-28/.test((e as Error).message);

  it("names the weeks that still wait, not one that ends after the season", async () => {
    await board(6);
    await board(6, LAST);
    mock.timers.setTime(AFTER);
    assert.deepEqual(await openPrizeWeeks(1), [WEEK, LAST]);
    await approveGameWeek(WEEK, first(5), ADMIN);
    assert.deepEqual(await openPrizeWeeks(1), [LAST]);
    await board(6, "2027-01-04");
    mock.timers.setTime(Date.parse("2027-01-12T12:00:00Z"));
    await approveGameWeek(LAST, first(5), ADMIN);
    assert.deepEqual(await openPrizeWeeks(1), [], "the week from 4 January ends in season 2");
    assert.deepEqual(await openPrizeWeeks(2), ["2027-01-04"]);
  });

  it("refuses with a clear text, and closes when told to anyway", async () => {
    await board(6, LAST);
    await emitInSeason(POINTS_CONFIG.gameWeek.bucket, w(1), 100, 1, "test", "t1");
    mock.timers.setTime(AFTER);
    await assert.rejects(freezeSeason(1, ADMIN), openPrizes);
    assert.equal(await settlement.getSettlement(1), null);
    assert.equal((await freezeSeason(1, ADMIN, { evenWithOpenPrizes: true })).season, 1);
  });

  it("closes without a word once they are approved; not while the forfeited wallets can't be read", async () => {
    await board(6, LAST);
    mock.timers.setTime(AFTER);
    await approveGameWeek(LAST, first(5), ADMIN);
    const away = unreadable();
    await assert.rejects(freezeSeason(1, ADMIN, { evenWithOpenPrizes: true }), /database away/);
    assert.equal(await settlement.getSettlement(1), null);
    away.mock.restore();
    assert.equal((await freezeSeason(1, ADMIN)).season, 1);
  });
});

describe("a prize is never higher than what the wallet bet that week", () => {
  const limitFrom: string = POINTS_CONFIG.gameWeek.limitFrom;
  const DUE = weekReadyMs(limitFrom);
  /** what wallet n bet that week */
  const bet = (n: number, points: number, week = limitFrom) => store().zincrby(K.gameWeekStaked(week), -points, w(n));
  const prizes = (p: WeekClose | null) => weekWinners(p!).map((x) => x.prize);

  it("starts with a week that hasn't begun when it's announced; the weeks before keep whole prizes", async () => {
    assert.equal(limitFrom, "2026-12-28");
    await board(6);
    for (let i = 1; i <= 6; i++) await bet(i, 10, WEEK);
    const plan = await prepareGameWeek(WEEK);
    assert.deepEqual(prizes(plan), [...PRIZES]);
    assert.equal(plan!.candidates!.some((c) => "staked" in c), false);
    assert.deepEqual((await weekBoard(WEEK)).some((r) => "staked" in r), false);
  });

  it("cuts only the prizes above the stake, keeps the places, and pays what the list says", async () => {
    await board(6, limitFrom);
    for (const [n, points] of [[1, 30_000], [2, 50_000], [3, 24_999], [4, 9_000_000], [5, 1], [6, 70_000]]) await bet(n, points);
    mock.timers.setTime(DUE);
    const plan = await prepareGameWeek(limitFrom);
    const want = [30_000, 50_000, 24_999, 10_000, 1];
    assert.deepEqual(names(plan), first(5), "the order is by net profit, as before");
    assert.deepEqual(prizes(plan), want);
    assert.equal((await approveGameWeek(limitFrom, first(5), ADMIN)).done, true);
    assert.deepEqual(await balances(6), [...want, 0], "what the limit takes off goes to nobody");
    await closeDueGameWeeks();
    assert.deepEqual(await balances(6), [...want, 0]);
  });

  it("a skipped wallet's place goes to the next one, limited by its own bets", async () => {
    await board(6, limitFrom);
    for (let i = 1; i <= 6; i++) await bet(i, i * 1000);
    mock.timers.setTime(DUE);
    await prepareGameWeek(limitFrom);
    await skipGameWeek(limitFrom, w(1), true, ADMIN);
    const plan = await store().get<WeekClose>(K.gameWeekClose(limitFrom));
    assert.deepEqual(names(plan), [2, 3, 4, 5, 6].map(w));
    assert.deepEqual(prizes(plan), [2000, 3000, 4000, 5000, 6000]);
  });

  it("a stake of nothing pays nothing and holds nobody up; without a count the prize stays whole", async () => {
    await board(3, limitFrom);
    await bet(1, 0);
    await bet(2, 500);
    mock.timers.setTime(DUE);
    assert.deepEqual(prizes(await prepareGameWeek(limitFrom)), [0, 500, PRIZES[2]]);
    assert.equal((await approveGameWeek(limitFrom, first(3), ADMIN)).done, true);
    assert.deepEqual(await balances(3), [0, 500, PRIZES[2]]);
  });

  it("the public board shows the limited prize, and nobody's stake", async () => {
    mock.timers.setTime(weekStartMs(limitFrom) + 86_400_000);
    await board(6, limitFrom);
    for (let i = 1; i <= 6; i++) await bet(i, 20_000);
    const { boardView } = await import("../shared");
    const v = (await boardView(1, "week")) as { limitFrom: string; rows: { prize?: number }[] };
    assert.equal(v.limitFrom, limitFrom);
    assert.deepEqual(v.rows.map((r) => r.prize ?? 0), [20_000, 20_000, 20_000, 10_000, 10_000, 0]);
    assert.equal(JSON.stringify(v).includes("staked"), false);
  });
});
