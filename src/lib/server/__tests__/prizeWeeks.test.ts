/** Admin → Prizes: what the weekly lists say about each wallet. It informs, it changes no prize. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("./harness");
const { publicClient } = await import("@/lib/server/chain");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");
const { approveGameWeek, closeDueGameWeeks, prepareGameWeek, weekReadyMs } = await import("@/lib/points/gameweek");
const { credit, debit } = await import("@/lib/points/ledger");
const { slotAt, slotInfo } = await import("@/games/arena/live/schedule");
const { prizeWeeks, weekFromLines } = await import("../prizeWeeks");
type Line = import("@/lib/points/ledger").LedgerEntry;

const WEEK = "2026-12-21";
const START = Date.parse(`${WEEK}T00:00:00Z`);
const HOUR = 3_600_000;
const READY = weekReadyMs(WEEK);
const w = wallet;

async function board(n: number, week = WEEK) {
  for (let i = 1; i <= n; i++) {
    await store().set(K.txCount(w(i)), "120");
    await store().zincrby(K.gameWeek(week), (n - i + 1) * 1000, w(i));
    await store().zincrby(K.gameWeekRounds(week), 40, w(i));
  }
}
let pts: ReturnType<typeof freshStores>["pts"];
beforeEach(async () => {
  ({ pts } = freshStores());
  mock.timers.enable({ apis: ["Date"], now: READY });
  await store().set(K.owners(), {});
  for (const m of ["readContract", "getTransactionCount", "multicall"] as const)
    mock.method(publicClient, m, async () => {
      throw new Error("no rpc in tests");
    });
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

let n = 0;
/** a line as the live version writes it: no `week` */
const line = (ts: number, amount: number, refId: string, reason = amount < 0 ? "game:x:bet" : "game:x:win", more: Partial<Line> = {}): Line =>
  ({ id: `${n++}`, refId, address: w(1), amount, reason, pool: null, season: 1, ts, ...more }) as Line;
const read = (lines: Line[], kept?: number) => weekFromLines(WEEK, [...lines].sort((a, b) => b.ts - a.ts), kept);

describe("a wallet's week from its ledger lines", () => {
  it("adds up its stakes and finds its biggest payout; what was handed back isn't a bet or a win", () => {
    const r = read([
      line(START + HOUR, -100, "a"),
      line(START + HOUR, 350, "a"),
      line(START + 2 * HOUR, -500, "live-x-1"),
      line(START + 3 * HOUR, 500, "live-x-1:cancel"),
      line(START + 4 * HOUR, -40, "bj-1:bet"),
      line(START + 4 * HOUR, 40, "bj-1:p0", "game:blackjack:push"),
      line(START + 5 * HOUR, 9_000, "s", "game:x:win", { sp: "win" }),
      line(START + 5 * HOUR, 700, "daily", "checkin"),
      line(START - HOUR, -999, "older"),
    ]);
    assert.deepEqual(r, { staked: 140, biggestWin: 350, complete: true, carriedIn: 0, carriedComplete: true });
  });

  it("carriedIn: what this week got from bets placed before it began", () => {
    const r = read([
      line(START - 60_000, -100, "bj-1:bet"),
      line(START + 60_000, -100, "bj-1:a0", "game:blackjack:double"),
      line(START + 90_000, 400, "bj-1:p0"),
      line(START + HOUR, -10, "b"),
      line(START + HOUR, 50, "b"),
    ]);
    assert.equal(r.carriedIn, 300);
    assert.equal(r.carriedComplete, true);
  });

  it("a line that already counts for its bet's week isn't counted here", () => {
    const r = read([line(START - 60_000, -100, "c"), line(START + 60_000, 400, "c", "game:x:win", { week: "2026-12-14" }), line(START + 60_000, 400, "d:p", "game:x:win", { week: "" })]);
    assert.deepEqual([r.carriedIn, r.biggestWin], [0, 0]);
  });

  it("a live round's own time tells it when the stake line is gone, a boost goes by the round's first bet", () => {
    const game = "chog-fight";
    const slot = slotAt(game, START) - 1;
    assert.ok(slotInfo(game, slot).lockAt < START);
    const late = `live-${game}-${slotAt(game, START) + 3}`;
    const lines = [line(START + 60_000, 900, `live-${game}-${slot}`), line(START + HOUR, 500, late), line(START + 2 * HOUR, 20, "e")];
    const r = read(lines, lines.length);
    assert.deepEqual([r.carriedIn, r.carriedComplete, r.complete], [900, false, false], "spin e: can't be told");
    const boosted = read([line(START - 5_000, -100, "live-x-7"), line(START + 5_000, -200, "live-x-7:boost:abc123")]);
    assert.equal(boosted.carriedIn, -200);
  });

  it("says when the kept lines don't reach back to the week's start", () => {
    const lines = [line(START + HOUR, -10, "a"), line(START + 2 * HOUR, -10, "b")];
    assert.equal(read(lines, 2).complete, false);
    assert.equal(read(lines, 500).complete, true);
    assert.equal(read([line(START - 1, -10, "z"), ...lines], 3).complete, true);
  });
});

