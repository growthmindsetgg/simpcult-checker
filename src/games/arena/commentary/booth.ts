/**
 * The two-person booth: who says each line, and how hot.
 *
 * Every show has a play-by-play commentator ("pbp", who calls the action) and a colour commentator
 * ("colour", the analyst: the why, the momentum, the technique, the stamina, the crowd), invented
 * people per booth (COMMENTARY.booth.crew: Dutch Malone and Kat Reyes at Chog's fight night, Graham
 * Ashby and Leon Okafor in Moncock's pit, Rory Quinlan and Fiona Hart at the Derby). The calls are
 * made as before (race.ts, fight.ts, walkout.ts and core.schedule); then `twoHanded`:
 *
 *  1. gives each call its voice by its pool (COMMENTARY.booth.voices: the analyst owns the stats,
 *     the feel-out, the replay, the verdict, the cards; a few "swing" pools either may say);
 *  2. weaves the analyst into the silences, never moving a line: a reaction to the call just made
 *     (after a big shot, a takedown, a kick-out, a round, a lead change…), a word in a lull, or the
 *     play-by-play handing over ("Kat, who's got the edge?") and the analyst answering;
 *  3. keeps the two alternating (COMMENTARY.booth.maxRun) by giving a swing line to the other
 *     voice when one has run too long;
 *  4. stamps each call's voice, speaker and energy (energyOf).
 *
 * Two people, not one voice after the other (v0.7.5, COMMENTARY.rhythm): the analyst jumps straight
 * in on a big shot ("Ohh!") and has the thought a second later, or answers after a normal beat; now
 * and then starts a thought and is cut off by the action ("The thing about Zen is…"), and says so
 * ("I was about to say that!"); a lull is left alone before anyone speaks into it; and what's said
 * there may call back to a moment from earlier in the same show (each game's `lull`, from what was
 * really said on air).
 *
 * The analyst never talks over a big moment: never inside a quiet window (a knockdown and its
 * count, a cover and its count, the climb to the top rope, the finish: each booth's own list),
 * always leaving COMMENTARY.booth.clearMs of silence before a surge or a peak, and never at peak
 * energy. Everything is a pure function of the show (its seed), so everyone hears the same booth.
 */
import { CHOG_SPECIALTY } from "../config";
import type { Lineup } from "../engine";
import { COMMENTARY, type Crew } from "./config";
import { dealer, fnv, rng, speakMs, within, type Call, type Draft, type Energy, type Pools, type Tiers, type Vars, type Voice } from "./core";

/** the booths: the walk-out is Chog's fight-night crew before the bell */
export type BoothKey = "race" | "fightNight" | "boxing" | "walkout";

const B = COMMENTARY.booth;
const RH = COMMENTARY.rhythm;

/** the crew of a booth */
export const crewOf = (booth: BoothKey): Crew => B.crew[booth === "walkout" ? "fightNight" : booth];
/** the booth a game's show is called in (null: a game without commentary) */
export const boothOfGame = (game: string): Exclude<BoothKey, "walkout"> | null =>
  game === "chog-fight" ? "fightNight" : game === "moncock-fight" ? "boxing" : game === "molandak-race" ? "race" : null;
/** a game's two commentators, play-by-play and analyst (the walk-out's are Chog's): for the voice build and the ticker */
export const crewFor = (game: string): Crew | null => {
  const b = boothOfGame(game);
  return b ? crewOf(b) : null;
};
/** the booth's own names, for the lines that say them ({pbp}, {col}) */
export const crewVars = (booth: BoothKey): Vars => {
  const c = crewOf(booth);
  return { pbp: c.pbp.short, col: c.colour.short };
};

