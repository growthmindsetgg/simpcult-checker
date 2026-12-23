/**
 * The commentary booth's delivery: HOW each line is said, backed by the room and shown, per game
 * and per intensity. The lines and when they come are commentary/ (another layer); this is the
 * voice direction. Pure (no DOM, no React, no audio), so the tests can check every rule here.
 *
 * Read by ui/speech.ts (which voice, pace, pitch, loudness, beats, pauses, cut-ins), ui/sound.ts
 * (the crowd under the line and the stingers) and ui/Commentary.tsx (the booth's tag and colours).
 *
 * Intensity (commentary/core.ts) is the one dial every layer follows:
 *   0 steady – positions, the feel-out, stats: an even, informative read, a touch quieter; the crowd
 *              ducks under it so the information is heard
 *   1 lifted – something building (a move, closing in, a good shot): a little quicker and brighter,
 *              the crowd edges up
 *   2 surge  – a takeover (a lead change, a big shot, a combination, a late charge): clearly faster,
 *              higher and at full voice, said in beats ("Comet goes past! Comet leads!"), the crowd
 *              swells under it, a whoosh; it may cut off a steady or lifted line
 *   3 peak   – the finish, a photo, a knockdown, the KO, the result: a held breath (the pre-beat,
 *              with a riser), then the fastest, highest read, the payoff beat hit hardest
 *              ("And here comes… Comet!"), the crowd roars and a sting lands with the big beat
 *
 * Three booths, three different people on the microphone (a device with several English voices
 * gives each booth its own, see pickVoices; with one voice they still differ in pitch and pace):
 *   race       – Molandak Derby's race caller: British, quick and rising, the pitch climbing with
 *                the race
 *   fightNight – Chog Fight's fight-night announcer: American, low and swaggering when it's quiet,
 *                exploding at the big moments (the widest range of the three)
 *   boxing     – Moncock Fight's boxing booth: crisp, measured and ring-wise: calm and low
 *                between the shots, the widest climb of the three to its peaks (hurt, knockdowns, the KO)
 *
 * Two people per booth (v0.6, commentary/booth.ts): the play-by-play ("pbp") and the analyst
 * ("colour"), each with their own voice where the device has one of the right gender (pickCrewVoices:
 * the crew's genders are in COMMENTARY.booth.crew). The analyst is set apart by voice and pitch, never
 * by pace (`seats`): the time budget below and speech.ts's late-drop both hang on the rate. A device
 * with one usable voice gives the analyst that voice at a pitch offset (`sharedPitch`). A call's
 * `energy` (calm / build / peak) only colours the voicing (`energies`); the tier, the cut-ins and the
 * crowd still follow its intensity.
 *
 * TUNING (all in DELIVERY below; nothing else needs to change):
 *  - `rate`/`pitch`/`volume` per tier are the Web Speech values (rate 1 = the voice's normal pace,
 *    pitch 1 = its normal pitch, volume 0..1). Volume can't go above 1, so "louder" means the
 *    steady tier sits below 1. Edge's natural voices ignore pitch; rate is the one every engine
 *    honours, so keep the tiers apart in rate too.
 *  - NATURAL LIMITS (v0.7.5): a device voice pushed far from its own pitch or pace sounds like a
 *    machine (peaks used to reach a pitch of 1.48). The tiers now stay close to a person's range, and
 *    `limits` caps what's actually sent per class of voice, the plain ones hardest. The excitement is
 *    in the words, the timing and the room, not in a pitch shift. `vary` keeps two lines from ever
 *    being read identically.
 *  - THE BUDGET: the scheduler packs lines using speakMs(), fitted at about DELIVERY.refRate. A
 *    slower rate, a pre-beat or a gap between beats makes a line run longer than its `hold`; the next
 *    line then waits and may be dropped (lines more than 1.5 s late are). So: steady rates stay at or
 *    above ~1.03, and every pause at surge/peak is paid for by a faster rate. The tests check
 *    plannedMs() ≤ hold + slackMs for every booth and tier.
 *  - `split`, `beatGapMs`: a surge/peak line is said as up to `maxBeats` utterances, split at its
 *    natural breaks (… ! ? —). Each beat gets a role (ROLES): the setup before an ellipsis is held
 *    back ("build"), the beat after it or any exclamation is the "punch", plain words after a shout
 *    "settle". beatGapMs is added on top of the engine's own gap between utterances, which is
 *    budgeted as `utteranceGapMs` per extra beat (speech.ts measures the real one per voice and
 *    passes it in: about 370 ms on Edge's and Google's network voices); a line whose beats wouldn't
 *    fit its hold is said in one breath instead (still at its tier's pace, pitch and loudness), and
 *    the voice makes its own pauses at the commas and stops.
 *  - `preBeatMs` (peaks): the breath before the call; the riser plays in it.
 *  - `crowd.duck` multiplies the crowd's level while a line is said (1 = no duck); `crowd.lift` is
 *    added to it (0..~0.6 on the bed's 0..1.4 scale), rising in `attackMs`, held for the line,
 *    falling over `releaseMs`; `crowd.swell` (0 = none) is a one-off crowd rise (the size of
 *    sound.ts's roar; the conductor's own roars at the KO and the finish stay as they are).
 *  - `sting`: the broadcast sting as the line's big beat lands; `whoosh`: a short sweep as it starts.
 *  - cut-ins (cutsIn): steady and lifted lines never cut in; a surge cuts off a steady or lifted
 *    line; a peak cuts off anything below a peak; within a tier only a line `preemptBy` priority
 *    higher does; the result (priority 10) always gets on; nothing is cut in its last `graceMs`. A
 *    thought written to be cut off (colour.cut) always is.
 */
