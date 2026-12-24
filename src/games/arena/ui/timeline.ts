/**
 * The show's clock, shared by the flat view and every 3D scene: given the script and the
 * milliseconds since the round started, where is everybody? Pure (no React, no three), so the
 * scenes, the flat view and the game shell agree on exactly when the show ends.
 *
 * A fight (script v2) runs: intro (walk-out, the round-1 card, the bell) → round 1 → break →
 * round 2 → break → round 3, which ends on the KO → outro (the count, a slow-motion replay of the
 * KO, the celebration). Every segment is a fixed span of the clock; hit-stop and slow motion are
 * remaps inside a span, never a pause, so `showDuration` is exact. A v1 fight (stored before v2)
 * is upgraded on the fly by `fightOf` and plays through the same code.
 *
 * Chog Fight v3 (script v5, Chog only) plays through the same clock with three endings (see
 * FIGHT_V3 and the "v3" fields of FightPlan / FightFrame): intro → round 1 → break (5–8 s, per
 * script) → … → the round that ends it:
 *  - KO:       a KO in any round → the outro exactly as v2 (count, replay, celebration); phase "ko"
 *  - pin:      the 3-count ends the round → the bell, a replay of the slam, the celebration; phase "outro"
 *  - decision: round 3 to its bell → the bell, "to the judges", three cards read one at a time, the
 *              suspense hold (the referee holding a wrist of each), the hand raise, the celebration;
 *              phase "outro"
 * Every v3 show fits LIVE.showMaxMs["chog-fight"] (110.2 s): at most 3.2 + 3 × 24 + 2 × 8 + 18 = 109.2 s.
 *
 * The longer rests (scripts v9, Chog, and v10, Moncock, from LIVE.rests.at; config.FIGHT_RESTS):
 * the same fights and outros with the script's own, longer breaks. In each one, once both are in
 * their corners, the round's best moment plays again in slow motion (plan.rests, frame.replay as in
 * the KO's replay; frame.rest says whose moment it is), then the corners finish their work.
 *
 * Chog Fight v6 (script v6, from LIVE.chogV6.at) plays through exactly the same clock (plan.v3 is
 * true for it too; plan.v6 marks it, plan.spec has the two specialties): the same rounds, breaks and
 * outros, so the same longest show. What is new is in the beats: a flying move with `top` comes off
 * the top rope, a longer beat (config.CHOG_V6.topMs) staged in parts (TOP_ROPE, the move frame's
 * `rope`): to the corner, up the ropes, a moment on the top rope, the leap; the contact is HIT_AT
 * through the beat, as every flying move.
 */
import { CHOG_V3, DERBY_V4, DERBY_V5, FIGHT_RESTS, type ChogSpecialty } from "../config";
import {
  FIGHT_FORMAT,
  GROUND_AT,
  HIT_AT,
  PIN_COUNT,
  RACE_FORMAT,
  SLAM_AT,
  pinMomentMs,
  type AnyFight,
  type AnyScript,
  type BlowKind,
  type FightEndV3,
  type FightEvent,
  type FightEventV3,
  type FightScript,
  type FightScriptV1,
  type FlyingKind,
  type RaceScript,
  type StrikeOutcome,
  type TakedownKind,
} from "../engine";

export const FIGHT = {
  /** walk-out, the round-1 card and the opening bell */
  introMs: 3200,
  /** minimum action per round (the script's rounds are exactly this long) */
  roundMs: FIGHT_FORMAT.roundMs,
  rounds: FIGHT_FORMAT.rounds,
  /** corner rest between rounds; the next round's card shows in its last `cardMs` */
  breakMs: 4000,
  cardMs: 1600,
  /** after the KO: the count, the replay, the celebration */
  outroMs: 9000,
  countMs: 3600,
  replayMs: 2800,
  /** the replay shows the show clock from KO contact + replayFrom to + replayTo, slowed to fill replayMs */
  replayFrom: -1100,
  replayTo: 500,
  /** a strike's contact moment as a fraction of its beat */
  hitAt: HIT_AT,
} as const;

/**
 * Chog Fight v3's clock (ms). Like CHOG_V3 (config.ts) these are derivation inputs once v5 rounds
 * have been played (a show's length is its settlement time): change them only with a new script
 * version and cutover. Outro times are ms from the end of the last round (plan.koStart).
 *   KO        0 count (the ref's ten over the loser) · 3,600 replay of the KO · 6,400 celebration · 9,000 end
 *   pin       0 bell (the referee's signal, the winner up) · 3,600 replay of the slam · 6,400 celebration · 9,000 end
 *   decision  0 the final bell · 2,400 "to the judges" (cards phase) · cards read at 4,800 / 6,700 / 8,600 ·
 *             10,800 suspense (the referee takes a wrist of each) · 13,400 the hand raise · 14,600 celebration · 18,000 end
 * Breaks are the script's own (5,000–8,000 each); the next round's card shows in a break's last cardMs.
 * The longest show: 3,200 + 3 × 24,000 + 2 × 8,000 + 18,000 = 109,200 ≤ LIVE.showMaxMs["chog-fight"] (110,200).
 */
export const FIGHT_V3 = {
  introMs: FIGHT.introMs,
  rounds: FIGHT_FORMAT.rounds,
  /** a round's nominal length: the round clock counts this down; a round stopped by a KO or pin is shorter */
  roundMs: CHOG_V3.roundMs,
  cardMs: FIGHT.cardMs,
  ko: { outroMs: FIGHT.outroMs, countMs: FIGHT.countMs, replayMs: FIGHT.replayMs, replayFrom: FIGHT.replayFrom, replayTo: FIGHT.replayTo },
  /** the replay shows the finishing slam (or flying move) from its contact + replayFrom to + replayTo */
  pin: { outroMs: 9000, bellMs: 3600, replayMs: 2800, replayFrom: -1100, replayTo: 600 },
  decision: { outroMs: 18_000, cardsAt: 2400, cardAt: [4800, 6700, 8600] as const, suspenseAt: 10_800, raiseAt: 13_400, celebrateAt: 14_600 },
} as const;
/**
 * Chog Fight v6: the parts of a top-rope move (a flying event with `top`), as shares of the time
 * from the beat's start to its contact (HIT_AT through the beat): the walk to the corner [0, corner),
 * up the ropes [corner, climb), on the top rope [climb, perch), the leap [perch, 1); the landing after
 * the contact. The sound (conductor.ts: the climb, the leap), the flat view and the move frame's
 * `rope` read these. They match the 3D dive's staging (three/chog/moves.ts flying(): up the ropes
 * from 0.12 of the beat, on the top rope by 0.26, the leap from 0.3, the contact at HIT_AT 0.45,
 * i.e. 0.27 / 0.58 / 0.67 of the way to the contact), so the climb and the leap sound as they show.
 */
