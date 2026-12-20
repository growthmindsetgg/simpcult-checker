import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { BET_STEPS, EXACT_PAYOUT_AT } from "../config";
import { lineupFor, payoutFor, settle, winOf, type Lineup } from "../engine";
import { sha256Hex, verifyRound, winnerFor } from "../fair";
import { derbyV4Slot, isDerbyV4, liveClientSeed, liveLineup, slotInfo, type LiveGame } from "../live/schedule";

/**
 * Payouts in whole numbers (config.EXACT_PAYOUT_AT) and the documented verifier on live rounds.
 * A round decided before the cutover keeps the float floor it was paid with (so it still
 * re-verifies); from the cutover a win pays exactly floor(stake × multiplier).
 */

const BEFORE = EXACT_PAYOUT_AT - 1;
const AFTER = EXACT_PAYOUT_AT;
const h = (s: string) => createHash("sha256").update(s).digest("hex");

describe("exact payouts", () => {
  it("pays floor(stake × multiplier) exactly from the cutover; a round before it keeps the float floor it was paid", () => {
    // the audit's cases: the float expression comes out a point short
    assert.equal(winOf(100, 1.15, BEFORE), 114);
    assert.equal(winOf(100, 1.15, AFTER), 115);
    assert.equal(winOf(100, 2.01, BEFORE), 200);
    assert.equal(winOf(100, 2.01, AFTER), 201);
    // and where they always agreed
    assert.equal(winOf(250, 2.4, BEFORE), 600);
    assert.equal(winOf(250, 2.4, AFTER), 600);
    assert.equal(winOf(25, 1.05, AFTER), 26, "26.25 floors to 26");
  });

  it("is floor(stake × hundredths / 100) for every multiplier and stake, never above stake × multiplier, at most 1 over the old floor", () => {
    let pairs = 0;
    let differ = 0;
    for (let cents = 105; cents <= 20_000; cents++) {
      const m = cents / 100; // what multiplierFor returns: a whole number of hundredths
      for (const stake of BET_STEPS) {
        const exact = winOf(stake, m, AFTER);
        assert.equal(exact, Number((BigInt(stake) * BigInt(cents)) / 100n), `${stake} × ${m}`);
        assert.ok(exact * 100 <= stake * cents, "never more than stake × multiplier: the RTP bound holds");
        const old = winOf(stake, m, BEFORE);
        assert.ok(old === exact || old === exact - 1, `${stake} × ${m}: old ${old}, exact ${exact}`);
        pairs++;
        if (old !== exact) differ++;
      }
    }
    // the audit measured ~1.8% of stake × multiplier pairs short by one under the float floor
    assert.ok(differ > 0 && differ / pairs < 0.05, `${differ} of ${pairs} pairs were a point short`);
  });

  it("settle prices by the round's time (omitted: now); a loss pays 0 either way", () => {
    const L: Lineup = { game: "chog-fight", total: 100, entrants: [
      { id: "a", name: "A", colors: { body: "#000", accent: "#fff" }, weight: 50, multiplier: 1.15 },
      { id: "b", name: "B", colors: { body: "#000", accent: "#fff" }, weight: 50, multiplier: 2.01 },
    ] };
    assert.equal(settle(L, 0, 100, 0, BEFORE).win, 114);
    assert.equal(settle(L, 0, 100, 0, AFTER).win, 115);
    assert.equal(settle(L, 1, 100, 0, AFTER).win, 0);
    assert.equal(settle(L, 0, 100, 0).win, winOf(100, 1.15, Date.now()));
  });

  it("payoutFor adds each stake's own floor, the way settlement pays a topped-up pick", () => {
    assert.equal(payoutFor([250, 250], 2.41, AFTER), 602 + 602);
    assert.equal(Math.floor(500 * 2.41), 1205, "one floor on the total would promise a point more than is paid");
    assert.equal(payoutFor([100, 250], 2.41, AFTER), 241 + 602);
    assert.equal(payoutFor([100], 1.15, BEFORE), 114);
    assert.equal(payoutFor([], 3, AFTER), 0);
  });

  it("verifyRound checks a solo round by the rule of its own time (`at`, as its record carries)", async () => {
    const seed = h("solo-seed");
    const hash = await sha256Hex(seed);
    const L = lineupFor("chog-fight", hash);
    const winner = await winnerFor("chog-fight", L, seed, "my-client-seed", 9);
    for (const stake of BET_STEPS) {
      const claim = { game: "chog-fight" as const, serverSeed: seed, serverSeedHash: hash, clientSeed: "my-client-seed", nonce: 9, pick: winner, stake, winner };
      const old = settle(L, winner, stake, winner, BEFORE).win;
      const exact = settle(L, winner, stake, winner, AFTER).win;
      assert.ok((await verifyRound({ ...claim, win: old, at: BEFORE })).outcomeOk, "paid before the cutover: verifies");
      assert.ok((await verifyRound({ ...claim, win: exact, at: AFTER })).outcomeOk, "paid after: verifies");
      if (old !== exact) assert.ok(!(await verifyRound({ ...claim, win: old, at: AFTER })).outcomeOk, "a short payment after the cutover is caught");
    }
  });

  it("a solo round whose client seed looks like a live round's is still priced by its own `at`", async () => {
    let checked = 0;
    for (let nonce = 1; nonce < 400 && checked < 3; nonce++) {
      const seed = h(`solo-seed-2:${nonce}`);
      const hash = await sha256Hex(seed);
      const L = lineupFor("chog-fight", hash);
      const clientSeed = liveClientSeed("chog-fight", nonce); // "live-chog-fight-<nonce>": a valid solo seed too
      const winner = await winnerFor("chog-fight", L, seed, clientSeed, nonce);
      const m = L.entrants[winner].multiplier;
      const stake = BET_STEPS.find((s) => winOf(s, m, BEFORE) !== winOf(s, m, AFTER));
      if (stake === undefined) continue;
      // played after the cutover (exact), though live round `nonce` locked long before it
      assert.ok(slotInfo("chog-fight", nonce).lockAt < EXACT_PAYOUT_AT);
      const v = await verifyRound({ game: "chog-fight", serverSeed: seed, serverSeedHash: hash, clientSeed, nonce, pick: winner, stake, winner, win: winOf(stake, m, AFTER), at: AFTER }, L);
      assert.ok(v.outcomeOk, `nonce ${nonce}`);
      checked++;
    }
    assert.ok(checked > 0);
  });
});