import type { ArenaGameId } from "../config";
import { COMMENTARY } from "../commentary/config";
import type { Call, Energy, Intensity, Voice as Seat } from "../commentary/core";
import { fnv, intensityOf, numWord, rng, speakMs } from "../commentary/core";

export type BoothId = "race" | "fightNight" | "boxing";
export type StingKind = "shing" | "impact" | "thump";
export type BeatRole = "plain" | "build" | "punch" | "settle";

export type Voicing = { rate: number; pitch: number; volume: number };

export type Tier = Voicing & {
  /** said in beats, split at the line's natural breaks */
  split: boolean;
  /** extra pause between two beats (ms) */
  beatGapMs: number;
  /** a held breath before the line (ms) */
  preBeatMs: number;
  crowd: { duck: number; lift: number; attackMs: number; releaseMs: number; swell: number };
  sting: StingKind | null;
  whoosh: boolean;
};

export type Booth = {
  id: BoothId;
  /** who is on the microphone (docs and the voice button's tooltip) */
  name: string;
  /** the ticker's tag */
  tag: string;
  /** by intensity: 0 steady, 1 lifted, 2 surge, 3 peak */
  tiers: readonly [Tier, Tier, Tier, Tier];
};

const quiet = (duck: number, lift = 0) => ({ duck, lift, attackMs: 250, releaseMs: 700, swell: 0 });

/**
 * The voices the booths want (owner, 2026-12-21: "Aiden", the voice lab's best, sets the sound of
 * every game: its American accent and its pairing, said live by the device's own voices).
 *  - accents, most wanted first: American, then the rest of English;
 *  - the lead (every booth's play-by-play): the device voices nearest Aiden's "sunny American
 *    male, clear midrange", best first;
 *  - the analysts: warm and calm (the lab's Serena) for the women, Kat and Fiona; a second,
 *    livelier man (the lab's Ryan) for Leon, Moncock's analyst.
 * Names are a bonus within a quality class, never a requirement: a natural voice always beats a
 * robotic one (humanness first), whatever its accent.
 *
 * Checked against today's lists (2026-12-23, Edge and Chrome 159 on Windows; the rest from the
 * published voice lists): Edge has "Microsoft Andrew / Ava / Brian / Emma [Multilingual] Online
 * (Natural)" and Guy, Christopher, Eric, Roger, Steffan, Jenny, Aria, Michelle; Chrome has "Google
 * US English" (a woman), "Google UK English Male / Female", and on Android and ChromeOS coded or
 * numbered voices (ANDROID below); Apple has Evan, Nathan, Tom, Alex, Aaron and Ava, Zoe, Allison,
 * Samantha, Joelle, Nicky, better in their (Enhanced) and (Premium) downloads.
 */
export const VOICES = {
  langs: ["en-us", "en-ca", "en-gb", "en-au", "en-ie", "en-nz", "en-za"],
  lead: ["andrew", "brian", "guy", "christopher", "eric", "roger", "steffan", "davis", "tony", "jason", "evan", "aaron", "nathan", "tom", "alex"],
  analyst: {
    female: ["ava", "emma", "jenny", "aria", "michelle", "samantha", "zoe", "allison", "joelle", "nicky", "joanna", "google us english"],
    male: ["guy", "roger", "davis", "eric", "christopher", "tony", "jason", "steffan", "brian", "andrew", "aaron", "evan", "nathan", "tom", "alex"],
  },
} as const satisfies { langs: readonly string[]; lead: readonly string[]; analyst: Readonly<Record<"male" | "female", readonly string[]>> };

/** a class of device voice: how far it can be pushed, and how much it should be given to say */
export type VoiceClass = "natural" | "standard" | "robotic";