export const TOP_ROPE = { corner: 0.27, climb: 0.58, perch: 0.67, hitAt: HIT_AT } as const;
export type RopePart = "corner" | "climb" | "perch" | "leap";
/** where a top-rope move is at `u` (0..1) of the way from its start to its contact; null at or after the contact */
export const ropePartAt = (u: number): RopePart | null => (u >= 1 ? null : u < TOP_ROPE.corner ? "corner" : u < TOP_ROPE.climb ? "climb" : u < TOP_ROPE.perch ? "perch" : "leap");

export const RACE = { introMs: 1000, runMs: 33_000, outroMs: 2400, laps: RACE_FORMAT.laps } as const;
/** a race's run length: v4 races ran 1.5 × v3's, v5 races (the oval 1.5 × as long again) 1.45 × v4's */
export const raceRunMs = (s: Pick<RaceScript, "v">): number => (s.v === 8 ? DERBY_V5.runMs : s.v === 4 ? DERBY_V4.runMs : RACE.runMs);

/* ── fights: the plan (flattened, timed, with running totals), cached per script ─────────── */

export type FighterStats = {
  /** strikes thrown */
  thrown: number;
  /** strikes that connected */
  landed: number;
  /** heavy blows that connected (≥ 10 HP, or a knockdown) */
  big: number;
  /** the other one's strikes this fighter blocked / slipped */
  blocked: number;
  dodged: number;
  /** times this fighter put the other down (the KO included) */
  knockdowns: number;
  /** HP taken off the other fighter (v3: takedowns, ground-and-pound and flying moves included) */
  damage: number;
  /** v3 (0 in v2): takedowns and throws this fighter landed; the other one's this fighter stuffed */
  takedowns: number;
  stuffs: number;
  /** v3: flying moves this fighter landed; this fighter's covers the other kicked out of */
  flying: number;
  nearFalls: number;
};

/**
 * An event placed on the show clock. `hit` is its moment: a strike's or flying move's contact
 * (HIT_AT), a takedown's slam (SLAM_AT), ground-and-pound's damage (GROUND_AT), a pin's kick-out
 * or third slap (engine.pinMomentMs); = start for the others. HP and stats change at `hit`.
 */
export type TimedEvent = FightEventV3 & {
  /** index in the plan */
  i: number;
  /** 0-based round */
  round: number;
  /** show ms: start, end, and the moment (see above) */
  start: number;
  end: number;
  hit: number;
};

/** the parts of an outro, in order: KO count → replay → celebrate; pin bell → replay → celebrate; decision bell → cards → suspense → raise → celebrate */
export type OutroPhase = "count" | "replay" | "bell" | "cards" | "suspense" | "raise" | "celebrate";
export type FightEnding = FightEndV3["how"];

export type FightPlan = {
  /** the fight as played (a v1 script is upgraded to v2) */
  script: AnyFight;
  events: TimedEvent[];
  /** show ms each round starts and ends (rings the bell; a stopped round ends at its finish) */
  roundStart: number[];
  roundEnd: number[];
  /**
   * the deciding moment: the KO contact (v2 and v3), a pin's third slap, a decision's hand raise;
   * and the outro's start (the end of the last round). The crowd erupts at koHit.
   */
  koHit: number;
  koStart: number;
  total: number;
  /** HP and stats after event i's moment (index i), before any event at index -1 → initial */
  hpAfter: [number, number][];
  statsAfter: [FighterStats, FighterStats][];
  /* ── v3 (filled for v2 too: a KO in round 3, 4 s breaks) ── */
  /** a Chog Fight v3 script (v5, and v6: the same format) */
  v3: boolean;
  /** a Chog Fight v6 script (v6): the specialties shaping it, top-rope moves; and the two specialties (lineup order), null before v6 */
  v6: boolean;
  spec: [ChogSpecialty, ChogSpecialty] | null;
  /** how it ends: KO / pin in `round` (1-based), or a decision with the cards (the deciding card last) */
  end: FightEndV3;
  /** the corner rests (ms) after rounds 1, 2… */
  breakMs: number[];
  /** a round's nominal length (the round clock counts it down) */
  roundMs: number;
  /** show ms the replay centres on: the KO contact, the finishing slam or flying move of a pin; -1 for a decision */
  replayAt: number;
  /** the outro's parts, in show ms [from, to) */
  outro: { phase: OutroPhase; from: number; to: number }[];
  /** a decision: show ms each judge's card is read (in `end.cards` order); else [] */
  cardAt: number[];
  /** the look back in each corner rest (the longer rests only; null in a rest without one: nothing landed) */
  rests: (RestReplay | null)[];
};

/** a rest's replay: shown over show ms [from, to), of event `i` (its moment at show ms `at`, which the slow motion reaches at show ms `hit`), landed by `by` */
export type RestReplay = { from: number; to: number; at: number; hit: number; i: number; by: 0 | 1 };

const zeroStats = (): FighterStats => ({ thrown: 0, landed: 0, big: 0, blocked: 0, dodged: 0, knockdowns: 0, damage: 0, takedowns: 0, stuffs: 0, flying: 0, nearFalls: 0 });

