/**
 * A bet and everything that comes of it count for the week the bet was placed in: stake, win,
 * push, refund, cancel and boost are always on the same week's board.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const points = await import("@/games/arena/pointsAdapter");
const { store } = await import("../store");
const { K } = await import("../keys");
const { countGameRound, credit, debit, gameWeekId, ledger, weekOfBet } = await import("../ledger");
const { weekEndMs, weekReadyMs } = await import("../gameweek");
const { liveArena } = await import("@/games/arena/live/core");
const { LIVE_GAMES, slotAt, slotInfo } = await import("@/games/arena/live/schedule");
const { dealHand, getState, takeAction } = await import("@/games/blackjack/server");
type LiveGame = import("@/games/arena/live/schedule").LiveGame;

const MIN = 60_000;
const MONDAY = Date.parse("2026-12-28T00:00:00Z");
const OLD = "2026-12-21";
const NEW = "2026-12-28";
const net = (week: string, a: string) => store().zscore(K.gameWeek(week), a);
const rounds = (week: string, a: string) => store().zscore(K.gameWeekRounds(week), a);
const at = (ms: number) => mock.timers.setTime(ms);
let kv: ReturnType<typeof freshStores>["kv"];

beforeEach(() => {
  ({ kv } = freshStores());
  mock.timers.enable({ apis: ["Date"], now: MONDAY + MIN });
});
afterEach(() => mock.timers.reset());

describe("weekOfBet", () => {
  it("is the week the bet was placed in, until that week's list is due", () => {
    assert.equal(weekOfBet(MONDAY - 1, MONDAY + MIN), OLD);
    assert.equal(weekOfBet(MONDAY, MONDAY + MIN), NEW);
    assert.equal(weekOfBet(MONDAY - 1, weekReadyMs(OLD) - 6 * MIN), OLD);
  });
  it("a missing or impossible time counts as now", () => {
    for (const t of [undefined, NaN, Infinity, 0, -5, MONDAY + 8 * 86_400_000]) assert.equal(weekOfBet(t, MONDAY + MIN), NEW);
  });
  it("never writes on a closed week's board", () => {
    assert.equal(weekOfBet(MONDAY - 1, weekReadyMs(OLD) - 4 * MIN), null);
    assert.equal(weekOfBet(MONDAY - 1, weekReadyMs(OLD)), null);
    assert.equal(weekOfBet(MONDAY - 8 * 86_400_000, MONDAY + MIN), null, "older than the week before");
    assert.equal(weekReadyMs(OLD), weekEndMs(OLD) + 6 * 3_600_000);
  });
});

describe("the ledger", () => {
  const a = wallet(1);
  it("books a late payout on the bet's week and keeps the real booking time", async () => {
    const r = await credit(a, 500, "game:x:win", "r1", { at: MONDAY - MIN });
    assert.equal(r.entry.ts, MONDAY + MIN);
    assert.equal(await net(OLD, a), 500);
    assert.equal(await net(NEW, a), null);
    assert.equal((await ledger(a))[0].week, OLD);
    // the same booking again moves nothing
    await credit(a, 500, "game:x:win", "r1", { at: MONDAY + MIN });
    assert.deepEqual([await net(OLD, a), await net(NEW, a)], [500, null]);
  });
  it("without a time it books on this week, as before", async () => {
    await credit(a, 500, "game:x:win", "r1");
    assert.equal(await net(NEW, a), 500);
    assert.equal("week" in (await ledger(a))[0], false);
  });
  it("leaves a closed week's board alone, the Points still arrive", async () => {
    at(weekReadyMs(OLD));
    await credit(a, 500, "game:x:win", "r1", { at: MONDAY - MIN });
    await debit(a, 100, "game:x:bet", "r2", { at: MONDAY - MIN });
    assert.equal(await countGameRound(a, "r3", MONDAY - MIN), false);
    assert.deepEqual([await net(OLD, a), await net(NEW, a), await rounds(OLD, a), await rounds(NEW, a)], [null, null, null, null]);
    assert.equal(await points.getBalance(a), 400);
    assert.equal((await ledger(a))[0].week, "");
  });
});

/** a round of `game` around some Monday 00:00 that fits */
function roundAt(fits: (i: ReturnType<typeof slotInfo>, monday: number) => boolean, games: readonly LiveGame[] = LIVE_GAMES) {
  for (let monday = MONDAY; monday < MONDAY + 200 * 7 * 86_400_000; monday += 7 * 86_400_000)
    for (const game of games)
      for (let d = -2; d <= 1; d++) {
        const info = slotInfo(game, slotAt(game, monday) + d);
        if (fits(info, monday)) return { ...info, monday, old: gameWeekId(monday - 1), next: gameWeekId(monday) };
      }
  throw new Error("no such round");
}