export const DELIVERY = {
  /** the rate speakMs() (commentary/core.ts) was tuned at: a line said at rate r takes speakMs × refRate / r */
  refRate: 1.06,
  /** within one tier, a line this much more important cuts off the one on air */
  preemptBy: 2,
  /** a line this close to its end (ms) is let finish; the incoming one goes straight after */
  graceMs: 260,
  /** at most this many utterances per line */
  maxBeats: 2,
  /**
   * The engine's own dead air between two utterances (ms), budgeted per extra beat on top of
   * beatGapMs, until speech.ts has heard the voice start a few times and knows its real one.
   * Measured (speak() to the first sound): about 370 ms on Edge's natural and Chrome's Google voices,
   * which fetch every utterance; local voices are quick. A line whose beats wouldn't fit its hold
   * with it is said in one breath instead (planLine).
   */
  utteranceGapMs: 120,
  /** a line may run this much past its hold (ms): half a normal breath */
  slackMs: 140,
  /** what's sent to the engine never leaves this range, by class of voice: past it, device voices sound like machines */
  limits: {
    natural: { rate: [0.94, 1.2], pitch: [0.92, 1.12] },
    standard: { rate: [0.95, 1.2], pitch: [0.9, 1.15] },
    robotic: { rate: [0.95, 1.12], pitch: [0.93, 1.07] },
  } as Readonly<Record<VoiceClass, { rate: readonly [number, number]; pitch: readonly [number, number] }>>,
  /** nobody says two lines at exactly the same pace, pitch and level: each beat drifts this much either way (seeded by its words) */
  vary: { rate: 0.02, pitch: 0.015, volume: 0.03 },
  /**
   * PLAIN SPOKEN: a device with only robotic voices gets fewer, shorter lines (the captions stay
   * whole): the calls that matter, the first sentence of a long one, and room between them.
   */
  plain: {
    /** a call below this intensity is left to the captions */
    minIntensity: 1,
    /** a call longer than this (ms) is cut to its first sentence */
    maxMs: 2400,
    /** silence since the last spoken line (ms) before anything but a surge or a peak */
    restMs: 2500,
  },
  /**
   * A voice whose name says it is the other gender from the seat's commentator counts this much less
   * (SpeechSynthesisVoice has no gender field: genderOf reads the name). Less than a quality class
   * gap of 15+ (a natural voice of the wrong gender still beats a robotic right one: humanness first),
   * more than the accent and "taken" bonuses.
   */
  wrongGender: 12,
  /** the analyst's voice the same as the play-by-play's on air counts this much less (two people should sound like two) */
  sameAsPartner: 8,
  /** the analyst's pitch when the device makes them share the play-by-play's voice (by the analyst's gender) */
  sharedPitch: { male: 0.9, female: 1.12 } as Readonly<Record<"male" | "female", number>>,
  /** each seat's voicing (multipliers; rate stays 1: the budget hangs on it) */
  seats: {
    pbp: { rate: 1, pitch: 1, volume: 1 },
    // the analyst: a touch lower and softer, never shouting over the call
    colour: { rate: 1, pitch: 0.97, volume: 0.94 },
  } as Readonly<Record<Seat, Voicing>>,
  /** a call's energy over its tier's voicing (multipliers; rate stays 1): a play-by-play takeover at tier 2 is called at peak */
  energies: {
    calm: { rate: 1, pitch: 1, volume: 1 },
    build: { rate: 1, pitch: 1, volume: 1 },
    peak: { rate: 1, pitch: 1.02, volume: 1 },
  } as Readonly<Record<Energy, Voicing>>,
  /** how each beat's role shifts the tier's voicing (multipliers; volume is capped at 1) */
  roles: {
    plain: { rate: 1, pitch: 1, volume: 1 },
    // "And here comes…": held back, so what follows lands
    build: { rate: 0.95, pitch: 0.98, volume: 0.92 },
    // "…Comet!", "Photo!", "He's down!": hit hardest
    punch: { rate: 1.03, pitch: 1.04, volume: 1 },
    // the facts after the shout: "Six runners, a mile to go."
    settle: { rate: 0.98, pitch: 0.96, volume: 0.92 },
  } as Readonly<Record<BeatRole, Voicing>>,
  games: { "molandak-race": "race", "chog-fight": "fightNight", "moncock-fight": "boxing" } as Readonly<Record<ArenaGameId, BoothId>>,
  booths: {
    race: {
      id: "race",
      name: "the race caller",
      tag: "live call",
      tiers: [
        { rate: 1.04, pitch: 0.98, volume: 0.82, split: false, beatGapMs: 0, preBeatMs: 0, crowd: quiet(0.7), sting: null, whoosh: false },
        { rate: 1.09, pitch: 1.01, volume: 0.9, split: false, beatGapMs: 0, preBeatMs: 0, crowd: { duck: 1, lift: 0.1, attackMs: 400, releaseMs: 900, swell: 0 }, sting: null, whoosh: false },
        { rate: 1.14, pitch: 1.05, volume: 1, split: true, beatGapMs: 50, preBeatMs: 0, crowd: { duck: 1, lift: 0.32, attackMs: 250, releaseMs: 1400, swell: 0.4 }, sting: null, whoosh: true },
        { rate: 1.18, pitch: 1.1, volume: 1, split: true, beatGapMs: 90, preBeatMs: 120, crowd: { duck: 1, lift: 0.5, attackMs: 150, releaseMs: 2200, swell: 0 }, sting: "shing", whoosh: false },
      ],
    },
    fightNight: {
      id: "fightNight",
      name: "the fight-night announcer",
      tag: "fight night",
      tiers: [
        { rate: 1.03, pitch: 0.95, volume: 0.84, split: false, beatGapMs: 0, preBeatMs: 0, crowd: quiet(0.72), sting: null, whoosh: false },
        { rate: 1.08, pitch: 0.99, volume: 0.92, split: false, beatGapMs: 0, preBeatMs: 0, crowd: { duck: 1, lift: 0.12, attackMs: 350, releaseMs: 900, swell: 0 }, sting: null, whoosh: false },
        { rate: 1.13, pitch: 1.06, volume: 1, split: true, beatGapMs: 40, preBeatMs: 0, crowd: { duck: 1, lift: 0.35, attackMs: 200, releaseMs: 1300, swell: 0.25 }, sting: null, whoosh: true },
        { rate: 1.17, pitch: 1.12, volume: 1, split: true, beatGapMs: 60, preBeatMs: 120, crowd: { duck: 1, lift: 0.55, attackMs: 120, releaseMs: 2400, swell: 0 }, sting: "impact", whoosh: false },
      ],
    },
    boxing: {
      id: "boxing",
      name: "the boxing booth",
      tag: "ringside",
      tiers: [
        // calm and measured between the shots, so its peaks jump out (the widest calm-to-peak range of the three)
        { rate: 1.035, pitch: 0.96, volume: 0.82, split: false, beatGapMs: 0, preBeatMs: 0, crowd: quiet(0.75), sting: null, whoosh: false },
        { rate: 1.07, pitch: 1, volume: 0.89, split: false, beatGapMs: 0, preBeatMs: 0, crowd: { duck: 1, lift: 0.08, attackMs: 350, releaseMs: 800, swell: 0 }, sting: null, whoosh: false },
        { rate: 1.12, pitch: 1.04, volume: 1, split: true, beatGapMs: 40, preBeatMs: 0, crowd: { duck: 1, lift: 0.26, attackMs: 220, releaseMs: 1200, swell: 0.2 }, sting: null, whoosh: false },
        { rate: 1.16, pitch: 1.09, volume: 1, split: true, beatGapMs: 80, preBeatMs: 100, crowd: { duck: 1, lift: 0.45, attackMs: 140, releaseMs: 2000, swell: 0 }, sting: "thump", whoosh: false },
      ],
    },
  } as Readonly<Record<BoothId, Booth>>,
} as const;

