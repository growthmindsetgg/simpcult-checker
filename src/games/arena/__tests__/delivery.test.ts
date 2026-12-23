/**
 * The commentary booth's delivery (ui/delivery.ts): the tone map per game and intensity, the beat
 * splitter, the beat roles, the cut-in rules, the crowd under each line, the voice choice per booth,
 * and the time budget (a line's delivery never runs past the room the scheduler gave it).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { ARENA_GAME_IDS, type ArenaGameId } from "../config";
import { COMMENTARY } from "../commentary/config";
import type { Call, Intensity } from "../commentary/core";
import { speakMs } from "../commentary/core";
import { BOXING_LINES } from "../commentary/boxingLines";
import { fightCalls } from "../commentary/fight";
import { FIGHT_LINES } from "../commentary/fightLines";
import { RACE_LINES } from "../commentary/raceLines";
import { WALKOUT_LINES } from "../commentary/walkoutLines";
import { raceCalls } from "../commentary/race";
import { walkoutCalls } from "../commentary/walkout";
import { fightScript, lineupFor, raceScriptV3 } from "../engine";
import { BOOTH_ORDER, DELIVERY, boothFor, crowdCue, cutsIn, forSpeech, genderOf, intensityOfCall, pickCrewVoices, pickVoices, plainSpoken, planLine, plannedMs, rolesOf, splitBeats, tierFor, voiceClass, voiceScore, voicingFor, type VoiceClass, type VoiceLike } from "../ui/delivery";

const TIERS: Intensity[] = [0, 1, 2, 3];
const norm = (s: string) => s.trim().replace(/\s+/g, " ");

describe("the tone map", () => {
  it("gives each live game its own booth, with its own tag", () => {
    const ids = ARENA_GAME_IDS.map((g) => boothFor(g).id);
    assert.deepEqual(ids.slice().sort(), ["boxing", "fightNight", "race"]);
    assert.equal(boothFor("molandak-race").id, "race");
    assert.equal(boothFor("chog-fight").id, "fightNight");
    assert.equal(boothFor("moncock-fight").id, "boxing");
    assert.equal(new Set(ARENA_GAME_IDS.map((g) => boothFor(g).tag)).size, 3);
  });

  it("rises with intensity in every booth: faster, higher, at least as loud; steady below full voice", () => {
    for (const g of ARENA_GAME_IDS) {
      const t = TIERS.map((i) => tierFor(g, i));
      for (let i = 1; i < 4; i++) {
        assert.ok(t[i].rate > t[i - 1].rate, `${g}: rate ${i}`);
        assert.ok(t[i].pitch > t[i - 1].pitch, `${g}: pitch ${i}`);
        assert.ok(t[i].volume >= t[i - 1].volume, `${g}: volume ${i}`);
        assert.ok(t[i].crowd.lift >= t[i - 1].crowd.lift, `${g}: lift ${i}`);
      }
      assert.ok(t[0].volume < 1 && t[2].volume === 1 && t[3].volume === 1, `${g}: steady sits below full voice`);
      // steady and lifted: one even read; surge and peak: in beats
      assert.deepEqual(t.map((x) => x.split), [false, false, true, true], g);
      // only a steady line ducks the room; only a peak has the held breath and the sting
      assert.ok(t[0].crowd.duck < 1 && t.slice(1).every((x) => x.crowd.duck === 1), `${g}: duck`);
      assert.ok(t[3].preBeatMs > 0 && t.slice(0, 3).every((x) => x.preBeatMs === 0), `${g}: pre-beat`);
      assert.ok(t[3].sting !== null && t.slice(0, 3).every((x) => x.sting === null), `${g}: sting`);
      // the Web Speech ranges, and never a dawdle (the time budget)
      for (const x of t) assert.ok(x.rate >= 1.02 && x.rate <= 1.4 && x.pitch > 0.5 && x.pitch < 1.6 && x.volume > 0 && x.volume <= 1, `${g}: in range`);
    }
  });

  it("makes the booths sound different from each other even on one shared voice", () => {
    for (const i of TIERS) {
      const p = ARENA_GAME_IDS.map((g) => tierFor(g, i).pitch);
      const r = ARENA_GAME_IDS.map((g) => tierFor(g, i).rate);
      const distinct = ARENA_GAME_IDS.filter((_, k) => ARENA_GAME_IDS.some((__, j) => j !== k && p[j] === p[k] && r[j] === r[k]));
      assert.equal(distinct.length, 0, `tier ${i}: two booths with the same pitch and pace`);
    }
    // the fight-night announcer has the widest range: lowest when quiet, highest at the peak
    const range = (g: ArenaGameId) => tierFor(g, 3).pitch - tierFor(g, 0).pitch;
    assert.ok(range("chog-fight") > range("molandak-race") && range("chog-fight") > range("moncock-fight"));
    assert.ok(tierFor("chog-fight", 0).pitch < tierFor("molandak-race", 0).pitch);
  });

  it("falls back on the priority when a line carries no intensity", () => {
    assert.equal(intensityOfCall({ priority: 10 }), 3);
    assert.equal(intensityOfCall({ priority: 7 }), 2);
    assert.equal(intensityOfCall({ priority: 5 }), 1);
    assert.equal(intensityOfCall({ priority: 2 }), 0);
    assert.equal(intensityOfCall({ priority: 2, intensity: 3 }), 3);
  });
});

describe("beats", () => {
  it("splits at the natural breaks, keeping the punctuation with its beat", () => {
    assert.deepEqual(splitBeats("And here comes… Comet!"), ["And here comes…", "Comet!"]);
    assert.deepEqual(splitBeats("And here comes... Comet!"), ["And here comes...", "Comet!"]);
    assert.deepEqual(splitBeats("Comet goes past Nova! Comet leads!"), ["Comet goes past Nova!", "Comet leads!"]);
    assert.deepEqual(splitBeats("Too close to call! Photo!"), ["Too close to call!", "Photo!"]);
    assert.deepEqual(splitBeats("Can he hold on? He can!"), ["Can he hold on?", "He can!"]);
    assert.deepEqual(splitBeats("A right hand — and he's down!"), ["A right hand —", "and he's down!"]);
    assert.deepEqual(splitBeats("Away they go! Six runners, three laps. Here we go!"), ["Away they go!", "Six runners, three laps. Here we go!"]);
  });

  it("leaves a line with no break, a dot or a decimal alone", () => {
    for (const t of ["Comet leads by two lengths.", "Nova is 1.5 lengths back, St. Elmo third.", "Comet leads!", "Photo!", "…"]) assert.deepEqual(splitBeats(t), [t]);
    assert.deepEqual(splitBeats("   "), []);
    assert.deepEqual(splitBeats("Comet! Nova!", 1), ["Comet! Nova!"]);
  });

  it("never splits off a beat with no words", () => {
    assert.deepEqual(splitBeats("… And here comes Comet!"), ["… And here comes Comet!"]);
    assert.deepEqual(splitBeats("Here he comes! !!"), ["Here he comes! !!"]);
  });

  it("loses nothing and adds nothing, on any line (generated)", () => {
    const words = ["Comet", "Nova", "leads", "and", "here", "comes", "the", "favourite", "down", "goes", "it", "photo", "St.", "1.5", "lengths"];
    const marks = ["", "", "", ",", "!", "?", "…", "...", " —", "!!", "?!", "."];
    for (let n = 0; n < 4000; n++) {
      const h = createHash("sha256").update(`beats:${n}`).digest();
      const parts: string[] = [];
      for (let k = 0; k < 3 + (h[0] % 9); k++) parts.push(words[h[k + 1] % words.length] + marks[h[k + 12] % marks.length]);
      const text = parts.join(" ");
      const beats = splitBeats(text);
      assert.ok(beats.length >= 1 && beats.length <= DELIVERY.maxBeats, text);
      assert.ok(beats.every((b) => b.length > 0 && /\p{L}|\p{N}/u.test(b)) || beats.length === 1, `empty beat in ${JSON.stringify(beats)}`);
      assert.equal(norm(beats.join(" ")), norm(text));
    }
  });

  it("holds back the setup, hits the payoff, settles after a shout", () => {
    assert.deepEqual(rolesOf(["And here comes…", "Comet!"]), ["build", "punch"]);
    assert.deepEqual(rolesOf(["And they're off!", "Six runners, three laps."]), ["punch", "settle"]);
    assert.deepEqual(rolesOf(["Comet goes past!", "Comet leads!"]), ["punch", "punch"]);
    assert.deepEqual(rolesOf(["Can he hold on?", "He can!"]), ["plain", "punch"]);
    assert.deepEqual(rolesOf(["Comet leads!"]), ["plain"]);
  });

  it("says the payoff faster, higher and louder than the setup", () => {
    for (const g of ARENA_GAME_IDS) {
      const p = planLine(g, { text: "And here comes… Comet!", priority: 9, intensity: 3 });
      assert.equal(p.beats.length, 2);
      const [a, b] = p.beats;
      assert.ok(b.rate > a.rate && b.pitch > a.pitch && b.volume > a.volume, g);
      assert.equal(p.emphasis, 1, "the sting lands on the payoff");
      assert.ok(p.preBeatMs > 0 && p.gapMs > 0);
      const off = planLine(g, { text: "And they're off! Six runners, three laps.", priority: 9, intensity: 2 });
      assert.equal(off.emphasis, 0, "the sting would land on the shout");
      assert.ok(off.beats[0].pitch > off.beats[1].pitch, "the facts after the shout come down");
    }
  });

  it("says a surge or a peak in one breath when its beats wouldn't fit the room it has", () => {
    for (const g of ARENA_GAME_IDS) {
      const text = "Comet goes past Nova! Comet leads!";
      const roomy = planLine(g, { text, priority: 9, intensity: 3, hold: speakMs(text) * 1.3 });
      assert.equal(roomy.beats.length, 2, g);
      const tight = planLine(g, { text, priority: 9, intensity: 3, hold: speakMs(text) * 0.75 });
      assert.equal(tight.beats.length, 1, g);
      assert.equal(tight.beats[0].text, text);
      assert.equal(tight.beats[0].rate, tierFor(g, 3).rate, "still at the peak's pace");
      // the engine's own dead air between utterances is in the budget
      // and a voice that leaves more of it (a network voice) gets the line in one breath sooner
      assert.equal(planLine(g, { text, priority: 9, intensity: 3, hold: speakMs(text) * 1.3 }, 900).beats.length, 1, g);
      assert.ok(roomy.estMs >= roomy.preBeatMs + roomy.beats[0].estMs + roomy.beats[1].estMs + roomy.gapMs + DELIVERY.utteranceGapMs);
    }
  });

  it("says a steady or lifted line in one breath, a surge or a peak in beats", () => {
    for (const g of ARENA_GAME_IDS)
      for (const i of TIERS) {
        const p = planLine(g, { text: "Comet goes past Nova! Comet leads!", priority: 6, intensity: i });
        assert.equal(p.beats.length, i >= 2 ? 2 : 1, `${g} tier ${i}`);
        assert.equal(p.intensity, i);
        for (const b of p.beats) assert.ok(b.rate > 0.5 && b.rate <= 2 && b.pitch >= 0 && b.pitch <= 2 && b.volume >= 0 && b.volume <= 1);
      }
  });
});

describe("the time budget", () => {
  const bytesOf = (tag: string, i: number) => new Uint8Array(createHash("sha256").update(`delivery-test:${tag}:${i}`).digest());
  const hashOf = (i: number) => createHash("sha256").update(`delivery-walk:${i}`).digest("hex");
  const slack = DELIVERY.slackMs;
  const fits = (g: ArenaGameId, c: Call) => {
    const ms = plannedMs(g, c);
    assert.ok(ms <= c.hold + slack, `${g} [${c.intensity}] "${c.text}": ${ms} ms said vs ${c.hold} ms held`);
  };

  it("every tier of every booth fits a line in its hold (synthetic lines)", () => {
    const lines = ["Comet leads.", "Comet leads, Nova second, Orbit third, the rest well back.", "And here comes… Comet!", "Comet goes past Nova! Comet leads!", "Too close to call! Photo!", "A right hand — and he's down!", "And they're off! Six runners, three laps, one prize."];
    for (const g of ARENA_GAME_IDS)
      for (const i of TIERS)
        for (const text of lines) {
          const hold = speakMs(text);
          fits(g, { at: 0, text, kind: "lead", priority: 5, intensity: i, hold });
        }
  });

  it("every line of real shows fits its hold, in its own booth", () => {
    for (let i = 0; i < 30; i++) {
      const race = raceScriptV3(bytesOf("race", i), i % 6, 6);
      const rl = lineupFor("molandak-race", hashOf(i));
      for (const c of raceCalls(race, rl, { pick: i % 6 })) fits("molandak-race", c);
      const fight = fightScript(bytesOf("fight", i), i % 2);
      for (const g of ["chog-fight", "moncock-fight"] as const) for (const c of fightCalls(fight, lineupFor(g, hashOf(i)), { pick: i % 2 })) fits(g, c);
      for (const c of walkoutCalls(lineupFor("chog-fight", hashOf(i)))) fits("chog-fight", c);
    }
  });
});

describe("cut-ins", () => {
  const L = (intensity: Intensity, priority = 5) => ({ intensity, priority });

  it("never lets a steady or lifted line cut in", () => {
    for (const b of TIERS) {
      assert.equal(cutsIn(L(0, 9), L(b, 1)), false);
      assert.equal(cutsIn(L(1, 9), L(b, 1)), false);
    }
  });

  it("lets a surge cut off a steady or lifted line, and a peak anything below a peak", () => {
    assert.equal(cutsIn(L(2), L(0)), true);
    assert.equal(cutsIn(L(2), L(1)), true);
    assert.equal(cutsIn(L(2, 6), L(2, 6)), false);
    assert.equal(cutsIn(L(2), L(3)), false);
    for (const b of [0, 1, 2] as Intensity[]) assert.equal(cutsIn(L(3, 9), L(b, 8)), true);
    assert.equal(cutsIn(L(3, 9), L(3, 9)), false);
  });

  it("within a tier, only a line well more important cuts in; the result always gets on", () => {
    assert.equal(cutsIn(L(2, 8), L(2, 6)), true);
    assert.equal(cutsIn(L(2, 7), L(2, 6)), false);
    assert.equal(cutsIn(L(3, 10), L(3, 9)), true);
    assert.equal(cutsIn({ priority: 10, intensity: 2 }, L(3, 9)), true);
  });

  it("lets a line in its last moment finish, but not one running over", () => {
    assert.equal(cutsIn(L(3, 9), L(0, 2), DELIVERY.graceMs - 1), false);
    assert.equal(cutsIn(L(3, 9), L(0, 2), DELIVERY.graceMs + 1), true);
    assert.equal(cutsIn(L(3, 9), L(0, 2), -400), true);
    assert.equal(cutsIn({ priority: 10, intensity: 3 }, L(0, 2), 100), false);
  });
});

describe("the crowd under the line", () => {
  it("ducks under a steady line that's being said, swells under a surge, roars under a peak", () => {
    for (const g of ARENA_GAME_IDS) {
      const c = TIERS.map((i) => crowdCue(g, i, { voice: true, lineMs: 2000 }));
      assert.ok(c[0].duck < 1 && c[0].lift === 0 && !c[0].whoosh && c[0].riserMs === 0, `${g}: steady`);
      assert.ok(c[2].lift > c[1].lift && c[2].duck === 1, `${g}: surge`);
      assert.ok(c[3].lift > c[2].lift && c[3].riserMs > 0, `${g}: peak`);
      assert.equal(c[3].swell, 0, `${g}: the conductor's own roar carries the KO and the finish`);
      for (const x of c) assert.ok(x.holdMs >= 0 && x.holdMs <= 2000);
    }
    // a booth's surges get their own crowd rise where the show has no sound of its own for them (a lead change)
    assert.ok(crowdCue("molandak-race", 2, { voice: true, lineMs: 1500 }).swell > 0);
  });

  it("with text only, makes no room for a voice that isn't there", () => {
    for (const g of ARENA_GAME_IDS)
      for (const i of TIERS) {
        const c = crowdCue(g, i, { voice: false, lineMs: 1800 });
        assert.equal(c.duck, 1);
        assert.equal(c.riserMs, 0);
      }
  });
});

describe("the voices", () => {
  const v = (name: string, lang: string, isDefault = false): VoiceLike => ({ name, lang, default: isDefault });
  // what Edge on Windows lists (a part of it)
  const EDGE = [
    v("Microsoft David - English (United States)", "en-US", true),
    v("Microsoft Zira - English (United States)", "en-US"),
    v("Microsoft George - English (United Kingdom)", "en-GB"),
    v("Microsoft Libby Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Sonia Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Aria Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Guy Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Christopher Online (Natural) - English (United States)", "en-US"),
    v("Microsoft William Online (Natural) - English (Australia)", "en-AU"),
    v("Microsoft Natasha Online (Natural) - English (Australia)", "en-AU"),
    v("Microsoft Conrad Online (Natural) - German (Germany)", "de-DE"),
  ];
  // Chrome on Windows
  const CHROME = [v("Microsoft David - English (United States)", "en-US", true), v("Microsoft Zira - English (United States)", "en-US"), v("Google US English", "en-US"), v("Google UK English Female", "en-GB"), v("Google UK English Male", "en-GB"), v("Google Deutsch", "de-DE")];
  // a Mac
  const MAC = [v("Samantha", "en-US", true), v("Daniel", "en-GB"), v("Karen", "en-AU"), v("Albert", "en-US"), v("Zarvox", "en-US"), v("Bad News", "en-US"), v("Thomas", "fr-FR"), v("Alex", "en-US")];
  // Edge on Windows 11 now (a part of it): the newer natural US voices
  const EDGE_NOW = [
    v("Microsoft David - English (United States)", "en-US", true),
    v("Microsoft AvaMultilingual Online (Natural) - English (United States)", "en-US"),
    v("Microsoft AndrewMultilingual Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Emma Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Brian Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Ana Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Christopher Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Guy Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Jenny Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Sonia Online (Natural) - English (United Kingdom)", "en-GB"),
  ];
  // Safari on an iPhone (the voices it has without downloads; a part of them)
  const IOS = [
    v("Samantha", "en-US", true),
    v("Aaron", "en-US"),
    v("Nicky", "en-US"),
    v("Fred", "en-US"),
    v("Daniel", "en-GB"),
    v("Arthur", "en-GB"),
    v("Martha", "en-GB"),
    v("Gordon", "en-AU"),
    v("Karen", "en-AU"),
    v("Moira", "en-IE"),
    v("Rishi", "en-IN"),
    v("Albert", "en-US"),
    v("Bad News", "en-US"),
  ];

  it("gives every booth the same lead voice: American and nearest Aiden, natural voices first", () => {
    const same = (p: ReturnType<typeof pickVoices>) => BOOTH_ORDER.every((id) => p[id] === p.race);
    const e = pickVoices(EDGE);
    assert.match(e.race!.name, /Guy/);
    assert.ok(same(e));
    const now = pickVoices(EDGE_NOW);
    assert.match(now.race!.name, /Andrew/, "the nearest to Aiden's sunny American midrange");
    assert.ok(same(now));
    const m = pickVoices(MAC);
    assert.equal(m.race!.name, "Alex");
    assert.ok(same(m));
    const i = pickVoices(IOS);
    assert.equal(i.race!.name, "Aaron", "the iPhone's American man");
    assert.ok(same(i));
    // humanness before accent: Chrome on Windows has no natural American man (its US voice is a
    // woman's, the other is robotic), so the lead is its natural British man
    const c = pickVoices(CHROME);
    assert.equal(c.race!.name, "Google UK English Male");
    assert.ok(same(c));
    for (const list of [EDGE, EDGE_NOW, MAC, IOS]) for (const id of BOOTH_ORDER) assert.equal(pickVoices(list)[id]!.lang, "en-US", id);
  });

  it("never picks a novelty voice or another language; shares the only voice there is", () => {
    for (const list of [EDGE, CHROME, MAC]) for (const id of BOOTH_ORDER) assert.ok(!/Albert|Zarvox|Bad News|Conrad|Deutsch|Thomas$/.test(pickVoices(list)[id]!.name));
    const one = pickVoices([v("Microsoft Zira - English (United States)", "en-US"), v("Google Deutsch", "de-DE")]);
    assert.equal(one.race!.name, one.fightNight!.name);
    assert.equal(one.boxing!.name, one.race!.name);
    const none = pickVoices([v("Google Deutsch", "de-DE"), v("Zarvox", "en-US")]);
    assert.deepEqual(none, { race: null, fightNight: null, boxing: null });
    assert.equal(voiceScore(v("Fred", "en-US")), -Infinity);
    assert.ok(voiceScore(v("Alfred", "en_GB")) > 0, "only the whole name counts as a novelty voice");
  });

  it("keeps a natural voice over a robotic one, whatever its accent", () => {
    const p = pickVoices([v("Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB"), v("Microsoft David - English (United States)", "en-US")]);
    for (const id of BOOTH_ORDER) assert.match(p[id]!.name, /Ryan/, id);
    // within a quality class, the American accent wins
    const q = pickVoices([v("Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB"), v("Microsoft Eric Online (Natural) - English (United States)", "en-US")]);
    for (const id of BOOTH_ORDER) assert.match(q[id]!.name, /Eric/, id);
  });
});

describe("the two-person booth", () => {
  const v = (name: string, lang: string, isDefault = false): VoiceLike => ({ name, lang, default: isDefault });
  const EDGE = [
    v("Microsoft David - English (United States)", "en-US", true),
    v("Microsoft Zira - English (United States)", "en-US"),
    v("Microsoft Libby Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB"),
    v("Microsoft Aria Online (Natural) - English (United States)", "en-US"),
    v("Microsoft Guy Online (Natural) - English (United States)", "en-US"),
    v("Microsoft William Online (Natural) - English (Australia)", "en-AU"),
  ];
  const CHROME = [v("Microsoft David - English (United States)", "en-US", true), v("Microsoft Zira - English (United States)", "en-US"), v("Google US English", "en-US"), v("Google UK English Female", "en-GB"), v("Google UK English Male", "en-GB")];
  const MAC = [v("Samantha", "en-US", true), v("Daniel", "en-GB"), v("Karen", "en-AU"), v("Alex", "en-US")];

  it("reads a voice's gender from its name, and not at all when the name doesn't say", () => {
    assert.equal(genderOf("Google UK English Female"), "female");
    assert.equal(genderOf("Google UK English Male"), "male");
    assert.equal(genderOf("Google US English"), "female");
    assert.equal(genderOf("Microsoft Aria Online (Natural) - English (United States)"), "female");
    assert.equal(genderOf("Microsoft Guy Online (Natural) - English (United States)"), "male");
    assert.equal(genderOf("Samantha"), "female");
    assert.equal(genderOf("Daniel"), "male");
    assert.equal(genderOf("Microsoft Server Speech Text to Speech Voice (en-US)"), null);
  });

  it("gives each analyst their own voice of their gender where the device has one", () => {
    const e = pickCrewVoices(EDGE);
    for (const id of BOOTH_ORDER) {
      const crew = COMMENTARY.booth.crew[id];
      assert.equal(genderOf(e[id].pbp!.name), crew.pbp.gender, `${id} play-by-play`);
      assert.equal(genderOf(e[id].colour!.name), crew.colour.gender, `${id} analyst`);
      assert.notEqual(e[id].colour, e[id].pbp, `${id}: two voices`);
      assert.equal(e[id].colourPitch, 1, "their own voice needs no pitch offset");
    }
    assert.match(e.fightNight.colour!.name, /Aria/, "Kat: the US natural female voice");
    assert.match(e.race.colour!.name, /Aria/, "Fiona: the US natural female voice");
    // Moncock's booth is two men: two different male voices, natural ones first
    assert.match(e.boxing.pbp!.name, /Guy/);
    assert.match(e.boxing.colour!.name, /Ryan/);
    const m = pickCrewVoices(MAC);
    assert.equal(m.boxing.pbp!.name, "Alex");
    assert.equal(m.boxing.colour!.name, "Daniel");
    assert.equal(m.fightNight.colour!.name, "Samantha");
    // Edge now: Andrew leads, Ava (warm, calm) for the women, Guy for Leon: all American
    const now = pickCrewVoices([
      v("Microsoft David - English (United States)", "en-US", true),
      v("Microsoft AndrewMultilingual Online (Natural) - English (United States)", "en-US"),
      v("Microsoft AvaMultilingual Online (Natural) - English (United States)", "en-US"),
      v("Microsoft Jenny Online (Natural) - English (United States)", "en-US"),
      v("Microsoft Guy Online (Natural) - English (United States)", "en-US"),
      v("Microsoft Christopher Online (Natural) - English (United States)", "en-US"),
    ]);
    assert.match(now.fightNight.pbp!.name, /Andrew/);
    assert.match(now.fightNight.colour!.name, /Ava/);
    assert.match(now.race.colour!.name, /Ava/);
    assert.match(now.boxing.colour!.name, /Guy/);
    // an iPhone: Aaron leads, Samantha for the women, and Leon a different man
    const ios = pickCrewVoices([v("Samantha", "en-US", true), v("Aaron", "en-US"), v("Nicky", "en-US"), v("Daniel", "en-GB"), v("Martha", "en-GB"), v("Karen", "en-AU")]);
    assert.equal(ios.fightNight.pbp!.name, "Aaron");
    assert.equal(ios.fightNight.colour!.name, "Samantha");
    assert.equal(ios.boxing.colour!.name, "Daniel");
    assert.equal(ios.boxing.colourPitch, 1);
  });

  it("shares the partner's voice at a pitch offset when there's no better one", () => {
    // Chrome: one good male voice, so Leon says it lower than Graham
    const c = pickCrewVoices(CHROME);
    assert.equal(c.boxing.colour, c.boxing.pbp);
    assert.equal(c.boxing.colourPitch, DELIVERY.sharedPitch.male);
    assert.equal(c.race.colour!.name, "Google US English", "Fiona: Chrome's American woman");
    // one English voice on the device: everyone shares it, the analysts pitched by their gender
    const one = pickCrewVoices([v("Microsoft Zira - English (United States)", "en-US")]);
    for (const id of BOOTH_ORDER) {
      assert.equal(one[id].pbp!.name, one[id].colour!.name);
      assert.equal(one[id].colourPitch, DELIVERY.sharedPitch[COMMENTARY.booth.crew[id].colour.gender]);
    }
    const none = pickCrewVoices([v("Google Deutsch", "de-DE")]);
    for (const id of BOOTH_ORDER) assert.deepEqual(none[id], { pbp: null, colour: null, colourPitch: 1 });
  });

  it("sets the analyst apart by pitch and loudness, never pace, and lifts a takeover's pitch only", () => {
    for (const game of ["molandak-race", "chog-fight", "moncock-fight"] as const)
      for (const intensity of [0, 1, 2, 3] as const) {
        const base = { text: "Big right hand… and he's hurt!", priority: intensity * 3 + 1, intensity, hold: 4000 };
        const pbp = planLine(game, base);
        const col = planLine(game, { ...base, voice: "colour", energy: intensity >= 2 ? "build" : "calm" });
        const peak = planLine(game, { ...base, energy: "peak" });
        assert.equal(pbp.seat, "pbp");
        assert.equal(col.seat, "colour");
        assert.equal(col.estMs, pbp.estMs, "same time budget");
        assert.equal(peak.estMs, pbp.estMs, "same time budget");
        col.beats.forEach((b, i) => {
          assert.equal(b.rate, pbp.beats[i].rate);
          assert.ok(b.pitch < pbp.beats[i].pitch && b.volume <= pbp.beats[i].volume);
        });
        peak.beats.forEach((b, i) => assert.ok(b.pitch > pbp.beats[i].pitch && b.rate === pbp.beats[i].rate));
      }
  });
});

describe("what the voice is really given", () => {
  it("stays inside the range where that class of voice sounds natural, whatever the moment, and is never twice the same", () => {
    const texts = ["Comet leads!", "Oh! Brick lands a heavy hook!", "And here comes… Comet!", "Down goes Brick! A right hand from Spike!"];
    for (const cls of ["natural", "standard", "robotic"] as VoiceClass[]) {
      const lim = DELIVERY.limits[cls];
      const seen = new Set<string>();
      for (const g of ARENA_GAME_IDS)
        for (const i of TIERS)
          for (const text of texts)
            for (const b of planLine(g, { text, priority: 9, intensity: i, energy: i === 3 ? "peak" : "calm" }).beats) {
              const v = voicingFor(b, cls);
              assert.ok(v.rate >= lim.rate[0] && v.rate <= lim.rate[1], `${cls} rate ${v.rate}`);
              assert.ok(v.pitch >= lim.pitch[0] && v.pitch <= lim.pitch[1], `${cls} pitch ${v.pitch}`);
              assert.ok(v.volume > 0.5 && v.volume <= 1);
              assert.deepEqual(voicingFor(b, cls), v, "the same line, the same reading for everyone");
              seen.add(`${v.rate}/${v.pitch}/${v.volume}`);
            }
      assert.ok(seen.size >= 20, `${cls}: ${seen.size} different readings`);
    }
    // a natural voice still climbs from a steady line to a peak
    const at = (i: Intensity) => voicingFor(planLine("chog-fight", { text: "Spike is down!", priority: 9, intensity: i }).beats[0], "natural");
    assert.ok(at(3).rate > at(0).rate + 0.08 && at(3).pitch > at(0).pitch + 0.08);
  });

  it("says numbers and noises as words, and no symbol aloud", () => {
    assert.equal(forSpeech("29 to 28 for Spike."), "twenty-nine to twenty-eight for Spike.");
    assert.equal(forSpeech("Ohh! Ooooh. Mm. Two... and out!"), "Oh! Ooh. Hmm. Two… and out!");
    assert.equal(forSpeech("Spike & Zen — level, 60%!"), "Spike and Zen, level, sixty percent!");
    assert.equal(forSpeech("Comet leads by a length and three-quarters."), "Comet leads by a length and three-quarters.");
    for (const lines of [FIGHT_LINES, BOXING_LINES, RACE_LINES, WALKOUT_LINES])
      for (const ls of Object.values(lines))
        for (const t of ls) assert.match(forSpeech(t.replace(/\{[A-Za-z]+\}/g, "Comet")), /^[A-Za-z ,.!?'’:…-]+$/, t);
  });

  it("gives a robotic voice fewer, shorter lines: the calls that matter, the first sentence of a long one", () => {
    const c = (text: string, intensity: Intensity, priority: number, voice: "pbp" | "colour" = "pbp") => ({ text, intensity, priority, voice });
    assert.equal(plainSpoken(c("Both circling.", 0, 1)), null);
    assert.equal(plainSpoken(c("Good defence.", 1, 1, "colour")), null);
    assert.equal(plainSpoken(c("Nova slips past Orbit.", 1, 5), 500), null, "too soon after the last one");
    assert.equal(plainSpoken(c("Nova slips past Orbit.", 1, 5), 5000)!.text, "Nova slips past Orbit.");
    assert.equal(plainSpoken(c("Down goes Brick! A right hand from Spike, right on the button!", 3, 9), 0)!.text, "Down goes Brick!");
    assert.equal(plainSpoken(c("And here comes… Comet, with a wet sail and a mile of running left!", 3, 9), 0)!.text.length > 30, true, "a setup isn't left hanging");
    // about half the talk of a show, and never less than the big moments
    const lu = lineupFor("chog-fight", createHash("sha256").update("plain").digest("hex"));
    const calls = fightCalls(fightScript(new Uint8Array(createHash("sha256").update("plain").digest()), 0), lu);
    const said = calls.map((x) => plainSpoken(x)).filter((x) => x !== null);
    assert.ok(said.length <= calls.length * 0.75 && said.length >= calls.filter((x) => x.priority >= 8).length);
  });

  it("knows a natural voice from a fair one from a robot, by today's names", () => {
    const is = (cls: VoiceClass, ...names: string[]) => names.forEach((n) => assert.equal(voiceClass(n), cls, n));
    is("natural", "Microsoft AndrewMultilingual Online (Natural) - English (United States)", "Google US English 4 (Natural)", "Ava (Premium)", "Evan (Enhanced)", "en-us-x-iom-network");
    is("standard", "Google US English", "Google UK English Male", "Samantha", "Aaron", "en-us-x-tpd-local", "English United States");
    is("robotic", "Microsoft David - English (United States)", "Microsoft George - English (United Kingdom)", "Microsoft Zira Desktop - English (United States)", "eSpeak English (America)");
    // never: novelty voices, Apple's Eloquence set, children
    for (const n of ["Eddy (English (US))", "Grandma (English (US))", "Superstar", "Microsoft Ana Online (Natural) - English (United States)", "Microsoft Maisie Online (Natural) - English (United Kingdom)"])
      assert.equal(voiceScore({ name: n, lang: "en-US" }), -Infinity, n);
    // eSpeak only when there's nothing else
    const sp = (names: string[]) => pickVoices(names.map((name) => ({ name, lang: "en-US" }))).race!.name;
    assert.equal(sp(["eSpeak English (America)", "Microsoft Zira - English (United States)"]), "Microsoft Zira - English (United States)");
    assert.equal(sp(["eSpeak English (America)"]), "eSpeak English (America)");
    // Android and ChromeOS: the coded names' genders
    assert.equal(genderOf("en-us-x-iom-network"), "male");
    assert.equal(genderOf("en-us-x-tpf-local"), "female");
    assert.equal(genderOf("Google US English 4 (Natural)"), "male");
    assert.equal(genderOf("Google US English 5 (Natural)"), "female");
    const droid = pickCrewVoices(["en-us-x-tpf-local", "en-us-x-iom-local", "en-us-x-iol-local", "en-us-x-sfg-network"].map((name) => ({ name, lang: "en-US" })));
    assert.equal(droid.fightNight.pbp!.name, "en-us-x-iom-local");
    assert.equal(droid.fightNight.colour!.name, "en-us-x-sfg-network");
    assert.equal(droid.boxing.colour!.name, "en-us-x-iol-local", "Leon: the second man");
  });
});
