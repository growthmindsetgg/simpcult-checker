/**
 * The commentary engine (src/games/arena/commentary): for many real races and fights, every line
 * is clear English, on the show's clock, spaced out, true at the moment it is said, never ahead
 * of the result, and varied. The truth is recomputed here straight from timeline.raceFrame and
 * timeline.fightPlan, not through the engine's own helpers.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { ARENA_GAMES, DERBY_V4_ROSTER } from "../config";
import { fightScript, fightScriptV1, lineupFor, lineupForDerbyV4, raceScriptV3, raceScriptV4, raceScriptV5, type Lineup, type RaceScript } from "../engine";
import { COMMENTARY, COMMENTARY_GAMES, callsFor, fightCalls, hasCommentary, lengthsWords, raceCalls, type Call } from "../commentary";
import { RACE_LINES } from "../commentary/raceLines";
import { FIGHT_LINES, KIND_WORD, SHOTS } from "../commentary/fightLines";
import { BOXING_KIND_WORD, BOXING_LINES, BOXING_SHOTS } from "../commentary/boxingLines";
import { WALKOUT_LINES } from "../commentary/walkoutLines";
import { fightPlan, RACE, raceFrame, showDuration } from "../ui/timeline";
import { captionAt, eventAt, eventText, storyOf } from "../ui/three/molandak/story";
import { photoPlanOf } from "../ui/three/molandak/photo";
import { raceCues } from "../ui/conductor";
import * as layout from "../ui/three/molandak/layout";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
const L = COMMENTARY.race.lengthsPerRace;
const GAP = COMMENTARY.gapMs;

type Race = { s: RaceScript; lu: Lineup; winner: number };
function v4Race(i: number): Race {
  const lu = lineupForDerbyV4(hexOf(`commentary-lineup:${i}`));
  const n = lu.entrants.length;
  const winner = i % n;
  return { s: raceScriptV4(bytesOf(`commentary-race:${i}`), winner, n, lu.entrants.map((e) => e.style ?? "stalker")), lu, winner };
}
const V4: Race[] = Array.from({ length: 260 }, (_, i) => v4Race(i));
/** the same fields on the v5 oval (script version 8): longer races, tighter in fractions of the run */
const V5: Race[] = Array.from({ length: 260 }, (_, i) => {
  const { lu, winner } = V4[i];
  return { s: raceScriptV5(bytesOf(`commentary-v5-race:${i}`), winner, lu.entrants.length, lu.entrants.map((e) => e.style ?? "stalker")), lu, winner };
});
const V3: Race[] = Array.from({ length: 60 }, (_, i) => {
  const lu = lineupFor("molandak-race", hexOf(`commentary-v3:${i}`));
  return { s: raceScriptV3(bytesOf(`commentary-v3-race:${i}`), i % 6, 6), lu, winner: i % 6 };
});
const FIGHTS = Array.from({ length: 160 }, (_, i) => {
  const lu = lineupFor("chog-fight", hexOf(`commentary-fight:${i}`));
  return { s: fightScript(bytesOf(`commentary-fight-script:${i}`), i % 2), lu, winner: i % 2 };
});
const MONCOCK = Array.from({ length: 120 }, (_, i) => {
  const lu = lineupFor("moncock-fight", hexOf(`commentary-moncock:${i}`));
  return { s: fightScript(bytesOf(`commentary-moncock-script:${i}`), i % 2), lu, winner: i % 2 };
});

