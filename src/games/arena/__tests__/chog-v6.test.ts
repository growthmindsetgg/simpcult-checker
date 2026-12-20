/**
 * Chog Fight v6 (script v6): the fighters' specialties shape the show, never the winner.
 *  - how it ends follows the WINNER's specialty (config.CHOG_V6), and over real lineups with real
 *    winners (fair.winnerFor) the mix overall stays v5's (KO ~40 / pin ~25 / decision ~35);
 *  - each specialty fights its own way: the wrestler lands the takedowns, the technician the most
 *    (and the lightest) blows at the best accuracy, the striker the heaviest, the high-flyer flies,
 *    off the top rope nearly every time, everybody else rarely;
 *  - every show fits the live window: every round to its bell is exactly CHOG_V3.roundMs and a
 *    stopped one shorter (so at most v5's 109.2 s), whatever the two specialties;
 *  - the script agrees with itself as v5's does (the HP, the ending, the cards, the covers);
 *  - the show clock, the sound and the callouts stage a top-rope move (timeline.TOP_ROPE);
 *  - v6 is frozen (a golden digest), and v5 never gets a top-rope move.
 * (The cutover, the live pins and the dev override: live/__tests__/chog-v6-cutover.test.ts.)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { CHOG_SPECIALTY, CHOG_SPECIALTY_KEYS, CHOG_V3, CHOG_V6, SPECIALTY_INFO, type ChogSpecialty } from "../config";
import { PIN_COUNT, fightScriptV3, fightScriptV6, lineupFor, pinMomentMs, specialtiesOf, type FightScriptV3 } from "../engine";
import { winnerFor } from "../fair";
import { fightCues } from "../ui/conductor";
import { FIGHT_V3, TOP_ROPE, decisionWinner, fightFrame, fightPlan, outroMsOf, ropePartAt, showDuration } from "../ui/timeline";
import { LIVE } from "../live/schedule";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
const pct = (n: number, of: number) => (100 * n) / Math.max(1, of);
const KEYS = CHOG_SPECIALTY_KEYS;
const PAIRS: [ChogSpecialty, ChogSpecialty][] = KEYS.flatMap((a) => KEYS.map((b) => [a, b] as [ChogSpecialty, ChogSpecialty]));
const ending = (s: ChogSpecialty) => CHOG_V6.style[s].ending;

/** N fights with the winner of specialty `s` against every specialty in turn, the winner on either side */
function winsOf(s: ChogSpecialty, n: number, tag = "v6-spec"): { f: FightScriptV3; w: number; spec: [ChogSpecialty, ChogSpecialty] }[] {
  return Array.from({ length: n }, (_, i) => {
    const w = i % 2;
    const other = KEYS[Math.floor(i / 2) % KEYS.length];
    const spec: [ChogSpecialty, ChogSpecialty] = w === 0 ? [s, other] : [other, s];
    return { f: fightScriptV6(bytesOf(`${tag}:${s}:${i}`), w, spec), w, spec };
  });
}
const BY_WINNER = Object.fromEntries(KEYS.map((s) => [s, winsOf(s, 4000)])) as Record<ChogSpecialty, ReturnType<typeof winsOf>>;
/** every pairing, both corners winning */
const ALL = PAIRS.flatMap(([a, b], p) => Array.from({ length: 160 }, (_, i) => ({ f: fightScriptV6(bytesOf(`v6-all:${p}:${i}`), i % 2, [a, b]), w: i % 2, spec: [a, b] as [ChogSpecialty, ChogSpecialty] })));

const shownWinner = (s: FightScriptV3) => {
  if (s.end.how === "decision") return decisionWinner(s.end.cards);
  const last = s.rounds[s.rounds.length - 1].events.at(-1)!;
  return "by" in last ? last.by : -1;
};
const events = (s: FightScriptV3) => s.rounds.flatMap((r) => r.events);

