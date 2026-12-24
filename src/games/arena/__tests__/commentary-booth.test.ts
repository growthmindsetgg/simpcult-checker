/**
 * The two-person booth (commentary/booth.ts, v0.6): every show is called by a play-by-play voice
 * and an analyst (the "colour" voice), named per booth (COMMENTARY.booth.crew). Checked over many
 * seeded shows of every booth (the Derby, Chog Fight v2 / v3 / v6, Moncock Fight, the ring walks):
 *  - every call has a voice, its booth's speaker for that voice, and an energy;
 *  - the analyst never talks over a big moment (never at peak, never in a knockdown's count, a
 *    cover, a climb to the top rope or the finish, always a clear beat before a peak);
 *  - peaks only at the big moments;
 *  - the two alternate (COMMENTARY.booth.maxRun), the play-by-play's peaks aside;
 *  - nothing speaks to the viewer, the boost call included;
 *  - the top rope is only ever said of a move with `top` (Chog v6), and a hand-made `top` move is
 *    called up top;
 *  - a fighter's specialty is the analyst's when it has one, and nothing breaks when it hasn't;
 *  - a hand-over is always answered; everything is deterministic.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript, fightScriptV3, fightScriptV6, lineupFor, lineupForDerbyV4, raceScriptV4, raceScriptV5, specialtiesOf, type FightScriptV3, type Lineup } from "../engine";
import { boostCall, boostLines, COMMENTARY, crewFor, fightCalls, raceCalls, walkoutCalls, type Call } from "../commentary";
import { asSpecialty, crewOf, energyOf, momentOf, specialtiesFor, type BoothKey } from "../commentary/booth";
import { speakMs } from "../commentary/core";
import { FIGHT_LINES } from "../commentary/fightLines";
import { BOXING_LINES } from "../commentary/boxingLines";
import { RACE_LINES } from "../commentary/raceLines";
import { WALKOUT_LINES } from "../commentary/walkoutLines";
import { fightPlan } from "../ui/timeline";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
const VIEWER = /\b(you|your|you're|yours)\b|great call|\bbets?\b|\bcash it\b/i;
const TOPROPE = /top rope|up top|off the top|climbs? the corner/i;
const WINS = /\b(wins?|won|winner|winning|victor|victory)\b/i;
const B = COMMENTARY.booth;

type Show = { booth: BoothKey; game: string; tag: string; calls: Call[]; pace: number; script?: unknown; lu: Lineup };
const N = 80;
const shows: Show[] = [];
for (let i = 0; i < N; i++) {
  const lu = lineupForDerbyV4(hexOf(`booth-lineup:${i}`));
  const n = lu.entrants.length;
  // half on v4's oval, half on v5's
  const s = (i % 2 ? raceScriptV5 : raceScriptV4)(bytesOf(`booth-race:${i}`), i % n, n, lu.entrants.map((e) => e.style ?? "stalker"));
  shows.push({ booth: "race", game: "molandak-race", tag: `race ${i}`, calls: raceCalls(s, lu), pace: 1, script: s, lu });
}
for (let i = 0; i < N; i++) {
  const lu = lineupFor("chog-fight", hexOf(`booth-chog:${i}`));
  const pace = i % 5 === 4 ? 2.5 : 1;
  const v2 = fightScript(bytesOf(`booth-chog-v2:${i}`), i % 2);
  const v3 = fightScriptV3(bytesOf(`booth-chog-v3:${i}`), i % 2);
  const v6 = fightScriptV6(bytesOf(`booth-chog-v6:${i}`), i % 2, specialtiesOf(lu));
  shows.push({ booth: "fightNight", game: "chog-fight", tag: `chog v2 ${i}`, calls: fightCalls(v2, lu, { pace }), pace, script: v2, lu });
  shows.push({ booth: "fightNight", game: "chog-fight", tag: `chog v3 ${i}`, calls: fightCalls(v3, lu, { pace }), pace, script: v3, lu });
  shows.push({ booth: "fightNight", game: "chog-fight", tag: `chog v6 ${i}`, calls: fightCalls(v6, lu, { pace }), pace, script: v6, lu });
  shows.push({ booth: "walkout", game: "chog-fight", tag: `walkout ${i}`, calls: walkoutCalls(lu, { slot: i }), pace: 1, lu });
  const ml = lineupFor("moncock-fight", hexOf(`booth-moncock:${i}`));
  const mv = fightScript(bytesOf(`booth-moncock-script:${i}`), i % 2);
  shows.push({ booth: "boxing", game: "moncock-fight", tag: `moncock ${i}`, calls: fightCalls(mv, ml, { pace }), pace, script: mv, lu: ml });
}
const of = (b: BoothKey) => shows.filter((s) => s.booth === b);
const woven = (c: Call) => c.kind === "colour" || c.kind === "throw";

/** the pools whose moments are the big ones: the only calls said at peak */
const BIG: Record<BoothKey, ReadonlySet<string>> = {
  // the finish: the last strides, the line, the photo, the result; a lead change, a duel, a surge or a
  // level field in the straight; the bell with nothing between them
  race: new Set(["lead.late", "duel", "nearLine", "nearLine.level", "nearLine.closing", "line", "line.wide", "line.wire", "line.fav", "line.outsider", "line.fromBack", "photo", "result", "photoQuick", "surge.home", "straight.level", "bell.level"]),
  // knockdowns, the KO and the winner, the pin and a kick-out at two, the hand raise, a top-rope
  // landing, a takeover
  fightNight: new Set(["down", "down.again", "ko", "winner", "winner.pin", "pin", "nearFall", "raise", "raise.split", "flying.top", "flying.top.cover", "control"]),
  boxing: new Set(["down", "down.again", "ko", "winner", "control"]),
  walkout: new Set(),
};