/** the booths in the order they choose voices (the first gets the first choice) */
export const BOOTH_ORDER: readonly BoothId[] = ["race", "fightNight", "boxing"];

export const boothFor = (game: ArenaGameId): Booth => DELIVERY.booths[DELIVERY.games[game] ?? "race"];

const clampI = (n: number): Intensity => (n >= 3 ? 3 : n >= 2 ? 2 : n >= 1 ? 1 : 0);
/** a line's intensity (by its priority when it carries none) */
export const intensityOfCall = (c: { priority: number; intensity?: Intensity }): Intensity => clampI(c.intensity ?? intensityOf(c.priority));

export const tierFor = (game: ArenaGameId, intensity: Intensity): Tier => boothFor(game).tiers[clampI(intensity)];

/* ── beats ────────────────────────────────────────────────────────────────────────────── */

// a natural break: an ellipsis, a ! or ? (or a run of them), or a spaced dash, then more words
const BREAK = /(…|\.{3}|[!?]+|\s[—–])\s+(?=\S)/g;
const WORDY = /[\p{L}\p{N}]/u;

/**
 * A line in beats: split at its first natural breaks into at most `maxBeats` parts, punctuation
 * kept with the beat it ends. Nothing is added or lost: the beats joined by spaces are the line.
 * A part with no words (a leading "…") stays with its neighbour.
 */
export function splitBeats(text: string, maxBeats: number = DELIVERY.maxBeats): string[] {
  const t = text.trim();
  if (!t) return [];
  if (maxBeats < 2) return [t];
  const out: string[] = [];
  let from = 0;
  for (const m of t.matchAll(BREAK)) {
    if (out.length >= maxBeats - 1) break;
    const end = m.index + m[1].length;
    const part = t.slice(from, end).trim();
    if (!WORDY.test(part)) continue;
    const rest = t.slice(m.index + m[0].length);
    if (!WORDY.test(rest)) break;
    out.push(part);
    from = m.index + m[0].length;
  }
  out.push(t.slice(from).trim());
  return out;
}

