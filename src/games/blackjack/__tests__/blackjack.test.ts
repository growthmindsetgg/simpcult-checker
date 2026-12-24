import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { BET_STEPS, BLACKJACK_PAYS, DEFAULT_BET, TARGET_RTP, isValidBet } from "../config";
import { RANKS, SUITS, RuleError, act, actionCost, cardCode, deal, legal, replay, returned, staked, type Action, type Card, type Round, type Shoe } from "../engine";
import { FairShoe, blockMessage, sha256Hex, verifyHand, withShoe } from "../fair";
import { redact } from "../view";
import { basicStrategy } from "../sim/strategy";

/** "AS" → a card id (deck 0) */
const c = (code: string): Card => SUITS.indexOf(code[1]) * 13 + RANKS.indexOf(code[0]);
/** a stacked shoe, dealt in this order: player, dealer up, player, dealer hole, then hits */
const stacked = (...codes: string[]): Shoe => ({
  at: (i) => {
    if (i >= codes.length) throw new Error(`stacked shoe ran out at ${i}`);
    return c(codes[i]);
  },
});
const result = (r: Round) => r.results!.map((x) => `${x.outcome}:${x.payout}`);

describe("blackjack: bets", () => {
  it("bet validation takes only the published steps", () => {
    assert.ok(BET_STEPS.includes(DEFAULT_BET));
    for (const b of BET_STEPS) assert.ok(isValidBet(b));
    for (const b of [0, 5, 15, 10.5, 25, 2000, -10, NaN, "10", null, undefined, {}]) assert.ok(!isValidBet(b), String(b));
  });

  it("3:2 on every bet step is a whole number of points", () => {
    for (const b of BET_STEPS) assert.ok(Number.isInteger((b * BLACKJACK_PAYS[0]) / BLACKJACK_PAYS[1]), `bet ${b}`);
  });
});

describe("blackjack: payouts", () => {
  it("a natural pays 3:2 at once (stake back plus 1.5×)", () => {
    const r = deal(stacked("AS", "5H", "KD", "9C"), 50);
    assert.equal(r.phase, "done");
    assert.deepEqual(result(r), ["blackjack:125"]);
  });

  it("the dealer's ace or ten up checks the hole card: a dealer natural takes the hand", () => {
    assert.deepEqual(result(deal(stacked("TS", "AH", "9D", "KC"), 100)), ["lose:0"]);
    assert.deepEqual(result(deal(stacked("TS", "KH", "9D", "AC"), 100)), ["lose:0"]);
    assert.deepEqual(result(deal(stacked("AS", "AH", "KD", "KC"), 100)), ["push:100"], "natural vs natural");
  });

  it("stand: win pays 2×, a tie pushes, a lower total loses", () => {
    assert.deepEqual(result(replay(stacked("TS", "TH", "QD", "8C"), 20, ["stand"])), ["win:40"]);
    assert.deepEqual(result(replay(stacked("TS", "TH", "QD", "QC"), 20, ["stand"])), ["push:20"]);
    assert.deepEqual(result(replay(stacked("TS", "TH", "8D", "QC"), 20, ["stand"])), ["lose:0"]);
  });

  it("a bust loses at once and the dealer doesn't draw", () => {
    const r = replay(stacked("TS", "9H", "6D", "7C", "KS"), 50, ["hit"]);
    assert.equal(r.phase, "done");
    assert.deepEqual(result(r), ["lose:0"]);
    assert.equal(r.dealer.length, 2);
  });

  it("the dealer stands on soft 17", () => {
    const r = replay(stacked("TS", "AH", "8D", "6C"), 50, ["stand"]);
    assert.equal(r.dealer.length, 2);
    assert.deepEqual(result(r), ["win:100"]);
  });

  it("double: costs one more bet, takes one card, and pays on the doubled stake", () => {
    let r = deal(stacked("5S", "6H", "6D", "TC", "TS", "TH"), 50);
    assert.ok(legal(r).double);
    assert.equal(actionCost(r, "double"), 50);
    r = act(stacked("5S", "6H", "6D", "TC", "TS", "TH"), r, "double");
    assert.equal(r.hands[0].cards.length, 3);
    assert.equal(r.hands[0].bet, 100);
    assert.equal(staked(r), 100);
    assert.deepEqual(result(r), ["win:200"], "21 against a dealer bust");
  });

  it("split: two hands of one bet each; 21 on a split hand is not a blackjack", () => {
    const shoe = stacked("8S", "5H", "8D", "7C", "3S", "KH", "AS", "TD");
    let r = deal(shoe, 10);
    assert.ok(legal(r).split);
    assert.equal(actionCost(r, "split"), 10);
    r = act(shoe, r, "split");
    assert.equal(r.hands.length, 2);
    assert.equal(staked(r), 20);
    r = act(shoe, r, "hit"); // 8+3+K = 21: done
    assert.equal(r.active, 1);
    r = act(shoe, r, "stand"); // 8+A = 19
    assert.equal(r.phase, "done");
    assert.deepEqual(result(r), ["win:20", "win:20"], "dealer 12 draws T and busts");
    assert.equal(returned(r), 40);
  });

  it("split aces get one card each; A+T after a split pays even money", () => {
    const shoe = stacked("AS", "6H", "AD", "TC", "TS", "9H", "KC");
    const r = act(shoe, deal(shoe, 10), "split");
    assert.equal(r.phase, "done");
    assert.ok(r.hands.every((h) => h.cards.length === 2));
    assert.deepEqual(result(r), ["win:20", "win:20"], "A+T and A+9 against a dealer bust: even money, not 3:2");
  });

  it("illegal actions are refused, and nothing is allowed once the hand is over", () => {
    const shoe = stacked("TS", "9H", "7D", "8C", "4S", "KS");
    const r = deal(shoe, 10);
    assert.ok(!legal(r).split);
    assert.throws(() => act(shoe, r, "split"), RuleError);
    const done = act(shoe, r, "stand");
    for (const a of ["hit", "stand", "double", "split"] as Action[]) assert.throws(() => act(shoe, done, a), RuleError);
  });
});

