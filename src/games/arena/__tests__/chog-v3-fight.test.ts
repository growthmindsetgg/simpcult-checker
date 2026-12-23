/**
 * Chog Fight v3 (script v5): the generator, the show clock, the commentary and the sound cues, over
 * many real fights. How it ends is drawn at the rates config.CHOG_V3 states (a KO, a pin or a
 * decision, and in which round); the corner rests are 5–8 s; every show fits the live window;
 * the HP, the cards and the ending agree with each other and with the seeded winner; the call is
 * true at the moment it's said and names nobody before the deciding moment (the KO contact, the
 * pin's third slap, the hand raise). (The 3D staging: chog-v3.test.ts. The cutover and the pins of
 * rounds already played: live/__tests__/chog-v3-cutover.test.ts, fight-v2-pins.test.ts.)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { CHOG_V3 } from "../config";
import { PIN_COUNT, fightScriptV3, lineupFor, pinMomentMs, type FightScriptV3 } from "../engine";
import { COMMENTARY, fightCalls, type Call } from "../commentary";
import { FIGHT_LINES } from "../commentary/fightLines";
import { fightCues } from "../ui/conductor";
import { FIGHT_V3, decisionWinner, fightFrame, fightPlan, methodOf, outroMsOf, showDuration } from "../ui/timeline";
import { LIVE } from "../live/schedule";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
const N = 10_000;
const FIGHTS: { s: FightScriptV3; w: number }[] = Array.from({ length: N }, (_, i) => ({ s: fightScriptV3(bytesOf(`chog-v3-fight:${i}`), i % 2), w: i % 2 }));
const NO_WIN = /\b(wins|won|winning|winner|victor|victory)\b(?! (that|the|this) round)/i;
const pct = (n: number, of: number) => (100 * n) / Math.max(1, of);
/** the winner a script itself shows: the KO blow's, the three's, or the cards' */
const shownWinner = (s: FightScriptV3) => {
  if (s.end.how === "decision") return decisionWinner(s.end.cards);
  const last = s.rounds[s.rounds.length - 1].events.at(-1)!;
  return "by" in last ? last.by : -1;
};

describe("Chog Fight v3: how it ends", () => {
  it("draws a KO, a pin or a decision at CHOG_V3's rates (within 3 points over 10k fights), whoever wins", () => {
    const total = CHOG_V3.ending.ko + CHOG_V3.ending.pin + CHOG_V3.ending.decision;
    for (const w of [0, 1, -1]) {
      const set = FIGHTS.filter((f) => w < 0 || f.w === w);
      for (const how of ["ko", "pin", "decision"] as const) {
        const got = pct(set.filter((f) => f.s.end.how === how).length, set.length);
        assert.ok(Math.abs(got - (100 * CHOG_V3.ending[how]) / total) <= 3, `${how} ${got.toFixed(1)}% (winner ${w})`);
      }
    }
  });

  it("stops a KO and a pin in rounds 1–3 at their own rates, and splits about a third of decisions (never a draw)", () => {
    for (const [how, odds] of [["ko", CHOG_V3.koRound], ["pin", CHOG_V3.pinRound]] as const) {
      const set = FIGHTS.filter((f) => f.s.end.how === how);
      const sum = odds.reduce((a, b) => a + b, 0);
      odds.forEach((o, r) => {
        const got = pct(set.filter((f) => f.s.end.how === how && f.s.end.round === r + 1).length, set.length);
        assert.ok(Math.abs(got - (100 * o) / sum) <= 3, `${how} in round ${r + 1}: ${got.toFixed(1)}%`);
      });
    }
    const decisions = FIGHTS.filter((f) => f.s.end.how === "decision");
    const split = pct(decisions.filter((f) => f.s.end.how === "decision" && f.s.end.split).length, decisions.length);
    const want = (100 * (CHOG_V3.split.domination + CHOG_V3.split.comeback + CHOG_V3.split.seesaw + CHOG_V3.split.slugfest)) / 4;
    assert.ok(Math.abs(split - want) <= 4, `split ${split.toFixed(1)}% (want ~${want.toFixed(1)}%)`);
  });

  it("rests 5–8 s between rounds, and every show fits the live window (the constants too)", () => {
    const worst = FIGHT_V3.introMs + FIGHT_V3.rounds * CHOG_V3.roundMs + (FIGHT_V3.rounds - 1) * CHOG_V3.breakMs[1] + Math.max(outroMsOf("ko"), outroMsOf("pin"), outroMsOf("decision"));
    assert.ok(worst <= LIVE.showMaxMs["chog-fight"], `the longest possible show is ${worst} ms`);
    let lo = Infinity;
    let hi = -Infinity;
    for (const { s } of FIGHTS) {
      assert.equal(s.breaks.length, s.rounds.length - 1);
      for (const b of s.breaks) {
        assert.ok(Number.isInteger(b) && b >= CHOG_V3.breakMs[0] && b <= CHOG_V3.breakMs[1], `break ${b}`);
        lo = Math.min(lo, b);
        hi = Math.max(hi, b);
      }
      const ms = showDuration(s);
      assert.ok(ms <= LIVE.showMaxMs["chog-fight"], `show ${ms} ms`);
      const p = fightPlan(s);
      assert.equal(ms, p.total);
      assert.equal(p.total, p.koStart + outroMsOf(s.end.how));
    }
    // the rests use the whole range
    assert.ok(lo < 5100 && hi > 7900, `breaks ${lo}..${hi}`);
  });
});