describe("the live arena", () => {
  const arena = () => liveArena({ kv, points, seed: async (g, s) => `${g}${s}`.padEnd(64, "a"), boostSeed: async (g, s) => `${g}${s}`.padEnd(64, "b"), now: () => Date.now(), log: () => {} });
  const fund = (...all: string[]) => Promise.all(all.map((a) => credit(a, 100_000, "test:fund", "fund")));

  for (const game of LIVE_GAMES)
    it(`${game}: a round that ends after midnight is on the old week's board, stake, win and round`, async () => {
      const r = roundAt((i, m) => i.openAt + 2_000 < m && i.closeAt > m, [game]);
      at(r.openAt + 1_000);
      const live = arena();
      const lineup = await live.round(game, r.slot);
      const all = lineup.lineup.entrants.map((_, pick) => ({ pick, a: wallet(10 + pick) }));
      await fund(...all.map((x) => x.a));
      for (const { pick, a } of all) await live.placeBet(a, { game, slot: r.slot, pick, stake: 100, serverSeedHash: lineup.hash });
      at(Math.max(r.monday, r.closeAt) + 10 * MIN);
      assert.ok(await live.settleSlot(game, r.slot));
      let won = 0;
      for (const { a } of all) {
        const change = (await points.getBalance(a)) - 100_000;
        if (change > 0) won++;
        assert.equal(await net(r.old, a), change);
        assert.equal(await net(r.next, a), null);
        assert.deepEqual([await rounds(r.old, a), await rounds(r.next, a)], [1, null]);
      }
      assert.equal(won, 1, "one of them won");
    });

  it("a bet cancelled after midnight leaves neither week with anything", async () => {
    const r = roundAt((i, m) => i.openAt + 2_000 < m && i.lockAt > m + 5_000);
    const a = wallet(40);
    at(r.monday - 500);
    await fund(a);
    const live = arena();
    const { hash } = await live.round(r.game, r.slot);
    await live.placeBet(a, { game: r.game, slot: r.slot, pick: 0, stake: 100, serverSeedHash: hash });
    at(r.monday + 500);
    await live.cancelBet(a, { game: r.game, slot: r.slot, n: 0 });
    assert.equal(await points.getBalance(a), 100_000);
    assert.deepEqual([await net(r.old, a), await net(r.next, a)], [0, null]);
  });

  it("a boost bought after midnight counts with the bet it belongs to", async () => {
    const r = roundAt((i, m) => i.openAt + 1_000 < m && i.lockAt > m - 60_000 && i.lockAt <= m + 60_000, ["chog-fight", "moncock-fight"]);
    const a = wallet(41);
    at(Math.min(r.openAt + 500, r.monday - 1));
    await fund(a);
    const live = arena();
    const { hash } = await live.round(r.game, r.slot);
    await live.placeBet(a, { game: r.game, slot: r.slot, pick: 0, stake: 100, serverSeedHash: hash });
    let bought = false;
    for (let t = Math.max(r.monday, r.lockAt) + 1_000; !bought && t < r.closeAt; t += 1_000) {
      at(t);
      bought = await live.boost(a, { game: r.game, slot: r.slot, pick: 0, requestId: "boost-1" }).then(
        () => true,
        () => false,
      );
    }
    assert.ok(bought);
    const spent = 100_000 - (await points.getBalance(a));
    assert.ok(spent > 100);
    assert.deepEqual([await net(r.old, a), await net(r.next, a)], [-spent, null]);
  });
});

describe("blackjack", () => {
  it("a hand dealt before midnight and played after it counts for the old week", async () => {
    const a = wallet(50);
    at(MONDAY - MIN);
    await credit(a, 100_000, "test:fund", "fund");
    let s = await getState(a);
    let paid = 0;
    let doubled = 0;
    let before = 100_000;
    for (let i = 0; i < 60 && !(paid && doubled); i++) {
      at(MONDAY - MIN);
      for (const k of await kv.keys("rl:bj-")) await kv.del(k);
      let h = await dealHand(a, { bet: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: s.serverSeedHash!, nonce: s.nonce! });
      const late = h.table.phase !== "done";
      at(MONDAY + MIN);
      if (late && !doubled) {
        h = await takeAction(a, { handId: h.handId, seq: h.table.seq, action: "double" });
        doubled++;
      }
      while (h.table.phase !== "done") h = await takeAction(a, { handId: h.handId, seq: h.table.seq, action: "stand" });
      const now = await points.getBalance(a);
      if (late && now >= before) paid++;
      before = now;
      s = await getState(a);
    }
    assert.ok(paid && doubled);
    assert.equal(await net(OLD, a), before - 100_000);
    assert.equal(await net(NEW, a), null);
  });
});

