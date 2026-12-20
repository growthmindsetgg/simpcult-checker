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
 */
import { DERBY_V4 } from "../config";
import { FIGHT_FORMAT, HIT_AT, RACE_FORMAT, type AnyScript, type BlowKind, type FightEvent, type FightScript, type FightScriptV1, type RaceScript } from "../engine";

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
export const RACE = { introMs: 1000, runMs: 33_000, outroMs: 2400, laps: RACE_FORMAT.laps } as const;
/** a race's run length: v4 races (the bigger Derby track) run 1.5× longer at the same pace */
export const raceRunMs = (s: Pick<RaceScript, "v">): number => (s.v === 4 ? DERBY_V4.runMs : RACE.runMs);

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
  /** HP taken off the other fighter */
  damage: number;
};

/** an event placed on the show clock */
export type TimedEvent = FightEvent & {
  /** index in the plan */
  i: number;
  /** 0-based round */
  round: number;
  /** show ms: start, end, and the contact moment (strikes; = start for the others) */
  start: number;
  end: number;
  hit: number;
};

export type FightPlan = {
  script: FightScript;
  events: TimedEvent[];
  /** show ms each round starts and ends (rings the bell) */
  roundStart: number[];
  roundEnd: number[];
  /** the KO contact, and the outro's start (the end of the last round) */
  koHit: number;
  koStart: number;
  total: number;
  /** HP and stats after event i's contact (index i), before any event at index -1 → initial */
  hpAfter: [number, number][];
  statsAfter: [FighterStats, FighterStats][];
};

const zeroStats = (): FighterStats => ({ thrown: 0, landed: 0, big: 0, blocked: 0, dodged: 0, knockdowns: 0, damage: 0 });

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
/** the v2 view of any fight script (null for a race) */
export function fightOf(s: AnyScript | null | undefined): FightScript | null {
  if (!s || s.kind !== "fight") return null;
  if (s.v === 2) return s;
  let u = upgraded.get(s);
  if (!u) upgraded.set(s, (u = upgrade(s)));
  return u;
}

const plans = new WeakMap<FightScript, FightPlan>();
export function fightPlan(src: FightScript | FightScriptV1): FightPlan {
  const s = fightOf(src)!;
  const cached = plans.get(s);
  if (cached) return cached;
  const events: TimedEvent[] = [];
  const roundStart: number[] = [];
  const roundEnd: number[] = [];
  let t: number = FIGHT.introMs;
  s.rounds.forEach((rd, r) => {
    if (r > 0) t += FIGHT.breakMs;
    roundStart.push(t);
    for (const e of rd.events) {
      const start = t + e.at;
      events.push({ ...e, i: events.length, round: r, start, end: start + e.d, hit: e.k === "strike" ? start + Math.round(e.d * FIGHT.hitAt) : start });
    }
    t += rd.ms;
    roundEnd.push(t);
  });
  const hpAfter: [number, number][] = [];
  const statsAfter: [FighterStats, FighterStats][] = [];
  let hp: [number, number] = [100, 100];
  let st: [FighterStats, FighterStats] = [zeroStats(), zeroStats()];
  let koHit = t;
  for (const e of events) {
    if (e.k === "strike") {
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
        hp[1 - e.by] = Math.max(0, hp[1 - e.by] - e.dmg);
      } else if (e.out === "block") d.blocked++;
      else if (e.out === "dodge") d.dodged++;
      if (e.ko) koHit = e.hit;
    }
    hpAfter.push(hp);
    statsAfter.push(st);
  }
  const plan: FightPlan = { script: s, events, roundStart, roundEnd, koHit, koStart: t, total: t + FIGHT.outroMs, hpAfter, statsAfter };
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
    // back to the start of the beat 2.5 s before the KO contact (never into an earlier round)
    const i = eventIndexAt(p, p.koHit - 2500);
    return Math.max(p.roundStart[p.roundStart.length - 1], i >= 0 ? p.events[i].start : p.koHit - 2500);
  }
  const win = s.splits[s.order[0]];
  return RACE.introMs + win[win.length - 1] * raceRunMs(s) - 4500;
}

/** reduced motion: the same show, faster */
export const showSpeed = (reducedMotion: boolean) => (reducedMotion ? 2.5 : 1);

export type Callout = {
  /** short broadcast-style text: "BIG HOOK!", "3-HIT COMBO!", "SLIPPED!", "DOWN!", "K.O.!" */
  text: string;
  /** the fighter it's about (the one who landed, slipped, blocked, whiffed, went down…) */
  by: number;
  /** show ms it started, and how loud it is (0 small … 2 huge) */
  at: number;
  level: 0 | 1 | 2;
};

export type FightFrame = {
  phase: "intro" | "fight" | "break" | "ko";
  /** 1-based round: the one being fought; in a break, the one that just ended; in the intro, 1 */
  round: number;
  rounds: number;
  /** in a break: the round about to start (else = round) */
  nextRound: number;
  /** ms into the current round (a break or the outro: the round's full length), its length, and what's left */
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
  /** 0..1 through the KO outro (the loser falls, the count, the replay, the celebration) */
  koT: number;
  /** ms into the outro, its part, the ref's count over the loser (1..10) */
  koMs: number;
  koPart: "count" | "replay" | "celebrate" | null;
  koCount: number;
  /** during the replay: 0..1 through it, and the (earlier) show ms to draw */
  replay: { t: number; ms: number } | null;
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
  return null;
}
const CALLOUT_MS = 1400;

/** the ref's count over a knockdown: "one" 600 ms in, one number per 560 ms */
export const DOWN_COUNT = { firstMs: 600, stepMs: 560, riseMs: 700 } as const;

export function fightFrame(src: FightScript | FightScriptV1, ms: number): FightFrame {
  const p = fightPlan(src);
  const R = p.roundStart.length;
  const f: FightFrame = {
    phase: "intro",
    round: 1,
    rounds: R,
    nextRound: 1,
    roundClockMs: 0,
    roundLength: p.roundEnd[0] - p.roundStart[0],
    roundLeftMs: p.roundEnd[0] - p.roundStart[0],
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
    f.phase = "break";
    f.round = r;
    f.nextRound = r + 1;
    f.roundLength = p.roundEnd[r - 1] - p.roundStart[r - 1];
    f.roundClockMs = f.roundLength;
    f.roundLeftMs = 0;
    f.breakT = (ms - p.roundEnd[r - 1]) / FIGHT.breakMs;
    f.cardT = cardAt(ms - p.roundEnd[r - 1], FIGHT.breakMs);
  } else {
    f.round = f.nextRound = r + 1;
    f.roundLength = p.roundEnd[r] - p.roundStart[r];
    f.roundClockMs = Math.min(f.roundLength, ms - p.roundStart[r]);
    f.roundLeftMs = f.roundLength - f.roundClockMs;
    f.phase = ms >= p.koStart ? "ko" : "fight";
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
      if (x.k === "strike" && x.out === "hit") {
        const wgt = 1 - (ms - x.hit) / 10_000;
        if (x.by === 0) d0 += x.dmg * wgt;
        else d1 += x.dmg * wgt;
      }
    }
    f.momentum = Math.max(-1, Math.min(1, (d0 - d1) / 24));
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
      // ease in and out of the slow motion
      const e = t * t * (3 - 2 * t);
      f.replay = { t, ms: p.koHit + FIGHT.replayFrom + (FIGHT.replayTo - FIGHT.replayFrom) * (0.15 * t + 0.85 * e) };
    } else {
      f.koPart = "celebrate";
      f.koCount = 10;
    }
  }
  return f;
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