/** a template as a pattern matching the lines dealt from it */
const patterns = new Map<string, RegExp>();
const patternOf = (t: string): RegExp => {
  let re = patterns.get(t);
  if (!re) patterns.set(t, (re = new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[A-Za-z]+\}/g, "(.+?)")}$`)));
  return re;
};
const dealtFrom = (text: string, templates: readonly string[] = []) => templates.some((t) => patternOf(t).test(text));

/** the first ms (to 1 ms) a lane crosses, straight from raceFrame */
function crossMs(s: RaceScript, k = 1): number {
  let lo = 0;
  let hi = showDuration(s);
  for (let it = 0; it < 40 && hi - lo > 0.5; it++) {
    const mid = (lo + hi) / 2;
    if (raceFrame(s, mid).finished.length >= k) hi = mid;
    else lo = mid;
  }
  return hi;
}

function assertWellFormed(calls: Call[], end: number, label: string, pace = 1) {
  assert.ok(calls.length > 0, `${label}: no calls`);
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    assert.ok(c.text.trim().length > 0, `${label}: empty line`);
    assert.ok(!/[{}]/.test(c.text), `${label}: placeholder left in "${c.text}"`);
    assert.ok(/^[A-Za-z0-9 ,.!?'’:…\-]+$/.test(c.text), `${label}: odd characters in "${c.text}"`);
    assert.ok(/^[A-Z]/.test(c.text), `${label}: starts lower-case "${c.text}"`);
    assert.ok(/[.!?…]$/.test(c.text), `${label}: unpunctuated "${c.text}"`);
    assert.ok(c.text.length <= 100, `${label}: too long for a phone "${c.text}"`);
    assert.ok(c.at >= 0 && c.at <= end, `${label}: "${c.text}" at ${c.at} outside the show (0..${end})`);
    assert.ok(c.at + c.hold <= end + (c.priority >= 10 ? COMMENTARY.resultTailMs : COMMENTARY.tailMs) * pace + 1, `${label}: "${c.text}" runs past the show`);
    assert.ok(c.hold > 500, `${label}: hold ${c.hold}`);
    if (i > 0) {
      const p = calls[i - 1];
      assert.ok(c.at >= p.at + p.hold + GAP * pace - 1, `${label}: "${c.text}" at ${c.at} overlaps "${p.text}" (${p.at} + ${p.hold})`);
    }
  }
}

const ranks = (s: RaceScript, ms: number) => {
  const f = raceFrame(s, ms);
  const r: number[] = [];
  f.positions.forEach((l, k) => (r[l] = k));
  return { f, r };
};
/** some t in [from, to] (sampled every 100 ms) where `pred` holds */
const sometime = (from: number, to: number, pred: (t: number) => boolean) => {
  for (let t = to; t >= from; t -= 100) if (pred(t)) return true;
  return false;
};
/** words that would call the result (a round "won" at its bell is fine: that's the round, not the fight) */
const NO_WIN = /\b(wins|won|winning|winner|victor|victory)\b(?! (that|the|this) round)/i;

describe("commentary: the Derby race call", () => {
  it("every line is clear English, inside the show and spaced out (v5, v4 and v3)", () => {
    for (const [i, r] of [...V4, ...V3, ...V5].entries()) assertWellFormed(raceCalls(r.s, r.lu), showDuration(r.s), `race ${i}`);
  });

  it("says who leads truthfully at the moment it says it, and every overtake is real", () => {
    const leaderKinds = new Set(["lead", "lap", "bell", "turn", "straight", "nearLine", "order", "gap", "early"]);
    let checked = 0;
    for (const [i, r] of [...V4, ...V3, ...V5].entries()) {
      const names = r.lu.entrants.map((e) => e.name);
      for (const c of raceCalls(r.s, r.lu)) {
        const { f, r: rank } = ranks(r.s, c.at);
        const leader = f.positions[0];
        if (leaderKinds.has(c.kind) && c.lane !== undefined) {
          assert.equal(c.lane, leader, `race ${i}: "${c.text}" at ${c.at}: ${names[leader]} leads`);
          checked++;
        }
        // any "X leads" / "X in front" in the text names the real leader
        for (const [lane, nm] of names.entries()) {
          if (new RegExp(`\\b${nm} (leads|in front|is in front|still leads)\\b`).test(c.text)) assert.equal(lane, leader, `race ${i}: "${c.text}" at ${c.at}`);
        }
        if (c.kind === "lead") {
          // the one it passed led a moment before
          assert.ok(sometime(c.at - 3500, c.at, (t) => raceFrame(r.s, t).positions[0] === c.other), `race ${i}: "${c.text}": ${names[c.other!]} never led`);
        }
        if (c.kind === "duel") {
          assert.deepEqual([...f.positions.slice(0, 2)].sort(), [c.lane, c.other].sort(), `race ${i}: "${c.text}" not the top two`);
          assert.ok((f.progress[c.lane!] - f.progress[c.other!]) * L < COMMENTARY.race.levelLengths + 1e-9, `race ${i}: "${c.text}" not level`);
        }
        if (c.kind === "pass") {
          assert.equal(rank[c.lane!], c.place, `race ${i}: "${c.text}": ${names[c.lane!]} is ${rank[c.lane!] + 1}th`);
          assert.ok(rank[c.other!] > rank[c.lane!], `race ${i}: "${c.text}": not ahead of ${names[c.other!]}`);
          assert.ok(sometime(c.at - 3500, c.at - 500, (t) => ranks(r.s, t).r[c.other!] < ranks(r.s, t).r[c.lane!]), `race ${i}: "${c.text}": never behind`);
        }
        if (c.kind === "move") {
          const back = Math.ceil(f.positions.length / 2);
          assert.ok(rank[c.lane!] >= 1 && rank[c.lane!] <= back - 1, `race ${i}: "${c.text}" not in the front half`);
          assert.ok(sometime(c.at - 8000, c.at - 4000, (t) => ranks(r.s, t).r[c.lane!] >= back), `race ${i}: "${c.text}" wasn't at the back`);
        }
        if (c.kind === "gap" || c.kind === "closing") {
          const a = c.kind === "gap" ? c.lane! : c.other!;
          const b = c.kind === "gap" ? f.positions[1] : c.lane!;
          assert.ok(Math.abs((f.progress[a] - f.progress[b]) * L - c.lengths!) < 0.02, `race ${i}: "${c.text}" gap`);
          // a line that states a distance states this one
          if (/length|nose|\bhead\b|neck|long way/i.test(c.text)) assert.ok(c.text.toLowerCase().includes(lengthsWords(c.lengths!)), `race ${i}: "${c.text}" says another gap`);
        }
      }
    }
    assert.ok(checked > 1000, `checked ${checked} leader calls`);
  });

  it("never names the winner before the line; the result names the true winner and margin", () => {
    for (const [i, r] of [...V4, ...V3, ...V5].entries()) {
      const calls = raceCalls(r.s, r.lu);
      const wc = crossMs(r.s);
      const w = r.s.order[0];
      const atLine = raceFrame(r.s, wc);
      assert.deepEqual(atLine.finished, [w]);
      const margin = (1 - atLine.progress[r.s.order[1]]) * L;
      for (const c of calls) {
        if (c.at < wc - 1) {
          assert.ok(!["line", "result", "photo", "placings"].includes(c.kind), `race ${i}: ${c.kind} before the line`);
          assert.ok(!NO_WIN.test(c.text), `race ${i}: "${c.text}" at ${c.at} before the line at ${wc}`);
          assert.ok(!/photo/i.test(c.text), `race ${i}: "${c.text}" calls a photo early`);
        }
      }
      const results = calls.filter((c) => c.kind === "line" || c.kind === "result");
      assert.equal(results.length, 1, `race ${i}: ${results.length} results`);
      const res = results[0];
      assert.equal(res.lane, w);
      assert.ok(res.text.includes(r.lu.entrants[w].name), `race ${i}: "${res.text}"`);
      const said = r.s.photo ? [res.lengths! < 0.08 ? "a nose" : "a short head"] : [lengthsWords(margin - 0.002), lengthsWords(margin + 0.002)];
      assert.ok(said.some((x) => res.text.toLowerCase().includes(x)), `race ${i}: "${res.text}" ≠ ${said[0]} (${margin.toFixed(3)})`);
      assert.ok(Math.abs(res.lengths! - margin) < 0.02);
      // placings name who really came second and third, once they have crossed
      for (const c of calls.filter((x) => x.kind === "placings")) {
        const f = raceFrame(r.s, c.at);
        assert.ok(f.finished.length >= Math.min(3, r.s.order.length), `race ${i}: placings before they crossed`);
        assert.ok(c.text.includes(r.lu.entrants[r.s.order[1]].name), `race ${i}: "${c.text}"`);
      }
    }
  });

  it("calls a photo finish as a photo, and only then", () => {
    let photos = 0;
    for (const [i, r] of [...V4, ...V5].entries()) {
      const calls = raceCalls(r.s, r.lu);
      const wc = crossMs(r.s);
      const atLine = calls.find((c) => Math.abs(c.at - wc) <= 150);
      assert.ok(atLine, `race ${i}: nothing said at the line`);
      if (r.s.photo) {
        photos++;
        assert.ok(/photo/i.test(atLine.text), `race ${i}: photo called "${atLine.text}"`);
      } else assert.ok(!calls.some((c) => /photo/i.test(c.text)), `race ${i}: not a photo`);
    }
    assert.ok(photos >= 20, `${photos} photos`);
  });

  it("holds the winner of a photo until the judge's call (molandak/photo.ts), and calls it by a nose or a short head", () => {
    let photos = 0;
    for (let i = 0; photos < 60 && i < 2000; i++) {
      const r = i < V4.length ? V4[i] : v4Race(i);
      if (!r.s.photo) continue;
      photos++;
      const pp = photoPlanOf(r.s, r.winner)!;
      assert.ok(pp, `race ${i}: no photo plan`);
      const names = r.lu.entrants.map((e) => e.name);
      const wname = names[r.winner];
      for (const pick of [undefined, r.winner, r.winner === 0 ? 1 : 0]) {
        const calls = raceCalls(r.s, r.lu, { pick, lengthsPerRace: (layout.S_END - layout.S_START) / layout.LENGTH_M });
        for (const c of calls) {
          if (c.at >= pp.resolve) continue;
          // before the call: a photo, and nobody's result (the winner's name may appear only as a runner in a two-name photo line)
          assert.ok(!["result", "placings"].includes(c.kind), `race ${i}: ${c.kind} "${c.text}" at ${c.at} before the call at ${pp.resolve}`);
          assert.ok(!(c.kind === "pick" && c.at >= pp.from), `race ${i}: pick line "${c.text}" between the line and the call`);
          if (c.at >= pp.from) assert.ok(c.kind === "photo" && !NO_WIN.test(c.text) && !new RegExp(`${wname} (gets|has|wins|by)`).test(c.text), `race ${i}: "${c.text}" at ${c.at}`);
        }
        const res = calls.find((c) => c.kind === "result")!;
        assert.ok(res && res.at >= pp.resolve, `race ${i}: the result at ${res?.at}, the call at ${pp.resolve}`);
        assert.ok(res.at - pp.resolve <= 1600, `race ${i}: the result ${res.at - pp.resolve} ms after the call`);
        assert.ok(res.text.includes(pp.behind[1] < 0.08 ? "a nose" : "a short head"), `race ${i}: "${res.text}" vs the print's ${pp.behind[1]}`);
        assert.ok(calls.some((c) => c.kind === "photo" && c.at >= pp.from - 1 && c.at < pp.resolve), `race ${i}: no "photo" before the call`);
      }
      // the HUD caption and the win/lose sting wait for the call too
      const st = storyOf(r.s, r.winner);
      for (let t = pp.from; t < pp.resolve; t += 50) {
        const ev = eventAt(st, t);
        assert.ok(ev && !eventText(ev, (l) => names[l]).includes(wname), `race ${i}: caption "${ev && eventText(ev, (l) => names[l])}" at ${t}`);
        assert.equal(captionAt(st, t, (l) => names[l]), "Photo · too close to call");
      }
      const fin = st.events.find((e) => e.kind === "finish");
      assert.ok(fin && fin.ms >= pp.resolve && /a nose|a short head/.test(eventText(fin, (l) => names[l])));
      for (const won of [true, false]) {
        const sting = raceCues(r.s, won).find((c) => c.name === "win" || c.name === "lose")!;
        assert.ok(sting.at >= pp.resolve, `race ${i}: the ${sting.name} sting at ${sting.at}, the call at ${pp.resolve}`);
      }
    }
    assert.ok(photos >= 40, `${photos} photos`);
  });

  it("the picture's caption never names a leader who has been passed, and gives every lead that holds", () => {
    let changes = 0;
    for (const [i, r] of [...V4.slice(0, 80), ...V5.slice(0, 80)].entries()) {
      const st = storyOf(r.s, r.winner);
      const wc = Math.min(...layout.planOf(r.s).cross.filter((x) => x > 0));
      const dist: number[] = [];
      const ord: number[] = [];
      let ahead = -1;
      let since = 0;
      for (let t = st.leads[0].ms + 200; t < wc; t += 50) {
        layout.distancesAt(r.s, t, dist);
        layout.orderOf(dist, [], ord);
        if (ord[0] !== ahead) {
          if (ahead >= 0) changes++;
          ahead = ord[0];
          since = t;
        }
        if (t - since < 500) continue;
        const text = captionAt(st, t, (l) => `#${l}#`) ?? "";
        const said = /#(\d+)# (?:leads|by )/.exec(text);
        if (said) assert.equal(Number(said[1]), ahead, `race ${i}: "${text}" at ${t}`);
        // news is news for three seconds (a little more if the next is close): after that the caption is where they are and who leads
        const ev = eventAt(st, t)!;
        if (t - ev.ms > 4200) assert.match(text, /^(Lap [12] of 3|Final lap|Home straight) · #\d+# leads$/);
      }
    }
    assert.ok(changes > 100, `${changes} changes of leader`);
  });

  it("makes sense for a match race and for a full field of ten", () => {
    const two = V4.filter((r) => r.s.splits.length === 2);
    const ten = V4.filter((r) => r.s.splits.length === 10);
    assert.ok(two.length >= 5 && ten.length >= 10, `${two.length} match races, ${ten.length} ten-runner races`);
    for (const r of two) {
      const calls = raceCalls(r.s, r.lu);
      assert.ok(calls.length >= 7, `match race: ${calls.length} calls`);
      for (const c of calls) assert.ok(!/\bthird\b|first four|\bthe rear\b|back marker|through the field|all three/i.test(c.text), `match race: "${c.text}"`);
      assert.ok(calls[0].kind === "off");
    }
    let moved = 0;
    let namedTotal = 0;
    for (const r of ten) {
      const calls = raceCalls(r.s, r.lu);
      assert.ok(calls.length >= 10, `ten runners: ${calls.length} calls`);
      const kinds = new Set(calls.map((c) => c.kind));
      for (const k of ["off", "bell"]) assert.ok(kinds.has(k as Call["kind"]), `ten runners: no ${k}`);
      // the call covers the field, not just the leader
      const named = r.lu.entrants.filter((e) => calls.some((c) => new RegExp(`\\b${e.name}\\b`).test(c.text)));
      assert.ok(named.length >= 3, `ten runners: only ${named.length} runners named`);
      namedTotal += named.length;
      moved += kinds.has("move") || kinds.has("pass") || kinds.has("surge") ? 1 : 0;
    }
    // and in nearly every big field someone comes from the back, passes or surges
    assert.ok(moved >= ten.length * 0.85, `${moved}/${ten.length} ten-runner races call a move`);
    assert.ok(namedTotal / ten.length >= 5, `ten runners: ${(namedTotal / ten.length).toFixed(1)} runners named on average`);
  });

  it("is deterministic, varied between races, and the viewer's pick never changes anyone else's lines", () => {
    const openers = new Map<string, number>();
    const lines = new Map<string, number>();
    for (const r of V4) {
      const a = raceCalls(r.s, r.lu);
      assert.deepEqual(raceCalls(r.s, r.lu), a);
      openers.set(a[0].text, (openers.get(a[0].text) ?? 0) + 1);
      for (const c of a) lines.set(c.text, (lines.get(c.text) ?? 0) + 1);
      const pick = r.winner === 0 ? 1 : 0;
      const withPick = raceCalls(r.s, r.lu, { pick });
      assert.deepEqual(
        withPick.filter((c) => c.kind !== "pick"),
        a,
      );
      for (const c of withPick.filter((x) => x.kind === "pick")) assert.ok(c.text.includes(r.lu.entrants[pick].name), `pick line "${c.text}"`);
    }
    const top = Math.max(...openers.values()) / V4.length;
    assert.ok(top <= 0.2, `the commonest opening line is used in ${(top * 100).toFixed(0)}% of races`);
    const total = [...lines.values()].reduce((x, y) => x + y, 0);
    const topLine = Math.max(...lines.values()) / total;
    assert.ok(topLine <= 0.05, `one line is ${(topLine * 100).toFixed(1)}% of everything said`);
    // within one race, no line twice
    for (const r of V4) {
      const t = raceCalls(r.s, r.lu).map((c) => c.text);
      assert.equal(new Set(t).size, t.length, `repeated line in a race: ${t.join(" | ")}`);
    }
  });

  it("agrees with the HUD's winner card (molandak/story.ts) on the margin", () => {
    const sceneL = typeof layout.S_END === "number" && typeof layout.LENGTH_M === "number" ? (layout.S_END - layout.S_START) / layout.LENGTH_M : null;
    if (sceneL === null) return;
    for (const r of [...V4.slice(0, 80), ...V3.slice(0, 20), ...V5.slice(0, 80)]) {
      const res = raceCalls(r.s, r.lu, { lengthsPerRace: sceneL }).find((c) => c.kind === "line" || c.kind === "result")!;
      assert.ok(Math.abs(storyOf(r.s, r.winner).margin - res.lengths!) < 0.02, `${storyOf(r.s, r.winner).margin} vs ${res.lengths}`);
    }
  });

  it("names the official runner-up (the finishing order), even when another is second on the line and caught after it", () => {
    // races where whoever is second as the winner crosses finishes third (found by scanning 40k races)
    let caught = 0;
    for (const i of [10023, 13086, 19867, 22508, 25621, 35314]) {
      const r = v4Race(i);
      const second = r.s.order[1];
      if (raceFrame(r.s, crossMs(r.s)).positions[1] !== second) caught++;
      const calls = raceCalls(r.s, r.lu);
      const res = calls.find((c) => c.kind === "line" || c.kind === "result")!;
      assert.equal(res.other, second, `race ${i}: the runner-up is ${r.lu.entrants[res.other!].name}, officially ${r.lu.entrants[second].name}`);
      assert.ok(Math.abs(res.lengths! - (1 - raceFrame(r.s, crossMs(r.s)).progress[second]) * L) < 0.02, `race ${i}: margin to the official second`);
      for (const c of calls.filter((x) => x.kind === "placings")) assert.ok(c.text.includes(r.lu.entrants[second].name), `race ${i}: "${c.text}"`);
    }
    assert.ok(caught >= 3, `only ${caught} of the seeds still have a runner-up caught after the line: find new ones`);
  });

  it("tells the winner's story only when it's true: led all the way, from the back at the bell, the favourite, an outsider", () => {
    const seen = new Set<string>();
    for (const [i, r] of V4.entries()) {
      const calls = raceCalls(r.s, r.lu);
      const line = calls.find((c) => c.kind === "line");
      if (!line) continue;
      seen.add(line.pool!);
      const w = r.s.order[0];
      const n = r.s.order.length;
      const laps = r.s.laps ?? 1;
      const wc = crossMs(r.s);
      const lead = (ms: number) => Math.max(...raceFrame(r.s, ms).progress);
      const weights = r.lu.entrants.map((e) => e.weight);
      const total = weights.reduce((a, b) => a + b, 0);
      if (line.pool === "line.wire") {
        for (let t = RACE.introMs + 1500; t < wc; t += 250) assert.equal(raceFrame(r.s, t).positions[0], w, `race ${i}: "${line.text}" but ${r.lu.entrants[raceFrame(r.s, t).positions[0]].name} led at ${t}`);
      }
      if (line.pool === "line.fromBack") {
        let lo = 0;
        let hi = wc;
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          if (lead(mid) >= (laps - 1) / laps) hi = mid;
          else lo = mid;
        }
        const at = raceFrame(r.s, hi).positions.indexOf(w);
        assert.ok(n >= 4 && laps >= 2 && at >= Math.ceil(n / 2), `race ${i}: "${line.text}" from ${at + 1}th of ${n}`);
      }
      if (line.pool === "line.fav") assert.equal(Math.max(...weights), weights[w], `race ${i}: "${line.text}"`);
      if (line.pool === "line.outsider") assert.ok(weights[w] / total < COMMENTARY.race.outsiderShare / n, `race ${i}: "${line.text}"`);
      // a photo's own line names the two in it, never the winner alone
      const photo = calls.find((c) => c.kind === "photo");
      if (photo && photo.text.includes(r.lu.entrants[w].name)) assert.ok(photo.text.includes(r.lu.entrants[r.s.order[1]].name), `race ${i}: "${photo.text}" names only the winner`);
    }
    for (const k of ["line", "line.wire", "line.fromBack", "line.outsider"]) assert.ok(seen.has(k), `no ${k} call in ${V4.length} races`);
  });
});