/** each beat's role: held back before an ellipsis or dash, the payoff after it, a shout, or the facts after a shout */
export function rolesOf(beats: readonly string[]): BeatRole[] {
  if (beats.length < 2) return beats.map(() => "plain");
  const roles: BeatRole[] = beats.map((b) => (/(…|\.{3}|[—–])$/.test(b) ? "build" : /!$/.test(b) ? "punch" : "plain"));
  for (let i = 1; i < roles.length; i++) {
    if (roles[i - 1] === "build") roles[i] = "punch";
    else if (roles[i - 1] === "punch" && roles[i] === "plain" && !/\?$/.test(beats[i])) roles[i] = "settle";
  }
  return roles;
}

export type BeatPlan = Voicing & { text: string; role: BeatRole; /** about how long it takes to say (ms) */ estMs: number };
export type LinePlan = {
  booth: BoothId;
  /** who says it: the play-by-play or the analyst */
  seat: Seat;
  intensity: Intensity;
  beats: BeatPlan[];
  /** pause between beats (ms) */
  gapMs: number;
  /** held breath before the first beat (ms) */
  preBeatMs: number;
  /** the beat that carries the line (the sting lands with it) */
  emphasis: number;
  /** about how long the whole line takes, pre-beat and gaps included (ms) */
  estMs: number;
};

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** the beats of `texts` in `tier`'s voicing, and how long they take with their pauses */
function beatsOf(booth: Booth, intensity: Intensity, texts: string[], seat: Seat = "pbp", energy?: Energy, between: number = DELIVERY.utteranceGapMs): LinePlan {
  const tier = booth.tiers[intensity];
  const roles = rolesOf(texts);
  const s = DELIVERY.seats[seat];
  const e = energy ? DELIVERY.energies[energy] : DELIVERY.energies.calm;
  const beats: BeatPlan[] = texts.map((text, i) => {
    const r = DELIVERY.roles[roles[i]];
    const rate = r3(clamp(tier.rate * r.rate * s.rate * e.rate, 0.5, 2));
    // a beat that ends on an ellipsis or a dash: the pause is the gap to the next beat, not inside this one
    const said = i < texts.length - 1 ? text.replace(/\s*(…|\.{3}|[—–])$/, "") : text;
    return {
      text,
      role: roles[i],
      rate,
      pitch: r3(clamp(tier.pitch * r.pitch * s.pitch * e.pitch, 0, 2)),
      volume: r3(clamp(tier.volume * r.volume * s.volume * e.volume, 0, 1)),
      estMs: Math.round((speakMs(said) * DELIVERY.refRate) / rate),
    };
  });
  const gapMs = beats.length > 1 ? tier.beatGapMs : 0;
  const emphasis = Math.max(0, roles.indexOf("punch"));
  const estMs = tier.preBeatMs + beats.reduce((s, b) => s + b.estMs, 0) + (gapMs + between) * (beats.length - 1);
  return { booth: booth.id, seat, intensity, beats, gapMs, preBeatMs: tier.preBeatMs, emphasis, estMs };
}

/**
 * How `call` is said in `game`'s booth: its beats, each beat's voicing, the pauses, and how long it
 * all takes. A surge or a peak is said in beats only when they fit the line's `hold` (the room the
 * scheduler gave it, or what's really free before the next line when speech.ts knows it, plus
 * half a breath; no `hold`: all the room it wants); otherwise in one breath.
 * `between`: the dead air this device's voice leaves between two utterances (ms), when it's known.
 */
export function planLine(game: ArenaGameId, call: PlanCall, between: number = DELIVERY.utteranceGapMs): LinePlan {
  const booth = boothFor(game);
  const intensity = intensityOfCall(call);
  // a call with no seat (an older script, a hand-made one) is the play-by-play's
  const seat: Seat = call.voice === "colour" ? "colour" : "pbp";
  const whole = [call.text.trim()];
  if (!booth.tiers[intensity].split) return beatsOf(booth, intensity, whole, seat, call.energy);
  const split = beatsOf(booth, intensity, splitBeats(call.text), seat, call.energy, between);
  const room = (call.hold ?? Infinity) + DELIVERY.slackMs;
  return split.beats.length < 2 || split.estMs <= room ? split : beatsOf(booth, intensity, whole, seat, call.energy);
}
/** what planLine reads of a call */
export type PlanCall = Pick<Call, "text" | "priority"> & { intensity?: Intensity; hold?: number; voice?: Seat; energy?: Energy };

/** about how long (ms) `game`'s booth takes to say `call`, pauses included: must stay within its hold */
export const plannedMs = (game: ArenaGameId, call: PlanCall) => planLine(game, call).estMs;

/* ── what the voice is really given ───────────────────────────────────────────────────── */

/**
 * A line's text for the speech engine (the caption keeps the written one): numbers as words, no
 * symbol read aloud, the drawn-out noises spelled so engines say them ("Ohh!" as "Oh!", "Mm." as
 * "Hmm.", which some read as "millimetres"), and one kind of ellipsis.
 */