describe("Chog Fight v6: specialties", () => {
  it("every Chog fighter has one, with a label, a few words and one line; the tables add up", () => {
    for (const c of [...new Set(Object.keys(CHOG_SPECIALTY))]) assert.ok(KEYS.includes(CHOG_SPECIALTY[c]), c);
    for (const s of KEYS) {
      const i = SPECIALTY_INFO[s];
      assert.ok(i.label.length >= 5 && i.short.length >= 5 && i.line.length >= 40, s);
      const st = CHOG_V6.style[s];
      assert.equal(st.ending.ko + st.ending.pin + st.ending.decision, 100, `${s}: ending`);
      assert.equal(st.koRound.reduce((a, b) => a + b, 0), 100);
      assert.equal(st.pinRound.reduce((a, b) => a + b, 0), 100);
      assert.equal(Object.values(st.filler).reduce((a, b) => a + b, 0), 100, `${s}: filler`);
      assert.ok(st.blows[0] < st.blows[1] && st.blows[1] < st.blows[2] && st.blows[2] < 1);
    }
  });
});

describe("Chog Fight v6: how it ends", () => {
  it("follows the winner's specialty: its KO / pin / decision rates within 2.5 points (4,000 wins each), and its KO and pin rounds within 4", () => {
    for (const s of KEYS) {
      const set = BY_WINNER[s];
      for (const how of ["ko", "pin", "decision"] as const) {
        const got = pct(set.filter((x) => x.f.end.how === how).length, set.length);
        assert.ok(Math.abs(got - ending(s)[how]) <= 2.5, `${s}: ${how} ${got.toFixed(1)}% (want ${ending(s)[how]})`);
      }
      for (const [how, odds] of [["ko", CHOG_V6.style[s].koRound], ["pin", CHOG_V6.style[s].pinRound]] as const) {
        const fin = set.filter((x) => x.f.end.how === how);
        if (fin.length < 400) continue; // a striker's pins, a wrestler's KOs: too few to read rounds from
        odds.forEach((o, r) => {
          const got = pct(fin.filter((x) => x.f.end.how === how && x.f.end.round === r + 1).length, fin.length);
          assert.ok(Math.abs(got - o) <= 4, `${s}: ${how} in round ${r + 1}: ${got.toFixed(1)}% (want ${o})`);
        });
      }
    }
  });

  it("over real lineups with real winners (fair.winnerFor), the mix overall stays v5's: KO 40 / pin 25 / decision 35 within 2.5", async () => {
    const N = 12_000;
    const n = { ko: 0, pin: 0, decision: 0 };
    const want = { ko: 0, pin: 0, decision: 0 };
    for (let i = 0; i < N; i++) {
      const seed = hexOf(`v6-real:${i}`);
      const lineup = lineupFor("chog-fight", hexOf(seed));
      const w = await winnerFor("chog-fight", lineup, seed, `v6-real-client`, i);
      const spec = specialtiesOf(lineup);
      const s = fightScriptV6(bytesOf(`v6-real-script:${i}`), w, spec);
      n[s.end.how]++;
      for (const how of ["ko", "pin", "decision"] as const) want[how] += ending(spec[w])[how] / 100;
    }
    for (const how of ["ko", "pin", "decision"] as const) {
      const got = pct(n[how], N);
      assert.ok(Math.abs(got - CHOG_V3.ending[how]) <= 2.5, `${how} ${got.toFixed(1)}% overall (v5: ${CHOG_V3.ending[how]})`);
      assert.ok(Math.abs(got - pct(want[how], N)) <= 1.5, `${how} ${got.toFixed(1)}% against the tables' ${pct(want[how], N).toFixed(1)}%`);
    }
  });
});