describe("the two-person booth: who says it", () => {
  it("gives every call a voice, its booth's commentator for that voice, and an energy", () => {
    for (const sh of shows) {
      const crew = crewOf(sh.booth);
      for (const c of sh.calls) {
        assert.ok(c.voice === "pbp" || c.voice === "colour", `${sh.tag} ${c.pool}: voice ${c.voice}`);
        assert.equal(c.speaker, crew[c.voice].name, `${sh.tag} ${c.pool}`);
        assert.ok(c.energy === "calm" || c.energy === "build" || c.energy === "peak", `${sh.tag} ${c.pool}: energy ${c.energy}`);
        assert.equal(c.energy, energyOf(c, c.voice), `${sh.tag} ${c.pool}: the energy follows the intensity`);
      }
    }
    // and the viewer's own lines, when a pick is passed (the ticker never does; other callers may)
    const f = shows.find((s) => s.tag === "chog v3 3")!;
    for (const c of fightCalls(f.script as FightScriptV3, f.lu, { pick: 0 })) assert.ok(c.voice && c.speaker && c.energy, `${c.pool}`);
    const r = shows.find((s) => s.tag === "race 3")!;
    for (const c of raceCalls(r.script as never, r.lu, { pick: 1 })) assert.ok(c.voice && c.speaker && c.energy, `${c.pool}`);
  });

  it("names its people: a man and a woman at fight night and the Derby, two different men in the pit, nobody from the rosters", () => {
    const names = (["race", "fightNight", "boxing"] as const).flatMap((b) => [crewOf(b).pbp, crewOf(b).colour]);
    assert.equal(new Set(names.map((p) => p.name)).size, 6, "six different people");
    assert.deepEqual([crewOf("fightNight").pbp.gender, crewOf("fightNight").colour.gender], ["male", "female"]);
    assert.deepEqual([crewOf("boxing").pbp.gender, crewOf("boxing").colour.gender], ["male", "male"]);
    assert.equal(crewOf("race").pbp.gender, "male");
    assert.deepEqual(crewFor("chog-fight"), crewOf("fightNight"));
    assert.deepEqual(crewFor("moncock-fight"), crewOf("boxing"));
    assert.deepEqual(crewFor("molandak-race"), crewOf("race"));
    assert.equal(crewOf("walkout"), crewOf("fightNight"), "the ring walks are fight night's crew");
    const roster = new Set(shows.flatMap((s) => s.lu.entrants.map((e) => e.name.toLowerCase())));
    for (const p of names) for (const w of p.name.toLowerCase().split(" ")) assert.ok(![...roster].some((r) => r.split(" ").includes(w)), `${p.name} shares a word with a fighter or runner`);
  });

  it("has both voices in every fight that goes past round one, and the analyst in most races", () => {
    const fights = shows.filter((s) => s.booth === "fightNight" || s.booth === "boxing");
    let quiet = 0;
    for (const sh of fights) {
      const fin = sh.calls.find((x) => /^(ko|pin|distance)$/.test(x.pool!))?.at ?? Infinity;
      const colour = sh.calls.filter((c) => c.voice === "colour" && c.at < fin);
      if (colour.length) continue;
      quiet++;
      // (a fight stopped inside round one can be over before there's a silence to speak in, and the
      // reduced-motion pace leaves less room)
      if (sh.pace === 1) assert.ok(!sh.calls.some((c) => c.pool === "round.mid" || c.pool === "round.last"), `${sh.tag}: the analyst never speaks before the finish`);
    }
    assert.ok(quiet <= fights.length * 0.05, `${quiet} of ${fights.length} fights without the analyst`);
    const races = of("race");
    const withColour = races.filter((s) => s.calls.some((c) => c.voice === "colour")).length;
    assert.ok(withColour >= 0.75 * races.length, `the analyst in ${withColour} of ${races.length} races`);
    // and fights hear the analyst a good share of the time
    for (const b of ["fightNight", "boxing"] as const) {
      const all = of(b).flatMap((s) => s.calls);
      const share = all.filter((c) => c.voice === "colour").length / all.length;
      assert.ok(share >= 0.15 && share <= 0.45, `${b}: the analyst says ${share.toFixed(2)} of the lines`);
    }
  });

  it("answers every hand-over: the play-by-play's throw is followed straight away by the analyst", () => {
    let throws = 0;
    for (const sh of shows) {
      sh.calls.forEach((c, i) => {
        if (c.pool !== "throw") return;
        throws++;
        const next = sh.calls[i + 1];
        assert.equal(c.voice, "pbp", `${sh.tag}: the throw is the play-by-play's`);
        assert.ok(next && next.voice === "colour" && /^(colour\.read|card|stats|accuracy)/.test(next.pool!), `${sh.tag}: "${c.text}" answered by ${next?.pool}`);
        assert.ok(next.at - (c.at + c.hold) <= COMMENTARY.rhythm.answer[1] * sh.pace + 2, `${sh.tag}: the answer comes straight after`);
        assert.ok(!c.text.includes(crewOf(sh.booth).pbp.short), "nobody hands over to themselves");
      });
      // nobody says their own name
      for (const c of sh.calls) assert.ok(!new RegExp(`\\b${crewOf(sh.booth)[c.voice!].short}\\b`).test(c.text), `${sh.tag}: ${c.speaker} says "${c.text}"`);
    }
    assert.ok(throws >= 40, `${throws} hand-overs`);
  });

  it("leaves the action to the play-by-play: the analyst never calls a blow, a takedown, a knockdown or the clock", () => {
    // the analyst's lines: its own pools, and the observations either voice may say
    for (const sh of shows) {
      const v = B.voices[sh.booth];
      const own = new Set<string>([...v.colour, ...v.swing]);
      for (const c of sh.calls) {
        if (c.voice !== "colour") continue;
        assert.ok(own.has(c.pool!) || c.pool!.startsWith("colour."), `${sh.tag}: the analyst says ${c.pool}: "${c.text}"`);
      }
    }
    // and never just echoes the play-by-play: not the same line, nor the same opening as the line it answers
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z ]/g, "").trim();
    for (const sh of shows) {
      const said = new Set(sh.calls.filter((c) => c.voice === "pbp").map((c) => norm(c.text)));
      sh.calls.forEach((c, i) => {
        if (c.voice !== "colour" || !i) return;
        assert.ok(!said.has(norm(c.text)), `${sh.tag}: the analyst echoes "${c.text}"`);
        const prev = norm(sh.calls[i - 1].text).split(" ").slice(0, 4).join(" ");
        if (prev.split(" ").length === 4) assert.notEqual(norm(c.text).split(" ").slice(0, 4).join(" "), prev, `${sh.tag}: "${c.text}" after "${sh.calls[i - 1].text}"`);
      });
    }
    const action = ["land", "big", "combo", "block", "slip", "whiff", "tenSecs", "takedown", "stuffed", "ground", "flying", "flying.miss", "down", "up", "ko", "pin", "hurt", "control", "cover", "nearFall"];
    for (const b of ["fightNight", "boxing"] as const) for (const p of action) assert.ok(!(B.voices[b].swing as readonly string[]).includes(p) && !(B.voices[b].colour as readonly string[]).includes(p), `${b}: ${p} is the play-by-play's`);
  });
});