describe("commentary: the Chog Fight call", () => {
  it("every line is clear English, inside the show and spaced out (v2 and v1 fights)", () => {
    for (const [i, f] of FIGHTS.entries()) assertWellFormed(fightCalls(f.s, f.lu), fightPlan(f.s).total, `fight ${i}`);
    for (let i = 0; i < 30; i++) {
      const s = fightScriptV1(bytesOf(`commentary-v1:${i}`), i % 2);
      const lu = lineupFor("chog-fight", hexOf(`commentary-v1-lineup:${i}`));
      assertWellFormed(fightCalls(s, lu), fightPlan(s).total, `v1 fight ${i}`);
    }
  });

  it("calls the bells, the knockdowns and the count truthfully, and never names the winner before the knockout", () => {
    for (const [i, f] of FIGHTS.entries()) {
      const p = fightPlan(f.s);
      const calls = fightCalls(f.s, f.lu);
      const names = f.lu.entrants.map((e) => e.name);
      const w = f.winner;
      for (const c of calls) {
        if (c.at < p.koHit) {
          assert.ok(!["ko", "winner", "verdict", "replay"].includes(c.kind), `fight ${i}: ${c.kind} before the KO`);
          assert.ok(!NO_WIN.test(c.text), `fight ${i}: "${c.text}" at ${c.at} before the KO at ${p.koHit}`);
        }
        if (c.kind === "down") {
          const e = p.events.find((x) => x.k === "strike" && x.down && Math.abs(x.hit - c.at) <= 400);
          assert.ok(e && e.k === "strike" && e.by === c.lane, `fight ${i}: "${c.text}" at ${c.at}: no knockdown by ${names[c.lane!]}`);
        }
        if (c.kind === "up") {
          const e = p.events.find((x) => x.k === "down" && c.at >= x.end - 700 && c.at <= x.end + 900);
          assert.ok(e && e.k === "down" && e.by === c.lane && c.text.includes(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][e.count]), `fight ${i}: "${c.text}"`);
        }
        if (c.kind === "round") assert.ok(p.roundStart.some((t) => c.at >= t && c.at <= t + 1500), `fight ${i}: "${c.text}" off the bell`);
        if (c.kind === "big" || c.kind === "combo" || c.kind === "land") {
          const e = p.events.find((x) => x.k === "strike" && x.out === "hit" && x.by === c.lane && x.hit <= c.at && x.hit >= c.at - 800);
          assert.ok(e, `fight ${i}: "${c.text}" at ${c.at}: nothing landed by ${names[c.lane!]}`);
        }
      }
      const ko = calls.filter((c) => c.kind === "ko");
      assert.equal(ko.length, 1, `fight ${i}: ${ko.length} KO calls`);
      assert.equal(ko[0].at, Math.round(p.koHit));
      assert.equal(ko[0].lane, w);
      const win = calls.filter((c) => c.kind === "winner");
      assert.equal(win.length, 1, `fight ${i}: ${win.length} winner calls`);
      assert.equal(win[0].lane, w);
      assert.ok(win[0].text.includes(names[w]), `fight ${i}: "${win[0].text}"`);
      assert.ok(win[0].at >= p.koStart + 3000, `fight ${i}: the winner before the count of ten`);
      // the corners at the walk-out, the opening bell, a summary after rounds one and two
      assert.equal(calls[0].kind, "intro");
      assert.ok(calls.filter((c) => c.kind === "round").length >= 2, `fight ${i}: bells`);
      // a one-line summary at every bell but the last (that one ends on the knockout)
      assert.equal(calls.filter((c) => c.kind === "roundEnd").length, p.roundStart.length - 1, `fight ${i}: round summaries`);
    }
  });

  it("is deterministic, varied, and the pick only adds its own lines", () => {
    const openers = new Map<string, number>();
    for (const f of FIGHTS) {
      const a = fightCalls(f.s, f.lu);
      assert.deepEqual(fightCalls(f.s, f.lu), a);
      openers.set(a[0].text, (openers.get(a[0].text) ?? 0) + 1);
      for (const pick of [0, 1]) assert.deepEqual(fightCalls(f.s, f.lu, { pick }).filter((c) => c.kind !== "pick"), a);
      const t = a.map((c) => c.text);
      assert.equal(new Set(t).size, t.length, `repeated line in a fight: ${t.join(" | ")}`);
    }
    const top = Math.max(...openers.values()) / FIGHTS.length;
    assert.ok(top <= 0.2, `the commonest opening line is used in ${(top * 100).toFixed(0)}% of fights`);
  });

  it("closes on the best of the viewer's selections (a win on any is a win)", () => {
    for (const [i, f] of FIGHTS.slice(0, 40).entries()) {
      const loser = 1 - f.winner;
      const calls = fightCalls(f.s, f.lu, { pick: loser, picks: [loser, f.winner] });
      const closing = calls.filter((c) => c.kind === "pick" && c.at >= fightPlan(f.s).koHit);
      for (const c of closing) assert.ok(!/luck|stopped|not your|beaten/i.test(c.text) && c.text.includes(f.lu.entrants[f.winner].name), `fight ${i}: "${c.text}"`);
    }
    for (const [i, r] of V4.slice(0, 80).entries()) {
      const n = r.s.splits.length;
      const lead = r.s.order[n - 1];
      const calls = raceCalls(r.s, r.lu, { pick: lead, picks: [lead, r.winner] });
      const wc = crossMs(r.s);
      for (const c of calls.filter((x) => x.kind === "pick" && x.at >= wc)) assert.ok(c.place === 0 && c.text.includes(r.lu.entrants[r.winner].name), `race ${i}: "${c.text}"`);
    }
  });

  it("reduced motion (a 2.5× show) gets fewer lines, spaced in real time, and still the KO, the winner and every result", () => {
    for (const [i, f] of FIGHTS.entries()) {
      const fast = fightCalls(f.s, f.lu, { pace: 2.5 });
      assert.ok(fast.length < fightCalls(f.s, f.lu).length);
      assertWellFormed(fast, fightPlan(f.s).total, `fast fight ${i}`, 2.5);
      for (const k of ["ko", "winner"]) assert.equal(fast.filter((c) => c.kind === k).length, 1, `fast fight ${i}: ${k}`);
    }
    for (const [i, r] of V4.entries()) {
      const fast = raceCalls(r.s, r.lu, { pace: 2.5 });
      assertWellFormed(fast, showDuration(r.s), `fast race ${i}`, 2.5);
      const res = fast.filter((c) => c.kind === "line" || c.kind === "result");
      assert.equal(res.length, 1, `fast race ${i}: ${res.length} results`);
      const pp = photoPlanOf(r.s, r.winner);
      if (pp) assert.ok(res[0].at >= pp.resolve, `fast race ${i}: the result before the photo call`);
    }
  });
});