/** a v1 fight (one 700 ms exchange per blow) as three short v2 rounds */
function upgrade(s: FightScriptV1): FightScript {
  const n = s.blows.length;
  const per = Math.max(1, Math.ceil(n / FIGHT.rounds));
  const rounds = Array.from({ length: FIGHT.rounds }, (_, r) => {
    const chunk = s.blows.slice(r * per, (r + 1) * per);
    const events: FightEvent[] = chunk.length
      ? chunk.map((b, j) => ({ k: "strike", at: j * 700, d: 700, by: b.by, kind: b.kind, out: "hit", dmg: b.power, ...(r * per + j === n - 1 ? { ko: true } : {}) }))
      : [{ k: "circle", at: 0, d: 1000 }];
    return { ms: events.reduce((a, e) => a + e.d, 0), events };
  });
  return { kind: "fight", v: 2, story: "seesaw", rounds, hp: s.hp, blows: s.blows };
}

const upgraded = new WeakMap<FightScriptV1, FightScript>();
/** the playable view of any fight script: v2, v3 (v5), v6, v7 and the ones with longer rests (v9, v10) as they are, v1 upgraded to v2 (null for a race) */
export function fightOf(s: AnyScript | null | undefined): AnyFight | null {
  if (!s || s.kind !== "fight") return null;
  if (s.v === 2 || s.v === 5 || s.v === 6 || s.v === 7 || s.v === 9 || s.v === 10) return s;
  const v1 = s as FightScriptV1;
  let u = upgraded.get(v1);
  if (!u) upgraded.set(v1, (u = upgrade(v1)));
  return u;
}

/** an event's moment on the show clock (see TimedEvent) */
function momentOf(e: FightEventV3, start: number): number {
  if (e.k === "strike" || e.k === "flying") return start + Math.round(e.d * FIGHT.hitAt);
  if (e.k === "takedown") return start + Math.round(e.d * SLAM_AT);
  if (e.k === "ground") return start + Math.round(e.d * GROUND_AT);
  if (e.k === "pin") return start + pinMomentMs(e.count);
  return start;
}

/** HP an event takes off the other fighter (0 for anything that doesn't land) */
export function damageOf(e: FightEventV3): number {
  if (e.k === "strike" || e.k === "flying") return e.out === "hit" ? e.dmg : 0;
  if (e.k === "takedown") return e.out === "hit" ? e.dmg : 0;
  if (e.k === "ground") return e.dmg;
  return 0;
}

/** an outro's length by ending (v2 fights end by KO) */
export const outroMsOf = (how: FightEnding): number => (how === "decision" ? FIGHT_V3.decision.outroMs : how === "pin" ? FIGHT_V3.pin.outroMs : FIGHT.outroMs);

/**
 * The moment a rest looks back at: the round's biggest blow, slam or flying move, whoever landed
 * it (a knockdown before anything; the later one when two did the same damage). It is over well
 * before the next round's card, or there's none.
 */
function restReplay(events: readonly TimedEvent[], round: number, bell: number, breakMs: number): RestReplay | null {
  let best: TimedEvent | null = null;
  let most = 0;
  for (const e of events) {
    if (e.round !== round || e.k === "ground") continue;
    const dmg = damageOf(e);
    if (!dmg) continue;
    const score = dmg + ((e.k === "strike" || e.k === "flying") && e.down ? 100 : 0);
    if (score >= most) {
      best = e;
      most = score;
    }
  }
  const from = bell + FIGHT_RESTS.replayAt;
  const to = from + FIGHT_RESTS.replayMs;
  return best && "by" in best && to <= bell + breakMs - FIGHT.cardMs ? { from, to, at: best.hit, hit: from + FIGHT_RESTS.replayMs * contactT(-FIGHT.replayFrom, restReplayTo(best)), i: best.i, by: best.by as 0 | 1 }
    : null;
}
/** how long after the contact a rest's replay runs on, as in the finish's own (a blow, or a slam or flying move) */
const restReplayTo = (e: TimedEvent): number => (e.k === "strike" ? FIGHT.replayTo : FIGHT_V3.pin.replayTo);
/** the show moment a replay is at, `t` (0..1) through it: slow into the contact and out of it */
const slowMoU = (t: number) => 0.15 * t + 0.85 * t * t * (3 - 2 * t);
const slowMo = (at: number, before: number, after: number, t: number) => at + before + (after - before) * slowMoU(t);
/** ... and how far through it (0..1) the contact comes, `before` ms in of `before + after` */
function contactT(before: number, after: number): number {
  let lo = 0;
  let hi = 1;
  for (let n = 0; n < 24; n++) {
    const mid = (lo + hi) / 2;
    if (slowMoU(mid) < before / (before + after)) lo = mid;
    else hi = mid;
  }
  return hi;
}