describe("the two-person booth: the analyst never steps on a big moment", () => {
  it("is never at peak, never overlaps a line, and leaves a clear beat before every peak", () => {
    for (const sh of shows) {
      const gap = COMMENTARY.gapMs * sh.pace;
      const clear = B.clearMs * sh.pace;
      sh.calls.forEach((c, i) => {
        const next = sh.calls[i + 1];
        if (i) assert.ok(c.at >= sh.calls[i - 1].at + sh.calls[i - 1].hold, `${sh.tag}: "${c.text}" talks over the line before`);
        if (c.voice !== "colour" || !next) return;
        assert.notEqual(c.energy, "peak", `${sh.tag}: the analyst at peak: "${c.text}"`);
        if (next.energy === "peak") assert.ok(next.at - (c.at + c.hold) >= gap + clear - 2, `${sh.tag}: "${c.text}" runs into the peak "${next.text}"`);
        // a thought cut off by the action is the exception: the next call lands right on it (never a peak: above)
        if (c.pool === "colour.cut") return;
        // a woven line also keeps clear of the play-by-play's surge (its own second thought may follow an "Ohh!")
        if (woven(c) && next.voice === "pbp" && next.intensity >= 2) assert.ok(next.at - (c.at + c.hold) >= gap + clear - 2, `${sh.tag}: "${c.text}" runs into "${next.text}"`);
      });
    }
  });

  it("starts a thought the action cuts off now and then: straight into the next call, once or twice a show at most, unfinished", () => {
    let cuts = 0;
    for (const sh of shows) {
      const mine = sh.calls.filter((c) => c.pool === "colour.cut");
      cuts += mine.length;
      assert.ok(mine.length <= COMMENTARY.rhythm.maxCuts[sh.booth], `${sh.tag}: ${mine.length} thoughts cut off`);
      for (const c of mine) {
        assert.match(c.text, /…$/, `${sh.tag}: "${c.text}" is unfinished`);
        const next = sh.calls[sh.calls.indexOf(c) + 1];
        assert.ok(next && next.voice === "pbp" && next.energy !== "peak", `${sh.tag}: "${c.text}" is cut off by ${next?.pool}`);
        assert.ok(next.at - (c.at + c.hold) <= COMMENTARY.gapMs * sh.pace + 2, `${sh.tag}: the action lands right on it`);
      }
    }
    assert.ok(cuts >= 30, `${cuts} thoughts cut off in ${shows.length} shows`);
  });

  it("calls back only to what this booth really said earlier in the show, once each", () => {
    let backs = 0;
    const from: Record<string, (c: Call) => boolean> = {
      "colour.back.right": (c) => c.pool === "colour.read",
      "colour.back.wrong": (c) => c.pool === "colour.read",
      "colour.back.down": (c) => c.kind === "down",
      "colour.back.near": (c) => c.pool === "nearFall",
      "colour.back.miss": (c) => /^flying(\.top)?\.miss$/.test(c.pool!),
      "colour.back.hurt": (c) => c.kind === "hurt",
      "colour.back.big": (c) => c.pool === "big",
      "colour.back.led": (c) => c.pool === "early",
      "colour.back.move": (c) => c.kind === "move",
    };
    for (const sh of shows) {
      sh.calls.forEach((c, i) => {
        if (!c.pool!.startsWith("colour.back.")) return;
        backs++;
        assert.ok(sh.calls.slice(0, i).some((x) => from[c.pool!](x) && x.lane === c.lane), `${sh.tag}: "${c.text}" calls back to nothing`);
        assert.ok(!sh.calls.slice(0, i).some((x) => x.pool === c.pool), `${sh.tag}: "${c.text}": the same callback twice`);
      });
    }
    assert.ok(backs >= 30, `${backs} callbacks`);
  });

  it("stays out of a knockdown's count, a cover, the climb up top and the finish", () => {
    for (const sh of shows.filter((s) => s.booth === "fightNight" || s.booth === "boxing")) {
      const calls = sh.calls;
      const plan = fightPlan(sh.script as never);
      // a knockdown from the blow to the rising, a cover from the pin to its count, a dive from the
      // climb to contact: not a word from the analyst
      const windows: [number, number, string][] = [];
      plan.events.forEach((e, i) => {
        if ((e.k === "strike" || e.k === "flying") && e.out === "hit" && e.down) {
          const fall = plan.events.slice(i + 1).find((x) => x.k === "down");
          windows.push([e.hit, fall?.end ?? e.hit + 6000, "a knockdown's count"]);
        }
        if (e.k === "pin") windows.push([e.start, e.hit, "a cover"]);
        if (e.k === "flying" && e.top) windows.push([e.start, e.hit, "the climb up top"]);
      });
      for (const c of calls) {
        if (c.voice !== "colour") continue;
        for (const [a, b, what] of windows) assert.ok(c.at + c.hold <= a || c.at >= b, `${sh.tag}: "${c.text}" (${c.at}–${c.at + c.hold}) in ${what} (${a}–${b})`);
      }
      calls.forEach((c, i) => {
        if (c.pool === "flying.climb") assert.ok(calls[i + 1]?.voice === "pbp", `${sh.tag}: the climb is the play-by-play's to the landing`);
      });
      // nothing woven in from the finish on (the KO, the three, the final bell)
      const fin = calls.find((c) => c.pool === "ko" || c.pool === "pin" || c.pool === "distance");
      if (fin) for (const c of calls.filter((x) => woven(x))) assert.ok(c.at < fin.at, `${sh.tag}: "${c.text}" after the finish`);
    }
    // the race: the caller has the finish to itself, from the final turn
    for (const sh of of("race")) {
      const turn = sh.calls.find((c) => /^(turn|straight|nearLine|line|photo|result|placings)/.test(c.pool!));
      if (turn) for (const c of sh.calls) if (c.voice === "colour") assert.ok(c.at < turn.at, `${sh.tag}: "${c.text}" after the final turn`);
    }
  });

  it("peaks only at the big moments, and only in the play-by-play's voice", () => {
    for (const sh of shows) {
      for (const c of sh.calls) {
        if (c.energy !== "peak") continue;
        assert.equal(c.voice, "pbp", `${sh.tag}: a peak from the analyst`);
        assert.ok(BIG[sh.booth].has(c.pool!), `${sh.tag}: ${c.pool} at peak: "${c.text}"`);
      }
      // and the normal run of play is calm: most lines aren't peaks
      const peaks = sh.calls.filter((c) => c.energy === "peak").length;
      assert.ok(peaks <= Math.max(3, sh.calls.length * 0.5), `${sh.tag}: ${peaks} peaks in ${sh.calls.length}`);
    }
    // energy is the intensity's: peak at 3 (and a play-by-play takeover at 2), build at 2, calm below
    assert.equal(energyOf({ intensity: 3, pool: "down" }), "peak");
    assert.equal(energyOf({ intensity: 2, pool: "control" }), "peak");
    assert.equal(energyOf({ intensity: 2, pool: "control" }, "colour"), "build");
    assert.equal(energyOf({ intensity: 3, pool: "colour.top" }, "colour"), "build");
    assert.equal(energyOf({ intensity: 2, pool: "big" }), "build");
    assert.equal(energyOf({ intensity: 1, pool: "lap" }), "calm");
    assert.equal(energyOf({ intensity: 0, pool: "feel" }), "calm");
  });
});

