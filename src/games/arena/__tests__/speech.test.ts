/**
 * The commentator's voice (ui/speech.ts) against a fake speech engine: each booth's own voice and
 * voicing, a peak said in beats after its held breath, cut-ins by the delivery rules, a cut-off
 * line never saying another word, late lines dropped, the switches (muted, voice off, hidden tab)
 * keeping it silent, a device with no speech engine, and an engine that never speaks.
 */
import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import type { Call, Intensity } from "../commentary/core";
import { DELIVERY, planLine, voicingFor } from "../ui/delivery";

/* ── a fake browser: clock, storage, document, and a speech engine the test drives ───────── */

type Fake = {
  text: string;
  voice: { name: string; lang: string } | null;
  lang: string;
  rate: number;
  pitch: number;
  volume: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
class FakeUtterance implements Fake {
  voice = null;
  lang = "";
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart = null;
  onend = null;
  onerror = null;
  text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const VOICES = [
  { name: "Microsoft David - English (United States)", lang: "en-US", default: true },
  { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB", default: false },
  { name: "Microsoft Guy Online (Natural) - English (United States)", lang: "en-US", default: false },
  { name: "Microsoft William Online (Natural) - English (Australia)", lang: "en-AU", default: false },
];
/** what the device lists right now (a browser fills this in late, and in parts) */
let listed: readonly { name: string; lang: string; default: boolean }[] = VOICES;
const engine = {
  current: null as Fake | null,
  queue: [] as Fake[],
  said: [] as Fake[],
  cancels: 0,
  paused: false,
  get speaking() {
    return this.current !== null;
  },
  get pending() {
    return this.queue.length > 0;
  },
  speak(u: Fake) {
    this.said.push(u);
    if (this.current) this.queue.push(u);
    else this.current = u;
  },
  cancel() {
    this.cancels++;
    const all = [this.current, ...this.queue].filter((u): u is Fake => u !== null);
    this.current = null;
    this.queue = [];
    for (const u of all) u.onerror?.({ error: "interrupted" });
  },
  resume() {},
  getVoices: () => listed,
  addEventListener() {},
  /** the engine starts saying the utterance in front, then finishes it */
  start() {
    this.current?.onstart?.();
  },
  end() {
    const u = this.current;
    this.current = this.queue.shift() ?? null;
    u?.onend?.();
  },
  reset() {
    this.current = null;
    this.queue = [];
    this.said = [];
    this.cancels = 0;
  },
};
const clock = { t: 10_000 };
const store = new Map<string, string>();
const doc = { hidden: false, addEventListener() {} };
const g = globalThis as Record<string, unknown>;
const saved: Record<string, PropertyDescriptor | undefined> = {};
for (const k of ["window", "document", "localStorage", "performance", "speechSynthesis", "SpeechSynthesisUtterance", "addEventListener", "removeEventListener"]) saved[k] = Object.getOwnPropertyDescriptor(g, k);
const put = (k: string, value: unknown) => Object.defineProperty(g, k, { value, configurable: true, writable: true });

let sp: typeof import("../ui/speech");
let sound: typeof import("../ui/sound");

/** move the clock and the timers on together */
const advance = (ms: number) => {
  clock.t += ms;
  mock.timers.tick(ms);
};
const call = (text: string, intensity: Intensity, priority = intensity * 3 + 1): Call => ({ at: 0, text, kind: "lead", priority, intensity, hold: 2000 });
const fresh = () => {
  sp.stop();
  advance(100);
  engine.reset();
};

before(async () => {
  put("window", globalThis);
  put("document", doc);
  put("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  put("performance", { now: () => clock.t });
  put("speechSynthesis", engine);
  put("SpeechSynthesisUtterance", FakeUtterance);
  put("addEventListener", () => {});
  put("removeEventListener", () => {});
  mock.timers.enable({ apis: ["setTimeout"] });
  sound = await import("../ui/sound");
  sp = await import("../ui/speech");
});

after(() => {
  mock.timers.reset();
  for (const [k, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(g, k, d);
    else delete g[k];
  }
});

describe("the commentator's voice", () => {
  it("starts with what the device lists, gives a robotic voice only the short big calls, and picks again when the good voices arrive (no event needed)", () => {
    listed = [VOICES[0]];
    assert.equal(sp.canSpeak(), true);
    assert.equal(sp.voiceName("race"), VOICES[0].name);
    sp.say(call("Comet leads by two lengths.", 0), 0, "molandak-race");
    assert.equal(engine.said.length, 0, "the captions have it");
    sp.say(call("Down goes Comet! A right hand from Nova, and what a right hand it was!", 3, 9), 0, "chog-fight");
    advance(400);
    assert.equal(engine.said[0]?.text, "Down goes Comet!");
    listed = VOICES;
    advance(1000);
    assert.equal(sp.voiceName("race"), VOICES[2].name, "the natural American voice, seen on a later look");
  });

  it("speaks a steady line in one breath, in the lead voice and the booth's own voicing", () => {
    fresh();
    assert.equal(sp.canSpeak(), true);
    sp.say(call("Comet leads by two lengths.", 0), 0, "molandak-race");
    assert.equal(engine.said.length, 1);
    const u = engine.said[0];
    const t = voicingFor({ ...DELIVERY.booths.race.tiers[0], text: "Comet leads by two lengths." }, "natural");
    assert.match(u.voice!.name, /Guy/, "the American lead voice");
    assert.deepEqual([u.rate, u.pitch, u.volume], [t.rate, t.pitch, t.volume]);
    engine.start();
    assert.equal(sp.sayingNow(), "Comet leads by two lengths.");
    engine.end();
    assert.equal(sp.sayingNow(), null);
  });

  it("gives every game the same lead voice, in that game's own voicing", () => {
    fresh();
    sp.say(call("Jab, jab, and a right hand.", 0), 0, "chog-fight");
    const chog = engine.said[0];
    assert.match(chog.voice!.name, /Guy/);
    fresh();
    sp.say(call("Jab, jab, and a right hand.", 0), 0, "moncock-fight");
    const moncock = engine.said[0];
    assert.match(moncock.voice!.name, /Guy/);
    assert.notDeepEqual([chog.rate, chog.pitch], [moncock.rate, moncock.pitch], "each booth still sounds its own");
  });

  it("says the analyst's lines in the analyst's voice, the play-by-play's in theirs", () => {
    // the test device has four male voices: Graham and Leon (Moncock's booth, two men) get two of them,
    // Graham the American lead
    fresh();
    sp.say({ ...call("Graham on the call.", 0), voice: "pbp", speaker: "Graham Ashby" }, 0, "moncock-fight");
    const pbp = engine.said[0];
    fresh();
    sp.say({ ...call("Leon on the analysis.", 0), voice: "colour", speaker: "Leon Okafor" }, 0, "moncock-fight");
    const col = engine.said[0];
    assert.match(pbp.voice!.name, /Guy/);
    assert.ok(col.voice, "the analyst has a voice");
    assert.notEqual(col.voice!.name, pbp.voice!.name, "two people, two voices");
    // Kat (a woman) with only male voices on the device: a voice of her own, pitched up towards hers
    fresh();
    const kat = { ...call("Kat on the analysis.", 0), voice: "colour" as const, speaker: "Kat Reyes" };
    sp.say(kat, 0, "chog-fight");
    assert.ok(engine.said[0].pitch > planLine("chog-fight", kat).beats[0].pitch, "pitched towards her own voice");
    assert.notEqual(engine.said[0].voice!.name, "Microsoft Guy Online (Natural) - English (United States)", "not Dutch's voice");
  });

  it("says a peak after its held breath, in two beats, the payoff faster, higher and louder", () => {
    fresh();
    const c = call("And here comes… Comet!", 3, 9);
    const plan = planLine("chog-fight", c);
    sp.say(c, 0, "chog-fight");
    assert.equal(engine.said.length, 0, "nothing in the pre-beat");
    advance(plan.preBeatMs);
    assert.equal(engine.said.length, 1);
    assert.equal(engine.said[0].text, "And here comes…");
    engine.start();
    engine.end();
    assert.equal(engine.said.length, 1, "the pause between the beats");
    advance(plan.gapMs);
    assert.equal(engine.said.length, 2);
    const [a, b] = engine.said;
    assert.equal(b.text, "Comet!");
    assert.ok(b.rate > a.rate && b.pitch > a.pitch && b.volume > a.volume);
    engine.start();
    engine.end();
    assert.equal(sp.sayingNow(), null);
  });

  it("lets a takeover cut off a steady line, and makes a steady line wait its turn", () => {
    fresh();
    sp.say(call("Comet leads, Nova second, Orbit third.", 0, 2), 0, "molandak-race");
    engine.start();
    // a steady line meanwhile waits for the one on air
    sp.say(call("The rest are well strung out.", 0, 3), 0, "molandak-race");
    assert.equal(engine.cancels, 0);
    assert.equal(engine.said.length, 1);
    // a surge cuts in: the engine is cleared, then the surge goes on
    sp.say(call("Nova goes past! Nova leads!", 2, 7), 0, "molandak-race");
    assert.equal(engine.cancels, 1);
    advance(40);
    assert.equal(engine.said.at(-1)!.text, "Nova goes past!");
    engine.start();
    engine.end();
    advance(DELIVERY.booths.race.tiers[2].beatGapMs);
    assert.equal(engine.said.at(-1)!.text, "Nova leads!");
    engine.end();
    // the steady line that was waiting went with the cut-in (the story has moved on)
    assert.ok(!engine.said.some((u) => u.text === "The rest are well strung out."));
  });

  it("says a waiting line once the one on air is done, if it's still fresh, and drops it when it's late", () => {
    fresh();
    sp.say(call("Comet leads.", 0), 0, "molandak-race");
    engine.start();
    sp.say(call("Nova is second.", 0), 0, "molandak-race");
    advance(600);
    engine.end();
    assert.equal(engine.said.at(-1)!.text, "Nova is second.");
    engine.start();
    engine.end();
    fresh();
    sp.say(call("Comet leads.", 0), 0, "molandak-race");
    engine.start();
    sp.say(call("Nova is second.", 0), 0, "molandak-race");
    advance(sp.MAX_LATE_MS + 200);
    engine.end();
    assert.equal(engine.said.length, 1, "too late by then");
    // a line handed over too late is never said
    sp.say(call("Orbit third.", 0), sp.MAX_LATE_MS + 1, "molandak-race");
    assert.equal(engine.said.length, 1);
  });

  it("after a line that stalls, the waiting line goes on after the engine has cleared, never in the same tick as cancel()", () => {
    fresh();
    sp.say(call("Comet leads, Nova second, Orbit third.", 0), 0, "molandak-race");
    // the engine never starts or ends it (a dropped utterance): the watchdog clears it
    let steps = 0;
    while (engine.cancels === 0 && steps++ < 1_000) {
      sp.say(call("Nova is second.", 0), 0, "molandak-race");
      advance(10);
    }
    assert.equal(engine.cancels, 1, "the watchdog cancelled the stalled line");
    assert.equal(engine.said.length, 1, "nothing queued in the same tick as cancel()");
    advance(40);
    assert.equal(engine.said.at(-1)!.text, "Nova is second.");
  });

  it("never lets a cut-off line say another word", () => {
    fresh();
    const peak = call("And here comes… Comet!", 3, 9);
    sp.say(peak, 0, "molandak-race");
    advance(planLine("molandak-race", peak).preBeatMs);
    engine.start();
    // the result cuts in during the first beat
    sp.say(call("Comet wins it!", 3, 10), 0, "molandak-race");
    advance(40);
    engine.start();
    engine.end();
    advance(500);
    assert.deepEqual(
      engine.said.map((u) => u.text),
      ["And here comes…", "Comet wins it!"],
    );
  });

  it("stays silent when the sound is off, the voice is off, or the tab is hidden", () => {
    fresh();
    sound.setMuted(true);
    sp.say(call("Comet leads.", 3), 0, "molandak-race");
    advance(500);
    assert.equal(engine.said.length, 0);
    sound.setMuted(false);
    sp.setVoiceOn(false);
    sp.say(call("Comet leads.", 3), 0, "molandak-race");
    advance(500);
    assert.equal(engine.said.length, 0);
    sp.setVoiceOn(true);
    doc.hidden = true;
    sp.say(call("Comet leads.", 3), 0, "molandak-race");
    advance(500);
    assert.equal(engine.said.length, 0);
    doc.hidden = false;
  });

  it("muting mid-line stops the voice", () => {
    fresh();
    sp.say(call("Comet leads by two lengths.", 0), 0, "molandak-race");
    engine.start();
    sound.setMuted(true);
    assert.equal(engine.cancels, 1);
    sound.setMuted(false);
  });

  it("gives the engine words, never symbols or digits, while the ticker keeps the written line", () => {
    fresh();
    sp.say(call("Ohh! 27 landed & 3 to go.", 0), 0, "chog-fight");
    assert.equal(engine.said[0].text, "Oh! twenty-seven landed and three to go.");
    engine.start();
    assert.equal(sp.sayingNow(), "Ohh! 27 landed & 3 to go.");
    engine.end();
  });

  it("lets the action land on a thought written to be cut off, even a call that would normally wait", () => {
    fresh();
    sp.say({ ...call("The thing about Comet is…", 0, 1), pool: "colour.cut", voice: "colour" }, 0, "molandak-race");
    engine.start();
    advance(700);
    sp.say(call("Nova slips past Orbit into third.", 1, 5), 0, "molandak-race");
    advance(60);
    assert.equal(engine.cancels, 1);
    assert.equal(engine.said.at(-1)!.text, "Nova slips past Orbit into third.");
    engine.start();
    engine.end();
  });

  it("learns how long a voice takes to start, and takes it out of the held breath before a peak", () => {
    fresh();
    for (let i = 0; i < 6; i++) {
      sp.say(call("Comet leads.", 0), 0, "chog-fight");
      advance(400);
      engine.start();
      engine.end();
      advance(100);
    }
    engine.reset();
    sp.say(call("And here comes… Comet!", 3, 9), 0, "chog-fight");
    assert.equal(engine.said.length, 1, "the network's own delay is the breath: asked for at once");
    engine.start();
    engine.end();
    fresh();
    // and back to a quick voice for the tests after this one
    for (let i = 0; i < 20; i++) {
      sp.say(call("Comet leads.", 0), 0, "chog-fight");
      engine.start();
      engine.end();
      advance(100);
    }
  });

  it("hides the voice once an engine has ended two lines without saying a word", () => {
    fresh();
    assert.equal(sp.hasVoice(), true);
    for (const text of ["Comet leads.", "Nova second."]) {
      sp.say(call(text, 0), 0, "molandak-race");
      engine.end();
      advance(300);
    }
    assert.equal(sp.hasVoice(), false);
    // and from then on nothing is handed to the engine (the room still reacts; no sound here, so no-op)
    const before = engine.said.length;
    sp.say(call("Orbit third.", 3), 0, "molandak-race");
    advance(500);
    assert.equal(engine.said.length, before);
  });

  it("works on a device with no speech engine at all (text only)", () => {
    const s = g.speechSynthesis;
    delete g.speechSynthesis;
    try {
      assert.equal(sp.speechSupported(), false);
      assert.equal(sp.canSpeak(), false);
      assert.doesNotThrow(() => {
        sp.say(call("And here comes… Comet!", 3, 9), 0, "molandak-race");
        advance(500);
        sp.stop();
        sp.liveFor("moncock-fight");
        sp.liveFor(null);
      });
    } finally {
      put("speechSynthesis", s);
    }
  });
});