describe("Chog Fight v6: each specialty fights its own way", () => {
  type Tally = { fights: number; fly: number; top: number; tdLanded: number; gnp: number; landed: number; thrown: number; dmg: number };
  const tally = Object.fromEntries(KEYS.map((s) => [s, { fights: 0, fly: 0, top: 0, tdLanded: 0, gnp: 0, landed: 0, thrown: 0, dmg: 0 }])) as Record<ChogSpecialty, Tally>;
  for (const { f, spec } of ALL) {
    tally[spec[0]].fights++;
    tally[spec[1]].fights++;
    for (const e of events(f)) {
      if (!("by" in e)) continue;
      const t = tally[spec[e.by]];
      if (e.k === "flying") {
        t.fly++;
        if (e.top) t.top++;
      } else if (e.k === "takedown" && e.out === "hit") t.tdLanded++;
      else if (e.k === "ground") t.gnp++;
      else if (e.k === "strike") {
        t.thrown++;
        if (e.out === "hit") {
          t.landed++;
          t.dmg += e.dmg;
        }
      }
    }
  }
  const per = (s: ChogSpecialty, k: keyof Tally) => tally[s][k] / tally[s].fights;
  const others = (s: ChogSpecialty) => KEYS.filter((x) => x !== s);

  it("the high-flyer goes up top: about 2 top-rope moves a fight, at its TOP share; everybody else rarely (under 1 in 10 fights)", () => {
    assert.ok(per("high-flyer", "top") >= 1.5, `high-flyer: ${per("high-flyer", "top").toFixed(2)} top-rope moves a fight`);
    for (const s of KEYS) {
      const share = pct(tally[s].top, tally[s].fly);
      // a few come back down to fit a crowded round, never more
      assert.ok(share <= 100 * CHOG_V6.style[s].top + 3 && share >= 100 * CHOG_V6.style[s].top - 8, `${s}: ${share.toFixed(1)}% of its flying moves off the top (TOP ${CHOG_V6.style[s].top})`);
      if (s !== "high-flyer") assert.ok(per(s, "top") < 0.1, `${s}: ${per(s, "top").toFixed(3)} top-rope moves a fight`);
    }
    for (const s of others("high-flyer")) assert.ok(per("high-flyer", "fly") > 4 * per(s, "fly"), `the high-flyer flies more than the ${s}`);
  });

  it("the wrestler lands the most takedowns, the brawler the most ground-and-pound", () => {
    for (const s of others("wrestler")) assert.ok(per("wrestler", "tdLanded") > per(s, "tdLanded"), `wrestler ${per("wrestler", "tdLanded").toFixed(2)} vs ${s} ${per(s, "tdLanded").toFixed(2)}`);
    for (const s of others("brawler")) assert.ok(per("brawler", "gnp") > per(s, "gnp"), `brawler ${per("brawler", "gnp").toFixed(2)} vs ${s} ${per(s, "gnp").toFixed(2)}`);
  });

  it("the technician lands the most blows, the lightest, at the best accuracy; the striker's blows are the heaviest", () => {
    const acc = (s: ChogSpecialty) => tally[s].landed / tally[s].thrown;
    const power = (s: ChogSpecialty) => tally[s].dmg / tally[s].landed;
    for (const s of others("technician")) {
      assert.ok(per("technician", "landed") > per(s, "landed"), `technician lands ${per("technician", "landed").toFixed(2)} vs ${s} ${per(s, "landed").toFixed(2)}`);
      assert.ok(acc("technician") > acc(s), `technician accuracy ${acc("technician").toFixed(3)} vs ${s} ${acc(s).toFixed(3)}`);
      assert.ok(power("technician") < power(s), `technician ${power("technician").toFixed(2)} a blow vs ${s} ${power(s).toFixed(2)}`);
    }
    for (const s of others("striker")) assert.ok(power("striker") > power(s), `striker ${power("striker").toFixed(2)} a blow vs ${s} ${power(s).toFixed(2)}`);
  });
});