describe("blackjack: what the player sees", () => {
  it("the hole card stays hidden until the hand is over", () => {
    const shoe = stacked("TS", "9H", "6D", "8C", "4S");
    const r = deal(shoe, 10);
    const v = redact(r);
    assert.equal(v.dealer.cards[1], null);
    assert.equal(v.dealer.total, 9);
    assert.equal(v.returned, null);
    assert.equal(cardCode(r.dealer[1]), "8C");
    assert.ok(!JSON.stringify(v).includes("8C"), "the hole card is nowhere in the view");
    assert.ok(!("cursor" in v), "no shoe position leaks");
    const end = redact(act(shoe, r, "stand"));
    assert.deepEqual(end.dealer.cards, ["9H", "8C"]);
    assert.equal(end.returned, 0);
  });
});

describe("blackjack: provably fair", () => {
  const seed = (i: number) => createHash("sha256").update(`bj-test-${i}`).digest("hex");

  it("commit–reveal round-trips for real hands, and a tampered claim fails", async () => {
    for (let i = 0; i < 12; i++) {
      const serverSeed = seed(i);
      const serverSeedHash = await sha256Hex(serverSeed);
      const clientSeed = `bj-client-${i}-ok`;
      const round = await withShoe(serverSeed, clientSeed, i, (shoe) => {
        let r = deal(shoe, 50);
        while (r.phase === "player") r = act(shoe, r, basicStrategy(r));
        return r;
      });
      const claim = {
        serverSeed,
        serverSeedHash,
        clientSeed,
        nonce: i,
        bet: 50,
        actions: round.actions,
        hands: round.hands.map((h) => h.cards.map(cardCode)),
        dealer: round.dealer.map(cardCode),
        totalReturn: returned(round),
      };
      const v = await verifyHand(claim);
      assert.ok(v.hashOk && v.outcomeOk, `hand ${i}`);
      assert.ok(!(await verifyHand({ ...claim, totalReturn: claim.totalReturn + 10 })).outcomeOk);
      assert.ok(!(await verifyHand({ ...claim, nonce: i + 1 })).outcomeOk || round.actions.length === 0);
      assert.ok(!(await verifyHand({ ...claim, serverSeed: seed(i + 500) })).hashOk);
    }
  });

  it("the WebCrypto shoe and a node createHmac shoe deal the same cards", async () => {
    const s = seed(42);
    const sync = new FairShoe((b) => createHmac("sha256", s).update(blockMessage("same-shoe-1", 3, b)).digest());
    const viaWeb = await withShoe(s, "same-shoe-1", 3, (shoe) => Array.from({ length: 40 }, (_, i) => shoe.at(i)));
    assert.deepEqual(viaWeb, Array.from({ length: 40 }, (_, i) => sync.at(i)));
    assert.equal(new Set(viaWeb).size, 40, "no card id twice");
  });
});

describe("blackjack: return to player", () => {
  it("basic strategy over 40,000 fixed-seed hands lands near the published 99.5%", () => {
    const s = seed0();
    let staked0 = 0;
    let back = 0;
    let naturals = 0;
    const N = 40_000;
    for (let n = 0; n < N; n++) {
      const shoe = new FairShoe((b) => createHmac("sha256", s).update(blockMessage("rtp-sanity-1", n, b)).digest());
      let r = deal(shoe, 10);
      while (r.phase === "player") r = act(shoe, r, basicStrategy(r));
      staked0 += 10;
      back += returned(r) - staked(r) + 10; // per original bet: net + the opening stake
      if (r.results!.some((x) => x.outcome === "blackjack")) naturals++;
    }
    const rtp = back / staked0;
    assert.ok(rtp > 0.97 && rtp < 1.02, `RTP ${rtp} (published ${TARGET_RTP})`);
    assert.ok(naturals / N > 0.035 && naturals / N < 0.056, `naturals ${naturals / N}`);
  });
});

function seed0() {
  return createHash("sha256").update("bj-rtp-sanity").digest("hex");
}
