import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { raceScriptV3 } from "../engine";
import { LAP_CARD_MS, WINNER_MS, lapCardAt, lapStarts, presence } from "../ui/three/molandak/broadcast";
import { LAP, LAPS, distancesAt, planOf } from "../ui/three/molandak/layout";

const script = (i: number) => raceScriptV3(new Uint8Array(createHash("sha256").update(`broadcast:${i}`).digest()), i % 6, 6);
const leadAt = (s: ReturnType<typeof script>, ms: number) => {
  const d: number[] = [];
  distancesAt(s, ms, d);
  return Math.max(...d.slice(0, 6));
};

describe("the Derby's lap cards", () => {
  it("come up as the gates open and as the leader crosses the line, once each, well before the finish", () => {
    for (let i = 0; i < 20; i++) {
      const s = script(i);
      const at = lapStarts(s);
      assert.equal(at.length, LAPS);
      assert.equal(at[0], planOf(s).runStart);
      for (let k = 1; k < LAPS; k++) {
        assert.ok(at[k] > at[k - 1] + LAP_CARD_MS, `lap ${k + 1} overlaps the card before`);
        assert.ok(leadAt(s, at[k] + 2) >= k * LAP && leadAt(s, at[k] - 2) < k * LAP);
      }
      assert.ok(at[LAPS - 1] + LAP_CARD_MS < planOf(s).cross[s.order[0]]);
    }
  });

  it("are read from the clock alone, so a late joiner sees the card that is up, or none", () => {
    const s = script(1);
    const at = lapStarts(s);
    assert.equal(lapCardAt(s, at[0] - 1), null);
    for (let k = 0; k < LAPS; k++) {
      const card = lapCardAt(s, at[k] + 900)!;
      assert.ok(card.lap === k + 1 && Math.abs(card.age - 900) < 1e-6);
      assert.equal(lapCardAt(s, at[k] + LAP_CARD_MS), null);
    }
  });

  it("fade in and out inside their life", () => {
    for (const life of [LAP_CARD_MS, WINNER_MS]) {
      assert.equal(presence(-1, life), 0);
      assert.equal(presence(life, life), 0);
      assert.equal(presence(life / 2, life), 1);
      assert.ok(presence(100, life) > 0 && presence(100, life) < 1);
    }
  });
});
