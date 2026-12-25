import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { specialtiesOf } from "../../engine";
import { scriptFor, scriptVersionOf, winnerFor } from "../../fair";
import { fightPlan, showDuration } from "../../ui/timeline";
import { LIVE, chogV3SlotFor, chogV6AtFrom, chogV6Slot, chogV6SlotFor, isChogV6, liveClientSeed, liveLineup, liveScriptVersion, showMaxOf, slotInfo, type LiveGame } from "../schedule";

/**
 * Chog Fight v6 (script version 6) starts at LIVE.chogV6.at and only there: every Chog round
 * before it re-derives the v3 (version 5) or v2 fight it was shown with, Moncock never changes, the
 * Derby's versions don't move, and the dev override can't move it outside `next dev`. The tests run
 * with the real cutovers passed in, so a shell variable can't flip them, and nothing here pins the
 * cutover slot itself (LIVE.chogV6.at is set at deploy).
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const seedOf = (g: string, s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex");
const V3 = chogV3SlotFor(LIVE.chogV3.at);
const V6 = chogV6SlotFor(LIVE.chogV6.at);
/** the rule as v6 shipped it, before the v7 cutover (chog-v7.test.ts has that one) */
const NO_V7 = Infinity;

async function roundOf(game: LiveGame, slot: number, version: number = liveScriptVersion(game, slot, V3, V6, NO_V7)) {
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

describe("Chog Fight v6 cutover", () => {
  it("starts with the first Chog round locking at or after LIVE.chogV6.at, after the v3 cutover and after every round that aired before v0.6", () => {
    // slot 775 locked at 16:35 UTC on 2026-12-20, while v0.6 was being built: a round that aired as v3
    assert.ok(V6 > 775, `the v6 cutover slot ${V6} is at or before rounds that aired as v3`);
    assert.ok(V6 > V3, "v6 comes after v3");
    assert.ok(slotInfo("chog-fight", V6).lockAt >= LIVE.chogV6.at);
    assert.ok(slotInfo("chog-fight", V6 - 1).lockAt < LIVE.chogV6.at);
    if (process.env.NODE_ENV !== "development") assert.equal(chogV6Slot, V6, "outside next dev the module uses the real cutover");
  });

  it("gives version 6 to Chog rounds from the cutover only; v5 and v2 before it; Moncock and the Derby never move", () => {
    for (const slot of [0, 700, V3 - 1]) assert.equal(liveScriptVersion("chog-fight", slot, V3, V6, NO_V7), 3);
    for (const slot of [V3, V3 + 1, V6 - 1]) assert.equal(liveScriptVersion("chog-fight", slot, V3, V6, NO_V7), 5);
    for (const slot of [V6, V6 + 1, V6 + 5000]) assert.equal(liveScriptVersion("chog-fight", slot, V3, V6, NO_V7, Infinity, Infinity), 6);
    // before v6 (no v6 cutover) the rule is v5's, unchanged
    for (const slot of [V3, V6, V6 + 5000]) assert.equal(liveScriptVersion("chog-fight", slot, V3, Infinity, NO_V7, Infinity, Infinity), 5);
    for (const slot of [0, V3, V6 - 1, V6, V6 + 5000]) {
      assert.equal(liveScriptVersion("moncock-fight", slot, V3, V6, NO_V7, Infinity, Infinity), 3, "Moncock keeps v2 (until the longer rests: rests.test.ts)");
      assert.equal(isChogV6("moncock-fight", slot, V6), false);
      assert.equal(liveScriptVersion("molandak-race", slot, V3, V6), liveScriptVersion("molandak-race", slot, Infinity, Infinity), "the Derby's versions don't move");
    }
  });

  it("the dev override moves it only on next dev (ms or an ISO date), never in a build, a test or a bare script", () => {
    const at = LIVE.chogV6.at;
    const dev = Date.UTC(2026, 11, 20, 0, 0, 0);
    assert.equal(chogV6AtFrom({ NODE_ENV: "production", NEXT_PUBLIC_CHOG_V6_AT: String(dev) }), at);
    assert.equal(chogV6AtFrom({ NODE_ENV: "test", NEXT_PUBLIC_CHOG_V6_AT: "2026-12-20T00:00:00Z" }), at);
    assert.equal(chogV6AtFrom({ NEXT_PUBLIC_CHOG_V6_AT: String(dev) }), at);
    assert.equal(chogV6AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_CHOG_V6_AT: String(dev) }), dev);
    assert.equal(chogV6AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_CHOG_V6_AT: " 2026-12-20T00:00:00Z " }), dev);
    assert.equal(chogV6AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_CHOG_V6_AT: "not a date" }), at);
    assert.equal(chogV6AtFrom({ NODE_ENV: "development" }), at);
    // on a dev server v6 may come before v3: it wins from its own slot on
    const devSlot = chogV6SlotFor(dev);
    assert.ok(devSlot < V3);
    assert.equal(liveScriptVersion("chog-fight", devSlot, V3, devSlot), 6);
    assert.equal(liveScriptVersion("chog-fight", devSlot - 1, V3, devSlot), 3);
  });

  it("version 6 is frozen through the live path: chog rounds 900–939 as v6 fights (every field, the show length)", async () => {
    assert.equal(await digest("chog-fight", 900, 940, 6), "d630d4291ec780d39d79ac5e2cb1a3f0b359e0a257e8ad83f16470c7ae3699a2");
  });

  it("every Chog round from the v3 cutover up to the v6 one is the v5 fight it always was", async () => {
    const to = Math.min(V6, V3 + 40);
    assert.equal(await digest("chog-fight", V3, to), await digest("chog-fight", V3, to, 5));
    for (let slot = Math.max(V3, V6 - 6); slot < V6; slot++) assert.equal((await roundOf("chog-fight", slot)).script.v, 5);
  });

  it("from the cutover Chog rounds are v6 fights: the lineup's specialties, the same winner, the show inside the round's window", async () => {
    for (let slot = V6; slot < V6 + 60; slot++) {
      const v6 = await roundOf("chog-fight", slot);
      const v5 = await roundOf("chog-fight", slot, 5);
      assert.equal(v6.script.v, 6);
      assert.equal(scriptVersionOf(v6.script), 6);
      assert.equal(v6.winner, v5.winner, "the script never feeds back into the winner");
      assert.ok(v6.script.kind === "fight" && "spec" in v6.script);
      assert.deepEqual(fightPlan(v6.script as Parameters<typeof fightPlan>[0]).spec, specialtiesOf(v6.lineup));
      assert.ok(showDuration(v6.script) <= showMaxOf("chog-fight", slot), `round ${slot} show ${showDuration(v6.script)} ms`);
      assert.ok(showDuration(v6.script) <= 109_200);
    }
  });

  it("Moncock's version 6 is its v2 fight, byte for byte", async () => {
    for (let slot = 900; slot < 910; slot++) assert.deepEqual((await roundOf("moncock-fight", slot, 6)).script, (await roundOf("moncock-fight", slot, 3)).script);
  });
});