describe("Chog Fight v6: every show fits the live window", () => {
  it("the constants: the longest possible show is v5's 109.2 s, inside showMaxMs", () => {
    const worst = FIGHT_V3.introMs + FIGHT_V3.rounds * CHOG_V3.roundMs + (FIGHT_V3.rounds - 1) * CHOG_V3.breakMs[1] + Math.max(outroMsOf("ko"), outroMsOf("pin"), outroMsOf("decision"));
    assert.equal(worst, 109_200);
    assert.ok(worst <= LIVE.showMaxMs["chog-fight"]);
    // a top-rope beat is the longest beat there is, and still a fraction of a round
    assert.ok(CHOG_V6.topMs[1] <= CHOG_V3.roundMs / 5 && CHOG_V6.plainFlyMs <= CHOG_V6.flyMs[1]);
  });

  it("every round to its bell is exactly roundMs, a stopped one shorter: every pairing, and the heaviest (two high-flyers, two wrestlers) over 20,000 more", () => {
    const heavy = (["high-flyer", "wrestler", "brawler"] as const).flatMap((a) => (["high-flyer", "wrestler"] as const).map((b) => [a, b] as [ChogSpecialty, ChogSpecialty]));
    const extra = Array.from({ length: 20_000 }, (_, i) => ({ f: fightScriptV6(bytesOf(`v6-heavy:${i}`), i % 2, heavy[i % heavy.length]), w: i % 2 }));
    let worst = 0;
    for (const [i, { f }] of [...ALL, ...extra].entries()) {
      f.rounds.forEach((rd, r) => {
        let t = 0;
        for (const e of rd.events) {
          assert.equal(e.at, t, `fight ${i} round ${r}: a gap`);
          assert.ok(e.d > 0);
          t += e.d;
        }
        assert.equal(t, rd.ms);
        const stopped = f.end.how !== "decision" && r === f.rounds.length - 1;
        if (stopped) assert.ok(rd.ms <= CHOG_V3.roundMs - 300 && rd.ms > 5000, `fight ${i}: a finishing round of ${rd.ms} ms`);
        else assert.equal(rd.ms, CHOG_V3.roundMs, `fight ${i} round ${r + 1}`);
      });
      for (const b of f.breaks) assert.ok(b >= CHOG_V3.breakMs[0] && b <= CHOG_V3.breakMs[1]);
      const ms = showDuration(f);
      assert.equal(ms, fightPlan(f).koStart + outroMsOf(f.end.how));
      worst = Math.max(worst, ms);
    }
    assert.ok(worst <= 109_200 && worst <= LIVE.showMaxMs["chog-fight"], `the longest v6 show: ${worst} ms`);
  });

  it("a top-rope move is a top-rope beat (CHOG_V6.topMs); a flying move brought down off the top is a plain one", () => {
    let tops = 0;
    for (const { f } of ALL)
      for (const e of events(f)) {
        if ("top" in e) assert.equal(e.k, "flying", "only a flying move comes off the top rope");
        if (e.k !== "flying") continue;
        if (e.top) {
          tops++;
          assert.ok(e.d >= CHOG_V6.topMs[0] && e.d <= CHOG_V6.topMs[1], `a top-rope beat of ${e.d} ms`);
        } else assert.ok(e.d === CHOG_V6.plainFlyMs || (e.d >= CHOG_V6.flyMs[0] && e.d <= CHOG_V6.flyMs[1]), `a flying beat of ${e.d} ms`);
      }
    assert.ok(tops > 1000, `${tops} top-rope moves`);
  });
});

