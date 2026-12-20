/**
 * Every commentary line carries the template it was dealt from and the facts that filled it
 * (Call.line), so the pre-recorded voice (ui/clips.ts) can say exactly that line from its clips.
 * Checked over many seeded shows of every booth (the Derby, Chog Fight v3 / v6 and its ring walks,
 * Moncock Fight) and the boost call:
 *  - every call has `line`, its template is one of the pool's own, and filling it gives the text;
 *  - `line.vars` holds exactly the holes the template uses;
 *  - recording it changed nothing else: the same shows give the same calls, text and timing.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScriptV3, fightScriptV6, fightScript, lineupFor, lineupForDerbyV4, raceScriptV4, specialtiesOf } from "../engine";
import { boostCall, fightCalls, raceCalls, walkoutCalls, type Call } from "../commentary";
import { fill, needs } from "../commentary/core";
import { FIGHT_LINES } from "../commentary/fightLines";
import { BOXING_LINES } from "../commentary/boxingLines";
import { RACE_LINES } from "../commentary/raceLines";
import { WALKOUT_LINES } from "../commentary/walkoutLines";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
type Pools = Readonly<Record<string, readonly string[]>>;

const N = 40;
const shows: { tag: string; pools: Pools; calls: () => Call[] }[] = [];
for (let i = 0; i < N; i++) {
  const lu = lineupForDerbyV4(hexOf(`spoken-lineup:${i}`));
  const n = lu.entrants.length;
  const s = raceScriptV4(bytesOf(`spoken-race:${i}`), i % n, n, lu.entrants.map((e) => e.style ?? "stalker"));
  shows.push({ tag: `race ${i}`, pools: RACE_LINES, calls: () => raceCalls(s, lu, { pace: i % 4 === 3 ? 2 : 1 }) });
  const cl = lineupFor("chog-fight", hexOf(`spoken-chog:${i}`));
  const v3 = fightScriptV3(bytesOf(`spoken-v3:${i}`), i % 2);
  const v6 = fightScriptV6(bytesOf(`spoken-v6:${i}`), i % 2, specialtiesOf(cl));
  shows.push({ tag: `chog v3 ${i}`, pools: FIGHT_LINES, calls: () => fightCalls(v3, cl) });
  shows.push({ tag: `chog v6 ${i}`, pools: FIGHT_LINES, calls: () => fightCalls(v6, cl) });
  shows.push({ tag: `walkout ${i}`, pools: WALKOUT_LINES, calls: () => walkoutCalls(cl, { slot: i }) });
  const ml = lineupFor("moncock-fight", hexOf(`spoken-moncock:${i}`));
  const mv = fightScript(bytesOf(`spoken-moncock-script:${i}`), i % 2);
  shows.push({ tag: `moncock ${i}`, pools: BOXING_LINES, calls: () => fightCalls(mv, ml, { booth: "boxing" }) });
}

const checkLine = (c: Call, pools: Pools, tag: string) => {
  assert.ok(c.line, `${tag}: "${c.text}" has no template`);
  const { tpl, vars } = c.line;
  assert.ok((pools[c.pool ?? ""] ?? []).includes(tpl), `${tag}: the template isn't one of pool ${c.pool}'s: ${tpl}`);
  assert.equal(fill(tpl, vars), c.text, `${tag}: filling the template doesn't give the line`);
  assert.deepEqual(Object.keys(vars).sort(), [...new Set(needs(tpl))].sort(), `${tag}: vars are not exactly the template's holes`);
};

describe("every line says which template it came from", () => {
  it("every call of every booth, filled from its own template, is its text", () => {
    let calls = 0;
    for (const s of shows) for (const c of s.calls()) {
      checkLine(c, s.pools, s.tag);
      calls++;
    }
    assert.ok(calls > 3000, `only ${calls} calls checked`);
  });

  it("the boost call carries its template too", () => {
    for (const [game, pools, names] of [["chog-fight", FIGHT_LINES, ["Iron Paw", "Zen", "Sugar Rush"]], ["moncock-fight", BOXING_LINES, ["Gale", "The Baron", "Thunder Spur"]]] as const) {
      for (const name of names) for (let seed = 0; seed < 30; seed++) {
        const c = boostCall(game, name, seed);
        assert.ok(c);
        checkLine(c, pools, `${game} boost ${name} ${seed}`);
      }
    }
  });

  it("recording it changes nothing: the same show gives the same calls", () => {
    for (const s of shows.slice(0, 25)) assert.deepEqual(s.calls(), s.calls(), s.tag);
  });
});