export function forSpeech(text: string): string {
  return text
    .replace(/\d+/g, (n) => (n.length <= 2 ? numWord(Number(n)) : n))
    .replace(/\s*&\s*/g, " and ")
    .replace(/%/g, " percent")
    .replace(/[#*_~^<>|\\/[\]{}"“”]+/g, " ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\bO(o*)(h+)\b/g, (_m, o: string) => (o ? "Ooh" : "Oh"))
    .replace(/\bM+m+\b/g, "Hmm")
    .replace(/\.{3,}/g, "…")
    .replace(/\s+([,.!?…])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** what the engine is asked for: a beat in a voice of class `cls` (`seatPitch`: the shared-voice offset), inside its natural limits, never twice the same */
export function voicingFor(beat: Voicing & { text: string }, cls: VoiceClass, seatPitch = 1): Voicing {
  const r = rng(fnv("say", fnv(beat.text)));
  const drift = (by: number) => 1 + (2 * r() - 1) * by;
  const lim = DELIVERY.limits[cls];
  const V = DELIVERY.vary;
  return {
    rate: r3(clamp(beat.rate * drift(V.rate), lim.rate[0], lim.rate[1])),
    // (two people on one voice: the offset goes on top of the limits, or they'd sound like one)
    pitch: r3(clamp(clamp(beat.pitch * drift(V.pitch), lim.pitch[0], lim.pitch[1]) * seatPitch, 0, 2)),
    volume: r3(clamp(beat.volume * drift(V.volume), 0, 1)),
  };
}

/**
 * PLAIN SPOKEN (DELIVERY.plain): what a robotic voice says of `call`, or null to leave it to the
 * captions. `restMs`: how long since it last stopped talking.
 */
export function plainSpoken<C extends PlanCall>(call: C, restMs = Infinity): C | null {
  const P = DELIVERY.plain;
  const i = intensityOfCall(call);
  if (call.priority < 8 && (i < P.minIntensity || (i < 2 && restMs < P.restMs) || (call.voice === "colour" && i < 2))) return null;
  if (speakMs(call.text) <= P.maxMs) return call;
  const first = /^.*?[.!?…]+(?=\s|$)/.exec(call.text)?.[0] ?? call.text;
  // (an ellipsis is a setup, not a sentence)
  return first === call.text || first.endsWith("…") ? call : { ...call, text: first, hold: speakMs(first) };
}

/* ── cut-ins ──────────────────────────────────────────────────────────────────────────── */

export type OnAir = { priority: number; intensity?: Intensity; pool?: string };

/**
 * Whether `incoming` cuts off `onAir` (the line being said, `remainingMs` from its planned end;
 * negative when it is running over). Otherwise it waits for the line to finish.
 */
export function cutsIn(incoming: OnAir, onAir: OnAir, remainingMs = Infinity): boolean {
  // a thought written to be cut off: whatever comes next lands on it
  if (onAir.pool === "colour.cut") return true;
  // nearly done: let it finish, the next line goes straight after
  if (remainingMs > 0 && remainingMs <= DELIVERY.graceMs) return false;
  // the result always gets on
  if (incoming.priority >= 10 && onAir.priority < 10) return true;
  const a = intensityOfCall(incoming);
  const b = intensityOfCall(onAir);
  // steady and lifted lines wait their turn
  if (a <= 1) return false;
  // a surge cuts off a steady or lifted line, a peak anything below a peak
  if (a > b) return true;
  if (a === b) return incoming.priority >= Math.min(10, onAir.priority + DELIVERY.preemptBy);
  return false;
}

/* ── the crowd under the line ─────────────────────────────────────────────────────────── */

/** what the room does under one line (sound.ts's boothCue plays it) */
export type LineCue = {
  intensity: Intensity;
  /** multiplies the crowd's level while the line is said (1: none) */
  duck: number;
  /** added to the crowd's level (bed scale 0..1.4) */
  lift: number;
  attackMs: number;
  holdMs: number;
  releaseMs: number;
  /** a one-off crowd rise (0: none) */
  swell: number;
  whoosh: boolean;
  /** a riser over the pre-beat (ms; 0: none) */
  riserMs: number;
};

/**
 * The room under a line of `lineMs`. `voice`: a real voice is saying it (the duck is there to make
 * room for the voice, and the riser fills the voice's pre-beat; with text only, neither).
 */
export function crowdCue(game: ArenaGameId, intensity: Intensity, opts: { voice: boolean; lineMs: number }): LineCue {
  const t = tierFor(game, intensity);
  return {
    intensity: clampI(intensity),
    duck: opts.voice ? t.crowd.duck : 1,
    lift: t.crowd.lift,
    attackMs: t.crowd.attackMs,
    holdMs: Math.max(0, Math.round(opts.lineMs - t.crowd.attackMs)),
    releaseMs: t.crowd.releaseMs,
    swell: t.crowd.swell,
    whoosh: t.whoosh,
    riserMs: opts.voice ? t.preBeatMs : 0,
  };
}

/* ── the voices ───────────────────────────────────────────────────────────────────────── */

/** what a speech engine says about a voice (SpeechSynthesisVoice has these) */
export type VoiceLike = { name: string; lang: string; default?: boolean };

// Never a sports commentator: macOS's novelty voices, Apple's Eloquence set (Eddy, Flo, Reed…) and
// old MacinTalk ones, and the children's voices (Edge's Ana and Maisie)
const NOVELTY =
  /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|princess|grandma|grandpa|rocko|shelley|flo|eddy|reed|sandy|jacques|ana|maisie)\b/i;
/** formant synthesis (Linux, some Androids): the most robotic there is, used only when there's nothing else */
const ESPEAK = /\b(e-?speak|festival|flite|pico|mbrola|speech dispatcher)\b/i;
/** Windows' desktop voices (no "Online"): legacy, robotic */
const LEGACY = /^microsoft (?!.*(?:online|natural|neural))/i;
/** the Apple voices that come with the device: fair, not robotic (their Enhanced and Premium versions say so) */
const APPLE = /^(samantha|alex|aaron|nicky|daniel|arthur|martha|karen|gordon|catherine|moira|tessa|rishi|ava|allison|susan|tom|evan|nathan|zoe|joelle|noelle|jamie|serena|kate|oliver|stephanie|lee|matilda|fiona|isha|siri.*)$/i;
/**
 * Android's and ChromeOS's coded voices ("en-us-x-iom-network", "Google US English 4 (Natural)"):
 * the names carry no gender, these published lists do.
 */
const ANDROID = {
  female: /\ben-us-x-(tpc|iob|iog|tpf|sfg)\b|\ben-gb-x-(gba|gbc|gbg|fis)\b|\ben-au-x-(aua|auc)\b|google us english [1257]\b/i,
  male: /\ben-us-x-(iom|iol|tpd)\b|\ben-gb-x-(rjs|gbb|gbd)\b|\ben-au-x-(aub|aud)\b|google us english [346]\b/i,
};
const CODED = /\ben-[a-z]{2}-x-[a-z]{3}(-(network|local))?\b/i;

/**
 * a voice's quality class: 3 natural/neural (Edge's Online voices, ChromeOS's), 2 premium/enhanced and
 * Android's network voices, 1.5 Google's (Chrome on a desktop, Android's local ones), 1 Apple's
 * built-in voices, 0.5 a name we don't know, 0 Windows' legacy voices, -2 eSpeak and its kind (below any other English voice, whatever its gender)
 */
function quality(name: string): number {
  if (ESPEAK.test(name)) return -2;
  if (/natural|neural|online/i.test(name)) return 3;
  if (/premium/i.test(name)) return 2.2;
  if (/enhanced/i.test(name)) return 2;
  if (CODED.test(name)) return /network/i.test(name) ? 2 : 1.5;
  if (/google/i.test(name)) return 1.5;
  if (LEGACY.test(name)) return 0;
  return APPLE.test(name.trim()) ? 1 : 0.5;
}
/** the class of a voice, for how it's driven (DELIVERY.limits) and how much it's given to say (plainSpoken) */
export function voiceClass(name: string): VoiceClass {
  const q = quality(name);
  return q >= 2 ? "natural" : q > 0 ? "standard" : "robotic";
}

const wordIn = (name: string, word: string) => new RegExp(`\\b${word.replace(/\s+/g, "\\s+")}(?:multilingual)?\\b`, "i").test(name);
/** a name's bonus from a list, best first: 1.5 for the first, a little less down the list, 0 if not on it */
function nameBonus(name: string, list: readonly string[]): number {
  const i = list.findIndex((w) => wordIn(name, w));
  return i < 0 ? 0 : 1.5 - 0.05 * i;
}

/**
 * How well a voice suits a seat (-Infinity: never: not English, or a novelty voice). Quality
 * comes first by a distance (×10: no accent, name or partner penalty ever puts a robotic voice
 * above a natural one); within a quality class, gender (when wanted), then the accent (VOICES.langs,
 * American first), then a name near the seat's sound: Aiden's for the lead, the analysts' for
 * the analyst of that gender.
 */
export function voiceScore(v: VoiceLike, seat: Seat = "pbp", want?: Gender): number {
  const lang = v.lang.replace("_", "-").toLowerCase();
  if (!lang.startsWith("en") || NOVELTY.test(v.name)) return -Infinity;
  const k = (VOICES.langs as readonly string[]).indexOf(lang.slice(0, 5));
  // its accent first, then the rest of English
  let s = 10 * quality(v.name) + (k >= 0 ? 3 - 0.4 * k : 0.5);
  s += nameBonus(v.name, seat === "colour" ? VOICES.analyst[want ?? "female"] : VOICES.lead);
  if (v.default) s += 0.5;
  // the newer, better recording of the same person (Edge)
  if (/multilingual/i.test(v.name)) s += 0.03;
  if (want) {
    const g = genderOf(v.name);
    if (g && g !== want) s -= DELIVERY.wrongGender;
  }
  return s;
}

export type Gender = "male" | "female";
// the voices' names say their gender (SpeechSynthesisVoice has no field for it): Windows / Edge,
// Chrome's Google voices, macOS and iOS, Android. Unknown names are neither (no bonus, no penalty).
const FEMALE_NAMES =
  /\b(female|woman|aria|jenny|michelle|ana|ava|emma|sonia|libby|maisie|mia|natasha|clara|emily|molly|zira|hazel|susan|linda|heather|catherine|samantha|karen|moira|tessa|fiona|serena|victoria|allison|kate|veena|nicky|joanna|kendra|kimberly|salli|ivy|amy|olivia|isla|abbi|bella|hollie|elsie|freya|annette|carly|kim|tina|neerja|leah|luna|nancy|sara|jane|ashley|amber|cora|elizabeth|monica|aditi|raveena|sonya|yan|imogen|niamh|rosa|zoe|joelle|nora|ruth|siobhan|martha|noelle|matilda|stephanie|isha)(?:multilingual)?\b/i;
const MALE_NAMES =
  /\b(male|man|guy|christopher|eric|roger|steffan|andrew|brian|davis|tony|jason|ryan|thomas|george|william|liam|connor|mitchell|david|mark|james|daniel|alex|tom|aaron|oliver|arthur|rishi|alfie|elliot|ethan|noah|harry|ken|duncan|darren|neil|tim|lee|matthew|joey|justin|kevin|russell|brandon|gordon|evan|nathan|jacob|kai|prabhat|ravi|wayne|sean|abeo|chilemba|luke|ollie|aiden|lewis|rory|graham|leon|jamie)(?:multilingual)?\b/i;
/** a voice's gender from its name (null: the name doesn't say). "Google US English" is Chrome's female US voice. */
export function genderOf(name: string): Gender | null {
  if (/^google us english$/i.test(name.trim())) return "female";
  if (ANDROID.female.test(name)) return "female";
  if (ANDROID.male.test(name)) return "male";
  if (FEMALE_NAMES.test(name)) return "female";
  if (MALE_NAMES.test(name)) return "male";
  return null;
}

/**
 * The lead voice of each booth from what the device offers: the one nearest Aiden for every booth
 * (one lead voice for all games, the owner's choice; only one booth is ever on air, and each
 * booth's own tone map still sets it apart). Null for every booth when there's no English voice.
 */
export function pickVoices<V extends VoiceLike>(all: readonly V[]): Record<BoothId, V | null> {
  const out: Record<BoothId, V | null> = { race: null, fightNight: null, boxing: null };
  for (const id of BOOTH_ORDER) {
    const want = COMMENTARY.booth.crew[id].pbp.gender;
    let best: V | null = null;
    let bestScore = -Infinity;
    for (const v of all) {
      const s = voiceScore(v, "pbp", want);
      if (s > bestScore) {
        best = v;
        bestScore = s;
      }
    }
    out[id] = best;
  }
  return out;
}

/** a booth's two voices: the play-by-play's, the analyst's, and the analyst's pitch on top of their tier */
export type CrewVoices<V> = { pbp: V | null; colour: V | null; colourPitch: number };

/**
 * Both voices of every booth: the play-by-play's as pickVoices gives it (the crew's gender wanted),
 * then the analyst's: the best English voice of the analyst's gender, a different one from the
 * partner's where there's a good one (DELIVERY.sameAsPartner). When the analyst ends up with the
 * partner's voice (a device with one usable voice, or none of the right gender), they say it at
 * DELIVERY.sharedPitch, so the booth still sounds like two people (and so does an analyst left with a
 * voice of the other gender, pitched towards their own). Null voices: no English voice.
 */
export function pickCrewVoices<V extends VoiceLike>(all: readonly V[]): Record<BoothId, CrewVoices<V>> {
  const pbp = pickVoices(all);
  const out = {} as Record<BoothId, CrewVoices<V>>;
  for (const id of BOOTH_ORDER) {
    const want = COMMENTARY.booth.crew[id].colour.gender;
    const partner = pbp[id];
    let best: V | null = null;
    let bestScore = -Infinity;
    for (const v of all) {
      let s = voiceScore(v, "colour", want);
      if (s === -Infinity) continue;
      if (v === partner) s -= DELIVERY.sameAsPartner;
      if (s > bestScore) {
        best = v;
        bestScore = s;
      }
    }
    // sharing the partner's voice, or left with a voice of the other gender: pitched towards the analyst's
    const g = best ? genderOf(best.name) : null;
    const offset = best !== null && (best === partner || (g !== null && g !== want));
    out[id] = { pbp: partner, colour: best, colourPitch: offset ? DELIVERY.sharedPitch[want] : 1 };
  }
  return out;
}
