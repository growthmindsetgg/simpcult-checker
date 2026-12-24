/**
 * One general call for everyone: the live show passes no pick (ui/Commentary.tsx), and nothing it
 * can say is addressed to the viewer: no "you", "your pick", "your bet" or "great call", in any
 * booth, in any template outside the pick pools (which only a caller passing opts.pick reaches).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript, fightScriptV3, lineupFor, raceScript } from "../engine";
import { callsFor, walkoutCalls } from "../commentary";
import { BOXING_LINES } from "../commentary/boxingLines";
import { FIGHT_LINES } from "../commentary/fightLines";
import { RACE_LINES } from "../commentary/raceLines";
import { WALKOUT_LINES } from "../commentary/walkout";

const VIEWER = /\b(you|your|you're|yours)\b|great call|\bbets?\b|\bcash it\b/i;
const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");

describe("commentary: one general call for everyone", () => {
  it("has no line outside the pick pools that speaks to the viewer", () => {
    for (const [booth, lines] of [["race", RACE_LINES], ["fight night", FIGHT_LINES], ["boxing", BOXING_LINES], ["ring walk", WALKOUT_LINES]] as const) {
      for (const [pool, ls] of Object.entries(lines as Record<string, readonly string[]>)) {
        if (pool.startsWith("pick")) continue;
        for (const t of ls) assert.ok(!VIEWER.test(t), `${booth} ${pool}: "${t}"`);
      }
    }
  });

  it("calls every booth without a pick and never mentions one (Derby, Chog v2 and v3, Moncock, the ring walks)", () => {
    for (let i = 0; i < 60; i++) {
      for (const game of ["chog-fight", "moncock-fight", "molandak-race"] as const) {
        const lu = lineupFor(game, hexOf(`general:${game}:${i}`));
        const w = i % lu.entrants.length;
        const b = bytesOf(`general:${game}:${i}`);
        const s = game === "molandak-race" ? raceScript(b, w, lu.entrants.length) : game === "chog-fight" && i % 2 ? fightScriptV3(b, w) : fightScript(b, w);
        const calls = [...callsFor(game, s, lu, {}), ...(game === "chog-fight" ? walkoutCalls(lu) : [])];
        assert.ok(calls.length > 5);
        for (const c of calls) {
          assert.notEqual(c.kind, "pick", `${game} ${i}: "${c.text}"`);
          assert.ok(!VIEWER.test(c.text), `${game} ${i} ${c.pool}: "${c.text}"`);
        }
      }
    }
  });
});
