/**
 * Rules + fairness checks for 21. No test runner needed:
 *   SIM_ENTRY=test.ts node src/games/blackjack/sim/run.mjs
 * Exits non-zero on the first failed group (and prints every failure).
 */
import { createHmac, randomBytes } from "node:crypto";
import { SHOE_SIZE } from "../config";
import {
  RANKS,
  SUITS,
  RuleError,
  act,
  cardCode,
  deal,
  handValue,
  legal,
  replay,
  returned,
  staked,
  type Action,
  type Card,
  type Round,
  type Shoe,
} from "../engine";
import { FairShoe, blockMessage, sha256Hex, verifyHand, withShoe } from "../fair";
import { redact } from "../view";

let failed = 0;
let passed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) passed++;
  else {
    failed++;
    console.error(`  FAIL ${msg}`);
  }
};
const eq = (a: unknown, b: unknown, msg: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const group = (name: string, fn: () => void | Promise<void>) => ({ name, fn });

/** "AS" → a card id (deck 0) */
const c = (code: string): Card => SUITS.indexOf(code[1]) * 13 + RANKS.indexOf(code[0]);
/** a stacked shoe, dealt in this order: player, dealer up, player, dealer hole, then hits */
const stacked = (...codes: string[]): Shoe => ({
  at: (i) => {
    if (i >= codes.length) throw new Error(`stacked shoe ran out at ${i}`);
    return c(codes[i]);
  },
});
const play = (shoe: Shoe, bet: number, actions: Action[]) => replay(shoe, bet, actions);
const codes = (cards: Card[]) => cards.map(cardCode);

const groups = [
  group("hand values", () => {
    eq(handValue([c("AS"), c("KH")]), { total: 21, soft: true }, "A+K");
    eq(handValue([c("AS"), c("AH"), c("9C")]), { total: 21, soft: true }, "A+A+9");
    eq(handValue([c("AS"), c("6H"), c("TC")]), { total: 17, soft: false }, "A+6+T is hard 17");
    eq(handValue([c("KS"), c("QH"), c("2C")]), { total: 22, soft: false }, "bust 22");
    eq(handValue([c("AS"), c("AH")]), { total: 12, soft: true }, "A+A soft 12");
  }),

  group("blackjack pays 3:2, pushes a dealer blackjack, loses only the bet to one", () => {
    let r = deal(stacked("AS", "9H", "KD", "7C"), 100);
    eq(r.phase, "done", "player blackjack ends the hand");
    eq(r.results, [{ outcome: "blackjack", payout: 250 }], "3:2 on 100");
    r = deal(stacked("AS", "AH", "KD", "QC"), 20);
    eq(r.results, [{ outcome: "push", payout: 20 }], "both blackjack push");
    r = deal(stacked("9S", "AH", "9D", "KC"), 50);
    eq(r.phase, "done", "dealer blackjack (ace up) ends the hand before any action");
    eq(r.results, [{ outcome: "lose", payout: 0 }], "lose the bet");
    r = deal(stacked("9S", "TH", "9D", "AC"), 50);
    eq(r.phase, "done", "dealer blackjack (ten up) is checked too");
    r = deal(stacked("9S", "6H", "9D", "AC", "TC"), 50);
    eq(r.phase, "player", "no check with a 6 up");
  }),

  group("dealer stands on soft 17, draws to 16", () => {
    let r = play(stacked("TS", "AH", "8D", "6C"), 10, ["stand"]);
    eq(codes(r.dealer), ["AH", "6C"], "soft 17 stands");
    eq(r.results, [{ outcome: "win", payout: 20 }], "18 beats 17");
    r = play(stacked("TS", "TH", "7D", "6C", "5D"), 10, ["stand"]);
    eq(codes(r.dealer), ["TH", "6C", "5D"], "16 draws");
    eq(r.results, [{ outcome: "lose", payout: 0 }], "21 beats 17");
    r = play(stacked("TS", "5H", "7D", "6C", "AD", "5S"), 10, ["stand"]);
    eq(codes(r.dealer), ["5H", "6C", "AD", "5S"], "5+6+A is 12 hard, draws to 17");
    eq(r.results, [{ outcome: "push", payout: 10 }], "17 vs 17 push");
    r = play(stacked("TS", "6H", "6D", "TC", "KD"), 10, ["stand"]);
    eq(r.results, [{ outcome: "win", payout: 20 }], "dealer bust pays");
  }),

  group("hit, bust, auto-stand on 21", () => {
    let r = play(stacked("TS", "7H", "5D", "TC", "KD"), 10, ["hit"]);
    eq(r.phase, "done", "bust ends the hand");
    eq(codes(r.dealer), ["7H", "TC"], "dealer doesn't draw when every hand busted");
    eq(r.results, [{ outcome: "lose", payout: 0 }], "bust loses");
    r = deal(stacked("TS", "7H", "5D", "TC", "6D"), 10);
    r = act(stacked("TS", "7H", "5D", "TC", "6D"), r, "hit");
    eq(r.phase, "done", "21 stands by itself");
    eq(r.results, [{ outcome: "win", payout: 20 }], "21 beats 17");
    let threw = false;
    try {
      act(stacked("TS", "7H", "5D", "TC", "6D"), r, "hit");
    } catch (e) {
      threw = e instanceof RuleError;
    }
    ok(threw, "no actions after the hand is over");
  }),

  group("double: first two cards only, one card, twice the bet", () => {
    let r = deal(stacked("6S", "6H", "5D", "TC", "9D", "KD"), 50);
    ok(legal(r).double, "double on 11");
    r = act(stacked("6S", "6H", "5D", "TC", "9D", "KD"), r, "double");
    eq(r.hands[0].bet, 100, "bet doubled");
    eq(codes(r.hands[0].cards), ["6S", "5D", "9D"], "exactly one card");
    eq(staked(r), 100, "staked 100");
    eq(r.results, [{ outcome: "win", payout: 200 }], "20 vs dealer bust");
    r = deal(stacked("2S", "6H", "3D", "TC", "4D", "KD"), 50);
    r = act(stacked("2S", "6H", "3D", "TC", "4D", "KD"), r, "hit");
    ok(!legal(r).double, "no double after a hit");
  }),

  group("split: once, split aces one card each, 21 after split is not blackjack", () => {
    // 8s: first hand plays, then the second gets its card
    const s1 = stacked("8S", "6H", "8D", "TC", "3D", "TH", "8C", "2D", "KS");
    let r = deal(s1, 20);
    ok(legal(r).split, "split a pair");
    r = act(s1, r, "split");
    eq(r.hands.length, 2, "two hands");
    eq(codes(r.hands[0].cards), ["8S", "3D"], "first hand gets the next card");
    eq(codes(r.hands[1].cards), ["8D"], "second hand waits");
    eq(staked(r), 40, "split costs another bet");
    ok(legal(r).double, "double after split");
    r = act(s1, r, "hit"); // 8+3+T = 21 → auto stand, second hand gets 8C
    eq(r.active, 1, "on to the second hand");
    eq(codes(r.hands[1].cards), ["8D", "8C"], "second hand's card");
    ok(!legal(r).split, "no re-split");
    r = act(s1, r, "stand");
    eq(codes(r.dealer), ["6H", "TC", "2D"], "dealer 16 draws to 18 and stands");
    eq(r.results, [
      { outcome: "win", payout: 40 },
      { outcome: "lose", payout: 0 },
    ], "21 wins, 16 loses to 18");
  }),

  group("split aces", () => {
    const s = stacked("AS", "7H", "AD", "TC", "KD", "9C");
    let r = deal(s, 100);
    r = act(s, r, "split");
    eq(r.phase, "done", "split aces end the player's turn");
    eq(codes(r.hands[0].cards), ["AS", "KD"], "one card");
    eq(codes(r.hands[1].cards), ["AD", "9C"], "one card");
    eq(r.results, [
      { outcome: "win", payout: 200 },
      { outcome: "win", payout: 200 },
    ], "A+K after split pays 1:1, A+9 = 20 beats 17");
    eq(returned(r), 400, "400 back on 200 staked");
  }),

  group("ten-value cards split by value; no split of unequal values", () => {
    let r = deal(stacked("KS", "6H", "QD", "TC", "5D"), 10);
    ok(legal(r).split, "K+Q splits");
    r = deal(stacked("9S", "6H", "TD", "TC", "5D"), 10);
    ok(!legal(r).split, "9+T doesn't");
  }),

  group("shuffle: a permutation, deterministic, lazy == eager", async () => {
    const ss = "a".repeat(64);
    const make = () => new FairShoe((b) => createHmac("sha256", ss).update(blockMessage("seed-1234", 7, b)).digest());
    const a = make();
    const all = Array.from({ length: SHOE_SIZE }, (_, i) => a.at(i));
    eq(new Set(all).size, SHOE_SIZE, "every card exactly once");
    const b = make();
    eq(b.at(5), all[5], "lazy position 5 matches the full shuffle");
    eq(Array.from({ length: 20 }, (_, i) => b.at(i)), all.slice(0, 20), "first 20 match");
    const web = await withShoe(ss, "seed-1234", 7, (shoe) => Array.from({ length: 40 }, (_, i) => shoe.at(i)));
    eq(web, all.slice(0, 40), "WebCrypto path == node path");
    const other = new FairShoe((b2) => createHmac("sha256", ss).update(blockMessage("seed-1234", 8, b2)).digest());
    ok(other.at(0) !== all[0] || other.at(1) !== all[1], "a different nonce shuffles differently");
    // golden vector: pins the published algorithm (changing it is a fairness-version bump)
    eq(all.slice(0, 8).map(cardCode).join(" "), GOLDEN, "golden first 8 cards for (a*64, seed-1234, 7)");
  }),

  group("shuffle is uniform enough: first card over 156k shoes (fixed seeds, reproducible)", () => {
    const counts = new Array(52).fill(0);
    const N = 156_000;
    for (let i = 0; i < N; i++) {
      const ss = createHmac("sha256", "uniformity").update(String(i)).digest("hex");
      const shoe = new FairShoe((b) => createHmac("sha256", ss).update(blockMessage("x-seed-00", i, b)).digest());
      counts[shoe.at(0) % 52]++;
    }
    const exp = N / 52;
    const chi = counts.reduce((s, n) => s + (n - exp) ** 2 / exp, 0);
    ok(chi < 90, `chi-square of the first card over 52 faces is ${chi.toFixed(1)} (df 51, p=0.001 cut ≈ 87)`);
  }),

  group("verify: a real hand round-trips; a tampered one fails", async () => {
    const ss = randomBytes(32).toString("hex");
    const hash = await sha256Hex(ss);
    const cs = "client-seed-1";
    let r: Round = await withShoe(ss, cs, 3, (shoe) => {
      let x = deal(shoe, 100);
      while (x.phase === "player") x = act(shoe, x, legal(x).double ? "double" : "stand");
      return x;
    });
    const input = {
      serverSeed: ss,
      serverSeedHash: hash,
      clientSeed: cs,
      nonce: 3,
      bet: 100,
      actions: r.actions,
      hands: r.hands.map((h) => codes(h.cards)),
      dealer: codes(r.dealer),
      totalReturn: returned(r),
    };
    const v = await verifyHand(input);
    ok(v.hashOk && v.outcomeOk, "honest hand verifies");
    const bad = await verifyHand({ ...input, totalReturn: input.totalReturn + 10 });
    ok(!bad.outcomeOk, "a changed payout fails");
    const bad2 = await verifyHand({ ...input, serverSeed: "b".repeat(64) });
    ok(!bad2.hashOk, "a different seed fails the hash");
    r = r as Round;
  }),

  group("redact: the hole card and the shoe never leave the server mid-hand", () => {
    const s = stacked("TS", "7H", "5D", "QC", "4S", "9H");
    const r = deal(s, 10);
    const v = redact(r);
    eq(v.dealer.cards, ["7H", null], "hole card hidden");
    eq(v.dealer.total, 7, "only the up card counts");
    ok(!JSON.stringify(v).includes("QC"), "hole card code is nowhere in the view");
    ok(!("cursor" in v) && !JSON.stringify(v).includes("cursor"), "no shoe position");
    const done = act(s, r, "stand");
    eq(redact(done).dealer.cards, ["7H", "QC"], "revealed once the hand is over");
  }),
];

// cross-checked with an independent Python implementation of the documented algorithm
const GOLDEN = "TH TS 5C JS 3D 5S JC QD";

for (const g of groups) {
  const before = failed;
  await g.fn();
  console.log(`${failed === before ? "ok  " : "FAIL"} ${g.name}`);
}
console.log(`\n${passed} checks passed, ${failed} failed`);
if (failed) process.exitCode = 1;
