import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/**
 * Live rounds staked with sPoints, against the REAL points ledger in memory: the stake (and a boost)
 * leaves sPoints; a win is paid in points; a cancel or a refund goes back to sPoints; the season,
 * game and weekly boards never move and no weekly round is counted.
 */
const points = await import("@/games/arena/pointsAdapter");
const { creditSPoints, getPurse } = await import("@/lib/points");
const { liveArena, LiveBetError } = await import("../core");
const { MemoryKV } = await import("@/lib/server/store");
const { K } = await import("@/lib/points/keys");
const { gameWeekId } = await import("@/lib/points/ledger");
const { seasonAt } = await import("@/lib/points/config");
const { store } = await import("@/lib/points/store");
const { LIVE, chogV3SlotFor, slotInfo } = await import("../schedule");

const GAME = "chog-fight" as const;
/** the first round whose boosts pay back */
const SLOT = chogV3SlotFor(LIVE.boostBackAt);
const info = slotInfo(GAME, SLOT);
const A = wallet(0x5c01);

const realNow = Date.now;
let clock = info.openAt + 10_000;
Date.now = () => clock;
after(() => {
  Date.now = realNow;
});

async function open(secret = "test-live-secret-test-live-secret", bought = 10_000) {
  freshStores();
  clock = info.openAt + 10_000;
  await points.credit(A, 1_000, "test:fund", "fund-1");
  await creditSPoints(A, bought, "shop:1");
  const arena = liveArena({
    kv: new MemoryKV(() => clock),
    points,
    seed: async (g, s) => createHmac("sha256", secret).update(`${LIVE.tag}:${g}:${s}`).digest("hex"),
    boostSeed: async (g, s) => createHmac("sha256", `boost-${secret}`).update(`${LIVE.boostTag}:${g}:${s}`).digest("hex"),
    now: () => clock,
    log: () => {},
  });
  const hash = (await arena.publicState(GAME, { sweep: false })).serverSeedHash;
  return { arena, hash, bet: (pick: number, stake: number, req: string, sp = true) => arena.placeBet(A, { game: GAME, slot: SLOT, pick, stake, serverSeedHash: hash, req, ...(sp ? { sp: true } : {}) }) };
}

async function boards() {
  const s = store();
  const season = seasonAt(clock);
  const week = gameWeekId(clock);
  return Promise.all([K.lb(season), K.gameNet(season), K.lbTotal(season), K.gameWeek(week), K.gameWeekRounds(week)].map(async (k) => (await s.zscore(k, A)) ?? 0));
}
const NONE = [0, 0, 0, 0, 0];

describe("live rounds on sPoints", () => {
  it("takes the stake from sPoints, answers with both balances, and a retry takes nothing more", async () => {
    const { bet } = await open();
    const r = await bet(0, 500, "sp-req-0001");
    assert.deepEqual([r.balance, r.sPoints], [1_000, 9_500]);
    assert.equal(r.bet.sp, true);
    await bet(0, 500, "sp-req-0001");
    assert.deepEqual(await getPurse(A), { balance: 1_000, sPoints: 9_500 });
    // the same request asking for the other balance is refused, never paid twice
    await assert.rejects(bet(0, 500, "sp-req-0001", false), (e: unknown) => e instanceof LiveBetError);
    assert.deepEqual(await getPurse(A), { balance: 1_000, sPoints: 9_500 });
  });

  it("a cancel hands the stake back to sPoints", async () => {
    const { arena, bet } = await open();
    const r = await bet(0, 500, "sp-req-0002");
    clock += 2_000;
    const c = await arena.cancelBet(A, { game: GAME, slot: SLOT, n: r.bet.n });
    assert.deepEqual([c.balance, c.sPoints], [1_000, 10_000]);
    await arena.cancelBet(A, { game: GAME, slot: SLOT, n: r.bet.n });
    assert.deepEqual(await getPurse(A), { balance: 1_000, sPoints: 10_000 });
    assert.deepEqual(await boards(), NONE);
  });

  it("not enough sPoints is refused even with points to spare, and the other way round", async () => {
    const { bet } = await open(undefined, 2_500);
    const short = (e: unknown) => e instanceof LiveBetError && e.body.code === "insufficient";
    await bet(0, 2_500, "sp-req-0003", false).then(() => assert.fail("it went through"), (e) => assert.ok(short(e), "1,000 points can't cover 2,500, whatever the sPoints"));
    await bet(0, 2_500, "sp-req-0004");
    await assert.rejects(bet(0, 10, "sp-req-0005"), short, "no sPoints left, whatever the points");
    assert.deepEqual(await getPurse(A), { balance: 1_000, sPoints: 0 });
  });

  it("a settled round pays the win in points once, counts no weekly round and moves no board", async () => {
    let wins = 0;
    let losses = 0;
    for (let i = 0; i < 12 && !(wins && losses); i++) {
      const { arena, bet } = await open(`secret-${i}-secret-secret-secret-secret`);
      await bet(0, 500, "sp-req-0006");
      const round = await arena.round(GAME, SLOT);
      clock = info.lockAt + round.showMs + 1_000;
      await arena.settleSlot(GAME, SLOT);
      await arena.settleSlot(GAME, SLOT);
      const p = await getPurse(A);
      assert.equal(p.sPoints, 9_500, "a win or a loss never touches the rest of the sPoints");
      if (round.winner === 0) {
        wins++;
        assert.ok(p.balance > 1_500, "the whole payout, in points");
      } else {
        losses++;
        assert.equal(p.balance, 1_000);
      }
      assert.deepEqual(await boards(), NONE);
    }
    assert.ok(wins && losses, "saw a win and a loss");
  });

  it("a boost on sPoints is paid from sPoints, and handed back to sPoints when the fighter wins", async () => {
    let back = 0;
    let spent = 0;
    for (let i = 0; i < 16 && !(back && spent); i++) {
      const { arena, bet } = await open(`boost-${i}-secret-secret-secret-secret`);
      await bet(0, 100, "sp-req-0007");
      const round = await arena.round(GAME, SLOT);
      clock = info.lockAt + 15_000;
      const b = await arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "sp-boost-1", cost: 200, sp: true });
      assert.deepEqual([b.balance, b.sPoints], [null, 9_900 - b.boost.cost], "only the balance it came from is answered");
      clock = info.lockAt + round.showMs + 1_000;
      await arena.settleSlot(GAME, SLOT);
      const p = await getPurse(A);
      assert.ok(p.sPoints === 9_900 || p.sPoints === 9_900 - b.boost.cost);
      if (round.winner === 0) {
        back++;
        assert.equal(p.sPoints, 9_900, "the boost came back to sPoints");
      } else if (p.sPoints !== 9_900) {
        spent++;
        assert.equal(p.balance, 1_000);
      }
      assert.deepEqual(await boards(), NONE);
    }
    assert.ok(back && spent, "saw a boost come back and one spent");
  });
});