const plans = new WeakMap<AnyFight, FightPlan>();
export function fightPlan(src: AnyFight | FightScriptV1): FightPlan {
  const s = fightOf(src)!;
  const cached = plans.get(s);
  if (cached) return cached;
  const v3 = s.v === 5 || s.v === 6 || s.v === 7 || s.v === 9;
  const v6 = s.v === 6 || s.v === 7 || s.v === 9;
  const breakMs = s.breaks ?? s.rounds.slice(1).map(() => FIGHT.breakMs);
  const end: FightEndV3 = v3 ? s.end : { how: "ko", round: s.rounds.length };
  const events: TimedEvent[] = [];
  const roundStart: number[] = [];
  const roundEnd: number[] = [];
  let t: number = FIGHT.introMs;
  s.rounds.forEach((rd, r) => {
    if (r > 0) t += breakMs[r - 1];
    roundStart.push(t);
    for (const e of rd.events) {
      const start = t + e.at;
      events.push({ ...e, i: events.length, round: r, start, end: start + e.d, hit: momentOf(e, start) });
    }
    t += rd.ms;
    roundEnd.push(t);
  });
  const hpAfter: [number, number][] = [];
  const statsAfter: [FighterStats, FighterStats][] = [];
  let hp: [number, number] = [100, 100];
  let st: [FighterStats, FighterStats] = [zeroStats(), zeroStats()];
  let koHit = t;
  let replayAt = -1;
  for (const e of events) {
    if (e.k === "strike" || e.k === "flying") {
      hp = [hp[0], hp[1]];
      st = [{ ...st[0] }, { ...st[1] }];
      const a = st[e.by];
      const d = st[1 - e.by];
      a.thrown++;
      if (e.out === "hit") {
        a.landed++;
        a.damage += e.dmg;
        if (e.dmg >= 10 || e.down || e.ko) a.big++;
        if (e.down || e.ko) a.knockdowns++;
        if (e.k === "flying") a.flying++;
        hp[1 - e.by] = Math.max(0, hp[1 - e.by] - e.dmg);
      } else if (e.out === "block") d.blocked++;
      else if (e.out === "dodge") d.dodged++;
      if (e.ko) koHit = replayAt = e.hit;
      if (e.k === "flying" && e.out === "hit" && !e.down && !e.ko) replayAt = e.hit;
    } else if (e.k === "takedown") {
      hp = [hp[0], hp[1]];
      st = [{ ...st[0] }, { ...st[1] }];
      if (e.out === "hit") {
        st[e.by].takedowns++;
        st[e.by].damage += e.dmg;
        if (e.dmg >= 10) st[e.by].big++;
        hp[1 - e.by] = Math.max(0, hp[1 - e.by] - e.dmg);
        replayAt = e.hit;
      } else st[1 - e.by].stuffs++;
    } else if (e.k === "ground") {
      hp = [hp[0], hp[1]];
      st = [{ ...st[0] }, { ...st[1] }];
      const n = e.n ?? 1;
      st[e.by].thrown += n;
      st[e.by].landed += n;
      st[e.by].damage += e.dmg;
      hp[1 - e.by] = Math.max(0, hp[1 - e.by] - e.dmg);
    } else if (e.k === "pin") {
      if (e.count < 3) {
        st = [{ ...st[0] }, { ...st[1] }];
        st[e.by].nearFalls++;
      } else koHit = e.hit;
    }
    hpAfter.push(hp);
    statsAfter.push(st);
  }
  const koStart = t;
  const outro: FightPlan["outro"] = [];
  const cardAt: number[] = [];
  const part = (phase: OutroPhase, from: number, to: number) => outro.push({ phase, from: koStart + from, to: koStart + to });
  if (end.how === "decision") {
    const D = FIGHT_V3.decision;
    koHit = koStart + D.raiseAt;
    part("bell", 0, D.cardsAt);
    part("cards", D.cardsAt, D.suspenseAt);
    part("suspense", D.suspenseAt, D.raiseAt);
    part("raise", D.raiseAt, D.celebrateAt);
    part("celebrate", D.celebrateAt, D.outroMs);
    for (let k = 0; k < end.cards.length; k++) cardAt.push(koStart + D.cardAt[Math.min(k, D.cardAt.length - 1)]);
    replayAt = -1;
  } else if (end.how === "pin") {
    const P = FIGHT_V3.pin;
    part("bell", 0, P.bellMs);
    part("replay", P.bellMs, P.bellMs + P.replayMs);
    part("celebrate", P.bellMs + P.replayMs, P.outroMs);
  } else {
    replayAt = koHit;
    part("count", 0, FIGHT.countMs);
    part("replay", FIGHT.countMs, FIGHT.countMs + FIGHT.replayMs);
    part("celebrate", FIGHT.countMs + FIGHT.replayMs, FIGHT.outroMs);
  }
  const plan: FightPlan = {
    script: s,
    events,
    roundStart,
    roundEnd,
    koHit,
    koStart,
    total: koStart + outroMsOf(end.how),
    hpAfter,
    statsAfter,
    v3,
    v6,
    spec: v6 && s.spec ? s.spec : null,
    end,
    breakMs,
    roundMs: v3 ? FIGHT_V3.roundMs : FIGHT.roundMs,
    replayAt,
    outro,
    cardAt,
    rests: breakMs.map((ms, r) => (s.v === 9 || s.v === 10 ? restReplay(events, r, roundEnd[r], ms) : null)),
  };
  plans.set(s, plan);
  return plan;
}