describe("fair.verifyRound on live rounds", () => {
  // a real production round (Molandak Derby v4, round 666, locked 06:31:54 UTC on 2026-12-20), as
  // GET /api/games/arena/live showed it after the lock: before the fix the documented verifier
  // re-derived it with the old lineup and answered outcomeOk = false
  const PROD_666 = {
    game: "molandak-race" as const,
    slot: 666,
    serverSeed: "c0b75771143c01978d79ddeeddb6c429fe2226db0f2751a42a505227fdb9683c",
    serverSeedHash: "f14325c18117574a9979a166cbb19dc9193bbc412d915aa141e7d4c6ea9dbc69",
    winner: 3,
    lineup: [["dak-ember", 1856, 5.19], ["dak-brindle", 1117, 8.63], ["dak-marlow", 1694, 5.69], ["dak-comet", 5332, 1.8]],
    total: 9999,
  };

  it("re-checks production's v4 Derby round 666 from its revealed seed, with no lineup given", async () => {
    const p = PROD_666;
    assert.ok(isDerbyV4(p.game, p.slot));
    for (const [pick, stake] of [[3, 100], [3, 2500], [0, 50], [1, 10]]) {
      const L = liveLineup(p.game, p.slot, p.serverSeedHash);
      const win = settle(L, pick, stake, p.winner, slotInfo(p.game, p.slot).lockAt).win;
      const v = await verifyRound({ game: p.game, serverSeed: p.serverSeed, serverSeedHash: p.serverSeedHash, clientSeed: liveClientSeed(p.game, p.slot), nonce: p.slot, pick, stake, winner: p.winner, win });
      assert.ok(v.hashOk && v.outcomeOk, `pick ${pick} stake ${stake}`);
      assert.deepEqual(v.lineup.entrants.map((e) => [e.id, e.weight, e.multiplier]), p.lineup, "the lineup production showed");
      assert.equal(v.lineup.total, p.total);
    }
    // a backer of the winner (×1.8) got 180 for 100
    const v = await verifyRound({ game: p.game, serverSeed: p.serverSeed, serverSeedHash: p.serverSeedHash, clientSeed: liveClientSeed(p.game, p.slot), nonce: p.slot, pick: 3, stake: 100, winner: 3, win: 180 });
    assert.ok(v.outcomeOk);
  });

  it("derives each live game's own lineup (v4 Derby rounds from the v4 stable; fights and older Derby rounds as before)", async () => {
    const cases: [LiveGame, number][] = [
      ["molandak-race", derbyV4Slot],
      ["molandak-race", derbyV4Slot + 37],
      ["molandak-race", derbyV4Slot - 1],
      ["chog-fight", derbyV4Slot + 5],
      ["moncock-fight", derbyV4Slot + 5],
    ];
    for (const [game, slot] of cases) {
      const seed = h(`live-test:${game}:${slot}`);
      const hash = await sha256Hex(seed);
      const L = liveLineup(game, slot, hash);
      const clientSeed = liveClientSeed(game, slot);
      const winner = await winnerFor(game, L, seed, clientSeed, slot);
      const win = settle(L, winner, 100, winner, slotInfo(game, slot).lockAt).win;
      const claim = { game, serverSeed: seed, serverSeedHash: hash, clientSeed, nonce: slot, pick: winner, stake: 100, winner, win };
      const byDetect = await verifyRound(claim);
      const bySlot = await verifyRound({ ...claim, slot });
      for (const v of [byDetect, bySlot]) {
        assert.ok(v.hashOk && v.outcomeOk, `${game} round ${slot}`);
        assert.deepEqual(v.lineup, L);
      }
      if (isDerbyV4(game, slot)) assert.notDeepEqual(lineupFor(game, hash), L, "the old default lineup is not a v4 round's");
      assert.ok(!(await verifyRound({ ...claim, winner: (winner + 1) % L.entrants.length })).outcomeOk);
    }
  });

  it("prices a live round by its lock time: a round locking from the cutover verifies only at the exact payout", async () => {
    const game: LiveGame = "molandak-race";
    let found = 0;
    for (let slot = derbyV4Slot; found < 3 && slot < derbyV4Slot + 400; slot++) {
      const lockAt = slotInfo(game, slot).lockAt;
      const seed = h(`exact:${slot}`);
      const hash = await sha256Hex(seed);
      const L = liveLineup(game, slot, hash);
      const clientSeed = liveClientSeed(game, slot);
      const winner = await winnerFor(game, L, seed, clientSeed, slot);
      const m = L.entrants[winner].multiplier;
      const stake = BET_STEPS.find((s) => winOf(s, m, BEFORE) !== winOf(s, m, AFTER));
      if (stake === undefined) continue;
      const claim = { game, serverSeed: seed, serverSeedHash: hash, clientSeed, nonce: slot, pick: winner, stake, winner };
      // what settlement paid: the rule in force at the round's lock
      const paid = winOf(stake, m, lockAt);
      assert.ok((await verifyRound({ ...claim, win: paid })).outcomeOk, `round ${slot} as paid`);
      const other = paid === winOf(stake, m, AFTER) ? winOf(stake, m, BEFORE) : winOf(stake, m, AFTER);
      assert.ok(!(await verifyRound({ ...claim, win: other })).outcomeOk, `round ${slot}: the other rule's figure is refused`);
      if (lockAt >= EXACT_PAYOUT_AT) found++;
    }
    assert.ok(found >= 3, "found rounds after the cutover where the two rules differ");
  });
});