/** the voice a pool is said in, and whether the other voice may take it (a swing pool) */
export function voiceOfPool(booth: BoothKey, pool: string | undefined): { voice: Voice; swing: boolean } {
  if (!pool || pool === "throw" || pool.startsWith("pick")) return { voice: "pbp", swing: false };
  if (pool.startsWith("colour.")) return { voice: "colour", swing: false };
  const v = B.voices[booth];
  if ((v.colour as readonly string[]).includes(pool)) return { voice: "colour", swing: false };
  if ((v.swing as readonly string[]).includes(pool)) return { voice: (B.colourFirst as readonly string[]).includes(pool) ? "colour" : "pbp", swing: true };
  return { voice: "pbp", swing: false };
}

/**
 * How a call is delivered: peak for the big moments only (every tier 3, and a play-by-play
 * takeover: a `control` call at tier 2), build for tier 2, calm for the run of play (0 and 1). The
 * analyst is never at peak.
 */
export function energyOf(c: Pick<Call, "intensity" | "pool">, voice: Voice = "pbp"): Energy {
  if (voice === "colour") return c.intensity >= 2 ? "build" : "calm";
  if (c.intensity >= 3) return "peak";
  if (c.intensity === 2 && (B.takeoverPools as readonly string[]).includes(c.pool ?? "")) return "peak";
  return c.intensity === 2 ? "build" : "calm";
}

/** a fighter's specialty as the analyst says it: its pool key (a pool of lines for it) and the word */
export type Specialty = { key: "striker" | "wrestler" | "flyer" | "brawler" | "technician" | null; word: string };
const SPEC_KEYS: [Specialty["key"], RegExp][] = [
  ["flyer", /fly|flier|aerial|air|acrobat|leap/],
  ["wrestler", /wrestl|grappl|ground|submission|slam/],
  ["technician", /techni|tactic|counter|precis|scien|tech/],
  ["brawler", /brawl|slug|power|bruis|tank|bull/],
  ["striker", /strik|kick|box|punch|hit/],
];
/** a specialty label ("striker", "High-flyer"…) as the analyst says it, or null */
export function asSpecialty(label: unknown): Specialty | null {
  if (typeof label !== "string") return null;
  const word = label.toLowerCase().replace(/[^a-z -]/g, "").replace(/\s+/g, " ").trim();
  if (!word) return null;
  return { key: SPEC_KEYS.find(([, re]) => re.test(word))?.[0] ?? null, word };
}
/** the specialty of a lineup's entrant: on the entrant, or on the roster entry it was drawn from (absent: null) */
export function entrantSpecialty(entrant: unknown, roster: readonly unknown[] = []): Specialty | null {
  const own = (entrant as { specialty?: unknown } | undefined)?.specialty;
  if (own !== undefined) return asSpecialty(own);
  const id = (entrant as { id?: unknown } | undefined)?.id;
  const c = roster.find((x) => (x as { id?: unknown }).id === id) as { specialty?: unknown } | undefined;
  return asSpecialty(c?.specialty);
}
/**
 * The two fighters' specialties as the analyst says them (lineup order): the script's own (a Chog
 * v6 fight's `spec`), else a specialty on the entrant, else the Chog fighter's (config.CHOG_SPECIALTY
 * by id: public before the bet, the fighter cards show it); null where there's none (Moncock's
 * fighters, an unknown fighter): the analyst then just doesn't mention one.
 */
export function specialtiesFor(lineup: Lineup, script?: unknown): [Specialty | null, Specialty | null] {
  const spec = (script as { spec?: unknown } | undefined)?.spec;
  const one = (i: number): Specialty | null => {
    if (Array.isArray(spec) && spec[i] !== undefined) return asSpecialty(spec[i]);
    const e = lineup.entrants[i];
    if (e && (e as { specialty?: unknown }).specialty !== undefined) return entrantSpecialty(e);
    return lineup.game === "chog-fight" && e ? asSpecialty(CHOG_SPECIALTY[e.id]) : null;
  };
  return [one(0), one(1)];
}
/** the pool of colour lines for a specialty (spec lines of its own when there are, else the generic {spec} ones) */
export const specPool = (s: Specialty | null, pools: Pools): string | null =>
  !s ? null : s.key && pools[`colour.spec.${s.key}`] ? `colour.spec.${s.key}` : pools["colour.spec"] ? "colour.spec" : null;

