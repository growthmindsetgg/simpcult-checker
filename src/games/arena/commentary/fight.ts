/**
 * The fight call, for Chog Fight (the fight-night booth) and Moncock Fight (the boxing booth): the
 * same engine, a different sport on the microphone. The bells, big shots and combinations, slips,
 * whiffs and clinches, who is taking control, the knockdowns and the count, each round's one-line
 * summary, the knockout, the winner, the replay and the verdict; in the boxing booth also the jab,
 * accuracy, the referee's count over a knockdown and the booth's own scorecard. Read off
 * timeline.fightPlan, and only up to the moment each line is said (HP and stats after the blows
 * that have LANDED by then), so a line is true on air and never gives the ending away: the fight's
 * story, its final HP and its blow list are never read, and nobody is called the winner before the
 * knockout blow.
 *
 * How hot each line is: COMMENTARY.intensity.fightNight / .boxing (config.ts), read by each draft
 * at the moment it is said, by round (late drama rises) and context: a combination's size, the
 * same fighter still in control or swinging it back, a knockdown already in the fight.
 * (Ring walks are Chog's alone: walkout.ts.)
 *
 * Chog Fight v3 (script v5, always the fight-night booth) adds the wrestling and the flying moves
 * (a takedown, a stuffed shot, ground-and-pound, off the top), the cover and the kick-out, and
 * three endings: the knockout as before; the pin (the three at its third slap, then the winner,
 * the replay of the finishing move, the verdict); the decision (the final bell, the judges, each
 * card read high score first and never whose it is, the suspense, then the hand raise, the
 * decision's only line that names anyone: plan.koHit). "The final round" is round three only,
 * and "ten seconds left" only in a round that really gets there.
 *
 * Chog Fight v6: a flying move with `top` is off the top rope after climbing the corner: the climb
 * gets its own line when the beat leaves room before contact (flying.climb, "going up top"), the
 * landing its own pools (flying.top, flying.top.cover, flying.top.miss) and its {shot} says so; no
 * other line ever says the top rope.
 *
 * The two-person booth (booth.ts): the analyst reacts in the silences after the big shots, the
 * combinations, a fighter taking over or hurt, a rising, the wrestling and the flying, a kick-out
 * and each round's bell, reads the fight (and a fighter's specialty) in the lulls, and answers the
 * play-by-play's hand-over; never during a knockdown's count, a cover, a climb to the top rope or
 * the finish.
 */
import type { AnyFight, FightScriptV1, FlyingKind, Lineup, TakedownKind } from "../engine";
import { DOWN_COUNT, FIGHT_V3, damageOf, decisionWinner, fightPlan, type FighterStats, type TimedEvent } from "../ui/timeline";
import { BOXING_KIND_WORD, BOXING_LINES, BOXING_SHOTS, BOXING_TIERS } from "./boxingLines";
import { COMMENTARY } from "./config";
import { heatOf, lengthsOf, numWord, ordWord, rng, schedule, seedOf, weavePick, fnv, type Call, type CallKind, type CommentaryOpts, type Draft, type HeatTable, type Intensity, type Slot, type Vars } from "./core";
import { FIGHT_LINES, FIGHT_TIERS, KIND_WORD, MOVES, SHOTS, TOP_MOVES } from "./fightLines";
import { crewVars, specialtiesFor, specPool, stamp, twoHanded, type BoothKey, type Quiet, type Woven } from "./booth";

/** who's on the microphone: fight night (Chog Fight) or the boxing booth (Moncock Fight) */
export type Booth = "fightNight" | "boxing";
export type FightOpts = CommentaryOpts & {
  /** the booth (default: by the lineup's game, Moncock Fight → boxing) */
  booth?: Booth;
};

/** each booth's lines, punch words and heat table (read at call time: a line swapped in at runtime is heard) */
const BOOTHS = {
  fightNight: { lines: FIGHT_LINES, tiers: FIGHT_TIERS, shots: SHOTS, kindWord: KIND_WORD, heat: COMMENTARY.intensity.fightNight as HeatTable },
  boxing: { lines: BOXING_LINES, tiers: BOXING_TIERS, shots: BOXING_SHOTS, kindWord: BOXING_KIND_WORD, heat: COMMENTARY.intensity.boxing as HeatTable },
} as const;