describe("Chog Fight v6: the script agrees with itself", () => {
  it("ends the way it says for the seeded winner: the HP, the KO, the three, the cards; covers after landed moves; a knockdown and its count", () => {
    for (const [i, { f, w, spec }] of ALL.entries()) {
      const l = 1 - w;
      assert.equal(f.v, 6);
      assert.deepEqual(f.spec, spec);
      assert.equal(shownWinner(f), w, `fight ${i}: the script shows ${shownWinner(f)} winning`);
      const p = fightPlan(f);
      const ev = p.events;
      assert.ok(p.v3 && p.v6);
      assert.deepEqual(p.spec, spec);
      assert.deepEqual(f.hp, p.hpAfter[ev.length - 1], `fight ${i}: hp`);
      for (let k = 0; k < ev.length - 1; k++) assert.ok(p.hpAfter[k][l] > 0 && p.hpAfter[k][w] > 0, `fight ${i}: zero before the end`);
      const kos = ev.filter((e) => (e.k === "strike" || e.k === "flying") && e.ko);
      const threes = ev.filter((e) => e.k === "pin" && e.count === 3);
      if (f.end.how === "ko") {
        assert.equal(kos.length, 1);
        assert.equal(ev.at(-1), kos[0]);
        assert.equal(f.hp[l], 0);
        assert.equal(f.end.round, f.rounds.length);
      } else if (f.end.how === "pin") {
        assert.equal(kos.length, 0);
        assert.equal(threes.length, 1);
        assert.equal(ev.at(-1), threes[0]);
        const before = ev[ev.length - 2];
        assert.ok((before.k === "takedown" || before.k === "flying" || before.k === "ground") && before.by === w && (before.k === "ground" || before.out === "hit"), `fight ${i}: a pin after ${before.k}`);
      } else {
        assert.equal(kos.length + threes.length, 0);
        assert.equal(f.rounds.length, 3);
        assert.ok(f.hp[0] > 0 && f.hp[1] > 0 && f.hp[w] > f.hp[l], `fight ${i}: decision hp ${f.hp}`);
        assert.equal(f.end.cards.length, 3);
        for (const c of f.end.cards) assert.notEqual(c[0], c[1], "never a draw on a card");
        assert.equal(f.end.cards.filter((c) => c[w] > c[l]).length >= 2, true);
        if (f.end.split) assert.ok(f.end.cards.at(-1)![w] > f.end.cards.at(-1)![l], "a split's deciding card is read last");
      }
      ev.forEach((e, k) => {
        if (e.k === "pin") {
          const prev = ev[k - 1];
          assert.ok(prev && prev.k !== "pin" && "by" in prev && prev.by === e.by && (prev.k === "ground" || ((prev.k === "takedown" || prev.k === "flying") && prev.out === "hit")), `fight ${i}: a cover after ${prev?.k}`);
          assert.equal(e.hit - e.start, pinMomentMs(e.count));
          assert.ok(e.d === PIN_COUNT.firstMs + (e.count - 1) * PIN_COUNT.stepMs + (e.count < 3 ? PIN_COUNT.kickMs : 0) + PIN_COUNT.holdMs);
        }
        if ((e.k === "strike" || e.k === "flying") && e.out === "hit" && e.down) {
          const fall = ev[k + 1];
          assert.ok(fall && fall.k === "down" && fall.by === 1 - e.by, `fight ${i}: a knockdown without its count`);
        }
      });
    }
  });

  it("is a pure function of its bytes, winner and specialties; the specialties never change who wins", () => {
    for (let i = 0; i < 50; i++) {
      const b = bytesOf(`v6-pure:${i}`);
      const [a, c] = PAIRS[i % PAIRS.length];
      assert.deepEqual(fightScriptV6(b, i % 2, [a, c]), fightScriptV6(b, i % 2, [a, c]));
      for (const [x, y] of PAIRS) assert.equal(shownWinner(fightScriptV6(b, i % 2, [x, y])), i % 2);
    }
  });

  it("v5 never comes off the top rope (and is not v6)", () => {
    for (let i = 0; i < 2000; i++) {
      const s = fightScriptV3(bytesOf(`chog-v3-fight:${i}`), i % 2);
      assert.equal(s.v, 5);
      assert.equal(s.spec, undefined);
      for (const e of events(s)) assert.ok(!("top" in e), "a top-rope move in a v5 fight");
      assert.equal(fightPlan(s).v6, false);
    }
  });
});

