/**
 * Chog Fight's ring-walk call (commentary/walkout.ts): on the entrance's clock, done by the bell,
 * no overlaps, the right corner named as each fighter walks, the billing true to the lineup, and
 * nothing about who wins (the outcome isn't known while bets are open).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineupFor } from "../engine";
import { walkoutCalls, WALKOUT_LINES } from "../commentary/walkout";
import { speakMs } from "../commentary/core";
import { ENTRANCE, WALK } from "../ui/three/chog/entrance";

const hashes = Array.from({ length: 120 }, (_, i) => (i * 2654435761 >>> 0).toString(16).padStart(8, "0").repeat(8));
const BANNED = /\b(bot|bots|ai|cpu|computer|robot)\b/i;
const WINS = /\b(wins|won|winner|victory|knock(s|ed)? out|ko)\b/i;

describe("Chog Fight walk-out call", () => {
  it("is on the entrance clock, in order, without overlaps, and done by the bell", () => {
    for (const h of hashes) {
      const L = lineupFor("chog-fight", h);
      const calls = walkoutCalls(L);
      assert.ok(calls.length >= 4, `${calls.length} lines`);
      for (let i = 0; i < calls.length; i++) {
        const c = calls[i];
        assert.ok(c.at >= 0, "starts after the lights go down");
        assert.ok(c.at + speakMs(c.text) <= ENTRANCE.windowMs, `"${c.text}" runs past the bell`);
        if (i) assert.ok(c.at >= calls[i - 1].at + calls[i - 1].hold, "no line talks over the one before");
      }
    }
  });

  it("names the red corner as red walks and the blue corner as blue walks", () => {
    for (const h of hashes.slice(0, 40)) {
      const L = lineupFor("chog-fight", h);
      const calls = walkoutCalls(L);
      const red = calls.find((c) => c.lane === 0);
      const blue = calls.find((c) => c.lane === 1);
      assert.ok(red && red.text.includes(L.entrants[0].name));
      assert.ok(blue && blue.text.includes(L.entrants[1].name));
      assert.ok(red.at >= ENTRANCE.walkAt[0] && red.at < ENTRANCE.walkAt[1], "red's line during red's walk");
      assert.ok(blue.at >= ENTRANCE.walkAt[1] && blue.at < ENTRANCE.walkAt[1] + ENTRANCE.walkMs, "blue's line during blue's walk");
    }
  });

  it("bills the favourite and the underdog as the lineup does", () => {
    let checked = 0;
    for (const h of hashes) {
      const L = lineupFor("chog-fight", h);
      const [a, b] = L.entrants;
      const total = a.weight + b.weight;
      if (Math.abs(a.weight / total - b.weight / total) <= 0.04) continue;
      const fav = a.weight > b.weight ? a.name : b.name;
      const dog = a.weight > b.weight ? b.name : a.name;
      for (const c of walkoutCalls(L)) {
        if (/favourite|money is on|money's on|favoured/i.test(c.text)) assert.ok(c.text.includes(fav), `"${c.text}" bills ${fav}`);
        if (/underdog|outsider/i.test(c.text) && !/favourite|favoured|money/i.test(c.text)) assert.ok(c.text.includes(dog), `"${c.text}" bills ${dog}`);
      }
      checked++;
    }
    assert.ok(checked > 40);
  });

  it("says a line for each backed fighter, and nothing about who wins", () => {
    for (const h of hashes.slice(0, 40)) {
      const L = lineupFor("chog-fight", h);
      for (const picks of [[0], [1], [0, 1]]) {
        const calls = walkoutCalls(L, { picks });
        for (const p of picks) assert.ok(calls.some((c) => c.pick && c.lane === p && c.text.includes(L.entrants[p].name)), `a line for pick ${p} (${L.entrants.map((e) => e.name)})`);
        // the room's lines are the same whatever you back
        const base = walkoutCalls(L).map((c) => c.text);
        assert.deepEqual(calls.filter((c) => !c.pick).map((c) => c.text), base, "your picks never change the room's lines");
      }
    }
    for (const lines of Object.values(WALKOUT_LINES)) for (const t of lines) {
      assert.doesNotMatch(t, BANNED);
      assert.doesNotMatch(t, WINS);
      assert.doesNotMatch(t, /\b(he|his|him|she|her)\b/i);
    }
  });

  it("is the same for everyone in the room, and varies between rounds", () => {
    const L = lineupFor("chog-fight", hashes[7]);
    assert.deepEqual(walkoutCalls(L, { slot: 5 }), walkoutCalls(L, { slot: 5 }));
    const texts = new Set(Array.from({ length: 12 }, (_, s) => walkoutCalls(L, { slot: s })[0].text));
    assert.ok(texts.size >= 3, "the opening line varies");
    assert.ok(WALK.posTop[0] < WALK.aisle[0]);
  });
});