describe("commentary: the Moncock Fight call (the boxing booth)", () => {
  it("is on: Moncock Fight gets the fight engine's call in the boxing booth, true to the fight", () => {
    assert.ok(hasCommentary("moncock-fight") && COMMENTARY_GAMES.includes("moncock-fight"));
    for (const [i, f] of MONCOCK.entries()) {
      const p = fightPlan(f.s);
      const calls = callsFor("moncock-fight", f.s, f.lu);
      assertWellFormed(calls, p.total, `moncock ${i}`);
      // the booth follows the lineup's game: fightCalls on a Moncock lineup is the boxing booth
      assert.deepEqual(fightCalls(f.s, f.lu), calls);
      assert.deepEqual(fightCalls(f.s, f.lu, { booth: "boxing" }), calls);
      const names = f.lu.entrants.map((e) => e.name);
      const w = f.winner;
      for (const c of calls) {
        if (c.at < p.koHit) {
          assert.ok(!["ko", "winner", "verdict", "replay"].includes(c.kind), `moncock ${i}: ${c.kind} before the KO`);
          assert.ok(!NO_WIN.test(c.text), `moncock ${i}: "${c.text}" at ${c.at} before the KO at ${p.koHit}`);
        }
        if (c.kind === "down") {
          const e = p.events.find((x) => x.k === "strike" && x.down && Math.abs(x.hit - c.at) <= 400);
          assert.ok(e && e.k === "strike" && e.by === c.lane, `moncock ${i}: "${c.text}": no knockdown by ${names[c.lane!]}`);
        }
        if (c.kind === "up" || c.kind === "count") {
          // the count over the one who is down, before it rises; the rising with the right number
          const e = p.events.find((x) => x.k === "down" && (c.kind === "up" ? c.at >= x.end - 700 && c.at <= x.end + 900 : c.at >= x.start && c.at < x.end - 700));
          assert.ok(e && e.k === "down" && e.by === c.lane, `moncock ${i}: "${c.text}" at ${c.at}`);
          if (c.kind === "up") assert.ok(c.text.includes(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][e.count]), `moncock ${i}: "${c.text}"`);
        }
      }
      const ko = calls.filter((c) => c.kind === "ko");
      assert.equal(ko.length, 1, `moncock ${i}: ${ko.length} KO calls`);
      assert.equal(ko[0].lane, w);
      const win = calls.filter((c) => c.kind === "winner");
      assert.equal(win.length, 1, `moncock ${i}: ${win.length} winner calls`);
      assert.ok(win[0].lane === w && win[0].text.includes(names[w]) && win[0].at >= p.koStart + 3000, `moncock ${i}: "${win[0].text}"`);
      // no ring walk: the call opens with the introductions at the bell of the show
      assert.equal(calls[0].kind, "intro");
      assert.equal(calls[0].at, 0);
      assert.equal(calls.filter((c) => c.kind === "roundEnd").length, p.roundStart.length - 1, `moncock ${i}: round summaries`);
    }
  });

  it("speaks only the boxing booth's lines: no Chog line or punch word, no ring walk, no 'Down goes'", () => {
    const boxingShots = new Set(Object.values(BOXING_SHOTS).flat());
    const chogOnly = Object.values(SHOTS).flat().filter((s) => !boxingShots.has(s));
    const walk = Object.values(WALKOUT_LINES).flat();
    let lines = 0;
    for (const [i, f] of MONCOCK.entries()) {
      for (const c of fightCalls(f.s, f.lu, { pick: i % 2 })) {
        lines++;
        assert.ok(c.pool && dealtFrom(c.text, BOXING_LINES[c.pool]), `moncock ${i}: "${c.text}" is not a boxing line (${c.pool})`);
        assert.ok(!dealtFrom(c.text, walk), `moncock ${i}: "${c.text}" is a ring-walk line`);
        assert.ok(!/down goes/i.test(c.text), `moncock ${i}: "${c.text}"`);
        for (const s of chogOnly) assert.ok(!c.text.toLowerCase().includes(s.toLowerCase()), `moncock ${i}: "${c.text}" uses Chog's "${s}"`);
      }
    }
    assert.ok(lines >= MONCOCK.length * 15, `${lines} lines`);
    // and the other way round: Chog's call is Chog's own lines
    for (const [i, f] of FIGHTS.slice(0, 60).entries()) {
      for (const c of fightCalls(f.s, f.lu, { pick: i % 2 })) assert.ok(c.pool && dealtFrom(c.text, FIGHT_LINES[c.pool]), `fight ${i}: "${c.text}" is not a Chog line (${c.pool})`);
      assert.deepEqual(callsFor("chog-fight", f.s, f.lu), fightCalls(f.s, f.lu));
    }
  });

  it("is deterministic, varied, and the pick only adds its own lines", () => {
    const openers = new Map<string, number>();
    for (const f of MONCOCK) {
      const a = fightCalls(f.s, f.lu);
      assert.deepEqual(fightCalls(f.s, f.lu), a);
      openers.set(a[0].text, (openers.get(a[0].text) ?? 0) + 1);
      for (const pick of [0, 1]) assert.deepEqual(fightCalls(f.s, f.lu, { pick }).filter((c) => c.kind !== "pick"), a);
      const t = a.map((c) => c.text);
      assert.equal(new Set(t).size, t.length, `repeated line in a fight: ${t.join(" | ")}`);
    }
    const top = Math.max(...openers.values()) / MONCOCK.length;
    assert.ok(top <= 0.2, `the commonest opening line is used in ${(top * 100).toFixed(0)}% of fights`);
  });

  it("keeps its own card from its own round calls, and counts the knockdowns", () => {
    let cards = 0;
    let again = 0;
    for (const [i, f] of [...MONCOCK, ...FIGHTS.slice(0, 60).map((x) => ({ ...x, lu: { ...x.lu, game: "moncock-fight" as const } }))].entries()) {
      const p = fightPlan(f.s);
      const calls = fightCalls(f.s, f.lu);
      for (const c of calls.filter((x) => x.kind === "card")) {
        cards++;
        const r = p.roundStart.findIndex((t, k) => c.at >= t && c.at < p.roundEnd[k]);
        assert.ok(r >= 1, `moncock ${i}: the card in round ${r + 1}`);
        // the rounds as the booth's bells called them (a "hard round to score" is nobody's)
        const won = [0, 0];
        for (const e of calls.filter((x) => x.kind === "roundEnd" && x.at < c.at)) if (e.pool !== "roundEnd.even") won[e.lane!]++;
        if (won[0] === won[1]) assert.equal(c.pool, "card.level", `moncock ${i}: "${c.text}" with the card ${won.join("-")}`);
        else {
          const a = won[0] > won[1] ? 0 : 1;
          assert.ok(c.pool === "card" && c.lane === a, `moncock ${i}: "${c.text}" with the card ${won.join("-")}`);
          assert.ok(c.text.includes(`${["", "one", "two"][won[a]]} round`), `moncock ${i}: "${c.text}" with the card ${won.join("-")}`);
        }
      }
      for (const c of calls.filter((x) => x.kind === "down")) {
        // the knockdown this call is about (said at the blow, or a little after), and the ones before it
        const blow = p.events.filter((x) => x.k === "strike" && x.down && x.by === c.lane && x.hit <= c.at && x.hit >= c.at - 400).pop()!;
        const before = p.events.filter((x) => x.k === "strike" && x.down && x.by === c.lane && x.hit < blow.hit).length;
        assert.equal(c.pool, before ? "down.again" : "down", `moncock ${i}: "${c.text}" after ${before} knockdowns`);
        if (before) {
          again++;
          assert.ok(c.text.includes(["second", "third", "fourth"][before - 1]) || /again/i.test(c.text), `moncock ${i}: "${c.text}"`);
        }
      }
    }
    assert.ok(cards >= 60 && again >= 3, `${cards} card lines, ${again} repeat knockdowns`);
  });
});