/**
 * What the analyst may add at a moment: one line, or the play-by-play's hand-over and the answer.
 * `always`: said whenever there's room (a round's bell: the break is the analyst's), whatever the
 * shares and gaps. `filler`: said only when the play-by-play has run long (COMMENTARY.booth.dueRun:
 * a word on an ordinary blow, a defence, the clock).
 */
export type Woven = {
  line?: Draft;
  pair?: readonly [Draft, Draft];
  always?: boolean;
  filler?: boolean;
  /** what comes out before the thought does ("Ohh!"): said straight on the call, in some of the reactions */
  gasp?: Draft;
};
/** show ms [from, to) the analyst stays out of: a knockdown and its count, a cover, the climb to the top rope, the finish */
export type Quiet = readonly [number, number];

export type TwoHanded = {
  booth: BoothKey;
  pools: Pools;
  tiers?: Tiers;
  seed: number;
  /** the show's end (ms): nothing woven runs past end + COMMENTARY.tailMs */
  end: number;
  pace?: number;
  quiet?: readonly Quiet[];
  /** the live round's number (core.ts dealer): consecutive rounds are dealt different lines */
  round?: number;
  /** the analyst's reaction to call `c` (it's just been said), said at show ms `at` (read the facts then), or null */
  react?: (c: Call, at: number, said: readonly Call[]) => Woven | null;
  /** something to say in a lull at show ms `at`, after call `prev`, or null (`said`: everything on air so far, for a callback) */
  lull?: (at: number, prev: Call, said: readonly Call[]) => Woven | null;
  /** a thought the analyst starts and never finishes, because `next` happens (said from about show ms `at`), or null */
  cut?: (next: Call, at: number) => Draft | null;
  /** what the analyst says after being cut off by `c`, or null */
  resume?: (c: Call, at: number) => Draft | null;
  /**
   * the play-by-play's hand-over (a `throw`) to say just before `next`, one of the analyst's own
   * lines that answers it (the card, the stats), or null
   */
  handOver?: (next: Call, at: number) => Draft | null;
  /** a reaction no sooner than this after the last colour line (ms, show clock; default COMMENTARY.booth.reactGapMs) */
  reactGapMs?: number;
  /** the share of reactions taken (default COMMENTARY.booth.reactShare) */
  reactShare?: number;
};

/**
 * The show's calls in the two-person booth: the analyst woven into the silences, each call's voice,
 * speaker and energy stamped (the input calls are not changed; none moves).
 */
export function twoHanded(calls: readonly Call[], o: TwoHanded): Call[] {
  const pace = o.pace ?? 1;
  const voiced = calls.map((c) => ({ ...c, voice: c.voice ?? voiceOfPool(o.booth, c.pool).voice }));
  // the analyst's own lines (the stats, the feel-out…) right up against a peak go to the play-by-play
  const gap = COMMENTARY.gapMs * pace;
  const guard = B.clearMs * pace;
  voiced.forEach((c, i) => {
    const next = voiced[i + 1];
    if (c.voice === "colour" && next && peakNext(next) && next.at < c.at + c.hold + gap + guard) c.voice = "pbp";
    // and so does an observation either could make, when it falls in a count, a cover or a climb
    if (c.voice === "colour" && voiceOfPool(o.booth, c.pool).swing && inQuiet(o.quiet ?? [], c.at, c.at + c.hold)) c.voice = "pbp";
  });
  const woven = o.react || o.lull ? weave(voiced, o, pace) : voiced;
  alternate(woven, o, pace);
  return stamp(woven, o.booth);
}

/** voice, speaker and energy for any call still without them (the viewer's pick lines, woven in last) */
export function stamp(calls: Call[], booth: BoothKey): Call[] {
  const crew = crewOf(booth);
  return calls.map((c) => {
    const voice = c.voice ?? voiceOfPool(booth, c.pool).voice;
    const energy = energyOf(c, voice);
    const speaker = crew[voice].name;
    return c.voice === voice && c.energy === energy && c.speaker === speaker ? c : { ...c, voice, speaker, energy };
  });
}