/** the index of the event running at show ms (the last one whose start ≤ ms), -1 before the first */
export function eventIndexAt(p: FightPlan, ms: number): number {
  let lo = 0;
  let hi = p.events.length - 1;
  if (hi < 0 || ms < p.events[0].start) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (p.events[mid].start <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** total show length (ms) */
export function showDuration(s: AnyScript): number {
  if (s.kind === "fight") return fightPlan(s).total;
  return RACE.introMs + raceEnd(s) * raceRunMs(s) + RACE.outroMs;
}

/**
 * Where "skip" should jump to (show ms): just before the deciding moment, so the skip still plays
 * the finish — for a fight, the winner's last flurry and the KO, then the whole outro (count,
 * replay, celebration); for a race, the final stretch to the line.
 */
export function skipTo(s: AnyScript): number {
  if (s.kind === "fight") {
    const p = fightPlan(s);
    // back to the start of the beat 2.5 s before the KO contact (never into an earlier round);
    // v3: before the finishing slam of a pin, or the last seconds of a decision (then the cards)
    const at = p.end.how === "decision" ? p.koStart - 6000 : p.end.how === "pin" ? p.replayAt - 2500 : p.koHit - 2500;
    const i = eventIndexAt(p, at);
    return Math.max(p.roundStart[p.roundStart.length - 1], i >= 0 ? p.events[i].start : at);
  }
  const win = s.splits[s.order[0]];
  return RACE.introMs + win[win.length - 1] * raceRunMs(s) - 4500;
}

/** reduced motion: the same show, faster */
export const showSpeed = (reducedMotion: boolean) => (reducedMotion ? 2.5 : 1);

/** "1:12": ms as a fight clock */
export const clockOf = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** a judge's card as the boards show it, each score with its corner (entrant 0 = RED, 1 = BLUE): "28 RED – 29 BLUE" */
export const cardLabel = (c: readonly [number, number]): string => `${c[0]} RED – ${c[1]} BLUE`;

/** the fighter a decision goes to (the one with at least two of the cards) */
export const decisionWinner = (cards: readonly (readonly [number, number])[]): 0 | 1 => (cards.filter(([a, b]) => a > b).length >= 2 ? 0 : 1);

/**
 * How the fight was won, for the HUD and the result overlay (null for a race). Show it only once
 * the end is known (frame.end): "KO · R2 1:12" (the round and its clock at the KO contact),
 * "PIN · R3 0:41" (at the three-count), "RED BY DECISION · 30-27 29-28 29-28" or
 * "BLUE BY SPLIT DECISION · 29-28 28-29 30-27" (each card with the winner's score first).
 */
export function methodOf(s: AnyScript): string | null {
  const f = fightOf(s);
  if (!f) return null;
  const p = fightPlan(f);
  const e = p.end;
  if (e.how === "decision") {
    const w = decisionWinner(e.cards);
    return `${w === 0 ? "RED" : "BLUE"} BY ${e.split ? "SPLIT DECISION" : "DECISION"} · ${e.cards.map((c) => `${c[w]}-${c[1 - w]}`).join(" ")}`;
  }
  const r = p.roundStart.length - 1;
  return `${e.how === "pin" ? "PIN" : "KO"} · R${r + 1} ${clockOf(p.koHit - p.roundStart[r])}`;
}

export type Callout = {
  /** short broadcast-style text: "BIG HOOK!", "3-HIT COMBO!", "SLIPPED!", "DOWN!", "K.O.!" */
  text: string;
  /** the fighter it's about (the one who landed, slipped, blocked, whiffed, went down…) */
  by: number;
  /** show ms it started, and how loud it is (0 small … 2 huge) */
  at: number;
  level: 0 | 1 | 2;
};

/** v3: the outro (from the end of the last round) */
export type OutroFrame = {
  /** which ending's outro */
  kind: FightEnding;
  /** its part now, 0..1 through that part, ms into the outro, 0..1 through the whole outro */
  phase: OutroPhase;
  t: number;
  ms: number;
  T: number;
  /**
   * a decision: the judges' cards read so far (0–3, in plan.end.cards order; card k at plan.cardAt[k]).
   * Until the raise show each as high–low with no side (the side gives the result away)
   */
  cardsShown: number;
  /** a decision: a split, once it has been announced (from the suspense on) */
  split: boolean;
};

/** v3: the wrestling or flying move running now */
export type MoveFrame = {
  /** index into fightPlan(script).events */
  i: number;
  k: "takedown" | "ground" | "pin" | "flying";
  by: number;
  kind: TakedownKind | FlyingKind | null;
  /** takedown: "hit" | "stuffed"; flying: a StrikeOutcome; ground and pin: null */
  out: "hit" | "stuffed" | StrikeOutcome | null;
  /** 0..1 through the beat, where in it the moment comes (contact, slam, damage, kick-out or three), and whether it has passed */
  t: number;
  at: number;
  past: boolean;
  /** v6: a flying move off the top rope, and which part of it is on now (null once it has landed; TOP_ROPE) */
  top: boolean;
  rope: RopePart | null;
};

/** v3: a cover, the referee counting */
export type PinFrame = {
  /** who covers, who is pinned */
  by: number;
  who: number;
  /** the slaps so far (0 before "one", up to 3) and the count this cover will reach (1–2: a kick-out; don't show it) */
  count: number;
  of: 1 | 2 | 3;
  /** the kick-out has happened (count 1–2 only) */
  kicked: boolean;
  /** ms into the pin beat (engine.PIN_COUNT times) and 0..1 through it */
  ms: number;
  t: number;
};

export type FightFrame = {
  /** "outro": a v3 pin or decision's outro (a KO's outro, v2 or v3, is "ko") */
  phase: "intro" | "fight" | "break" | "ko" | "outro";
  /** 1-based round: the one being fought; in a break, the one that just ended; in the intro, 1 */
  round: number;
  /** rounds scheduled (v3: always 3, even when it ends early: the count gives nothing away) */
  rounds: number;
  /** in a break: the round about to start (else = round) */
  nextRound: number;
  /**
   * ms into the current round (a break or the outro: the round's length as fought), its length,
   * and what's left. v3: the length is the nominal one (CHOG_V3.roundMs, 24 s) and the clock stops at a finish
   */
  roundClockMs: number;
  roundLength: number;
  roundLeftMs: number;
  /** 0..1 through the break (0 outside one); the "ROUND n" card shows when cardT > 0 */
  breakT: number;
  /** 0..1 the round card is up (last part of the intro and of each break, fading into the bell) */
  cardT: number;
  /** ms since the latest bell (round start / round end / the KO), -1 before the first */
  bellMs: number;
  /** the event running now (index into fightPlan(script).events), -1 before the first, and 0..1 through it */
  event: number;
  eventT: number;
  /** HP after every blow that has LANDED (contact passed) */
  hp: [number, number];
  /** running totals (strikes count at their contact moment) */
  stats: [FighterStats, FighterStats];
  /** a fighter on the canvas: who, the ref's count so far (0 before "one"), and 0..1 through the knockdown */
  down: { who: number; count: number; t: number } | null;
  /** -1 (fighter 1 on top) .. 1 (fighter 0 on top), from the damage of the last ~10 s */
  momentum: number;
  callout: Callout | null;
  /** 0..1 through the KO outro (the loser falls, the count, the replay, the celebration); v3: through any outro */
  koT: number;
  /** ms into the outro (v3: any outro), its part and the ref's count over the loser (1..10): a KO's only */
  koMs: number;
  koPart: "count" | "replay" | "celebrate" | null;
  koCount: number;
  /** during a replay (a KO's, a v3 pin's slam, or a rest's look back): 0..1 through it, and the (earlier) show ms to draw */
  replay: { t: number; ms: number } | null;
  /* ── v3 (Chog Fight v3); in a v2 fight these stay at their neutral values but `end` and `outro` ── */
  /** how it ended, once it has (from plan.koHit: the KO contact, the third slap, the hand raise); null before */
  end: FightEndV3 | null;
  /** the outro, from the end of the last round (v2 too: kind "ko"); null before */
  outro: OutroFrame | null;
  /** the takedown / ground-and-pound / pin / flying move running now; null for anything else */
  move: MoveFrame | null;
  /** a cover with the referee counting; null otherwise */
  pin: PinFrame | null;
  /**
   * a fighter on the canvas from a landed takedown, throw or flying move (a knockdown is `down`):
   * who, and the show ms they hit the mat; it lasts through any ground-and-pound and pin that
   * follow (and a pin's outro); null when both are up
   */
  mat: { who: number; since: number } | null;
  /** in a break: its length and the ms left until the bell (0 outside one) */
  breakMs: number;
  breakLeftMs: number;
  /** in a rest with a look back: when it shows, and whose moment it is (null otherwise, and in every rest before the longer ones) */
  rest: RestReplay | null;
};

const KIND_NAME: Record<BlowKind, string> = { jab: "JAB", hook: "HOOK", kick: "KICK", slam: "SLAM" };

/** the callout an event earns, if any (and when it starts) */
function calloutOf(p: FightPlan, e: TimedEvent): Callout | null {
  if (e.k === "strike") {
    if (e.ko) return { text: "K.O.!", by: e.by, at: e.hit, level: 2 };
    if (e.out === "hit") {
      if (e.down) return { text: "DOWN!", by: 1 - e.by, at: e.hit, level: 2 };
      // a flurry: count the landed blows so far in this combo
      if (e.combo !== undefined && e.combo > 0) {
        let n = 0;
        for (let j = e.i; j >= 0; j--) {
          const x = p.events[j];
          if (x.k !== "strike" || x.by !== e.by || x.combo === undefined) break;
          if (x.out === "hit") n++;
          if (x.combo === 0) break;
        }
        const next = p.events[e.i + 1];
        const more = next && next.k === "strike" && next.by === e.by && (next.combo ?? 0) > (e.combo ?? 0);
        if (n >= 2 && !more) return { text: `${n}-HIT COMBO!`, by: e.by, at: e.hit, level: n >= 3 ? 2 : 1 };
      }
      if (e.dmg >= 10) return { text: `BIG ${KIND_NAME[e.kind]}!`, by: e.by, at: e.hit, level: 1 };
      return null;
    }
    if (e.out === "dodge") return { text: "SLIPPED IT!", by: 1 - e.by, at: e.hit, level: 0 };
    if (e.out === "miss") return { text: "WHIFF!", by: e.by, at: e.hit, level: 0 };
    if (e.out === "block" && (e.kind === "slam" || e.kind === "kick")) return { text: "BLOCKED!", by: 1 - e.by, at: e.hit, level: 0 };
    return null;
  }
  if (e.k === "clinch") return { text: "CLINCH", by: e.by, at: e.start, level: 0 };
  if (e.k === "taunt") return { text: "SHOWBOATING!", by: e.by, at: e.start, level: 0 };
  if (e.k === "down") return { text: "BACK UP!", by: e.by, at: e.end - 700, level: 1 };
  // v3
  if (e.k === "takedown") {
    if (e.out === "stuffed") return { text: "STUFFED!", by: 1 - e.by, at: e.hit, level: 0 };
    return { text: TAKEDOWN_NAME[e.kind], by: e.by, at: e.hit, level: e.kind === "double-leg" || e.kind === "clothesline" ? 1 : 2 };
  }
  if (e.k === "ground") return { text: "GROUND AND POUND!", by: e.by, at: e.start + Math.round(e.d * 0.2), level: 1 };
  if (e.k === "pin") return e.count === 3 ? { text: "1-2-3!", by: e.by, at: e.hit, level: 2 } : { text: "KICK-OUT!", by: 1 - e.by, at: e.hit, level: e.count === 2 ? 2 : 1 };
  if (e.k === "flying") {
    if (e.ko) return { text: "K.O.!", by: e.by, at: e.hit, level: 2 };
    if (e.out === "hit") return e.down ? { text: "DOWN!", by: 1 - e.by, at: e.hit, level: 2 } : { text: (e.top ? TOP_NAME : FLYING_NAME)[e.kind], by: e.by, at: e.hit, level: 2 };
    if (e.out === "dodge") return { text: "OUT OF THE WAY!", by: 1 - e.by, at: e.hit, level: 1 };
    if (e.out === "miss") return { text: "WIPEOUT!", by: e.by, at: e.hit, level: 1 };
    return { text: "CAUGHT!", by: 1 - e.by, at: e.hit, level: 0 };
  }
  return null;
}
const TAKEDOWN_NAME: Record<TakedownKind, string> = { "double-leg": "DOUBLE-LEG!", suplex: "SUPLEX!", slam: "BODY SLAM!", clothesline: "CLOTHESLINE!", spear: "SPEAR!" };
const FLYING_NAME: Record<FlyingKind, string> = { elbow: "FLYING ELBOW!", crossbody: "CROSSBODY!", knee: "FLYING KNEE!" };
/** v6: the same moves off the top rope */
const TOP_NAME: Record<FlyingKind, string> = { elbow: "TOP-ROPE ELBOW!", crossbody: "CROSSBODY OFF THE TOP!", knee: "KNEE OFF THE TOP!" };

/** v3: who is on the canvas from a wrestling or flying move at show ms, with event i running */
function matAt(p: FightPlan, i: number, ms: number): { who: number; since: number } | null {
  const e = p.events[i];
  if (!e) return null;
  if (e.k === "takedown" || (e.k === "flying" && !e.down && !e.ko)) return e.out === "hit" && ms >= e.hit ? { who: 1 - e.by, since: e.hit } : null;
  if (e.k === "ground" || e.k === "pin") {
    let j = i - 1;
    while (j >= 0 && (p.events[j].k === "ground" || p.events[j].k === "pin")) j--;
    const top = p.events[j];
    return { who: 1 - e.by, since: top ? top.hit : e.start };
  }
  return null;
}
const CALLOUT_MS = 1400;

/** the ref's count over a knockdown: "one" 600 ms in, one number per 560 ms */
export const DOWN_COUNT = { firstMs: 600, stepMs: 560, riseMs: 700 } as const;

export function fightFrame(src: AnyFight | FightScriptV1, ms: number): FightFrame {
  const p = fightPlan(src);
  const R = p.roundStart.length;
  const first = p.v3 ? p.roundMs : p.roundEnd[0] - p.roundStart[0];
  const f: FightFrame = {
    phase: "intro",
    round: 1,
    rounds: p.v3 ? FIGHT_V3.rounds : R,
    nextRound: 1,
    roundClockMs: 0,
    roundLength: first,
    roundLeftMs: first,
    breakT: 0,
    cardT: 0,
    bellMs: -1,
    event: -1,
    eventT: 0,
    hp: [100, 100],
    stats: [zeroStats(), zeroStats()],
    down: null,
    momentum: 0,
    callout: null,
    koT: 0,
    koMs: 0,
    koPart: null,
    koCount: 0,
    replay: null,
    end: null,
    outro: null,
    move: null,
    pin: null,
    mat: null,
    breakMs: 0,
    breakLeftMs: 0,
    rest: null,
  };
  // bells: every round start and end
  for (let r = 0; r < R; r++) {
    if (ms >= p.roundStart[r]) f.bellMs = ms - p.roundStart[r];
    if (ms >= p.roundEnd[r]) f.bellMs = ms - p.roundEnd[r];
  }
  if (ms < FIGHT.introMs) {
    f.cardT = cardAt(ms, FIGHT.introMs);
    return f;
  }
  // which round / break
  let r = 0;
  while (r < R - 1 && ms >= p.roundEnd[r]) r++;
  if (ms < p.roundStart[r]) {
    // a break before round r
    const b = p.breakMs[r - 1];
    f.phase = "break";
    f.round = r;
    f.nextRound = r + 1;
    f.roundLength = p.roundEnd[r - 1] - p.roundStart[r - 1];
    f.roundClockMs = f.roundLength;
    f.roundLeftMs = 0;
    f.breakT = (ms - p.roundEnd[r - 1]) / b;
    f.cardT = cardAt(ms - p.roundEnd[r - 1], b);
    f.breakMs = b;
    f.breakLeftMs = p.roundStart[r] - ms;
    f.rest = p.rests[r - 1];
  } else {
    f.round = f.nextRound = r + 1;
    const fought = p.roundEnd[r] - p.roundStart[r];
    f.roundLength = p.v3 ? p.roundMs : fought;
    f.roundClockMs = Math.min(fought, ms - p.roundStart[r]);
    f.roundLeftMs = f.roundLength - f.roundClockMs;
    f.phase = ms >= p.koStart ? (p.end.how === "ko" ? "ko" : "outro") : "fight";
    // the card fades out over the first moments of the round
    if (f.roundClockMs < CARD_OUT_MS) f.cardT = 1 - f.roundClockMs / CARD_OUT_MS;
  }
  // events, HP and stats
  const i = Math.min(eventIndexAt(p, ms), p.events.length - 1);
  if (i >= 0) {
    const e = p.events[i];
    f.event = i;
    f.eventT = Math.min(1, (ms - e.start) / Math.max(1, e.d));
    const k = ms >= e.hit ? i : i - 1;
    if (k >= 0) {
      f.hp = p.hpAfter[k];
      f.stats = p.statsAfter[k];
    }
    if (e.k === "down" && ms < e.end) {
      const into = ms - e.start;
      f.down = { who: e.by, count: Math.max(0, Math.min(e.count, Math.floor((into - DOWN_COUNT.firstMs) / DOWN_COUNT.stepMs) + 1)), t: f.eventT };
    }
    // v3: the wrestling and the flying moves
    if ((e.k === "takedown" || e.k === "ground" || e.k === "pin" || e.k === "flying") && ms < e.end) {
      f.move = {
        i,
        k: e.k,
        by: e.by,
        kind: e.k === "takedown" || e.k === "flying" ? e.kind : null,
        out: e.k === "takedown" || e.k === "flying" ? e.out : null,
        t: f.eventT,
        at: (e.hit - e.start) / Math.max(1, e.d),
        past: ms >= e.hit,
        top: e.k === "flying" && !!e.top,
        rope: e.k === "flying" && e.top ? ropePartAt((ms - e.start) / Math.max(1, e.hit - e.start)) : null,
      };
      if (e.k === "pin") {
        const into = ms - e.start;
        const count = Math.max(0, Math.min(e.count, Math.floor((into - PIN_COUNT.firstMs) / PIN_COUNT.stepMs) + 1));
        f.pin = { by: e.by, who: 1 - e.by, count, of: e.count, kicked: e.count < 3 && ms >= e.hit, ms: into, t: f.eventT };
      }
    }
    if (p.v3) f.mat = matAt(p, i, ms);
    // the latest callout still on screen
    for (let j = i; j >= 0 && j >= i - 3; j--) {
      const c = calloutOf(p, p.events[j]);
      if (c && ms >= c.at && ms < c.at + CALLOUT_MS) {
        f.callout = c;
        break;
      }
    }
    // momentum: who did the damage lately
    let d0 = 0;
    let d1 = 0;
    for (let j = k; j >= 0; j--) {
      const x = p.events[j];
      if (x.hit < ms - 10_000) break;
      const dealt = damageOf(x);
      if (dealt > 0 && "by" in x) {
        const wgt = 1 - (ms - x.hit) / 10_000;
        if (x.by === 0) d0 += dealt * wgt;
        else d1 += dealt * wgt;
      }
    }
    f.momentum = Math.max(-1, Math.min(1, (d0 - d1) / 24));
  }
  if (ms >= p.koHit) f.end = p.end;
  // a rest's look back (HP, stats and the clock stay the rest's)
  if (f.rest && ms >= f.rest.from && ms < f.rest.to) {
    const t = (ms - f.rest.from) / (f.rest.to - f.rest.from);
    const e = p.events[f.rest.i];
    // only that round: never the walk-out before it, nor the corners after its bell
    const at = slowMo(f.rest.at, FIGHT.replayFrom, restReplayTo(e), t);
    f.replay = { t, ms: Math.max(p.roundStart[e.round], Math.min(p.roundEnd[e.round] - 1, at)) };
    f.callout = null;
    f.move = f.pin = f.down = null;
    f.mat = p.v3 ? matAt(p, eventIndexAt(p, f.replay.ms), f.replay.ms) : null;
  }
  if (f.phase === "ko") {
    const koMs = ms - p.koStart;
    f.koMs = koMs;
    f.koT = Math.min(1, koMs / FIGHT.outroMs);
    f.hp = p.hpAfter[p.events.length - 1];
    f.stats = p.statsAfter[p.events.length - 1];
    f.event = p.events.length - 1;
    f.eventT = 1;
    f.callout = null;
    if (koMs < FIGHT.countMs) {
      f.koPart = "count";
      f.koCount = Math.max(0, Math.min(10, Math.floor((koMs - 300) / 330) + 1));
    } else if (koMs < FIGHT.countMs + FIGHT.replayMs) {
      f.koPart = "replay";
      f.koCount = 10;
      const t = (koMs - FIGHT.countMs) / FIGHT.replayMs;
      f.replay = { t, ms: slowMo(p.koHit, FIGHT.replayFrom, FIGHT.replayTo, t) };
    } else {
      f.koPart = "celebrate";
      f.koCount = 10;
    }
    f.move = f.pin = f.mat = null;
    f.outro = outroAt(p, ms);
  } else if (f.phase === "outro") {
    // v3: a pin's or a decision's outro
    const om = ms - p.koStart;
    const len = p.total - p.koStart;
    f.koMs = om;
    f.koT = Math.min(1, om / len);
    f.hp = p.hpAfter[p.events.length - 1];
    f.stats = p.statsAfter[p.events.length - 1];
    f.event = p.events.length - 1;
    f.eventT = 1;
    f.callout = null;
    f.move = f.pin = null;
    f.outro = outroAt(p, ms);
    if (p.end.how === "pin") {
      const P = FIGHT_V3.pin;
      const last = p.events[p.events.length - 1];
      f.mat = last.k === "pin" ? { who: 1 - last.by, since: p.replayAt } : null;
      if (f.outro.phase === "replay") {
        const t = f.outro.t;
        f.replay = { t, ms: slowMo(p.replayAt, P.replayFrom, P.replayTo, t) };
        // the replay's own frame decides who is down in it
        f.mat = matAt(p, eventIndexAt(p, f.replay.ms), f.replay.ms);
      }
    } else f.mat = null;
  }
  return f;
}

/** v3: the outro's frame at show ms ≥ plan.koStart */
function outroAt(p: FightPlan, ms: number): OutroFrame {
  const om = ms - p.koStart;
  let k = 0;
  while (k < p.outro.length - 1 && ms >= p.outro[k].to) k++;
  const part = p.outro[k];
  const len = p.total - p.koStart;
  let cardsShown = 0;
  for (const at of p.cardAt) if (ms >= at) cardsShown++;
  const ph = part.phase;
  return {
    kind: p.end.how,
    phase: ph,
    t: Math.max(0, Math.min(1, (ms - part.from) / Math.max(1, part.to - part.from))),
    ms: om,
    T: Math.min(1, om / len),
    cardsShown,
    split: p.end.how === "decision" && !!p.end.split && (ph === "suspense" || ph === "raise" || ph === "celebrate"),
  };
}

const CARD_OUT_MS = 450;
/** the round card: up for the last `cardMs` of a span of `len` (it fades out over the first CARD_OUT_MS of the round) */
function cardAt(into: number, len: number) {
  const from = len - FIGHT.cardMs;
  if (into < from) return 0;
  return Math.min(1, (into - from) / 250);
}

/* ── races ──────────────────────────────────────────────────────────────────────────────── */

export type RaceFrame = {
  phase: "intro" | "run" | "finish";
  /** 0..1 distance covered per lane, over the WHOLE race (all laps) */
  progress: number[];
  /** lanes that have crossed the line, in finishing order */
  finished: number[];
  /** 0..1 through the outro */
  outroT: number;
  /** laps in the race (1 for a v1 dash) */
  laps: number;
  /** the lap each lane is on (1-based; `laps` once it has finished) */
  lap: number[];
  /** the leader's lap */
  leaderLap: number;
  /** lanes in running order now: finished ones in finishing order, then by distance */
  positions: number[];
};

/** distance 0..1 for a lane at normalised time u (the splits are cumulative times of equal slices) */
function laneAt(splits: number[], u: number): number {
  if (u <= 0) return 0;
  let prevT = 0;
  for (let k = 0; k < splits.length; k++) {
    if (u <= splits[k]) {
      const f = (u - prevT) / (splits[k] - prevT || 1);
      return (k + f) / splits.length;
    }
    prevT = splits[k];
  }
  return 1;
}

const raceEnd = (s: RaceScript) => Math.max(...s.splits.map((l) => l[l.length - 1]));

export function raceFrame(s: RaceScript, ms: number): RaceFrame {
  const lanes = s.splits.length;
  const laps = s.laps ?? 1;
  const run = raceRunMs(s);
  const u = (ms - RACE.introMs) / run;
  const progress = ms < RACE.introMs ? new Array<number>(lanes).fill(0) : s.splits.map((sp) => laneAt(sp, u));
  const finished = ms < RACE.introMs ? [] : s.order.filter((lane) => u >= s.splits[lane][s.splits[lane].length - 1]);
  const lap = progress.map((p) => Math.min(laps, Math.floor(p * laps) + 1));
  const running = progress.map((_, i) => i).filter((i) => !finished.includes(i));
  running.sort((a, b) => progress[b] - progress[a] || a - b);
  const positions = [...finished, ...running];
  const base = { progress, finished, laps, lap, leaderLap: lap[positions[0]] ?? 1, positions };
  if (ms < RACE.introMs) return { phase: "intro", outroT: 0, ...base };
  const last = raceEnd(s);
  if (u >= last) return { phase: "finish", outroT: Math.min(1, ((u - last) * run) / RACE.outroMs), ...base };
  return { phase: "run", outroT: 0, ...base };
}