describe("Chog Fight v6: the show clock, the sound and the callouts", () => {
  const sample = ALL.filter(({ f }) => events(f).some((e) => e.k === "flying" && e.top)).slice(0, 400);

  it("a top-rope move goes to the corner, up the ropes, sits on top and leaps, in that order, then lands at its contact", () => {
    assert.deepEqual([0, 0.26, 0.27, 0.57, 0.58, 0.66, 0.67, 0.99, 1].map(ropePartAt), ["corner", "corner", "climb", "climb", "perch", "perch", "leap", "leap", null]);
    for (const { f } of sample.slice(0, 120)) {
      const p = fightPlan(f);
      for (const e of p.events) {
        if (e.k !== "flying" || !e.top) continue;
        const seen: string[] = [];
        for (let ms = e.start; ms < e.end; ms += 40) {
          const fr = fightFrame(f, ms);
          if (fr.phase !== "fight" || !fr.move || fr.move.i !== e.i) continue;
          assert.equal(fr.move.top, true);
          const part = fr.move.rope ?? "landed";
          if (seen.at(-1) !== part) seen.push(part);
          assert.equal(fr.move.past, ms >= e.hit);
          assert.equal(fr.move.rope === null, ms >= e.hit);
        }
        assert.deepEqual(seen, ["corner", "climb", "perch", "leap", "landed"]);
      }
    }
  });

  it("sounds the climb and the leap at TOP_ROPE's moments (a dive that ends it too), never the plain take-off; v5 is as it was", () => {
    for (const { f } of sample) {
      const p = fightPlan(f);
      const cues = fightCues(f, "chog-fight", true);
      const at = (name: string) => cues.filter((c) => c.name === name).map((c) => c.at);
      const tops = p.events.filter((e): e is typeof e & { k: "flying" } => e.k === "flying" && !!e.top);
      const plain = p.events.filter((e) => e.k === "flying" && !e.top && !e.ko);
      assert.deepEqual(at("rope-climb"), tops.map((e) => e.start + Math.round((e.hit - e.start) * TOP_ROPE.corner)));
      assert.deepEqual(at("top-leap"), tops.map((e) => e.start + Math.round((e.hit - e.start) * TOP_ROPE.perch)));
      assert.equal(at("fly").length, plain.length);
      for (const e of tops) assert.ok(e.hit - e.start >= 1500, "time for the climb and the leap before the contact");
    }
    for (let i = 0; i < 300; i++) {
      const s = fightScriptV3(bytesOf(`chog-v3-fight:${i}`), i % 2);
      const names = fightCues(s, "chog-fight", true).map((c) => c.name);
      assert.ok(!names.includes("rope-climb") && !names.includes("top-leap"));
    }
  });

  it("calls a landed top-rope move by its name off the top", () => {
    let n = 0;
    for (const { f } of sample) {
      const p = fightPlan(f);
      for (const e of p.events) {
        if (e.k !== "flying" || !e.top || e.out !== "hit" || e.down || e.ko) continue;
        const c = fightFrame(f, e.hit + 20).callout;
        if (!c || c.at !== e.hit) continue;
        assert.match(c.text, /TOP/);
        n++;
      }
    }
    assert.ok(n > 50, `${n} top-rope callouts`);
  });
});

describe("Chog Fight v6 is frozen", () => {
  it("golden: 25 pairings × 16 fights, either corner winning (every field, the show length)", () => {
    const h = createHash("sha256");
    PAIRS.forEach(([a, b], p) => {
      for (let i = 0; i < 16; i++) {
        const s = fightScriptV6(bytesOf(`chog-v6-golden:${p}:${i}`), i % 2, [a, b]);
        h.update(JSON.stringify([p, i, s, showDuration(s)]));
      }
    });
    assert.equal(h.digest("hex"), "a447491a625085c980fa150a81a981d8b4b752313a1efdead40c2c68d3ad3369");
  });
});