const inQuiet = (quiet: readonly Quiet[], from: number, to: number) => quiet.some(([a, b]) => from < b && to > a);

/** the analyst, woven into the silences after the calls (in time order; a call never moves) */
function weave(calls: Call[], o: TwoHanded, pace: number): Call[] {
  const gap = COMMENTARY.gapMs * pace;
  const guard = B.clearMs * pace;
  const limit = o.end + COMMENTARY.tailMs * pace;
  const quiet = o.quiet ?? [];
  const common = crewVars(o.booth);
  const deal = dealer(o.pools, fnv("colour", o.seed), o.tiers, o.round);
  const r = rng(fnv("booth", o.seed));
  const reactGap = (o.reactGapMs ?? B.reactGapMs) * pace;
  const out: Call[] = [];
  let lastColour = -Infinity;
  /** the play-by-play's lines since the analyst last spoke (peaks not counted) */
  let run = 0;
  /** thoughts cut off so far, and whether the call on air is the one that did it */
  let cuts = 0;
  let cutBy: Call | null = null;
  const due = B.dueRun[o.booth];
  const make = (at: number, d: Draft, maxMs: number, voice: Voice): Call | null => {
    const intensity = d.intensity ?? 0;
    const text = deal(d.pool, { ...common, ...d.vars }, maxMs, intensity);
    if (!text) return null;
    const c: Call = { at: Math.round(at), text, kind: d.kind ?? (voice === "colour" ? "colour" : "throw"), priority: 1, intensity, hold: Math.round(speakMs(text) * pace), pool: d.pool, voice };
    if (d.lane !== undefined) c.lane = d.lane;
    if (d.other !== undefined) c.other = d.other;
    if (d.place !== undefined) c.place = d.place;
    if (d.lengths !== undefined) c.lengths = d.lengths;
    return c;
  };
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    out.push(c);
    if (c.voice === "colour") {
      lastColour = c.at;
      run = 0;
    } else if (!momentOf(c)) run++;
    // the play-by-play has had a long run: the analyst comes in at the next chance (any reaction, any lull)
    const owed = run >= due;
    // (the same draws per silence whatever happens, so one choice never shifts the next)
    const [roll, pairRoll, beatRoll, gaspRoll, cutRoll, restRoll] = [r(), r(), r(), r(), r(), r()];
    const wasCut = cutBy === c;
    cutBy = null;
    const next = calls[i + 1];
    const at0 = c.at + c.hold + gap;
    // the woven line ends before the next call: a clear beat before a surge or a peak, a breath before anything else
    let until = next ? next.at - (next.intensity >= 2 || peakNext(next) ? gap + guard : Math.max(gap, within(RH.afterAnalyst, restRoll) * pace)) : limit;
    if (quiet.some(([a, b]) => at0 >= a && at0 < b)) continue;
    for (const [a] of quiet) if (a > at0 && a < until) until = a;
    const say = (xs: Call[]) => {
      out.push(...xs);
      for (const x of xs) if (x.voice === "colour") lastColour = x.at;
      run = 0;
    };

    // a thought that never gets finished: it starts in this silence and the next piece of action lands on it
    if (o.cut && next && !wasCut && cuts < RH.maxCuts[o.booth] && cutRoll < RH.cutShare && next.voice === "pbp" && next.intensity >= 1 && !peakNext(next) && c.voice === "pbp" && at0 - lastColour >= 2500 * pace) {
      const d = o.cut(next, at0);
      const t = d ? make(at0, d, (next.at - gap - at0) / pace - RH.react.normal[0], "colour") : null;
      if (t) {
        t.at = Math.round(next.at - gap - t.hold);
        if (!inQuiet(quiet, t.at, t.at + t.hold)) {
          say([t]);
          cuts++;
          cutBy = next;
          continue;
        }
      }
    }
    if (until - at0 < 700 * pace) continue;
    /** the woven call(s) for `w`, from `at`, or null when they don't fit */
    const place = (w: Woven, at: number, pair: boolean): Call[] | null => {
      if (pair && w.pair) {
        const [t, a] = w.pair;
        const first = make(at, t, (until - at - gap) / pace - 1500, "pbp");
        if (!first) return null;
        const at2 = first.at + first.hold + Math.max(gap, within(RH.answer, restRoll) * pace);
        const second = make(at2, a, (until - at2) / pace, "colour");
        return second && !inQuiet(quiet, at2, second.at + second.hold) ? [first, second] : null;
      }
      if (!w.line) return null;
      const one = make(at, w.line, (until - at) / pace, "colour");
      return one && !inQuiet(quiet, one.at, one.at + one.hold) ? [one] : null;
    };
    // the analyst's own line next (the card, the stats): the play-by-play hands over to it, ending
    // a breath before it, in this share of the silences with room for it
    if (o.handOver && next && next.voice === "colour" && next.kind !== "colour" && c.voice !== "colour" && pairRoll < B.handOverShare) {
      const d = o.handOver(next, at0);
      const wait = Math.max(gap, within(RH.answer, restRoll) * pace);
      const t = d ? make(at0, d, (next.at - wait - at0) / pace - RH.react.normal[0], "pbp") : null;
      if (t) {
        t.at = Math.round(next.at - wait - t.hold);
        if (t.at >= at0 && !inQuiet(quiet, t.at, t.at + t.hold)) {
          out.push(t);
          continue;
        }
      }
    }
    // the hand-over first in this share of silences that have room for it (else one line)
    const tryAll = (w: Woven, at: number) => (pairRoll < B.throwShare ? (place(w, at, true) ?? place(w, at, false)) : (place(w, at, false) ?? place(w, at, true)));
    /** after a normal beat; a shorter one when the silence is short (a rushed beat beats the pool's one short line again) */
    const beat = Math.min(within(RH.react.normal, beatRoll) * pace, Math.max(within(RH.react.quick, beatRoll) * pace, until - at0 - RH.react.roomMs * pace));
    const soon = (w: Woven) => tryAll(w, at0 + beat);
    let said: Call[] | null = null;
    // cut off a moment ago: "I was about to say that!"
    if (wasCut && o.resume) {
      const d = o.resume(c, at0);
      if (d) said = place({ line: d }, at0 + within(RH.react.quick, beatRoll) * pace, false);
    }
    // (each booth's react decides which calls get a reaction: the walk-out's follow the analyst's own billing)
    const w = said ? null : o.react ? o.react(c, at0, out) : null;
    if (w && !w.filler && w.gasp && gaspRoll < RH.react.quickShare && at0 - lastColour >= 2500 * pace) {
      // "Ohh!" straight on the call; the thought, if there's one worth having, once it has landed
      const g = place({ line: w.gasp }, at0 + within(RH.react.quick, beatRoll) * pace, false);
      if (g) {
        const at2 = g[0].at + g[0].hold + within(RH.afterThought, beatRoll) * pace;
        const then = w.line && roll < B.afterGaspShare ? place({ line: w.line }, at2, false) : null;
        said = then ? [...g, ...then] : g;
      }
    }
    if (!said && w && (w.filler ? owed : owed || w.always || (at0 - lastColour >= reactGap && roll < (o.reactShare ?? B.reactShare)))) said = soon(w);
    if (!said && o.lull && (owed || at0 - lastColour >= ((until - at0) / pace >= RH.deadAirMs ? RH.react.normal[1] : B.lullGapMs) * pace) && (until - at0) / pace >= B.lullRoomMs) {
      // the lull is left alone first: nobody fills a silence the moment it starts
      const at = at0 + Math.min(within(RH.lull, beatRoll) * pace, Math.max(0, until - at0 - RH.lullTalkMs * pace));
      const w = o.lull(at, c, out);
      if (w) said = tryAll(w, at);
    }
    if (said) say(said);
  }
  return out;
}

