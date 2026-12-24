import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/**
 * How a power boost counts on the boards (orchestrator rule, v0.6), against the REAL points ledger
 * on its in-memory store: a boost IS a game spend. Its debit (reason `game:arena-live:<game>:boost`)
 * lowers the wallet's season game net (gnet), this week's game board (gweek, the weekly prize
 * ranking) and the "with games" total by exactly its cost, leaves season points alone (so balance =
 * season points + game result stays true), and never counts a played round (gweekn): the weekly
 * round minimum can't be farmed by boosting. A retry with the same request id changes nothing, and
 * the round settles, pays and counts exactly as it would without the boost.
 */

const points = await import("@/games/arena/pointsAdapter");
const { liveArena } = await import("../core");
const { MemoryKV } = await import("@/lib/server/store");
const { K } = await import("@/lib/points/keys");
const { gameWeekId, ledger } = await import("@/lib/points/ledger");
const { seasonAt } = await import("@/lib/points/config");
const { store } = await import("@/lib/points/store");
const { LIVE, slotInfo } = await import("../schedule");

const SECRET = "test-live-secret-test-live-secret";
const GAME = "chog-fight" as const;
const SLOT = 800; // a Chog v3 round after the weekly rounds started counting at settlement
const info = slotInfo(GAME, SLOT);

// the ledger stamps its entries and picks the week and season by Date.now(): one fake clock for both
const realNow = Date.now;
let clock = info.openAt + 10_000;
Date.now = () => clock;
after(() => {
  Date.now = realNow;
});

async function boards(addr: string) {
  const s = store();
  const season = seasonAt(clock);
  const week = gameWeekId(clock);
  return {
    balance: await points.getBalance(addr),
    gnet: (await s.zscore(K.gameNet(season), addr)) ?? 0,
    total: (await s.zscore(K.lbTotal(season), addr)) ?? 0,
    seasonPoints: (await s.zscore(K.lb(season), addr)) ?? 0,
    week: (await s.zscore(K.gameWeek(week), addr)) ?? 0,
    weekRounds: (await s.zscore(K.gameWeekRounds(week), addr)) ?? 0,
  };
}

/** one round played by `addr` (100 on red), with or without a boost during the fight; then settled */
async function playRound(boost: boolean) {
  freshStores();
  const addr = wallet(0xb0057);
  clock = info.openAt + 10_000;
  await points.credit(addr, 10_000, "test:fund", "fund-1");
  const arena = liveArena({
    kv: new MemoryKV(() => clock),
    points,
    seed: async (g, s) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex"),
    boostSeed: async (g, s) => createHmac("sha256", "boost-test-secret").update(`${LIVE.boostTag}:${g}:${s}`).digest("hex"),
    now: () => clock,
    log: () => {},
  });
  const pub = await arena.publicState(GAME, { sweep: false });
  await arena.placeBet(addr, { game: GAME, slot: SLOT, pick: 0, stake: 100, serverSeedHash: pub.serverSeedHash, req: "bet-req-1" });
  const round = await arena.round(GAME, SLOT);
  clock = info.lockAt + 15_000;
  const before = await boards(addr);
  let cost = 0;
  let afterBoost = before;
  let retried = before;
  if (boost) {
    const r = await arena.boost(addr, { game: GAME, slot: SLOT, pick: 0, requestId: "boost-req-1", cost: 200 });
    cost = r.boost.cost;
    afterBoost = await boards(addr);
    assert.equal(r.balance, afterBoost.balance, "the receipt's balance");
    clock += 1_000;
    const again = await arena.boost(addr, { game: GAME, slot: SLOT, pick: 0, requestId: "boost-req-1", cost: 200 });
    assert.deepEqual(again.boost, r.boost);
    retried = await boards(addr);
  }
  clock = info.lockAt + round.showMs + 1_000;
  const done = await arena.settleSlot(GAME, SLOT);
  const settled = await boards(addr);
  const entries = await ledger(addr, 50);
  return { addr, cost, before, afterBoost, retried, settled, done: JSON.stringify(done), entries };
}

describe("a boost on the boards (the real ledger)", () => {
  it("lowers game net, this week's game board and the with-games total by exactly its cost; never counts a round; a retry changes nothing", async () => {
    const r = await playRound(true);
    assert.equal(r.cost, 200, "twice the 100 on red (the pot is only 100)");
    const d = (k: keyof typeof r.before) => r.afterBoost[k] - r.before[k];
    assert.equal(d("balance"), -200);
    assert.equal(d("gnet"), -200, "season game net");
    assert.equal(d("week"), -200, "this week's game board (the prize ranking)");
    assert.equal(d("total"), -200, "season points + games");
    assert.equal(d("seasonPoints"), 0, "season points untouched");
    assert.equal(d("weekRounds"), 0, "no round counted for a boost");
    assert.equal(r.afterBoost.balance - r.afterBoost.gnet, r.before.balance - r.before.gnet, "balance = season points + game result still holds");
    assert.deepEqual(r.retried, r.afterBoost, "the same request id again: nothing moves");
  });

  it("writes one ledger entry per boost, a game spend that is never a bet", async () => {
    const r = await playRound(true);
    const boosts = r.entries.filter((e) => e.refId.includes(":boost:"));
    assert.deepEqual(
      boosts.map((e) => [e.reason, e.refId, e.amount]),
      [["game:arena-live:chog-fight:boost", `live-chog-fight-${SLOT}:boost:boost-req-1`, -200]],
    );
    assert.ok(boosts.every((e) => e.reason.startsWith("game:") && !e.reason.endsWith(":bet")));
  });

  it("settles, pays and counts the round exactly as it would without the boost", async () => {
    const plain = await playRound(false);
    const boosted = await playRound(true);
    assert.equal(boosted.done, plain.done, "the round's summary: winner, paid, payouts");
    assert.equal(plain.settled.weekRounds, 1, "the round counts once, at settlement");
    assert.equal(boosted.settled.weekRounds, plain.settled.weekRounds, "the boost adds no round");
    assert.equal(boosted.settled.balance, plain.settled.balance - boosted.cost);
    assert.equal(boosted.settled.gnet, plain.settled.gnet - boosted.cost);
    assert.equal(boosted.settled.week, plain.settled.week - boosted.cost);
    assert.equal(boosted.settled.seasonPoints, plain.settled.seasonPoints);
  });
});