describe("Chog Fight v3: the script agrees with itself", () => {
  it("tiles every round; a round to its bell is exactly roundMs, a stopped one shorter", () => {
    for (const [i, { s }] of FIGHTS.entries()) {
      s.rounds.forEach((rd, r) => {
        let t = 0;
        for (const e of rd.events) {
          assert.equal(e.at, t, `fight ${i} round ${r}: a gap`);
          assert.ok(e.d > 0, `fight ${i}: a ${e.k} of ${e.d} ms`);
          t += e.d;
        }
        assert.equal(t, rd.ms);
        const stopped = s.end.how !== "decision" && r === s.rounds.length - 1;
        if (stopped) assert.ok(rd.ms <= CHOG_V3.roundMs && rd.ms > 5000, `fight ${i}: a finishing round of ${rd.ms} ms`);
        else assert.equal(rd.ms, CHOG_V3.roundMs, `fight ${i} round ${r + 1}`);
      });
      assert.equal(s.rounds.length, s.end.how === "decision" ? 3 : s.end.round);
    }
  });

  it("ends the way it says, for the seeded winner: the KO blow last, the three last, or the cards", () => {
    for (const [i, { s, w }] of FIGHTS.entries()) {
      const l = 1 - w;
      assert.equal(shownWinner(s), w, `fight ${i}: the script shows ${shownWinner(s)} winning`);
      const p = fightPlan(s);
      const ev = p.events;
      const last = ev[ev.length - 1];
      const kos = ev.filter((e) => (e.k === "strike" || e.k === "flying") && e.ko);
      const threes = ev.filter((e) => e.k === "pin" && e.count === 3);
      assert.deepEqual(s.hp, p.hpAfter[ev.length - 1], `fight ${i}: hp`);
      assert.ok(s.hp[w] > 0, `fight ${i}: the winner on zero`);
      // nobody hits zero before the end
      for (let k = 0; k < ev.length - 1; k++) assert.ok(p.hpAfter[k][l] > 0 && p.hpAfter[k][w] > 0, `fight ${i}: zero before the end`);
      if (s.end.how === "ko") {
        assert.equal(kos.length, 1);
        assert.equal(last, kos[0]);
        assert.equal(s.hp[l], 0);
        assert.equal(threes.length, 0);
      } else if (s.end.how === "pin") {
        assert.equal(kos.length, 0);
        assert.equal(threes.length, 1);
        assert.equal(last, threes[0]);
        assert.ok(last.k === "pin" && last.by === w && s.hp[l] > 0, `fight ${i}: the pin`);
        // a pin comes off a landed move of the winner's: a takedown, a throw or a flying move, maybe ground-and-pound
        const before = ev[ev.length - 2];
        assert.ok((before.k === "takedown" || before.k === "flying" || before.k === "ground") && before.by === w && (before.k === "ground" || before.out === "hit"), `fight ${i}: a pin after ${before.k}`);
      } else {
        assert.equal(kos.length + threes.length, 0);
        assert.ok(s.hp[0] > 0 && s.hp[1] > 0 && s.hp[w] > s.hp[l], `fight ${i}: decision hp ${s.hp}`);
      }
      // near-falls and covers only after a landed move by the one covering; a knockdown always followed by the fall
      ev.forEach((e, k) => {
        if (e.k === "pin") {
          const prev = ev[k - 1];
          assert.ok(prev && prev.k !== "pin" && "by" in prev && prev.by === e.by && (prev.k === "ground" || ((prev.k === "takedown" || prev.k === "flying") && prev.out === "hit")), `fight ${i}: a cover after ${prev?.k}`);
          assert.equal(e.d, PIN_COUNT.firstMs + (e.count - 1) * PIN_COUNT.stepMs + (e.count < 3 ? PIN_COUNT.kickMs : 0) + PIN_COUNT.holdMs);
          assert.equal(e.hit - e.start, pinMomentMs(e.count));
        }
        if ((e.k === "strike" || e.k === "flying") && e.out === "hit" && e.down) {
          const fall = ev[k + 1];
          assert.ok(fall && fall.k === "down" && fall.by === 1 - e.by, `fight ${i}: a knockdown without its count`);
        }
      });
    }
  });

  it("scores a decision from the rounds: 10-9 or 10-8, the winner on two or three cards, a split's deciding card last", () => {
    for (const [i, { s, w }] of FIGHTS.entries()) {
      if (s.end.how !== "decision") continue;
      const cards = s.end.cards;
      assert.equal(cards.length, 3);
      const forW = cards.filter((c) => c[w] > c[1 - w]).length;
      for (const c of cards) {
        assert.notEqual(c[0], c[1], `fight ${i}: a drawn card`);
        assert.ok(Math.max(...c) <= 30 && Math.min(...c) >= 24, `fight ${i}: card ${c}`);
        // three rounds, each 10 to 9 or 8: the round winner's 10s plus the loser's 8s and 9s
        assert.ok(c[0] + c[1] >= 54 && c[0] + c[1] <= 57, `fight ${i}: card ${c}`);
      }
      if (s.end.split) {
        assert.equal(forW, 2, `fight ${i}: split ${JSON.stringify(cards)}`);
        assert.ok(cards[2][w] > cards[2][1 - w], `fight ${i}: the deciding card isn't last`);
      } else assert.equal(forW, 3, `fight ${i}: unanimous ${JSON.stringify(cards)}`);
      // the HP agree with the cards: the winner did more damage
      const p = fightPlan(s);
      const st = p.statsAfter[p.events.length - 1];
      assert.ok(st[w].damage > st[1 - w].damage, `fight ${i}: the loser did more damage`);
    }
  });

  it("is deterministic and reads how it was won (methodOf)", () => {
    for (const [i, { s, w }] of FIGHTS.slice(0, 600).entries()) {
      assert.deepEqual(fightScriptV3(bytesOf(`chog-v3-fight:${i}`), w), s);
      const m = methodOf(s)!;
      if (s.end.how === "ko") assert.match(m, new RegExp(`^KO · R${s.end.round} \\d:\\d\\d$`));
      else if (s.end.how === "pin") assert.match(m, new RegExp(`^PIN · R${s.end.round} \\d:\\d\\d$`));
      else {
        const cards = s.end.cards.map((c) => `${c[w]}-${c[1 - w]}`).join(" ");
        assert.equal(m, `${w === 0 ? "RED" : "BLUE"} BY ${s.end.split ? "SPLIT DECISION" : "DECISION"} · ${cards}`);
      }
    }
  });

  it("gives nothing away on the show clock before the end: no `end`, three rounds scheduled, the clock counting the nominal round", () => {
    for (const { s } of FIGHTS.slice(0, 200)) {
      const p = fightPlan(s);
      for (let ms = 0; ms < p.koHit; ms += 997) {
        const f = fightFrame(s, ms);
        assert.equal(f.end, null);
        assert.equal(f.rounds, 3);
        if (f.phase === "fight") assert.equal(f.roundLength, CHOG_V3.roundMs);
      }
      assert.deepEqual(fightFrame(s, p.koHit).end, s.end);
      // a break counts down to its bell
      p.breakMs.forEach((b, r) => {
        const f = fightFrame(s, p.roundEnd[r] + 1000);
        assert.equal(f.phase, "break");
        assert.equal(f.breakMs, b);
        assert.equal(f.breakLeftMs, b - 1000);
      });
    }
  });
});

