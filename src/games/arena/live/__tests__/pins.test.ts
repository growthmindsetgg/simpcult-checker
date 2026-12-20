import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { scriptFor, winnerFor } from "../../fair";
import { showDuration } from "../../ui/timeline";
import { LIVE, derbyV4Slot, liveClientSeed, liveLineup, liveScriptVersion, slotInfo, type LiveGame } from "../schedule";

/**
 * Rounds already played must never change: every fight from round 0 to 699 and every Derby round
 * from 0 to 599 (all before Derby v4) re-derive byte for byte what the code before v4 derived:
 * the round's times, lineup and odds, winner, script and show length. Pinned from the commit before
 * the v4 work (3cecba5), with a fixed test secret, through the same selectors the live core uses.
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const seedOf = (g: string, s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex");

async function digest(game: LiveGame, from: number, to: number) {
  const h = createHash("sha256");
  for (let slot = from; slot < to; slot++) {
    const seed = seedOf(game, slot);
    const hash = createHash("sha256").update(seed).digest("hex");
    const info = slotInfo(game, slot);
    const lineup = liveLineup(game, slot, hash);
    const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, slot), slot);
    const script = await scriptFor(game, lineup, winner, seed, liveClientSeed(game, slot), slot, liveScriptVersion(game, slot));
    h.update(JSON.stringify([slot, info, lineup, winner, script, Math.ceil(showDuration(script))]));
  }
  return h.digest("hex");
}

describe("live rounds already played never change", () => {
  it("the pinned Derby rounds are all before the v4 cutover", () => {
    assert.ok(599 < derbyV4Slot - 1, "round 599 and the one after it are v3 (the last v3 round's close moves to the first v4 open)");
  });
  const PINS: [LiveGame, number, string][] = [
    ["chog-fight", 700, "ba2f301ce8a48735d882e1e5d77bbd07d2a578f1d1cf59d804f4f4592baeaa0f"],
    ["moncock-fight", 700, "5b80156d20d926a946f66e4b202eeb6cd70b48c59d1809ac11cf4df8e39663cc"],
    ["molandak-race", 600, "79f16216a9fe58175a1e845c3547bd093b4d1b938e8908e10b306480ab2e4bef"],
  ];
  for (const [game, to, pin] of PINS)
    it(`${game}: rounds 0–${to - 1} are byte-identical (times, lineup, odds, winner, script, show length)`, async () => {
      assert.equal(await digest(game, 0, to), pin);
    });
});