/** after these lines, the viewer's pick may get a mention (takedown, flying and nearFall: v3 only) */
const PICK_AFTER: ReadonlySet<CallKind> = new Set(["roundEnd", "control", "big", "combo", "stats", "up", "tenSecs", "card", "takedown", "flying", "nearFall"]);
/** v3 pin: the winner's line this long after the pin's hold ends (the pin's own line, the three, goes first) */
const PIN_WINNER_MS = 2300;
/** v3 pin: the verdict this long after the outro starts (as the KO's) */
const VERDICT_MS = 6400;
const UNITS = ["", "-one", "-two", "-three", "-four", "-five", "-six", "-seven", "-eight", "-nine"];
/** a judge's score in words: 29 → "twenty-nine" (a card's scores are 26–30) */
const scoreWord = (n: number) => (n >= 20 && n < 40 ? `${n >= 30 ? "thirty" : "twenty"}${UNITS[n % 10]}` : numWord(n));
/** a long break's replay ("that hook", "that suplex"): what each takedown and flying move is called for short */
const REST_MOVE: Readonly<Record<TakedownKind | FlyingKind, string>> = { "double-leg": "takedown", suplex: "suplex", slam: "slam", clothesline: "clothesline", spear: "spear", elbow: "elbow", crossbody: "crossbody", knee: "knee" };
/** a long break: the replay's line this long after it starts, and the corners' this long before the next bell (ms) */
const REST_SAY = { replayMs: 200, outMs: 3700 };
/** a clinch this long draws boos (three/crowd/mood.ts's BOO_MS) */
const BOO_MS = 2200;
/** the analyst's reaction to a call, by the call's pool (booth.ts weaves it into the silence after it) */
const REACT: Readonly<Record<string, string>> = {
  big: "colour.big",
  combo: "colour.combo",
  control: "colour.control",
  "control.still": "colour.control",
  hurt: "colour.hurt",
  up: "colour.up",
  takedown: "colour.takedown",
  stuffed: "colour.stuffed",
  flying: "colour.flying",
  "flying.top": "colour.top",
  "flying.miss": "colour.wipeout",
  "flying.top.miss": "colour.wipeout",
  nearFall: "colour.nearFall",
  "nearFall.one": "colour.nearFall.one",
  "roundEnd.kd": "colour.round.kd",
  "roundEnd.big": "colour.round.edge",
  "roundEnd.edge": "colour.round.edge",
  "roundEnd.even": "colour.round.even",
  taunt: "colour.taunt",
};
/** the analyst's own lines that answer the play-by-play's hand-over ("How's it scoring, Leon?") */
const HAND_OVER: ReadonlySet<string> = new Set(["card", "card.level", "stats", "accuracy"]);
/** the analyst's fillers: a word after an ordinary moment, only when the play-by-play has run long */
const FILLER: Readonly<Record<string, string>> = {
  land: "colour.land",
  slip: "colour.defence",
  block: "colour.defence",
  whiff: "colour.defence",
  tenSecs: "colour.clock",
};
/** the calls the analyst gasps at before thinking ("Ohh!"): something just landed, or just missed by a mile */
const GASP: ReadonlySet<string> = new Set(["big", "combo", "hurt", "takedown", "flying", "flying.top", "flying.miss", "flying.top.miss", "nearFall"]);
/** the calm calls after which the analyst may go back to an earlier moment (a callback): the bell, a breather, a clinch, the count of landed shots */
const REMEMBER = /^(roundEnd|feel|clinch|stats|card)/;
/** the action that may cut the analyst off mid-thought */
const CUTS_OFF: ReadonlySet<string> = new Set(["big", "combo", "takedown", "flying", "land", "stuffed", "flying.miss"]);
/** the analyst's lull line is about a fighter's specialty (when it has one) this share of the time */
const SPEC_SHARE = 0.55;
/** the referee's count over a knockout: "one" 300 ms into the outro, a number every 330 ms (conductor.ts) */
const KO_COUNT = { firstMs: 300, stepMs: 330 } as const;
/** a control call by a fighter who scored a knockdown this recently is the finish being smelt (control:kd) */
const KD_FRESH_MS = 20_000;
/** slack left after a knockdown's call for the boxing booth's count line: one step of the scheduler's search (core.schedule) and a little */
const COUNT_SLACK_MS = 150;
/** a knockdown counted to this or less leaves no air for a count line after its call */
const QUICK_COUNT = 4;
/** a knockdown's call is shortened for the count only while this many of its lines still fit (variety: not always the shortest) */
const COUNT_CHOICE = 2;
const TENS = ["", "", "", "", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function fightCalls(src: AnyFight | FightScriptV1, lineup: Lineup, opts: FightOpts = {}): Call[] {
  const F = COMMENTARY.fight;
  const p = fightPlan(src);
  // (v3 is Chog's: the fight-night booth has its wrestling, its pin and its judges)
  const booth: Booth = p.v3 ? "fightNight" : (opts.booth ?? (lineup.game === "moncock-fight" ? "boxing" : "fightNight"));
  const B = BOOTHS[booth];
  const boxing = booth === "boxing";
  const boothKey: BoothKey = booth;
  /** the booth's own names, for the lines that say them */
  const common = crewVars(boothKey);
  const ev = p.events;
  const pace = Math.max(0.25, opts.pace ?? 1);
  const seed = seedOf(p.script);
  const name = (i: number) => lineup.entrants[i]?.name ?? (i === 0 ? "Red" : "Blue");
  const R = p.roundStart.length;
  const last = R - 1;
  /** the final round: the last one fought (v2), round three (v3: a fight stopped in round two never had one) */
  const finalRound = p.v3 ? FIGHT_V3.rounds - 1 : last;
  /** the fight's deciding moment for what's said before it: the finish (a KO or pin) or the last bell (a decision) */
  const cut = Math.min(p.koHit, p.koStart);
  const gapMs = COMMENTARY.gapMs * pace;
  const slots: Slot[] = [];
  const add = (at: number, kind: CallKind, priority: number, defer: number, write: (t: number) => Draft | null, extra: Partial<Slot> = {}) => {
    if (Number.isFinite(at)) slots.push({ at, kind, priority, defer, write, ...extra });
  };
  // a blow's phrase, dealt per show so the same hook isn't "a heavy hook" every time
  const shotRand = rng(fnv("shots", seed));
  // (v3's moves are dealt from their own stream: a v2 show's shots never move)
  const moveRand = rng(fnv("moves", seed));
  // (v6's moves off the top rope from their own: a v3 show's moves never move)
  const topRand = rng(fnv("top", seed));
  const pick1 = (xs: readonly string[] | undefined, r: () => number, or: string) => (xs?.length ? xs[Math.floor(r() * xs.length)] : or);
  const moveOf = (e: TimedEvent) =>
    e.k === "flying" && e.top ? pick1(TOP_MOVES[e.kind], topRand, "a dive") : e.k === "takedown" || e.k === "flying" ? pick1(MOVES[e.kind], moveRand, "a big move") : "the finish";
  // a move off the top says so in its {shot} (the knockdown, the KO and the replay lines)
  const shotOf = (e: TimedEvent) => (e.k === "strike" ? B.shots[e.kind][Math.floor(shotRand() * B.shots[e.kind].length)] : e.k === "flying" ? (e.top ? `${moveOf(e)} off the top` : moveOf(e)) : "a big shot");
  /** the round at show ms t (0-based) */
  const roundAt = (t: number) => {
    let r = 0;
    while (r < last && p.roundStart[r + 1] <= t) r++;
    return r;
  };
  /** how hot a line from `key` is at show ms t: by the booth's table and the round (first, middle, last) */
  const heat = (key: string, t: number): Intensity => {
    const r = roundAt(t);
    return heatOf(B.heat, key, r === 0 ? 0 : r === finalRound ? 2 : 1);
  };
  /** stats after every blow that has landed by `ms` */
  const statsAt = (ms: number): [FighterStats, FighterStats] => {
    let k = -1;
    for (let i = 0; i < ev.length && ev[i].hit <= ms; i++) k = i;
    return k >= 0 ? p.statsAfter[k] : [blank(), blank()];
  };
  const hpAt = (ms: number): [number, number] => {
    let k = -1;
    for (let i = 0; i < ev.length && ev[i].hit <= ms; i++) k = i;
    return k >= 0 ? p.hpAfter[k] : [100, 100];
  };
  /** knockdowns so far (by ms), either way */
  const downsAt = (ms: number) => {
    const s = statsAt(ms);
    return s[0].knockdowns + s[1].knockdowns;
  };
  /** -1..1: fighter 0 (+) or 1 (−) doing the damage over the last 10 s (timeline.fightFrame's momentum) */
  const momentumAt = (ms: number) => {
    let d0 = 0;
    let d1 = 0;
    for (const x of ev) {
      if (x.hit > ms) break;
      // (v3: takedowns, ground-and-pound and flying moves too)
      const dmg = p.v3 ? damageOf(x) : x.k === "strike" && x.out === "hit" ? x.dmg : 0;
      if (!dmg || !("by" in x) || x.hit < ms - 10_000) continue;
      const w = 1 - (ms - x.hit) / 10_000;
      if (x.by === 0) d0 += dmg * w;
      else d1 += dmg * w;
    }
    return Math.max(-1, Math.min(1, (d0 - d1) / 24));
  };
  const two = (a: number, extra: Record<string, string> = {}) => ({ a: name(a), b: name(1 - a), ...extra });

  /* ── the introductions and the bells ── */
  const [m0, m1] = [lineup.entrants[0]?.multiplier ?? 2, lineup.entrants[1]?.multiplier ?? 2];
  add(0, "intro", 8, 400, (t) => ({ pool: "intro", vars: { red: name(0), blue: name(1) }, intensity: heat("intro", t) }));
  if (m0 !== m1) {
    const fav = m0 < m1 ? 0 : 1;
    const vars = { fav: name(fav), dog: name(1 - fav) };
    if (boxing) {
      // no ring walk to bill them in: the booth reads the betting early in round one
      add(p.roundStart[0] + 3000, "intro", 4, 6000, (t) => (t < Math.min(p.roundEnd[0] - 4000, p.koHit - 4000) ? { pool: "intro.fav", vars, lane: fav, intensity: heat("intro.fav", t) } : null));
    } else {
      // (Chog's ring walk bills them, so this only fires before a bell late enough to leave room)
      add(2500, "intro", 4, 1500, (t) => (t + 2000 < p.roundStart[0] ? { pool: "intro.fav", vars, lane: fav, intensity: heat("intro.fav", t) } : null));
    }
  }
  p.roundStart.forEach((t, r) => {
    const pool = r === 0 ? "round.first" : r === finalRound ? "round.last" : "round.mid";
    const vars = { round: numWord(r + 1) };
    // a knockdown straight after the bell: the bell's line is kept short enough for its call
    const kd = ev.find((e) => (e.k === "strike" || e.k === "flying") && (e.down || e.ko) && e.hit >= t && e.hit < t + 8000);
    // (v6) and a climb to the top rope straight after it: short enough to leave the climb its call
    const top = ev.find((e) => e.k === "flying" && e.top && e.start >= t && e.start < t + 8000);
    const room = Math.min(kd ? kd.hit - t - COMMENTARY.gapMs * pace : Infinity, top && top.k === "flying" ? top.start - t - COMMENTARY.gapMs * pace : Infinity);
    const maxMs = Math.max(room / pace, Math.min(...lengthsOf(B.lines, pool, vars)));
    // a round after a knockdown starts with the stakes up (round.mid:kd)
    add(t, "round", 9, 1500, (at) => ({ pool, vars, place: r, intensity: heat(r > 0 && downsAt(at) > 0 ? `${pool}:kd` : pool, at) }), { maxMs });
    const tenSecs = (at: number) => add(at, "tenSecs", 3, 1000, (x) => ({ pool: "tenSecs", vars: { round: numWord(r + 1) }, intensity: heat("tenSecs", x) }));
    if (!p.v3) {
      if (r < last && p.roundEnd[r] - t >= 15_000) tenSecs(p.roundEnd[r] - 10_000);
    } else {
      // v3: on the round clock's ten-second mark, in a round that goes to its bell, or one stopped
      // well after the mark (the line never runs into the finish)
      const mark = t + p.roundMs - 10_000;
      const bell = r < last || p.end.how === "decision";
      if (bell ? p.roundEnd[r] - t >= 15_000 : p.roundEnd[r] >= mark + 5000) tenSecs(mark);
    }
  });

  /* ── each round's summary, at its bell (never after the last: that one ends on the knockout) ── */
  /** round r as the booth sees it at its bell: the pool, who had it (-1: too close to call), the landed counts */
  const roundCall = (r: number) => {
    const end = p.roundEnd[r];
    const s1 = statsAt(end - 1);
    const s0 = r > 0 ? statsAt(p.roundEnd[r - 1] - 1) : [blank(), blank()];
    const dmg = [s1[0].damage - s0[0].damage, s1[1].damage - s0[1].damage];
    const kd = [s1[0].knockdowns - s0[0].knockdowns, s1[1].knockdowns - s0[1].knockdowns];
    const land = [s1[0].landed - s0[0].landed, s1[1].landed - s0[1].landed];
    const top = kd[0] !== kd[1] ? (kd[0] > kd[1] ? 0 : 1) : dmg[0] >= dmg[1] ? 0 : 1;
    const diff = Math.abs(dmg[0] - dmg[1]);
    const pool = kd[top] > kd[1 - top] ? "roundEnd.kd" : diff >= 15 ? "roundEnd.big" : diff >= 5 ? "roundEnd.edge" : "roundEnd.even";
    return { pool, top, won: pool === "roundEnd.even" ? -1 : top, land };
  };
  for (let r = 0; r < last; r++) {
    const end = p.roundEnd[r];
    // placed before a knockdown's rising late in the round (8), kept short so both fit before the next bell
    add(end, "roundEnd", 8.5, 1500, (t) => {
      const c = roundCall(r);
      return { pool: c.pool, vars: two(c.top, { round: numWord(r + 1), la: numWord(c.land[c.top]), lb: numWord(c.land[1 - c.top]) }), lane: c.top, place: r, intensity: heat(c.pool, t) };
    }, { maxMs: 3200 });
    // a long break (scripts v9 and v10): the round's best moment again, and the corners clearing
    const rest = p.rests[r];
    if (!rest) continue;
    const e = p.events[rest.i];
    const what = e.k === "strike" ? B.kindWord[e.kind] : e.k === "takedown" || e.k === "flying" ? REST_MOVE[e.kind] : "one";
    add(rest.from + REST_SAY.replayMs, "rest", 7, 600, (t) => ({ pool: "rest.replay", vars: two(rest.by, { shot: `that ${what}` }), lane: rest.by, other: 1 - rest.by, intensity: heat("rest.replay", t) }), { maxMs: 3600 });
    const next = p.roundStart[r + 1];
    add(next - REST_SAY.outMs, "rest", 6, 700, (t) => ({ pool: "rest.out", vars: { round: numWord(r + 2) }, place: r + 1, intensity: heat("rest.out", t) }), { maxMs: REST_SAY.outMs - 700 });
  }
  // the boxing booth's own card, early in each round after the first: the rounds as its bells called them
  if (boxing) {
    for (let r = 1; r <= last; r++) {
      add(p.roundStart[r] + 3500, "card", 3, 3000, (t) => {
        if (t >= Math.min(p.roundEnd[r] - 3000, p.koHit - 3000)) return null;
        const won = [0, 0];
        for (let k = 0; k < r; k++) {
          const w = roundCall(k).won;
          if (w >= 0) won[w]++;
        }
        const rounds = (x: number) => `${numWord(x)} round${x === 1 ? "" : "s"}`;
        if (won[0] === won[1]) {
          // 0 to 0 has no score to read: only the lines without {score} are dealt
          const vars: Record<string, string> = won[0] > 0 ? { score: `${rounds(won[0])} apiece` } : {};
          return { pool: "card.level", vars, intensity: heat("card.level", t) };
        }
        const a = won[0] > won[1] ? 0 : 1;
        return { pool: "card", vars: two(a, { score: `${rounds(won[a])} to ${won[1 - a] ? numWord(won[1 - a]) : "none"}` }), lane: a, intensity: heat("card", t) };
      });
    }
  }

  /* ── the action ── */
  const hurtDone = new Set<string>();
  let lastControl = { by: -2, at: -1e9 };
  /** the fighter the last placed control line is about (-1: none yet) */
  let saidControl = -1;
  /** the last knockdown so far: who scored it and when */
  let lastDown = { by: -1, at: -1e9 };
  const feelRand = rng(fnv("feel", seed));
  const statRand = rng(fnv("stats", seed));
  /** the round of each landed jab per fighter, for the boxing booth's jab line */
  const jabs: [number[], number[]] = [[], []];
  /**
   * The boxing booth's knockdown calls that need a short line, by pool: the quick counts (no room
   * for a count line, so the call takes all the air there is) and those already shortened for one
   * (each takes a line the show can't use again)
   */
  const shortCalls = new Map<string, number>();
  if (boxing) {
    const downs = [0, 0];
    ev.forEach((e, i) => {
      if (e.k !== "strike" || e.out !== "hit" || !e.down) return;
      const pool = downs[1 - e.by]++ > 0 ? "down.again" : "down";
      const fall = ev[i + 1];
      if (fall?.k === "down" && fall.count <= QUICK_COUNT) shortCalls.set(pool, (shortCalls.get(pool) ?? 0) + 1);
    });
  }
  /** the knockout blow (a strike, or a flying move in v3): short enough that the count of ten (the winner's line) is never squeezed out */
  const callKo = (e: TimedEvent, a: number, b: number) => {
    const shot = shotOf(e);
    const room = p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs - e.hit - COMMENTARY.gapMs * pace;
    // (a faster, reduced-motion show still gets one: the winner's line then follows it)
    add(e.hit, "ko", 10, 0, (t) => ({ pool: "ko", vars: two(a, { shot }), lane: a, other: b, intensity: heat("ko", t) }), { maxMs: Math.max(room / pace, 1500) });
  };
  /** a knockdown (a strike, or a flying move in v3) */
  const callDown = (e: TimedEvent, i: number, a: number, b: number) => {
    const shot = shotOf(e);
    // the times the one going down has been down before (a knockdown's own stat is the scorer's)
    const before = statsAt(e.hit - 1)[a].knockdowns;
    const pool = before > 0 ? "down.again" : "down";
    // short enough that the rising ("up", at the count's end) still gets its line after it
    // (but never so short that the knockdown goes uncalled: then its shortest line)
    const vars = two(a, { shot, downs: ordWord(before) });
    const fall = ev.slice(i + 1).find((x) => x.k === "down");
    let room = fall ? fall.end - 700 - e.hit - COMMENTARY.gapMs * pace : Infinity;
    const shortest = Math.min(...lengthsOf(B.lines, pool, vars));
    // the boxing booth talks over the count too: a long enough count keeps room for its shortest
    // line (the call books the longest line under its cap; COUNT_SLACK_MS: the scheduler's step)
    if (boxing && fall) {
      const counting = (Math.min(...lengthsOf(B.lines, "count", two(b))) + COMMENTARY.gapMs + COUNT_SLACK_MS) * pace;
      // (only while more lines fit than the fight's other short calls from this pool need: the
      // knockdowns' own calls come first, a quick count later in the fight included)
      const fit = lengthsOf(B.lines, pool, vars).filter((x) => x <= (room - counting) / pace).length;
      const quick = fall.k === "down" && fall.count <= QUICK_COUNT;
      if (!quick && fit >= COUNT_CHOICE && fit > (shortCalls.get(pool) ?? 0)) {
        room -= counting;
        shortCalls.set(pool, (shortCalls.get(pool) ?? 0) + 1);
      }
    }
    add(e.hit, "down", 9, 400, (t) => ({ pool, vars, lane: a, other: b, intensity: heat(pool, t) }), { maxMs: Math.max(room / pace, shortest) });
    lastDown = { by: a, at: e.hit };
  };
  /** after a blow (or v3 move) that took HP off: someone hurt, someone taking control */
  const afterBlow = (e: TimedEvent, i: number, a: number, b: number) => {
    // hurt: HP below a mark for the first time (a knockdown has its own call)
    const hp = p.hpAfter[i][b];
    for (const mark of F.hurtAt) {
      const key = `${b}:${mark}`;
      if (hp < mark && !hurtDone.has(key)) {
        hurtDone.add(key);
        if (!("down" in e && e.down)) add(e.hit + 250, "hurt", 6, 1500, (t) => ({ pool: "hurt", vars: two(b), lane: b, other: a, intensity: heat("hurt", t) }));
      }
    }
    // someone taking control: the first call for a fighter (or the fight swinging back) is the
    // takeover; the same fighter as the last control call said is a step down (control.still at
    // fight night), unless the one pressing has just scored a knockdown. (Control slots share
    // one priority, so each is placed after the earlier ones: saidControl is what was said.)
    const m = momentumAt(e.hit);
    const by = m >= F.controlAt ? 0 : m <= -F.controlAt ? 1 : -1;
    if (by >= 0 && (by !== lastControl.by || e.hit - lastControl.at > 15_000)) {
      const kd = lastDown.by === by && e.hit - lastDown.at <= KD_FRESH_MS;
      lastControl = { by, at: e.hit };
      add(
        e.hit + 400,
        "control",
        4,
        1500,
        (t) => {
          const mt = momentumAt(t);
          if ((by === 0 ? mt : -mt) < F.controlAt - 0.1) return null;
          const again = saidControl === by;
          const pool = again && !kd && !boxing ? "control.still" : "control";
          const key = kd ? "control:kd" : again ? (boxing ? "control:again" : "control.still") : "control";
          return { pool, vars: two(by), lane: by, other: 1 - by, intensity: heat(key, t) };
        },
        { onPlace: () => (saidControl = by) },
      );
    }
  };
  /** v3: the move at `i` goes straight into a cover (a near-fall or the three: either way) */
  const covers = (i: number) => {
    const next = ev[i + 1];
    const e = ev[i];
    return !!next && next.k === "pin" && "by" in e && next.by === e.by;
  };
  /**
   * v3: a move, ground-and-pound, then a cover: the move's line ends before the cover starts, so
   * the cover gets its own line (a takedown line would otherwise talk over the whole ground beat)
   */
  const roomBeforeCover = (i: number) => {
    const g = ev[i + 1];
    const pin = ev[i + 2];
    const e = ev[i];
    if (!g || !pin || g.k !== "ground" || pin.k !== "pin" || !("by" in e) || g.by !== e.by || pin.by !== e.by) return undefined;
    return (pin.start - e.hit - gapMs) / pace;
  };
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.k === "strike") {
      const a = e.by;
      const b = 1 - a;
      if (e.out === "hit") {
        if (e.ko) {
          callKo(e, a, b);
          continue;
        }
        if (e.down) {
          callDown(e, i, a, b);
        } else {
          // the end of a flurry: count its landed blows
          let landed = 0;
          let big = false;
          if (e.combo !== undefined) {
            for (let j = i; j >= 0; j--) {
              const x = ev[j];
              if (x.k !== "strike" || x.by !== a || x.combo === undefined) break;
              if (x.out === "hit") {
                landed++;
                big ||= x.dmg >= F.bigDmg;
              }
              if (x.combo === 0) break;
            }
          }
          const nx = ev[i + 1];
          const more = nx && nx.k === "strike" && nx.by === a && (nx.combo ?? 0) > (e.combo ?? 0);
          if (landed >= 2 && !more) {
            const key = landed >= 4 ? "combo:huge" : landed === 3 ? "combo:big" : "combo";
            add(e.hit, "combo", big || landed >= 3 ? 6 : 5, 700, (t) => ({ pool: "combo", vars: two(a, { n: numWord(landed) }), lane: a, other: b, intensity: heat(key, t) }));
          } else if (!more && e.dmg >= F.bigDmg) {
            const shot = shotOf(e);
            add(e.hit, "big", 6, 700, (t) => ({ pool: "big", vars: two(a, { shot }), lane: a, other: b, intensity: heat("big", t) }));
          } else if (e.dmg >= F.landDmg) {
            const shot = shotOf(e);
            add(e.hit, "land", 3, 600, (t) => ({ pool: "land", vars: two(a, { shot, kind: B.kindWord[e.kind] }), lane: a, other: b, intensity: heat("land", t) }));
          }
          // the boxing booth: a fighter living off the jab (its jabRun-th landed jab of the round)
          if (boxing && e.kind === "jab") {
            const js = jabs[a];
            js.push(e.round);
            const nj = js.filter((r) => r === e.round).length;
            if (nj === F.jabRun) {
              add(e.hit + 300, "jab", 2, 1500, (t) => (t >= p.koHit - 3000 || roundAt(t) !== e.round ? null : { pool: "jab", vars: two(a, { nj: numWord(nj) }), lane: a, intensity: heat("jab", t) }));
            }
          }
        }
        afterBlow(e, i, a, b);
      } else if (e.out === "dodge") {
        const key = e.kind === "slam" || e.kind === "kick" ? "slip:big" : "slip";
        add(e.hit, "slip", 1, 500, (t) => ({ pool: "slip", vars: two(b, { kind: B.kindWord[e.kind] }), lane: b, other: a, intensity: heat(key, t) }));
      } else if (e.out === "miss" && e.kind !== "jab") {
        const key = e.kind === "slam" || e.kind === "kick" ? "whiff:big" : "whiff";
        add(e.hit, "whiff", 1, 500, (t) => ({ pool: "whiff", vars: two(a, { kind: B.kindWord[e.kind] }), lane: a, other: b, intensity: heat(key, t) }));
      } else if (e.out === "block" && (e.kind === "kick" || e.kind === "slam")) {
        add(e.hit, "block", 0, 500, (t) => ({ pool: "block", vars: two(b, { kind: B.kindWord[e.kind] }), lane: b, other: a, intensity: heat("block", t) }));
      }
    } else if (e.k === "down") {
      // the boxing booth talks over the count, from the referee's "one" (before the rising: never after it)
      if (boxing) add(e.start + DOWN_COUNT.firstMs, "count", 6.5, 3000, (t) => (t >= e.end - 700 ? null : { pool: "count", vars: two(e.by), lane: e.by, intensity: heat("count", t) }));
      add(e.end - 700, "up", 8, 900, (t) => ({ pool: "up", vars: two(e.by, { count: numWord(e.count) }), lane: e.by, intensity: heat("up", t) }));
    } else if (e.k === "clinch") {
      add(e.start + 250, "clinch", 2, 800, (t) => ({ pool: "clinch", vars: two(e.by), lane: e.by, intensity: heat("clinch", t) }));
      if (e.d >= BOO_MS) add(e.start + 1100, "clinch", 2, 900, (t) => ({ pool: "clinch.long", vars: {}, intensity: heat("clinch.long", t) }));
    } else if (e.k === "flying") {
      // v3: off the ropes (or a flying knee): a knockout, a knockdown, a big move, or a wipeout.
      // v6 (`top`): climbed the corner first: the climb gets its line when the beat leaves room
      // for one before contact, and the landing is called off the top
      const a = e.by;
      const b = 1 - a;
      if (e.top) {
        const room = (e.hit - e.start - gapMs) / pace;
        const shortest = Math.min(...lengthsOf(B.lines, "flying.climb", { ...common, ...two(a) }));
        if (room >= shortest) add(e.start, "climb", 6.9, 0, (t) => ({ pool: "flying.climb", vars: two(a), lane: a, other: b, intensity: heat("flying.climb", t) }), { maxMs: room });
      }
      if (e.out === "hit") {
        if (e.ko) {
          callKo(e, a, b);
          continue;
        }
        if (e.down) callDown(e, i, a, b);
        else {
          const move = moveOf(e);
          const pool = e.top ? (covers(i) ? "flying.top.cover" : "flying.top") : covers(i) ? "flying.cover" : "flying";
          add(e.hit, "flying", 7, 500, (t) => ({ pool, vars: two(a, { move }), lane: a, other: b, intensity: heat(pool, t) }), { maxMs: roomBeforeCover(i) });
        }
        afterBlow(e, i, a, b);
      } else {
        const pool = e.top ? "flying.top.miss" : "flying.miss";
        // (a climb always gets its landing, hit or miss: the call it was building to)
        add(e.hit, "flying", e.top ? 7 : 4, 500, (t) => ({ pool, vars: two(a), lane: a, other: b, intensity: heat(pool, t) }));
      }
    } else if (e.k === "takedown") {
      // v3: a takedown or a throw, called at the slam; a stuffed one is the defender's moment
      const a = e.by;
      const b = 1 - a;
      if (e.out === "hit") {
        const move = moveOf(e);
        // straight into a cover: the move and the cover in one line (a separate cover line has no room)
        const pool = covers(i) ? "takedown.cover" : "takedown";
        const key = pool === "takedown.cover" ? pool : e.kind === "suplex" || e.kind === "slam" ? "takedown:big" : "takedown";
        add(e.hit, "takedown", 7, 500, (t) => ({ pool, vars: two(a, { move }), lane: a, other: b, intensity: heat(key, t) }), { maxMs: roomBeforeCover(i) });
        afterBlow(e, i, a, b);
      } else add(e.hit, "stuffed", 3, 600, (t) => ({ pool: "stuffed", vars: two(b), lane: b, other: a, intensity: heat("stuffed", t) }));
    } else if (e.k === "ground") {
      add(e.start + 200, "ground", 5, 600, (t) => ({ pool: "ground", vars: two(e.by), lane: e.by, other: 1 - e.by, intensity: heat("ground", t) }));
      afterBlow(e, i, e.by, 1 - e.by);
    } else if (e.k === "pin") {
      // v3: the cover, as the referee drops, ahead of a hurt line off the ground-and-pound (short
      // enough to end before the kick-out or the three: the same pool either way, so it never gives
      // away which it is), then the kick-out. After a takedown or a flying move straight into the
      // cover there's no room for it: that move's line says the cover (takedown.cover, flying.cover).
      const a = e.by;
      const b = 1 - a;
      add(e.start, "cover", 6.5, 200, (t) => ({ pool: "cover", vars: two(a), lane: a, other: b, intensity: heat("cover", t) }), { maxMs: (e.hit - e.start - gapMs) / pace });
      if (e.count < 3) {
        const pool = e.count === 2 ? "nearFall" : "nearFall.one";
        add(e.hit, "nearFall", 8, 500, (t) => ({ pool, vars: two(b), lane: b, other: a, intensity: heat(pool, t) }));
      }
      // (the three: with the ending, below)
    } else if (e.k === "taunt") {
      add(e.start, "taunt", 3, 600, (t) => ({ pool: "taunt", vars: two(e.by), lane: e.by, intensity: heat("taunt", t) }));
    } else if (e.k === "circle" && e.d >= 1100) {
      // now and then the round's own feel-out line: the opening minute, or tired and resetting
      const own = feelRand() < F.feelRoundShare;
      add(e.start + 150, "feel", 1, 1800, (t) => {
        // whoever has thrown more takes the centre
        const s = statsAt(t);
        const a = s[0].thrown === s[1].thrown ? (i % 2) : s[0].thrown > s[1].thrown ? 0 : 1;
        const pool = !own ? "feel" : roundAt(t) === 0 && downsAt(t) === 0 ? "feel.early" : "feel.late";
        return { pool, vars: two(a), lane: a, intensity: heat(pool, t) };
      });
    }
  }
  // the numbers, now and then (the boxing booth sometimes reads accuracy instead)
  for (let r = 0; r < R; r++) {
    for (let t = p.roundStart[r] + 8000; t < p.roundEnd[r] - 4000; t += 2500) {
      const accuracy = boxing && statRand() < 0.5;
      add(t, "stats", 2, 0, (at) => {
        const s = statsAt(at);
        if (s[0].landed + s[1].landed < 4 || at >= cut) return null;
        if (accuracy) {
          const rate = s.map((x) => (x.thrown ? x.landed / x.thrown : 0));
          const a = rate[0] >= rate[1] ? 0 : 1;
          const tens = Math.round(rate[a] * 10);
          if (s[a].thrown >= F.accuracyThrown && rate[a] >= F.accuracyAt && rate[a] >= rate[1 - a] + F.accuracyEdge && TENS[tens]) {
            return { pool: "accuracy", vars: two(a, { pa: `${TENS[tens]} percent` }), lane: a, intensity: heat("accuracy", at) };
          }
        }
        const a = s[0].landed >= s[1].landed ? 0 : 1;
        return { pool: "stats", vars: two(a, { la: numWord(s[a].landed), lb: numWord(s[1 - a].landed) }), lane: a, intensity: heat("stats", at) };
      });
    }
  }

  /* ── the knockout: the count, the winner, the replay, the verdict ── */
  /** the fight in one line, after the finish: a war, a comeback, a rout, or plain */
  const verdictOf = (w: number) => (t: number): Draft => {
    const l = 1 - w;
    const s = p.statsAfter[ev.length - 1];
    const downs = [s[0].knockdowns, s[1].knockdowns];
    const pool = downs[l] > 0 && downs[w] > 1 ? "verdict.war" : downs[l] > 0 ? "verdict.comeback" : s[w].landed >= 1.6 * Math.max(1, s[l].landed) ? "verdict.dominant" : "verdict";
    return { pool, vars: two(w, { la: numWord(s[w].landed), lb: numWord(s[l].landed) }), lane: w, other: l, intensity: heat(pool, t) };
  };
  /** the time (real ms) the pool's shortest line takes to say, with these facts */
  const shortestOf = (pool: string, vars: Vars) => Math.min(...lengthsOf(B.lines, pool, vars));
  const koEv = ev.find((e) => (e.k === "strike" || e.k === "flying") && e.ko);
  if (koEv && (koEv.k === "strike" || koEv.k === "flying")) {
    const w = koEv.by;
    const l = 1 - w;
    const tenAt = p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs;
    add(tenAt, "winner", 10, 1500, (t) => ({ pool: "winner", vars: two(w, { round: numWord(koEv.round + 1) }), lane: w, other: l, place: 0, intensity: heat("winner", t) }));
    const shot = shotOf(koEv);
    add(p.koStart + 3600, "replay", 5, 2500, (t) => ({ pool: "replay", vars: two(w, { shot }), lane: w, intensity: heat("replay", t) }), { air: COMMENTARY.rhythm.afterResult });
    add(p.koStart + VERDICT_MS, "verdict", 7, 2600, verdictOf(w), { maxMs: 3400, air: COMMENTARY.rhythm.afterResult });
  }

  /*
   * ── v3, the pin: the three (at the third slap), the winner, the verdict. (No line over the
   * replay: as after a knockout, the winner's line runs into it; the crowd has the silence after
   * the verdict.)
   */
  const pinEv = p.v3 ? ev.find((e) => e.k === "pin" && e.count === 3) : undefined;
  const pinWinAt = p.koStart + PIN_WINNER_MS;
  if (pinEv && pinEv.k === "pin") {
    const w = pinEv.by;
    const l = 1 - w;
    // (in reduced motion the room is under any line: then the shortest, and the winner's line waits)
    add(pinEv.hit, "pin", 10, 0, (t) => ({ pool: "pin", vars: two(w), lane: w, other: l, intensity: heat("pin", t) }), { maxMs: Math.max((pinWinAt - pinEv.hit - gapMs) / pace, shortestOf("pin", two(w))) });
    add(pinWinAt, "winner", 10, 1500, (t) => ({ pool: "winner.pin", vars: two(w, { round: numWord(pinEv.round + 1) }), lane: w, other: l, place: 0, intensity: heat("winner.pin", t) }));
    add(p.koStart + VERDICT_MS, "verdict", 7, 2600, verdictOf(w), { maxMs: 3400, air: COMMENTARY.rhythm.afterResult });
  }

  /*
   * ── v3, the decision: the final bell, the judges, the cards (high score first, never whose),
   * the suspense, the hand raise. Nobody is named before the raise (plan.koHit); the raise is
   * the decision's last line, and the crowd has the celebration after it.
   */
  const decision = p.v3 && p.end.how === "decision" ? p.end : null;
  if (decision) {
    const D = FIGHT_V3.decision;
    const S = p.koStart;
    const w = decisionWinner(decision.cards);
    const split = decision.split === true;
    /** room (real ms) for a line from show ms `from` that must end before `to` */
    const until = (from: number, to: number) => (to - from - gapMs) / pace;
    // (reduced motion has room for the final bell and the raise only: each gets at least its shortest line)
    add(S + 150, "distance", 9, 400, (t) => ({ pool: "distance", vars: {}, intensity: heat("distance", t) }), { maxMs: Math.max(until(S + 150, S + D.cardsAt + 100), shortestOf("distance", {})) });
    add(S + D.cardsAt + 100, "judges", 8, 300, (t) => ({ pool: "judges", vars: {}, intensity: heat("judges", t) }), { maxMs: until(S + D.cardsAt + 100, p.cardAt[0] ?? S + D.suspenseAt) });
    p.cardAt.forEach((at, k) => {
      const card = decision.cards[k];
      const score = `${scoreWord(Math.max(card[0], card[1]))}, ${scoreWord(Math.min(card[0], card[1]))}`;
      const pool = k === p.cardAt.length - 1 ? "scorecard.last" : "scorecard";
      const next = p.cardAt[k + 1] ?? S + D.suspenseAt + 100;
      add(at, "scorecard", 9, 200, (t) => ({ pool, vars: { score }, intensity: heat(pool, t) }), { maxMs: until(at, next) });
    });
    const suspense = split ? "suspense.split" : "suspense";
    add(S + D.suspenseAt + 100, "suspense", 9, 300, (t) => ({ pool: suspense, vars: {}, intensity: heat(suspense, t) }), { maxMs: until(S + D.suspenseAt + 100, p.koHit) });
    const raise = split ? "raise.split" : "raise";
    add(p.koHit, "raise", 10, 0, (t) => ({ pool: raise, vars: two(w), lane: w, other: 1 - w, place: 0, intensity: heat(raise, t) }), { maxMs: Math.max(3000 / pace, shortestOf(raise, two(w))) });
  }

  /*
   * ── the two-person booth: the analyst in the silences (booth.ts), never inside a knockdown's
   * count, a cover and its count, a climb to the top rope, or from the finish on ──
   */
  const clear = COMMENTARY.booth.clearMs * pace;
  const quiet: Quiet[] = [];
  ev.forEach((e, i) => {
    if ((e.k === "strike" || e.k === "flying") && e.out === "hit" && (e.down || e.ko)) {
      const fall = e.ko ? undefined : ev.slice(i + 1).find((x) => x.k === "down");
      quiet.push([e.hit - clear, e.ko ? Infinity : (fall?.end ?? e.hit + 6000)]);
    }
    if (e.k === "flying" && e.top) quiet.push([e.start - clear, e.hit + 300]);
    if (e.k === "pin") quiet.push([e.start - clear, e.count === 3 ? Infinity : e.hit]);
  });
  if (p.v3 && p.end.how === "decision") quiet.push([p.koStart - clear, Infinity]);
  const specs = specialtiesFor(lineup, src);
  const lullRand = rng(fnv("lull", seed));
  const RY = COMMENTARY.rhythm;
  /** who's doing the better work by show ms `at`: three more landed, or well up on HP (-1: level; null: nothing to read yet) */
  const aheadAt = (at: number): 0 | 1 | -1 | null => {
    const s = statsAt(at);
    const hp = hpAt(at);
    if (s[0].landed + s[1].landed + s[0].takedowns + s[1].takedowns < 2) return null;
    return s[0].landed >= s[1].landed + 3 || hp[0] > hp[1] + 15 ? 0 : s[1].landed >= s[0].landed + 3 || hp[1] > hp[0] + 15 ? 1 : -1;
  };
  /** the play-by-play asks how it's going and the analyst reads the fight so far (once there's a fight to read) */
  const readPair = (at: number): readonly [Draft, Draft] | undefined => {
    const ahead = aheadAt(at);
    if (ahead === null) return undefined;
    const read: Draft = ahead >= 0 ? { pool: "colour.read", vars: two(ahead), lane: ahead, intensity: heat("colour.read", at) } : { pool: "colour.read.level", vars: two(0), intensity: heat("colour.read.level", at) };
    return [{ pool: "throw", vars: {}, intensity: heat("throw", at) }, read];
  };
  /*
   * Callbacks: something this booth really said earlier in the show, old enough to be worth coming
   * back to, once each. Only the past, and only what the room heard: a knockdown, a fighter hurt, a
   * big shot, a kick-out, a wipeout, and the analyst's own read (right, or wrong and big enough to say so).
   */
  const callback = (at: number, said: readonly Call[]): Draft | null => {
    const old = said.filter((c) => c.at + RY.callbackAfterMs * pace <= at && c.lane !== undefined);
    const when = (t: number) => (roundAt(t) === roundAt(at) ? "earlier on" : `back in round ${numWord(roundAt(t) + 1)}`);
    const from = (pool: string, c: Call | undefined, a = c?.lane): Draft | null =>
      c && a !== undefined && B.lines[pool] && !said.some((x) => x.pool === pool) ? { pool, vars: two(a, { when: when(c.at) }), lane: a, other: 1 - a, intensity: heat(pool, at) } : null;
    const latest = (test: (c: Call) => boolean) => old.filter(test).pop();
    const read = latest((c) => c.pool === "colour.read");
    const now = aheadAt(at);
    return (
      (read && now !== null && now >= 0 ? from(now === read.lane ? "colour.back.right" : "colour.back.wrong", read) : null) ??
      from("colour.back.down", latest((c) => c.kind === "down")) ??
      from("colour.back.near", latest((c) => c.pool === "nearFall")) ??
      from("colour.back.miss", latest((c) => c.pool === "flying.miss" || c.pool === "flying.top.miss")) ??
      from("colour.back.hurt", latest((c) => c.kind === "hurt")) ??
      from("colour.back.big", latest((c) => c.pool === "big"))
    );
  };
  const backRand = rng(fnv("back", seed));
  const react = (c: Call, at: number, said: readonly Call[]): Woven | null => {
    // (the same draw for every call, so one choice never shifts the next)
    const remember = backRand() < RY.callbackShare;
    // a break or a breather is when people remember things: now and then the analyst goes back to one
    if (remember && at < cut && REMEMBER.test(c.pool ?? "")) {
      const back = callback(at, said);
      if (back) return { line: back, always: c.kind === "roundEnd" };
    }
    // a long break's replay is over: the play-by-play asks how the fight's going
    if (c.pool === "rest.replay") return at < cut ? { pair: readPair(at), always: true } : null;
    const filler = FILLER[c.pool ?? ""];
    if (filler && B.lines[filler] && at < cut) {
      const a = c.lane ?? 0;
      return { line: { pool: filler, vars: two(a), lane: c.pool === "land" ? a : undefined, intensity: heat(filler, at) }, filler: true };
    }
    const pool = REACT[c.pool ?? ""];
    if (!pool || !B.lines[pool] || c.lane === undefined || at >= cut) return null;
    const a = c.lane;
    // a takeover's reaction only while it's still true
    if (pool === "colour.control" && (a === 0 ? momentumAt(at) : -momentumAt(at)) < F.controlAt - 0.1) return null;
    const line: Draft = { pool, vars: two(a), lane: a, other: 1 - a, intensity: heat(pool, at) };
    const gasp: Draft | undefined = GASP.has(c.pool ?? "") && c.intensity >= 1 ? { pool: "colour.gasp", vars: {}, intensity: heat("colour.gasp", at) } : undefined;
    if (!pool.startsWith("colour.round.")) return { line, gasp };
    // a round's bell: the break is the analyst's (the round, or the play-by-play asks how the fight's going)
    return { line, pair: readPair(at), always: true };
  };
  const lull = (at: number, _prev: Call, said: readonly Call[]): Woven | null => {
    // (the same draws whatever happens, so one choice never shifts the next)
    const [r2, r3, r4] = [lullRand(), lullRand(), lullRand()];
    if (at < p.roundStart[0] + 4000 || at >= cut - 2500) return null;
    const back = r4 < RY.callbackShare ? callback(at, said) : null;
    if (back) return { line: back };
    const pair = readPair(at);
    // one line: now and then a fighter's specialty (when it has one), else the lull
    const who = r2 < 0.5 ? 0 : 1;
    const sp = specs[who] ?? specs[1 - who];
    const subject = specs[who] ? who : 1 - who;
    const sPool = specPool(sp, B.lines);
    const line: Draft =
      sp && sPool && r3 < SPEC_SHARE
        ? { pool: sPool, vars: two(subject, { spec: sp.word }), lane: subject, intensity: heat(sPool, at) }
        : { pool: "colour.lull", vars: two(who), intensity: heat("colour.lull", at) };
    return { pair, line };
  };
  // a thought the action lands on, and what the analyst says about that
  const cutRand = rng(fnv("cut", seed));
  const cutOff = (next: Call, at: number): Draft | null => {
    const who = cutRand() < 0.5 ? 0 : 1;
    if (!CUTS_OFF.has(next.pool ?? "") || at < p.roundStart[0] + 3000 || at >= cut - 2500) return null;
    return { pool: "colour.cut", vars: two(who), intensity: heat("colour.cut", at) };
  };
  const resume = (c: Call, at: number): Draft | null =>
    at < cut && c.lane !== undefined ? { pool: "colour.resume", vars: two(c.lane), intensity: heat("colour.resume", at) } : null;
  // the analyst's own lines that answer "how's it going?": the play-by-play may hand over to them
  const handOver = (next: Call, at: number): Draft | null => (HAND_OVER.has(next.pool ?? "") && at < cut ? { pool: "throw", vars: {}, intensity: heat("throw", at) } : null);
  const calls = twoHanded(schedule(slots, B.lines, seed, p.total, pace, B.tiers, common, opts.slot), { booth: boothKey, pools: B.lines, tiers: B.tiers, seed, end: p.total, pace, round: opts.slot, quiet, react, lull, cut: cutOff, resume, handOver });

  /* ── the viewer's pick: how it's going, in the quiet moments, and how it ended ── */
  const pick = opts.pick ?? -1;
  if (pick !== 0 && pick !== 1) return calls;
  const picked = weavePick(
    calls,
    B.lines,
    seed,
    p.total,
    pace,
    PICK_AFTER,
    (t) => {
      if (t >= cut - 3000) return null;
      const s = statsAt(t);
      const pl = s[pick].landed;
      const ol = s[1 - pick].landed;
      if (pl + ol < 4) return null;
      const vars = { p: name(pick), b: name(1 - pick), pl: String(pl), ol: String(ol) };
      const hp = hpAt(t);
      const pool = pl >= ol + 3 || hp[pick] > hp[1 - pick] + 15 ? "pick.ahead" : ol >= pl + 3 ? "pick.behind" : "pick.level";
      return { pool, vars, lane: pick, intensity: heat(pool, t) };
    },
    closing(),
    B.tiers,
  );
  return stamp(picked, boothKey);

  /**
   * the closing line on the viewer's pick, after the result (a win on any of the viewer's selections
   * is a win): after a knockout only. (The live show calls one general commentary for everyone and
   * passes no pick; v3's pin and decision have no pick lines of their own.)
   */
  function closing(): { from: number; write: (at: number) => Draft | null } | undefined {
    const end = koEv && (koEv.k === "strike" || koEv.k === "flying") ? { w: koEv.by, from: p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs, won: "pick.won", lost: "pick.lost" } : null;
    if (!end) return undefined;
    return {
      from: end.from,
      write: (t) => {
        const won = pick === end.w || (opts.picks ?? []).includes(end.w);
        const pool = won ? end.won : end.lost;
        return { pool, vars: { p: name(won ? end.w : pick) }, lane: won ? end.w : pick, intensity: heat(pool, t) };
      },
    };
  }
}

const blank = (): FighterStats => ({ thrown: 0, landed: 0, big: 0, blocked: 0, dodged: 0, knockdowns: 0, damage: 0, takedowns: 0, stuffs: 0, flying: 0, nearFalls: 0 });