/* ── the call ─────────────────────────────────────────────────────────────────────────────── */

const CALLED = Array.from({ length: 240 }, (_, i) => {
  const lu = lineupFor("chog-fight", hexOf(`chog-v3-call:${i}`));
  const { s, w } = FIGHTS[i];
  return { s, w, lu, calls: fightCalls(s, lu) };
});
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const scoreWords = (n: number) => (n >= 30 ? "thirty" : `twenty${n % 10 ? `-${WORDS[n % 10]}` : ""}`);

function wellFormed(calls: Call[], end: number, label: string, pace = 1) {
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    assert.ok(/^[A-Z0-9][A-Za-z0-9 ,.!?'’:…\-]*[.!?…]$/.test(c.text), `${label}: "${c.text}"`);
    assert.ok(c.text.length <= 100 && !/[{}]/.test(c.text), `${label}: "${c.text}"`);
    assert.ok(c.at >= 0 && c.at <= end, `${label}: "${c.text}" at ${c.at} outside the show`);
    assert.ok(c.at + c.hold <= end + (c.priority >= 10 ? COMMENTARY.resultTailMs : COMMENTARY.tailMs) * pace + 1, `${label}: "${c.text}" runs past the show`);
    if (i > 0) assert.ok(c.at >= calls[i - 1].at + calls[i - 1].hold + COMMENTARY.gapMs * pace - 1, `${label}: "${c.text}" overlaps "${calls[i - 1].text}"`);
  }
}

describe("Chog Fight v3: the call", () => {
  it("is clear English, inside the show and spaced out, live and in reduced motion", () => {
    for (const [i, f] of CALLED.entries()) {
      const end = fightPlan(f.s).total;
      wellFormed(f.calls, end, `fight ${i}`);
      if (i < 120) {
        const fast = fightCalls(f.s, f.lu, { pace: 2.5 });
        wellFormed(fast, end, `fast fight ${i}`, 2.5);
        // reduced motion still gets the finish and the winner's name
        const has = (k: string) => fast.filter((c) => c.kind === k);
        const want = f.s.end.how === "ko" ? ["ko", "winner"] : f.s.end.how === "pin" ? ["pin", "winner"] : ["distance", "raise"];
        for (const k of want) assert.equal(has(k).length, 1, `fast fight ${i} (${f.s.end.how}): ${k}`);
        const named = has(f.s.end.how === "decision" ? "raise" : "winner")[0];
        assert.ok(named.lane === f.w && named.text.includes(f.lu.entrants[f.w].name), `fast fight ${i}: "${named.text}"`);
      }
    }
  });

  it("names nobody as the winner before the deciding moment, then calls the true winner once", () => {
    for (const [i, { s, w, lu, calls }] of CALLED.entries()) {
      const p = fightPlan(s);
      const names = lu.entrants.map((e) => e.name);
      for (const c of calls) {
        if (c.at >= p.koHit) continue;
        assert.ok(!NO_WIN.test(c.text), `fight ${i} (${s.end.how}): "${c.text}" at ${c.at}, before ${p.koHit}`);
        assert.ok(!["ko", "winner", "verdict", "replay", "pin", "raise"].includes(c.kind), `fight ${i}: ${c.kind} before the end`);
        // the judges' part of a decision: no name at all until the hand goes up
        if (c.at >= p.koStart) assert.ok(!names.some((n) => c.text.includes(n)), `fight ${i}: "${c.text}" names a fighter before the raise`);
      }
      const kinds = (k: string) => calls.filter((c) => c.kind === k);
      if (s.end.how === "ko") {
        assert.equal(kinds("ko").length, 1);
        assert.equal(kinds("ko")[0].at, Math.round(p.koHit));
        assert.equal(kinds("winner").length, 1);
        assert.ok(kinds("winner")[0].text.includes(names[w]) && kinds("winner")[0].lane === w);
      } else if (s.end.how === "pin") {
        assert.equal(kinds("pin").length, 1, `fight ${i}: pin calls`);
        assert.equal(kinds("pin")[0].at, Math.round(p.koHit), `fight ${i}: the three off its slap`);
        assert.equal(kinds("pin")[0].lane, w);
        const win = kinds("winner");
        assert.ok(win.length === 1 && win[0].pool === "winner.pin" && win[0].lane === w && win[0].text.includes(names[w]), `fight ${i}: the pin's winner`);
        assert.equal(kinds("ko").length, 0);
      } else {
        const raise = kinds("raise");
        assert.equal(raise.length, 1, `fight ${i}: raises`);
        assert.equal(raise[0].at, Math.round(p.koHit));
        assert.ok(raise[0].lane === w && raise[0].text.includes(names[w]), `fight ${i}: "${raise[0].text}"`);
        assert.equal(raise[0].pool, s.end.split ? "raise.split" : "raise");
        assert.equal(kinds("ko").length + kinds("winner").length + kinds("pin").length, 0);
      }
    }
  });

  it("reads the judges' cards in order, each high score first, after the final bell", () => {
    let read = 0;
    let cards = 0;
    for (const [i, { s, calls }] of CALLED.entries()) {
      if (s.end.how !== "decision") continue;
      const p = fightPlan(s);
      assert.ok(calls.some((c) => c.kind === "distance" && c.at >= p.koStart && c.at < p.koStart + 1000), `fight ${i}: the final bell`);
      const said = calls.filter((c) => c.kind === "scorecard");
      cards += 3;
      for (const c of said) {
        const k = p.cardAt.findIndex((t) => c.at >= t && c.at <= t + 200);
        assert.ok(k >= 0, `fight ${i}: "${c.text}" off its card`);
        const card = s.end.cards[k];
        assert.ok(c.text.toLowerCase().includes(`${scoreWords(Math.max(...card))}, ${scoreWords(Math.min(...card))}`), `fight ${i}: "${c.text}" for ${card}`);
        assert.equal(c.pool, k === 2 ? "scorecard.last" : "scorecard");
        read++;
      }
      const sus = calls.filter((c) => c.kind === "suspense");
      for (const c of sus) assert.equal(c.pool, s.end.split ? "suspense.split" : "suspense", `fight ${i}: "${c.text}"`);
    }
    assert.ok(read / cards >= 0.9, `${read} of ${cards} cards read`);
  });

  it("calls the kick-outs and the knockdowns when they happen, about the right fighter", () => {
    let falls = 0;
    let called = 0;
    let downs = 0;
    let downCalls = 0;
    for (const [i, { s, calls }] of CALLED.entries()) {
      const p = fightPlan(s);
      for (const e of p.events) {
        if (e.k === "pin" && e.count < 3) {
          falls++;
          const c = calls.find((x) => x.kind === "nearFall" && x.at >= e.hit && x.at <= e.hit + 500);
          if (c) {
            called++;
            assert.equal(c.lane, 1 - e.by, `fight ${i}: "${c.text}" is about the one kicking out`);
            assert.equal(c.pool, e.count === 2 ? "nearFall" : "nearFall.one");
          }
        }
        if ((e.k === "strike" || e.k === "flying") && e.down) {
          downs++;
          if (calls.some((x) => x.kind === "down" && x.lane === e.by && Math.abs(x.at - e.hit) <= 400)) downCalls++;
        }
      }
      for (const c of calls) {
        if (c.kind === "nearFall") assert.ok(p.events.some((e) => e.k === "pin" && e.count < 3 && c.at >= e.hit && c.at <= e.hit + 500), `fight ${i}: "${c.text}" with no kick-out`);
        if (c.kind === "cover") assert.ok(p.events.some((e) => e.k === "pin" && c.at >= e.start && c.at + c.hold <= e.hit), `fight ${i}: "${c.text}" runs into the count`);
        if (c.kind === "takedown") assert.ok(p.events.some((e) => e.k === "takedown" && e.out === "hit" && e.by === c.lane && c.at >= e.hit && c.at <= e.hit + 500), `fight ${i}: "${c.text}"`);
        if (c.kind === "stuffed") assert.ok(p.events.some((e) => e.k === "takedown" && e.out === "stuffed" && e.by === 1 - c.lane! && c.at >= e.hit && c.at <= e.hit + 600), `fight ${i}: "${c.text}"`);
      }
    }
    assert.ok(falls > 50 && called / falls >= 0.9, `${called} of ${falls} kick-outs called`);
    assert.ok(downs > 100 && downCalls / downs >= 0.95, `${downCalls} of ${downs} knockdowns called`);
  });

  it("calls the cover on most pins (with the move, or on its own), and only a cover that comes", () => {
    let pins = 0;
    let covered = 0;
    for (const [i, { s, calls }] of CALLED.entries()) {
      const ev = fightPlan(s).events;
      ev.forEach((e, k) => {
        if (e.k !== "pin") return;
        pins++;
        const prev = ev[k - 1];
        if (calls.some((c) => (c.pool === "cover" && c.at >= e.start && c.at < e.hit) || ((c.pool === "takedown.cover" || c.pool === "flying.cover") && c.at >= prev.hit && c.at <= prev.hit + 500))) covered++;
      });
      for (const c of calls) {
        if (c.pool !== "takedown.cover" && c.pool !== "flying.cover") continue;
        const k = ev.findIndex((e) => (e.k === "takedown" || e.k === "flying") && c.at >= e.hit && c.at <= e.hit + 500);
        const next = ev[k + 1];
        assert.ok(k >= 0 && next.k === "pin" && next.by === c.lane, `fight ${i}: "${c.text}" with no cover after it`);
      }
    }
    assert.ok(pins > 80 && covered / pins >= 0.65, `${covered} of ${pins} covers called`);
  });

  it("says 'final round' of round three only, and 'ten seconds' only in a round that gets there", () => {
    for (const [i, { s, calls }] of CALLED.entries()) {
      const p = fightPlan(s);
      for (const c of calls) {
        const r = p.roundStart.findLastIndex((t) => t <= c.at);
        if (c.kind === "round") assert.equal(c.pool === "round.last", r === 2, `fight ${i}: "${c.text}" in round ${r + 1}`);
        if (c.kind === "tenSecs") {
          const into = c.at - p.roundStart[r];
          assert.ok(into >= CHOG_V3.roundMs - 10_000 && into <= CHOG_V3.roundMs - 9000, `fight ${i}: "${c.text}" ${into} ms into the round`);
          assert.ok(p.roundEnd[r] >= c.at + c.hold, `fight ${i}: "${c.text}" runs past the round`);
        }
      }
    }
  });

  it("spreads every pool's lines over the shows (the new pools too)", () => {
    const patterns = new Map<string, RegExp>();
    const patternOf = (t: string) => patterns.get(t) ?? patterns.set(t, new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[A-Za-z]+\}/g, "(.+?)")}$`)).get(t)!;
    const uses = new Map<string, Map<string, number>>();
    for (const { calls } of CALLED) {
      for (const c of calls) {
        const tpl = (FIGHT_LINES[c.pool!] ?? []).find((t) => patternOf(t).test(c.text));
        assert.ok(tpl, `"${c.text}" from no template of ${c.pool}`);
        const m = uses.get(c.pool!) ?? new Map<string, number>();
        m.set(tpl, (m.get(tpl) ?? 0) + 1);
        uses.set(c.pool!, m);
      }
    }
    for (const pool of ["takedown", "takedown.cover", "flying.cover", "stuffed", "flying.miss", "nearFall", "nearFall.one", "pin", "winner.pin", "distance", "judges", "scorecard", "scorecard.last", "suspense", "suspense.split", "raise", "raise.split"]) {
      const m = uses.get(pool);
      assert.ok(m, `${pool}: never said`);
      const n = [...m.values()].reduce((a, b) => a + b, 0);
      if (n < 20) continue;
      assert.ok(m.size >= Math.min(4, FIGHT_LINES[pool].length), `${pool}: ${m.size} lines in ${n} uses`);
      assert.ok(Math.max(...m.values()) / n <= 0.4, `${pool}: one line is ${Math.max(...m.values())} of ${n}`);
    }
  });

  it("is deterministic; the pick only adds its own lines, and closes true to the ending", () => {
    for (const [i, { s, w, lu, calls }] of CALLED.slice(0, 120).entries()) {
      assert.deepEqual(fightCalls(s, lu), calls);
      for (const pick of [0, 1]) {
        const withPick = fightCalls(s, lu, { pick });
        assert.deepEqual(withPick.filter((c) => c.kind !== "pick"), calls, `fight ${i}: the pick changed a line`);
        const p = fightPlan(s);
        for (const c of withPick.filter((x) => x.kind === "pick" && x.at >= p.koHit)) {
          if (pick === w) assert.ok(c.text.includes(lu.entrants[w].name) && !/luck|stopped|pinned|short|against/i.test(c.text), `fight ${i}: "${c.text}"`);
          else assert.ok(s.end.how === "ko" || !/stopped|knocked/i.test(c.text), `fight ${i} (${s.end.how}): "${c.text}"`);
        }
        for (const c of withPick.filter((x) => x.kind === "pick" && x.at < p.koHit)) assert.ok(c.at < Math.min(p.koHit, p.koStart) - 3000 + 1, `fight ${i}: "${c.text}" mid-show pick line in the outro`);
      }
      const t = calls.map((c) => c.text);
      assert.equal(new Set(t).size, t.length, `fight ${i}: a line twice`);
    }
  });
});

/* ── the sound ────────────────────────────────────────────────────────────────────────────── */

describe("Chog Fight v3: the sound cues", () => {
  it("slaps the mat on each count of a cover, roars the kick-out, and ends on the right moment", () => {
    for (const { s } of FIGHTS.slice(0, 300)) {
      const p = fightPlan(s);
      const cues = fightCues(s, "chog-fight", true);
      const at = (name: string) => cues.filter((c) => c.name === name).map((c) => c.at);
      for (const e of p.events) {
        if (e.k !== "pin") continue;
        for (let n = 1; n <= Math.min(2, e.count); n++) assert.ok(at(`pin-count:${n}`).includes(e.start + PIN_COUNT.firstMs + (n - 1) * PIN_COUNT.stepMs));
        if (e.count < 3) assert.ok(at("kick-out").includes(e.hit));
      }
      const sting = at("win");
      assert.equal(sting.length, 1);
      assert.ok(sting[0] > p.koHit, "the win sting after the deciding moment");
      if (s.end.how === "pin") {
        assert.deepEqual(at("pin"), [p.koHit]);
        assert.equal(at("ko").length + at("ko-count:1").length, 0);
      } else if (s.end.how === "decision") {
        assert.deepEqual(at("raise"), [p.koHit]);
        assert.deepEqual(at("final-bell"), [p.koStart]);
        assert.deepEqual([1, 2, 3].map((k) => at(`card:${k}`)[0]), p.cardAt);
        assert.equal(at("ko").length, 0);
      } else assert.deepEqual(at("ko"), [p.koHit]);
      assert.equal(cues.filter((c) => c.name === "lose").length, 0);
      assert.equal(fightCues(s, "chog-fight", null).filter((c) => c.name === "win" || c.name === "lose").length, 0);
    }
  });
});