describe("a stake taken back before midnight and placed again after it", () => {
  const arena = () => liveArena({ kv, points, seed: async (g, s) => `${g}${s}`.padEnd(64, "a"), boostSeed: async (g, s) => `${g}${s}`.padEnd(64, "b"), now: () => Date.now(), log: () => {} });

  it("the round counts in the week of the bet that ran", async () => {
    const r = roundAt((i, m) => i.openAt + 3_000 < m && i.lockAt > m + 3_000, ["molandak-race"]);
    const a = wallet(42);
    at(r.monday - 2_000);
    await credit(a, 100_000, "test:fund", "fund");
    const live = arena();
    const { hash } = await live.round(r.game, r.slot);
    const bet = { game: r.game, slot: r.slot, pick: 0, stake: 100, serverSeedHash: hash };
    await live.placeBet(a, { ...bet, req: "first-one" });
    at(r.monday - 1_000);
    await live.cancelBet(a, { game: r.game, slot: r.slot, n: 0 });
    at(r.monday + 1_000);
    await live.placeBet(a, { ...bet, req: "second-one" });
    at(r.closeAt + 10 * MIN);
    assert.ok(await live.settleSlot(r.game, r.slot));
    const change = (await points.getBalance(a)) - 100_000;
    assert.deepEqual([await net(r.old, a), await net(r.next, a)], [0, change]);
    assert.deepEqual([await rounds(r.old, a), await rounds(r.next, a)], [null, 1]);
  });

  it("a stake that has to be retried doesn't move the round to the week of a later one", async () => {
    const r = roundAt((i, m) => i.openAt + 3_000 < m && i.lockAt > m + 3_000, ["molandak-race"]);
    const a = wallet(43);
    at(r.monday - 2_000);
    await credit(a, 100_000, "test:fund", "fund");
    let failing = false;
    const live = liveArena({
      kv,
      points: {
        ...points,
        // the first stake's payout or debit can't be booked for a while
        credit: (to, amount, reason, ref, opts) => (failing && !/:\d+$/.test(ref) ? Promise.reject(new Error("timeout")) : points.credit(to, amount, reason, ref, opts)),
      },
      seed: async (g, s) => `${g}${s}`.padEnd(64, "a"),
      boostSeed: async (g, s) => `${g}${s}`.padEnd(64, "b"),
      now: () => Date.now(),
      log: () => {},
    });
    const { hash, lineup } = await live.round(r.game, r.slot);
    const bet = { game: r.game, slot: r.slot, stake: 100, serverSeedHash: hash };
    const winner = (await live.round(r.game, r.slot)).winner;
    const other = (winner + 1) % lineup.entrants.length;
    await live.placeBet(a, { ...bet, pick: winner, req: "before-it" });
    at(r.monday + 1_000);
    await live.placeBet(a, { ...bet, pick: other, req: "after-it" });
    at(r.closeAt + 10 * MIN);
    failing = true;
    assert.equal(await live.settleSlot(r.game, r.slot), null);
    failing = false;
    at(r.closeAt + 11 * MIN);
    assert.ok(await live.settleSlot(r.game, r.slot));
    assert.deepEqual([await rounds(r.old, a), await rounds(r.next, a)], [1, null]);
  });
});

describe("what a wallet bet in a week", () => {
  const a = wallet(7);
  const staked = async (week: string) => 0 - ((await store().zscore(K.gameWeekStaked(week), a)) ?? 0);
  it("counts every stake once, in the week it was placed; wins don't count", async () => {
    await credit(a, 10_000, "admin", "seed");
    await debit(a, 300, "game:x:bet", "b1");
    await debit(a, 300, "game:x:bet", "b1");
    await debit(a, 200, "game:x:double", "b1:double", { at: MONDAY - MIN });
    await credit(a, 900, "game:x:win", "b1:win");
    assert.equal(await staked(NEW), 300);
    assert.equal(await staked(OLD), 200);
    assert.equal(await net(NEW, a), 600, "the board itself is as it was");
  });
  it("a stake that was handed back is taken off its own week again", async () => {
    await credit(a, 10_000, "admin", "seed");
    await debit(a, 400, "game:x:bet", "l1", { at: MONDAY - MIN });
    await debit(a, 100, "game:x:bet", "l2");
    for (const end of ["cancel", "cancel"]) await credit(a, 400, "game:x:refund", `l1:${end}`, { at: MONDAY - MIN });
    assert.equal(await staked(OLD), 0);
    assert.equal(await staked(NEW), 100);
    await credit(a, 100, "game:x:refund", "l2:void");
    assert.equal(await staked(NEW), 0);
  });
  it("only games count, and the season's own boards don't change by it", async () => {
    await credit(a, 1000, "admin", "seed");
    await debit(a, 250, "shop:x", "s1");
    assert.equal(await staked(NEW), 0);
    await debit(a, 250, "game:x:bet", "b9");
    assert.equal(await store().zscore(K.lb(1), a), null);
    assert.equal(await store().zscore(K.gameNet(1), a), -250);
  });
});