describe("the two-person booth: the two take turns", () => {
  it("keeps each voice's runs within COMMENTARY.booth.maxRun (the play-by-play's peaks and climbs aside)", () => {
    const over: string[] = [];
    let runs = 0;
    for (const sh of shows) {
      const cap = B.maxRun[sh.booth];
      let v = "";
      let n = 0;
      const end = () => {
        if (!v) return;
        runs++;
        const c = cap[v as "pbp" | "colour"];
        assert.ok(n <= c + 3, `${sh.tag}: ${n} ${v} lines running (cap ${c})`);
        if (n > c) over.push(`${sh.tag}: ${n} ${v}`);
      };
      for (const c of sh.calls) {
        if (c.voice !== v) {
          end();
          v = c.voice!;
          n = 0;
        }
        if (!momentOf(c)) n++;
      }
      end();
    }
    // a dense stretch with nothing to give and no silence to speak in may run over: rarely
    assert.ok(over.length <= Math.max(2, runs * 0.01), `${over.length} of ${runs} runs over the cap: ${over.slice(0, 5).join("; ")}`);
  });

  it("never has the analyst take two turns running in the Derby (a gasp and the thought after it are one turn)", () => {
    for (const sh of of("race")) {
      sh.calls.forEach((c, i) => {
        if (i && c.voice === "colour" && sh.calls[i - 1].pool !== "colour.gasp") assert.notEqual(sh.calls[i - 1].voice, "colour", `${sh.tag}: the analyst twice`);
      });
    }
  });
});

