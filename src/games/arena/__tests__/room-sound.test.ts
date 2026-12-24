/**
 * The crowd bed's beat (ui/sound.ts `roomBeat`): while bets are open the room is a steady murmur,
 * with no lone claps or voices over it (they sound like a crackling speaker), and it wakes up
 * smoothly into the restless crowd of a show.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALM, roomBeat } from "../ui/sound";

/** the level useLiveArena keeps the room at while bets are open */
const WAITING = 0.22;

describe("the crowd between shows", () => {
  it("is a steady murmur while bets are open", () => {
    const r = roomBeat(WAITING);
    assert.equal(r.calm, true);
    assert.ok(r.every * 0.24 >= 1.4, "the layers move no more often than every 1.4 s");
    assert.ok(r.tc >= 1, "and glide, never step");
    assert.ok(r.low + r.range <= 1.15 && r.low >= 0.85, "within about a decibel");
  });
  it("is as lively as ever in a show", () => {
    const r = roomBeat(1);
    assert.equal(r.calm, false);
    assert.equal(r.every, 1);
    assert.ok(Math.abs(r.low - 0.55) < 1e-9 && Math.abs(r.range - 0.6) < 1e-9 && Math.abs(r.tc - 0.35) < 1e-9);
  });
  it("wakes up without a jump", () => {
    for (let e = CALM; e < 1; e += 0.01) {
      const a = roomBeat(e);
      const b = roomBeat(e + 0.01);
      assert.ok(Math.abs(a.low - b.low) < 0.03 && Math.abs(a.range - b.range) < 0.03 && Math.abs(a.tc - b.tc) < 0.06);
    }
  });
});