/** every template of every booth */
const BANKS = { race: RACE_LINES, fightNight: FIGHT_LINES, boxing: BOXING_LINES, walkout: WALKOUT_LINES } as const;
const TEMPLATES = Object.entries(BANKS).flatMap(([booth, P]) => Object.entries(P).flatMap(([pool, ls]) => ls.map((t) => ({ booth, pool, t }))));

describe("commentary: the writing", () => {
  it("never uses a contestant's name as an ordinary word (Bolt, Rocket, Drift, Brick, Spike, Sugar Rush…)", () => {
    const words = new Set<string>();
    for (const g of Object.values(ARENA_GAMES)) for (const c of g.roster) for (const w of c.name.split(/\s+/)) words.add(w.toLowerCase());
    for (const c of DERBY_V4_ROSTER) for (const w of c.name.split(/\s+/)) words.add(w.toLowerCase());
    words.delete("the");
    const templates = [
      ...TEMPLATES.map((x) => x.t),
      ...Object.values(SHOTS).flat(),
      ...Object.values(BOXING_SHOTS).flat(),
      ...Object.values(KIND_WORD),
      ...Object.values(BOXING_KIND_WORD),
    ];
    for (const t of templates) {
      const plain = t.replace(/\{[A-Za-z]+\}/g, " ").toLowerCase();
      for (const w of words) {
        const re = w.length <= 3 ? new RegExp(`\\b${w}\\b`) : new RegExp(`\\b${w}`);
        assert.ok(!re.test(plain), `"${t}" uses "${w}"`);
      }
    }
  });

  it("follows the house rules in every line of every booth: no pronouns, no 'bot', no borrowed catchphrases, clear and short", () => {
    const longest = (xs: readonly string[]) => xs.reduce((a, b) => (b.length > a.length ? b : a), "");
    const raceNames = [...DERBY_V4_ROSTER, ...ARENA_GAMES["molandak-race"].roster].map((c) => c.name);
    const gaps = Array.from({ length: 600 }, (_, k) => lengthsWords(k * 0.05));
    for (const { booth, pool, t } of TEMPLATES) {
      const where = `${booth} ${pool}: "${t}"`;
      assert.ok(!/\b(he|him|his|himself|she|her|hers|herself)\b/i.test(t), `${where} has a pronoun`);
      assert.ok(!/\b(bots?|ai|cpu|computers?|robots?)\b/i.test(t), `${where}`);
      assert.ok(!/let'?s get (it on|ready)|ready to rumble|it'?s time!|showtime|bah gawd|booyah/i.test(t), `${where} borrows a catchphrase`);
      if (booth === "boxing") assert.ok(!/down goes/i.test(t), `${where} echoes a famous call`);
      // filled with the longest values it could get
      // the longest names there are, a different one for each runner or fighter the line names
      const names = [...new Set(booth === "race" ? raceNames : ARENA_GAMES[booth === "boxing" ? "moncock-fight" : "chog-fight"].roster.map((c) => c.name))].sort((a, b) => b.length - a.length);
      const who = new Map<string, string>();
      const shot = longest(Object.values(booth === "boxing" ? BOXING_SHOTS : SHOTS).flat());
      const v: Record<string, string> = {
        gap: longest(gaps), gapz: longest(gaps), shot, kind: "hammer fist", trip: "three laps", score: "two rounds to none", pa: "seventy percent",
        place: "seventh", pp: "seventh", from: "seventh", downs: "second", n: "seven", lap: "three", laps: "three", done: "three", togo: "three",
        round: "three", count: "eight", nj: "three", la: "12", lb: "12", pl: "12", ol: "12",
      };
      const filled = t.replace(/\{([A-Za-z]+)\}/g, (_, k: string) => {
        const key = k.toLowerCase();
        const x = v[key] ?? who.get(key) ?? (who.set(key, names[who.size] ?? names[0]), who.get(key)!);
        return k[0] === k[0].toUpperCase() ? x[0].toUpperCase() + x.slice(1) : x;
      });
      assert.ok(/^[A-Za-z0-9 ,.!?'’:…\-]+$/.test(filled), `${where}: odd characters`);
      assert.ok(/^[A-Z0-9]/.test(filled) && /[.!?…]$/.test(filled), `${where}: starts or ends badly`);
      // (the dealer skips a filled line over maxChars, so a rare worst case only drops that line: the
      // real shows above are checked at 100)
      assert.ok(filled.length <= COMMENTARY.maxChars + 5, `${where}: ${filled.length} characters filled ("${filled}")`);
    }
  });

  it("has plenty of lines for the frequent moments", () => {
    for (const k of ["off", "lead", "duel", "pass", "move", "gap", "surge", "line", "bell", "order", "straight"]) assert.ok(RACE_LINES[k].length >= 8, `race ${k}: ${RACE_LINES[k].length}`);
    for (const k of ["intro", "big", "combo", "land", "down", "up", "ko", "winner", "control", "slip", "feel"]) {
      assert.ok(FIGHT_LINES[k].length >= 8, `fight ${k}: ${FIGHT_LINES[k].length}`);
      assert.ok(BOXING_LINES[k].length >= 8, `boxing ${k}: ${BOXING_LINES[k].length}`);
    }
    for (const { booth, pool } of TEMPLATES) assert.ok(BANKS[booth as keyof typeof BANKS][pool].length >= 5, `${booth} ${pool}: a rare pool still needs five lines`);
  });
});