describe("the two-person booth: one call for everyone", () => {
  it("never speaks to the viewer: the analyst's pools, the hand-overs, the boost call, every woven line", () => {
    for (const lines of [FIGHT_LINES, BOXING_LINES, RACE_LINES, WALKOUT_LINES]) {
      for (const [pool, ls] of Object.entries(lines)) {
        if (pool.startsWith("pick")) continue;
        for (const t of ls) assert.ok(!VIEWER.test(t), `${pool}: "${t}"`);
      }
    }
    for (const sh of shows) for (const c of sh.calls) assert.ok(!VIEWER.test(c.text), `${sh.tag} ${c.pool}: "${c.text}"`);
  });

  it("says nothing a runaway or the last lap can make false: the Derby analyst's lull fires at any margin, on any lap", () => {
    const closeness = /\b(close|tight|level|together|neck|anyone'?s|open|still to play|turning into|plenty|early|start|yet|last lap|final lap)\b/i;
    assert.ok(RACE_LINES["colour.lull"].length >= 6);
    for (const t of RACE_LINES["colour.lull"]) assert.ok(!closeness.test(t), `colour.lull: "${t}"`);
  });

  it("is deterministic, and the same booth whatever the viewer backs", () => {
    for (const sh of shows.filter((s) => s.tag.endsWith(" 1") || s.tag.endsWith(" 6"))) {
      if (sh.booth === "race") {
        assert.deepEqual(raceCalls(sh.script as never, sh.lu), sh.calls);
        assert.deepEqual(raceCalls(sh.script as never, sh.lu, { pick: 0 }).filter((c) => !c.pick), sh.calls, `${sh.tag}: a pick moved the booth`);
      } else if (sh.booth === "walkout") {
        const slot = Number(sh.tag.split(" ")[1]);
        assert.deepEqual(walkoutCalls(sh.lu, { slot }), sh.calls);
        assert.deepEqual(walkoutCalls(sh.lu, { slot, picks: [0, 1] }).filter((c) => !c.pick), sh.calls, `${sh.tag}: a pick moved the booth`);
      } else {
        assert.deepEqual(fightCalls(sh.script as never, sh.lu, { pace: sh.pace }), sh.calls);
        assert.deepEqual(fightCalls(sh.script as never, sh.lu, { pace: sh.pace, pick: 1 }).filter((c) => !c.pick), sh.calls, `${sh.tag}: a pick moved the booth`);
      }
    }
  });
});

describe("the two-person booth: the top rope (Chog Fight v6)", () => {
  it("says the top rope only of a move with `top`", () => {
    let tops = 0;
    for (const sh of shows.filter((s) => s.booth === "fightNight")) {
      const script = sh.script as FightScriptV3;
      const top = "rounds" in script && script.rounds.some((r) => r.events.some((e) => e.k === "flying" && e.top));
      const said = sh.calls.filter((c) => TOPROPE.test(c.text) || c.pool === "flying.climb" || c.pool?.startsWith("flying.top"));
      if (!top) assert.deepEqual(said.map((c) => c.text), [], `${sh.tag}: the top rope with no move off the top`);
      else tops++;
    }
    assert.ok(tops >= 5, `${tops} v6 fights off the top`);
    // ring walks: never
    for (const sh of of("walkout")) for (const c of sh.calls) assert.ok(!TOPROPE.test(c.text), `${sh.tag}: "${c.text}"`);
  });

  it("calls a hand-made move off the top: the climb (when the beat has room) and the landing up top", () => {
    let made = 0;
    let climbs = 0;
    let landed = 0;
    for (let i = 0; i < 160 && made < 30; i++) {
      const lu = lineupFor("chog-fight", hexOf(`booth-top:${i}`));
      const base = fightScriptV3(bytesOf(`booth-top-script:${i}`), i % 2);
      const r = base.rounds.findIndex((rd) => rd.events.some((e) => e.k === "flying" && e.out === "hit" && !e.ko && !e.down));
      if (r < 0) continue;
      const k = base.rounds[r].events.findIndex((e) => e.k === "flying" && e.out === "hit" && !e.ko && !e.down);
      const script: FightScriptV3 = structuredClone(base);
      const ev = script.rounds[r].events[k];
      if (ev.k !== "flying") continue;
      ev.top = true;
      made++;
      // without `top`: not a word of the top rope
      const before = fightCalls(base, lu);
      for (const c of before) assert.ok(!TOPROPE.test(c.text) && c.pool !== "flying.climb", `"${c.text}" with no top`);
      const calls = fightCalls(script, lu);
      const plan = fightPlan(script);
      const te = plan.events.find((e) => e.k === "flying" && e.top)!;
      const landing = calls.find((c) => c.at >= te.hit - 1 && c.at <= te.hit + 2500 && /^flying\.top/.test(c.pool!));
      const climb = calls.find((c) => c.pool === "flying.climb");
      if (climb) {
        climbs++;
        assert.ok(climb.at >= te.start && climb.at + climb.hold <= te.hit, `the climb "${climb.text}" is said before contact`);
        assert.ok(TOPROPE.test(climb.text), `"${climb.text}"`);
        assert.equal(climb.voice, "pbp");
      }
      // the landing is called up top, its own pools, whenever the same move off the ropes got a call
      // (a busy moment can leave a move uncalled either way)
      const calledBefore = before.some((c) => c.at >= te.hit - 1 && c.at <= te.hit + 2500 && /^flying/.test(c.pool!));
      if (calledBefore) {
        assert.ok(landing, `the move off the top at ${te.hit} isn't called: ${calls.filter((c) => Math.abs(c.at - te.hit) < 3000).map((c) => `${c.pool} "${c.text}"`).join("; ")}`);
        assert.equal(landing.voice, "pbp");
        landed++;
      }
      // whatever is said of it is up top, and nothing else is
      for (const c of calls) if (TOPROPE.test(c.text)) assert.ok(c.at >= te.start - 1 && c.at <= te.hit + 12000, `"${c.text}" at ${c.at}, the move at ${te.start}–${te.hit}`);
    }
    assert.ok(made >= 20, `${made} hand-made moves`);
    assert.ok(climbs >= 1, `${climbs} climbs called`);
    assert.ok(landed >= 10, `${landed} landings called up top`);
  });
});

describe("the two-person booth: specialties", () => {
  it("has the analyst talk about a fighter's own specialty when it has one", () => {
    let spec = 0;
    for (const sh of shows.filter((s) => s.game === "chog-fight")) {
      const specs = specialtiesFor(sh.lu, sh.script);
      for (const c of sh.calls) {
        if (!c.pool?.startsWith("colour.spec")) continue;
        spec++;
        assert.equal(c.voice, "colour");
        assert.ok(c.lane === 0 || c.lane === 1, `${sh.tag}: whose specialty?`);
        assert.ok(c.text.includes(sh.lu.entrants[c.lane!].name), `${sh.tag}: "${c.text}" about ${sh.lu.entrants[c.lane!].name}`);
        const key = c.pool.split(".")[2];
        const s = specs[c.lane!];
        assert.ok(s, `${sh.tag}: a specialty line for a fighter with none`);
        if (key) assert.equal(s.key, key, `${sh.tag}: "${c.text}" (${s.word})`);
        else assert.ok(c.text.toLowerCase().includes(s.word), `${sh.tag}: "${c.text}" says ${s.word}`);
      }
    }
    assert.ok(spec >= 10, `${spec} specialty lines`);
    // the engine's specialties as the analyst says them
    assert.deepEqual(asSpecialty("high-flyer"), { key: "flyer", word: "high-flyer" });
    assert.deepEqual(asSpecialty("Technician"), { key: "technician", word: "technician" });
    assert.equal(asSpecialty(undefined), null);
    assert.equal(asSpecialty(""), null);
  });

  it("never mentions one where there's none (Moncock, an unknown fighter), and nothing breaks", () => {
    for (const sh of of("boxing")) for (const c of sh.calls) assert.ok(!c.pool?.startsWith("colour.spec"), `${sh.tag}: ${c.text}`);
    for (let i = 0; i < 20; i++) {
      const lu = lineupFor("chog-fight", hexOf(`booth-anon:${i}`));
      const anon: Lineup = { ...lu, entrants: lu.entrants.map((e, k) => ({ ...e, id: `staked-${i}-${k}` })) };
      assert.deepEqual(specialtiesFor(anon), [null, null]);
      for (const script of [fightScript(bytesOf(`booth-anon-v2:${i}`), i % 2), fightScriptV3(bytesOf(`booth-anon-v3:${i}`), i % 2)]) {
        const calls = fightCalls(script, anon);
        assert.ok(calls.length > 5);
        for (const c of calls) {
          assert.ok(!c.pool?.startsWith("colour.spec"), c.text);
          assert.ok(!/[{}]/.test(c.text), c.text);
        }
      }
      for (const c of walkoutCalls(anon, { slot: i })) assert.ok(!c.pool?.startsWith("colour.spec") && !/[{}]/.test(c.text), c.text);
    }
  });

  it("gives the ring walk's billing to the analyst, and a specialty in its place now and then", () => {
    let specs = 0;
    for (const sh of of("walkout")) {
      for (const c of sh.calls) {
        if (["fav", "dog", "even"].includes(c.pool!) || c.pool!.startsWith("colour.")) assert.equal(c.voice, "colour", `${sh.tag} ${c.pool}`);
        if (["open", "red", "blue", "tape", "tapeEven"].includes(c.pool!)) assert.equal(c.voice, "pbp", `${sh.tag} ${c.pool}`);
        if (c.pool!.startsWith("colour.spec")) {
          specs++;
          assert.ok(c.text.includes(sh.lu.entrants[c.lane!].name), `${sh.tag}: "${c.text}"`);
        }
        assert.ok(!WINS.test(c.text), `${sh.tag}: "${c.text}"`);
      }
    }
    assert.ok(specs >= 10, `${specs} specialty lines in the ring walks`);
  });
});

describe("the boost call (commentary/boost.ts)", () => {
  const FIGHTERS = ["Spike", "Sugar Rush", "Iron Paw", "Crimson Crest", "The Baron", "Blush"];
  it("is the analyst's, deterministic, varied, short, and never about the viewer or the result", () => {
    for (const game of ["chog-fight", "moncock-fight"] as const) {
      const crew = crewFor(game)!;
      assert.ok(boostLines(game, "Spike").length >= 12, `${game}: ${boostLines(game, "Spike").length} boost lines`);
      for (const name of FIGHTERS) {
        const texts = new Set<string>();
        for (let s = 0; s < 400; s++) {
          const c = boostCall(game, name, s, { at: 1234, lane: 1 })!;
          assert.ok(c, `${game} ${name} ${s}`);
          assert.deepEqual(boostCall(game, name, s, { at: 1234, lane: 1 }), c, "the same boost, the same call");
          assert.equal(c.voice, "colour");
          assert.equal(c.speaker, crew.colour.name);
          assert.equal(c.kind, "boost");
          assert.equal(c.at, 1234);
          assert.equal(c.lane, 1);
          assert.notEqual(c.energy, "peak");
          assert.ok(c.text.includes(name), c.text);
          assert.ok(c.text.length <= COMMENTARY.maxChars, c.text);
          assert.equal(c.hold, speakMs(c.text));
          assert.ok(c.hold <= 4200, `${c.text}: ${c.hold} ms (the boost plays for ${6000} ms)`);
          assert.ok(!VIEWER.test(c.text), c.text);
          assert.ok(!WINS.test(c.text), c.text);
          assert.ok(!/\b(he|his|him|she|her|hers)\b/i.test(c.text), c.text);
          assert.ok(!/stronger|harder|more power|unstoppable|guarantee/i.test(c.text), `a boost never changes the fight: ${c.text}`);
          if (game === "moncock-fight") assert.ok(!/\b(ring|canvas|arena)\b/i.test(c.text), `the pit: ${c.text}`);
          texts.add(c.text);
        }
        assert.ok(texts.size >= 12, `${game} ${name}: ${texts.size} variants`);
      }
      // a string seed (the boost's id) works the same way
      assert.deepEqual(boostCall(game, "Spike", "boost-abc"), boostCall(game, "Spike", "boost-abc"));
    }
    assert.equal(boostCall("molandak-race", "Comet", 1), null, "the Derby has no boost");
    assert.equal(boostCall("chog-fight", "", 1), null);
  });
});