describe("the admin's weekly lists", () => {
  it("say from when last week's list is there", async () => {
    await board(3);
    const early = await prizeWeeks(READY - 1);
    assert.deepEqual(early.notYet, { week: WEEK, readyAt: READY });
    assert.deepEqual(early.weeks, []);
    const r = await prizeWeeks(READY);
    assert.equal(r.notYet, undefined);
    assert.deepEqual([r.weeks[0].week, r.weeks[0].status, r.weeks[0].readyAt], [WEEK, "waiting", READY]);
  });

  it("give what's on record about each wallet", async () => {
    await board(2);
    await store().zincrby(K.spBuyers(), 10_000, w(1));
    await store().saddEach(K.userDays("2026-12"), [`03a${w(1)}`, `02s${w(1)}`]);
    await store().saddEach(K.userDays("2026-11"), [`30a${w(1)}`]);
    mock.timers.setTime(START + HOUR);
    await credit(w(1), 5_000, "test:fund", "fund");
    await debit(w(1), 100, "game:x:bet", "r1");
    await credit(w(1), 300, "game:x:win", "r1");
    mock.timers.setTime(READY);
    const [one, two] = (await prizeWeeks()).weeks[0].wallets;
    assert.deepEqual(one.check, { bought: 10_000, firstDay: "2026-11-30", staked: 100, biggestWin: 300, complete: true, carriedIn: 0, carriedComplete: true });
    assert.deepEqual([two.check!.bought, two.check!.firstDay], [0, null]);
    assert.equal(one.prize, 100_000);
  });

  it("show a limited prize with the whole one beside it, and exactly what was bet", async () => {
    const week = "2026-12-28";
    await board(2, week);
    await store().zincrby(K.gameWeekStaked(week), -40_000, w(1));
    await store().zincrby(K.gameWeekStaked(week), -900_000, w(2));
    mock.timers.setTime(weekReadyMs(week));
    const list = (await prizeWeeks()).weeks.find((x) => x.week === week)!;
    assert.deepEqual(list.wallets.map((x) => [x.prize, x.full, x.staked]), [[40_000, 100_000, 40_000], [50_000, undefined, 900_000]]);
  });

  it("show a wallet forfeited since without a prize, and the next one in its place", async () => {
    await board(20);
    await prepareGameWeek(WEEK);
    await store().saddEach(K.forfeitSet(), [w(1)]);
    const { wallets } = (await prizeWeeks()).weeks[0];
    assert.deepEqual([wallets[0].forfeited, wallets[0].prize, wallets[1].prize], [true, 0, 100_000]);
    const winners = wallets.filter((x) => x.prize).map((x) => x.address);
    assert.deepEqual(winners, [2, 3, 4, 5, 6].map(w));
    assert.equal((await store().get<{ candidates: unknown[] }>(K.gameWeekClose(WEEK)))!.candidates.length, 16, "filled up");
    assert.equal((await approveGameWeek(WEEK, winners, w(99))).done, true, "what's shown can be approved");
  });

  it("offer to pay a prize that was passed over, once its wallet is restored", async () => {
    await board(3);
    await prepareGameWeek(WEEK);
    const all = [1, 2, 3].map(w);
    pts.failCredits = 1_000;
    await approveGameWeek(WEEK, all, w(99));
    await store().saddEach(K.forfeitSet(), [w(1)]);
    pts.failCredits = 0;
    await approveGameWeek(WEEK, all, w(99));
    assert.equal((await prizeWeeks()).weeks[0].status, "paid");
    await store().sremEach(K.forfeitSet(), [w(1)]);
    const back = (await prizeWeeks()).weeks[0];
    assert.equal(back.status, "paying");
    assert.deepEqual(back.wallets.filter((x) => x.prize && !x.paid).map((x) => x.address), [w(1)]);
    await approveGameWeek(WEEK, back.wallets.filter((x) => x.prize).map((x) => x.address), w(99));
    assert.equal((await prizeWeeks()).weeks[0].status, "paid");
  });

  it("still show the first week of a season on the day after it ends", async () => {
    // closing the season asks for every one of its weeks, so each has to be here to approve
    await board(3, "2027-01-04");
    mock.timers.setTime(weekReadyMs("2027-01-04"));
    await prepareGameWeek("2027-01-04");
    mock.timers.setTime(Date.parse("2027-02-16T07:00:00Z"));
    assert.ok((await prizeWeeks()).weeks.some((x) => x.week === "2027-01-04" && x.status === "waiting"));
  });

  it("make the list of a week nobody looked at in time, once", async () => {
    await board(3);
    const later = READY + 9 * 24 * HOUR;
    mock.timers.setTime(later);
    await closeDueGameWeeks();
    assert.equal(await store().get(K.gameWeekClose(WEEK)), null);
    const r = await prizeWeeks();
    const mine = r.weeks.find((x) => x.week === WEEK)!;
    assert.deepEqual([mine.status, mine.wallets.length], ["waiting", 3]);
    const at = (await store().get<{ at: number }>(K.gameWeekClose(WEEK)))!.at;
    mock.timers.setTime(later + HOUR);
    await prizeWeeks();
    assert.equal((await store().get<{ at: number }>(K.gameWeekClose(WEEK)))!.at, at);
    assert.equal(await store().get(K.gameWeekClose("2026-12-14")), null, "weeks before the approvals are left alone");
  });
});