/** the call is said at peak (in the play-by-play's voice: the analyst never peaks), so the analyst leaves a clear beat before it */
const peakNext = (c: Pick<Call, "intensity" | "pool">) => energyOf(c, "pbp") === "peak";

/**
 * A peak is the play-by-play's moment, and so is the climb to the top rope that leads into one:
 * neither counts towards a voice's run (COMMENTARY.booth.maxRun).
 */
export const momentOf = (c: Pick<Call, "intensity" | "pool" | "voice">) => c.pool === "flying.climb" || energyOf(c, c.voice) === "peak";

/**
 * Keeps the two voices alternating: a run of one voice longer than COMMENTARY.booth.maxRun (not
 * counting peaks) gives one of its swing lines to the other voice: the latest that can go (a swing
 * line given to the analyst must be out of every quiet window, not a peak, and leave the clear beat
 * before a peak), each line at most once. In place.
 */
function alternate(calls: Call[], o: TwoHanded, pace: number) {
  const cap = B.maxRun[o.booth];
  const quiet = o.quiet ?? [];
  const gap = COMMENTARY.gapMs * pace;
  const guard = B.clearMs * pace;
  const flipped = new Set<number>();
  const crew = crewOf(o.booth);
  /** [start, end] of the run of one voice around index k */
  const runAt = (k: number): [number, number] => {
    let s = k;
    let e = k;
    while (s > 0 && calls[s - 1].voice === calls[k].voice) s--;
    while (e < calls.length - 1 && calls[e + 1].voice === calls[k].voice) e++;
    return [s, e];
  };
  const count = (s: number, e: number) => {
    let n = 0;
    for (let k = s; k <= e; k++) if (!momentOf(calls[k])) n++;
    return n;
  };
  const canFlip = (k: number): boolean => {
    const c = calls[k];
    if (flipped.has(k) || c.pick || !voiceOfPool(o.booth, c.pool).swing) return false;
    const to: Voice = c.voice === "pbp" ? "colour" : "pbp";
    // nobody says their own name
    if (new RegExp(`\\b${crew[to].short}\\b`).test(c.text)) return false;
    // the analyst's reaction to a call stays a reply to the play-by-play, and the answer to a hand-over the analyst's
    if (to === "colour" && (calls[k + 1]?.kind === "colour" || calls[k + 1]?.kind === "throw")) return false;
    if (calls[k - 1]?.pool === "throw") return false;
    if (to === "colour") {
      if (c.intensity >= 3 || inQuiet(quiet, c.at, c.at + c.hold)) return false;
      // (it was always said there: the clear beat is kept before a peak)
      const next = calls[k + 1];
      if (next && peakNext(next) && next.at < c.at + c.hold + gap + guard) return false;
    }
    // the other voice's run it joins stays within its cap
    const was = c.voice;
    c.voice = to;
    const [s, e] = runAt(k);
    const ok = count(s, e) <= cap[to];
    c.voice = was;
    return ok;
  };
  for (let guardLoop = 0; guardLoop <= calls.length; guardLoop++) {
    let fixed = false;
    for (let i = 0; i < calls.length && !fixed; i++) {
      const [s, e] = runAt(i);
      if (i !== s) continue;
      if (count(s, e) <= cap[calls[s].voice ?? "pbp"]) continue;
      // the line where the run first goes over its cap; then the latest swing line at or before it,
      // else the earliest after it (that at least shortens the run)
      let over = s;
      for (let n = 0; over <= e; over++) if (!momentOf(calls[over]) && ++n > cap[calls[s].voice ?? "pbp"]) break;
      const order: number[] = [];
      for (let k = Math.min(over, e); k >= s; k--) order.push(k);
      for (let k = over + 1; k <= e; k++) order.push(k);
      const k = order.find(canFlip);
      if (k !== undefined) {
        calls[k].voice = calls[k].voice === "pbp" ? "colour" : "pbp";
        flipped.add(k);
        fixed = true;
      }
      // nothing to give in this run: leave it (the next runs are still checked)
      else i = e;
    }
    if (!fixed) break;
  }
}
