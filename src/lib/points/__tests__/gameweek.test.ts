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
const { getBalance, ledger } = await import("../ledger");
const { approveGameWeek, closeDueGameWeeks, GameWeekError, prepareGameWeek, previousWeek, skipGameWeek, weekEndMs, weekStartMs, weekWaiting, weekWinners } = await import("../gameweek");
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
