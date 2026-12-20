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
import { fightScript, fightScriptV1, lineupFor, lineupForDerbyV4, raceScriptV3, raceScriptV4, type Lineup, type RaceScript } from "../engine";
import { COMMENTARY, callsFor, fightCalls, lengthsWords, raceCalls, type Call } from "../commentary";
import { RACE_LINES } from "../commentary/raceLines";
import { FIGHT_LINES, SHOTS } from "../commentary/fightLines";
import { fightPlan, raceFrame, showDuration } from "../ui/timeline";
import { eventAt, eventText, storyOf } from "../ui/three/molandak/story";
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
const V3: Race[] = Array.from({ length: 60 }, (_, i) => {
  const lu = lineupFor("molandak-race", hexOf(`commentary-v3:${i}`));
  return { s: raceScriptV3(bytesOf(`commentary-v3-race:${i}`), i % 6, 6), lu, winner: i % 6 };
});
const FIGHTS = Array.from({ length: 160 }, (_, i) => {
  const lu = lineupFor("chog-fight", hexOf(`commentary-fight:${i}`));
  return { s: fightScript(bytesOf(`commentary-fight-script:${i}`), i % 2), lu, winner: i % 2 };
});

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
  it("every line is clear English, inside the show and spaced out (v4 and v3)", () => {
    for (const [i, r] of [...V4, ...V3].entries()) assertWellFormed(raceCalls(r.s, r.lu), showDuration(r.s), `race ${i}`);
  });

  it("says who leads truthfully at the moment it says it, and every overtake is real", () => {
    const leaderKinds = new Set(["lead", "lap", "bell", "turn", "straight", "nearLine", "order", "gap", "early"]);
    let checked = 0;
    for (const [i, r] of [...V4, ...V3].entries()) {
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
    for (const [i, r] of [...V4, ...V3].entries()) {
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
    for (const [i, r] of V4.entries()) {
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
    for (const r of [...V4.slice(0, 80), ...V3.slice(0, 20)]) {
      const res = raceCalls(r.s, r.lu, { lengthsPerRace: sceneL }).find((c) => c.kind === "line" || c.kind === "result")!;
      assert.ok(Math.abs(storyOf(r.s, r.winner).margin - res.lengths!) < 0.02, `${storyOf(r.s, r.winner).margin} vs ${res.lengths}`);
    }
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

describe("commentary: the writing", () => {
  it("never uses a contestant's name as an ordinary word (Bolt, Rocket, Drift, Brick, Spike, Sugar Rush…)", () => {
    const words = new Set<string>();
    for (const g of Object.values(ARENA_GAMES)) for (const c of g.roster) for (const w of c.name.split(/\s+/)) words.add(w.toLowerCase());
    for (const c of DERBY_V4_ROSTER) for (const w of c.name.split(/\s+/)) words.add(w.toLowerCase());
    words.delete("the");
    const templates = [...Object.values(RACE_LINES).flat(), ...Object.values(FIGHT_LINES).flat(), ...Object.values(SHOTS).flat()];
    for (const t of templates) {
      const plain = t.replace(/\{[A-Za-z]+\}/g, " ").toLowerCase();
      for (const w of words) {
        const re = w.length <= 3 ? new RegExp(`\\b${w}\\b`) : new RegExp(`\\b${w}`);
        assert.ok(!re.test(plain), `"${t}" uses "${w}"`);
      }
    }
  });

  it("has plenty of lines for the frequent moments", () => {
    for (const k of ["off", "lead", "duel", "pass", "move", "gap", "surge", "line", "bell", "order", "straight"]) assert.ok(RACE_LINES[k].length >= 8, `race ${k}: ${RACE_LINES[k].length}`);
    for (const k of ["intro", "big", "combo", "land", "down", "up", "ko", "winner", "control", "slip", "feel"]) assert.ok(FIGHT_LINES[k].length >= 8, `fight ${k}: ${FIGHT_LINES[k].length}`);
  });

  it("has no commentary for Moncock Fight", () => {
    const lu = lineupFor("moncock-fight", hexOf("moncock"));
    assert.deepEqual(callsFor("moncock-fight", fightScript(bytesOf("moncock"), 0), lu), []);
  });
});
