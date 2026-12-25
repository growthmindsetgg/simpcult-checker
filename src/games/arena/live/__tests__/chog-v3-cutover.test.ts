import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { scriptFor, scriptVersionOf, winnerFor } from "../../fair";
import { showDuration } from "../../ui/timeline";
import { LIVE, chogV3AtFrom, chogV3Slot, chogV3SlotFor, isChogV3, liveClientSeed, liveLineup, liveScriptVersion, showMaxOf, slotInfo, type LiveGame } from "../schedule";

/**
 * Chog Fight v3 (script version 5) starts at LIVE.chogV3.at and only there: every Chog round
 * before it re-derives the v2 fight it was shown with (pinned from the code before v3, through the
 * live selector), Moncock never changes, and the dev override can't move it outside `next dev`.
 * (The pins run with the real cutover passed in, so a shell variable can't flip them.)
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const seedOf = (g: string, s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex");
const REAL = chogV3SlotFor(LIVE.chogV3.at);

async function roundOf(game: LiveGame, slot: number, version: number = liveScriptVersion(game, slot, REAL, Infinity)) {
  const seed = seedOf(game, slot);
  const hash = createHash("sha256").update(seed).digest("hex");
  const lineup = liveLineup(game, slot, hash);
  const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, slot), slot);
  const script = await scriptFor(game, lineup, winner, seed, liveClientSeed(game, slot), slot, version);
  return { info: slotInfo(game, slot), lineup, winner, script };
}
async function digest(game: LiveGame, from: number, to: number, version?: number) {
  const h = createHash("sha256");
  for (let slot = from; slot < to; slot++) {
    const { info, lineup, winner, script } = await roundOf(game, slot, version);
    h.update(JSON.stringify([slot, info, lineup, winner, script, Math.ceil(showDuration(script))]));
  }
  return h.digest("hex");
}

describe("Chog Fight v3 cutover", () => {
  it("starts with the first Chog round locking at or after LIVE.chogV3.at", () => {
    // (LIVE.chogV3.at is set at deploy time, so no fixed slot here: only that it's after every round
    // that had already aired as v2 when v0.5.0 shipped: slot 716 locked at 11:40 UTC on 2026-12-20)
    assert.ok(REAL > 716, `the cutover slot ${REAL} is at or before rounds that aired as v2`);
    assert.ok(slotInfo("chog-fight", REAL).lockAt >= LIVE.chogV3.at);
    assert.ok(slotInfo("chog-fight", REAL - 1).lockAt < LIVE.chogV3.at);
    if (process.env.NODE_ENV !== "development") assert.equal(chogV3Slot, REAL, "outside next dev the module uses the real cutover");
  });

  it("gives version 5 to Chog rounds from the cutover only", () => {
    for (const slot of [0, 700, REAL - 1]) assert.equal(liveScriptVersion("chog-fight", slot, REAL), 3);
    // Infinity: no v6 or v7 cutover, so this checks the v3 switch alone (v6 and v7 are pinned in their own cutover tests)
    for (const slot of [REAL, REAL + 1, REAL + 5000]) assert.equal(liveScriptVersion("chog-fight", slot, REAL, Infinity, Infinity, Infinity, Infinity), 5);
    for (const slot of [0, REAL - 1, REAL, REAL + 5000]) {
      assert.equal(liveScriptVersion("moncock-fight", slot, REAL, Infinity, Infinity, Infinity, Infinity), 3, "Moncock keeps v2 (until the longer rests: rests.test.ts)");
      assert.equal(isChogV3("moncock-fight", slot, REAL), false);
    }
    // the Derby's own versions don't move
    assert.equal(liveScriptVersion("molandak-race", REAL, REAL), liveScriptVersion("molandak-race", REAL, Infinity));
    assert.equal(liveScriptVersion("molandak-race", 100, REAL), liveScriptVersion("molandak-race", 100, Infinity));
  });

  it("the v2 fight generator is byte-identical to the code before v3: chog rounds 700–749 (times, lineup, odds, winner, script, show length)", async () => {
    // pinned when every one of these slots was v2 (version 3); the next test checks that every slot
    // before the cutover still derives exactly this
    assert.equal(await digest("chog-fight", 700, 750, 3), "87032e246226034bb2b74a903dfa33aa34df7fcf4271985be618b447cd7c146d");
  });

  it("version 5 is frozen: chog rounds 900–959 as v3 fights (every field, the show length; 25 KOs, 19 pins, 16 decisions)", async () => {
    assert.equal(await digest("chog-fight", 900, 960, 5), "2e00ded2f9e1ca8e412815d3982627b9144956fd2d44cbef75ccb3ac7141e346");
  });

  it("every Chog round up to the cutover is the v2 fight it always was", async () => {
    assert.equal(await digest("chog-fight", 700, REAL), await digest("chog-fight", 700, REAL, 3));
    for (let slot = REAL - 6; slot < REAL; slot++) assert.equal((await roundOf("chog-fight", slot)).script.v, 2);
  });

  it("from the cutover Chog rounds are v3 fights: same winner, the show inside the round's window", async () => {
    for (let slot = REAL; slot < REAL + 60; slot++) {
      const v3 = await roundOf("chog-fight", slot);
      const v2 = await roundOf("chog-fight", slot, 3);
      assert.equal(v3.script.v, 5);
      assert.equal(scriptVersionOf(v3.script), 5);
      assert.equal(v3.winner, v2.winner, "the script never feeds back into the winner");
      assert.ok(showDuration(v3.script) <= showMaxOf("chog-fight", slot), `round ${slot} show ${showDuration(v3.script)} ms`);
    }
  });

  it("version 5 is Chog's alone: Moncock and solo rounds stay v2", async () => {
    const m = await roundOf("moncock-fight", REAL + 3, 5);
    assert.equal(m.script.v, 2);
    assert.equal((await roundOf("chog-fight", REAL + 3)).script.v, 5);
    const seed = seedOf("chog-fight", 1);
    const lineup = liveLineup("chog-fight", 1, createHash("sha256").update(seed).digest("hex"));
    assert.equal((await scriptFor("chog-fight", lineup, 0, seed, "solo-client", 1)).v, 2, "the default (solo) version is the v2 fight");
  });
});

describe("the dev-only cutover override", () => {
  const at = LIVE.chogV3.at;
  it("is ignored outside next dev, whatever it says", () => {
    for (const NODE_ENV of ["production", "test", undefined, "", "Production"])
      assert.equal(chogV3AtFrom({ NODE_ENV, NEXT_PUBLIC_CHOG_V3_AT: "0" }), at, `NODE_ENV ${NODE_ENV}`);
  });
  it("moves the cutover on next dev (ms or an ISO date), and falls back on nonsense", () => {
    const dev = (v?: string) => chogV3AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_CHOG_V3_AT: v });
    assert.equal(dev("1766000000000"), 1766000000000);
    assert.equal(dev(" 2026-12-19T09:00:00Z "), Date.UTC(2026, 11, 19, 9, 0, 0));
    assert.equal(dev(undefined), at);
    assert.equal(dev(""), at);
    assert.equal(dev("soon"), at);
    assert.equal(chogV3SlotFor(dev("2026-12-19T09:00:00Z")), Math.ceil((Date.UTC(2026, 11, 19, 9) - LIVE.epoch) / LIVE.cycleMs));
  });
});
