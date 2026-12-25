/**
 * What the crowd is doing, as a pure function of the round's script and the show clock: the same
 * numbers drive the spectators you see (crowd.ts uniforms) and the crowd you hear (the conductor
 * sets the sound bed's level from `energy`). Nothing here is random and nothing depends on the
 * viewer (their pick, whether they won), so every viewer sees and hears the same room.
 *
 * Modelled on how real crowds behave (see the report for sources):
 * - boxing: a constant murmur that rises as the fighters trade; a sharp intake ("ooh", hands to
 *   heads) at a big punch that misses, a lift ("ohh!") at one that lands; on a knockdown everyone
 *   stands and counts along with the referee; the KO erupts; applause between rounds; restless
 *   boos in a long clinch; phones and camera flashes for the walk-out and the celebration.
 * - racing: a buzz before the off, a surge when the gates open, a murmur down the back, a roar
 *   that swells from the final turn up the straight and peaks at the post, then cheers, flags,
 *   groans and applause.
 *
 * Three-free (the conductor imports it into the main bundle).
 */
import type { RaceScript } from "../../../engine";
import { DOWN_COUNT, FIGHT, eventIndexAt, type FightPlan } from "../../timeline";
import { LAP, LAPS, SEGMENTS, distancesAt, planOf } from "../molandak/layout";

export type CrowdMood = {
  /** how loud and lively the room is: 0.15 a murmur … 1 a roar … 1.4 an eruption */
  energy: number;
  /** 0..1 share of the crowd on its feet (in a standing room: jumping, pushing to the rail) */
  stand: number;
  /** 0..1 arms up (cheering, fists in the air) */
  arms: number;
  /** 0..1 applauding */
  clap: number;
  /** 0..1 hands to heads (a near miss, a groan) */
  hands: number;
  /** 0..1 waving (flags, scarves) */
  wave: number;
  /** 0..1 a pulse on each number of a count (fists pumping, the chant) */
  beat: number;
  /** 0..1 phones up, their lights on */
  phones: number;
  /** 0..1 how often a camera flash pops somewhere in the stands */
  flash: number;
  /** 0..1 leaning in */
  lean: number;
  /** 0..1 booing (a long clinch) */
  boo: number;
};

export const newMood = (): CrowdMood => ({ energy: 0.15, stand: 0, arms: 0, clap: 0, hands: 0, wave: 0, beat: 0, phones: 0, flash: 0, lean: 0, boo: 0 });

/** a clinch at least this long (ms) draws boos (most clinches are shorter) */
export const BOO_MS = 2200;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0 → 1 over `a` ms from t = 0 */
const rise = (t: number, a: number) => (t <= 0 ? 0 : t >= a ? 1 : t / a);
/** 1 → 0 with time constant tau from t = 0 (0 before) */
const decay = (t: number, tau: number) => (t < 0 ? 0 : Math.exp(-t / tau));
/** a swell that peaks (1) at tau ms and falls away */
const pulse = (t: number, tau: number) => (t <= 0 ? 0 : (t / tau) * Math.exp(1 - t / tau));
const sm = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function reset(o: CrowdMood) {
  o.energy = 0.15;
  o.stand = o.arms = o.clap = o.hands = o.wave = o.beat = o.phones = o.flash = o.lean = o.boo = 0;
  return o;
}

/** the room while bets are open: people finding their seats, a low murmur */
export function bettingMood(o: CrowdMood = newMood()): CrowdMood {
  reset(o);
  o.energy = 0.2;
  o.stand = 0.04;
  return o;
}

function finish(o: CrowdMood) {
  o.energy = Math.max(0, Math.min(1.45, o.energy));
  o.stand = clamp01(o.stand);
  o.arms = clamp01(o.arms);
  o.clap = clamp01(o.clap);
  o.hands = clamp01(o.hands);
  o.wave = clamp01(o.wave);
  o.beat = clamp01(o.beat);
  o.phones = clamp01(o.phones);
  o.flash = clamp01(o.flash);
  o.lean = clamp01(o.lean);
  o.boo = clamp01(o.boo);
  return o;
}

/** a count's beat: a sharp pulse on each number (n numbers from `first`, `step` apart) */
function countBeat(ms: number, first: number, step: number, n: number) {
  const k = Math.floor((ms - first) / step);
  if (k < 0 || k >= n) return 0;
  return pulse(ms - (first + k * step), 110);
}

/* ── fights ──────────────────────────────────────────────────────────────────────────── */

/** the crowd at show `ms` of a fight (pure in plan and ms) */
export function fightMood(p: FightPlan, ms: number, o: CrowdMood = newMood()): CrowdMood {
  reset(o);
  if (ms < 0) return bettingMood(o);
  const last = p.roundStart.length - 1;

  // the walk-out: phones up, flashes, people on their feet as the fighters come in
  if (ms < FIGHT.introMs) {
    const a = ms / FIGHT.introMs;
    o.energy = 0.45 + 0.25 * a;
    o.stand = 0.3 + 0.15 * a;
    o.arms = 0.12;
    o.clap = 0.35;
    o.phones = 0.75;
    o.flash = 0.6;
    o.lean = 0.2;
    return finish(o);
  }

  // the KO: the eruption, the count, the replay on the big screen, the celebration
  if (ms >= p.koHit) {
    const a = ms - p.koHit;
    const into = ms - p.koStart;
    o.energy = 0.95 + 0.5 * decay(a, 4500);
    o.stand = rise(a - 60, 700);
    o.arms = 0.9 * rise(a - 120, 500);
    o.flash = 0.35 + 0.65 * decay(a, 2500);
    o.lean = 0.3 * decay(a, 1500);
    if (into >= 0 && into < FIGHT.countMs) o.beat = countBeat(into, 300, 330, 10);
    if (into >= FIGHT.countMs && into < FIGHT.countMs + FIGHT.replayMs) {
      // watching the replay: still standing, leaning in, the arms come down a little
      const r = (into - FIGHT.countMs) / FIGHT.replayMs;
      o.arms = 0.45 + 0.15 * Math.sin(r * Math.PI);
      o.lean = 0.55;
      o.energy = Math.max(0.85, o.energy - 0.1);
    } else if (into >= FIGHT.countMs + FIGHT.replayMs) {
      const c = into - FIGHT.countMs - FIGHT.replayMs;
      o.arms = 0.65;
      o.wave = rise(c, 500) * 0.85;
      o.clap = 0.45;
      o.phones = 0.6 * rise(c, 800);
      o.energy = 1.05;
    }
    return finish(o);
  }

  // a break between rounds: applause and whistles, then people sit and talk
  let r = 0;
  while (r < last && ms >= p.roundEnd[r]) r++;
  if (ms < p.roundStart[r]) {
    const b = ms - p.roundEnd[r - 1];
    o.energy = 0.32 + 0.35 * decay(b, 1400);
    o.clap = 0.15 + 0.75 * decay(b, 1600);
    o.stand = 0.08 + 0.25 * decay(b, 1200);
    o.arms = 0.15 * decay(b, 900);
    // the next round's card: a buzz of anticipation
    const len = p.breakMs?.[r - 1] ?? FIGHT.breakMs; // this break's own length (Chog v3: 5-8 s)
    o.lean = 0.25 * sm(len - FIGHT.cardMs, len, b);
    // a long rest: eyes on the big screen for the replay, a gasp as the blow lands again, then a
    // slow clap that brings the fighters back out
    const rest = p.rests[r - 1];
    if (rest) {
      const w = sm(rest.from - 300, rest.from + 200, ms) * (1 - sm(rest.to, rest.to + 700, ms));
      o.lean += 0.5 * w;
      const again = ms - rest.hit;
      if (again >= 0) {
        o.energy += 0.3 * decay(again, 900);
        o.arms += 0.3 * decay(again, 600);
        o.stand += 0.15 * decay(again, 900);
      }
      const back = sm(len - 3600, len - 1200, b);
      o.clap += 0.5 * back;
      o.energy += 0.22 * back;
    }
    return finish(o);
  }

  // a round: a murmur that rises with the action
  const intoRound = ms - p.roundStart[r];
  o.energy = 0.3 + 0.06 * r;
  o.stand = 0.06 + 0.04 * r;
  o.lean = 0.15 + 0.05 * r;
  // the opening bell lifts the room
  o.energy += 0.25 * decay(intoRound, 1200);
  // the last seconds of the last round: the room knows it's nearly over
  if (r === last) {
    const left = p.roundEnd[r] - ms;
    o.energy += 0.15 * sm(9000, 2000, left);
    o.lean += 0.2 * sm(9000, 2000, left);
  }
  let heat = 0;
  const i = eventIndexAt(p, ms);
  for (let j = i; j >= 0 && j > i - 14; j--) {
    const e = p.events[j];
    if (e.start < ms - 7000) break;
    if (e.k === "strike") {
      const age = ms - e.hit;
      if (age < 0) continue;
      const big = e.dmg >= 10 || !!e.down;
      if (e.out === "hit") {
        heat += (e.dmg / 14) * decay(age, 2600);
        if (big) {
          // "ohh!": up out of the seats, arms up, flashes
          const k = rise(age, 160) * decay(age - 160, 1500);
          o.stand += 0.45 * k;
          o.arms += 0.4 * k;
          o.lean += 0.3 * k;
          o.flash += 0.7 * k;
        }
      } else if (e.out === "block") {
        heat += 0.05 * decay(age, 1500);
      } else if (big || e.kind === "hook" || e.kind === "slam") {
        // "ooh": the sharp intake at a big one that misses; hands go to heads
        const k = pulse(age, 280) * decay(age - 600, 600);
        o.hands += 0.55 * k;
        o.lean += 0.4 * k;
        heat += 0.12 * decay(age, 1500);
      }
    } else if (e.k === "down" && ms < e.end + 1600) {
      const into = ms - e.start;
      const up = ms - (e.end - DOWN_COUNT.riseMs);
      // everyone up, counting along with the referee, fists pumping on each number
      o.stand += 0.85 * rise(into, 400) * (1 - 0.5 * rise(up - 600, 1000));
      o.arms += 0.5 * rise(into, 500) * (1 - rise(up, 400));
      o.lean += 0.4;
      o.beat = Math.max(o.beat, countBeat(into, DOWN_COUNT.firstMs, DOWN_COUNT.stepMs, e.count));
      heat += 0.9 * (1 - rise(up - 800, 1200));
      // back up: a cheer and applause
      if (up >= 0) {
        o.arms += 0.45 * pulse(up, 350);
        o.clap += 0.6 * decay(up - 300, 1200) * rise(up, 300);
      }
    } else if (e.k === "clinch" && ms < e.end && e.d >= BOO_MS) {
      // a long clinch: restless, then booing
      const into = ms - e.start;
      o.boo = Math.max(o.boo, rise(into - 500, 700));
      heat *= 0.7;
    } else if (e.k === "taunt" && ms < e.end + 600) {
      heat += 0.25;
      o.arms += 0.12;
    }
  }
  heat = Math.min(1.2, heat);
  o.energy += 0.55 * heat;
  o.stand += 0.25 * Math.max(0, heat - 0.3);
  o.lean += 0.25 * heat;
  if (o.boo > 0) {
    o.energy = Math.max(o.energy, 0.45 * o.boo + 0.25);
    o.arms *= 1 - o.boo;
  }
  return finish(o);
}

/* ── the derby ───────────────────────────────────────────────────────────────────────── */

const dist: number[] = [];

/**
 * The crowd at show `ms` of a race. `ms` is the clock the pictures use (the photo finish freezes
 * the crowd with the runners); the sound passes the real show clock.
 */
export function raceMood(s: RaceScript, ms: number, o: CrowdMood = newMood()): CrowdMood {
  reset(o);
  if (ms < 0) return bettingMood(o);
  const plan = planOf(s);
  const winAt = plan.cross[s.order[0]] ?? plan.total;
  // they're in the gate: a buzz, phones up to film the off
  if (ms < plan.runStart) {
    const a = ms / Math.max(1, plan.runStart);
    o.energy = 0.32 + 0.18 * a;
    o.stand = 0.15 + 0.2 * a;
    o.lean = 0.3 + 0.3 * a;
    o.phones = 0.45;
    return finish(o);
  }
  // the line: the roar peaks, flags and arms, then cheers, groans and applause
  if (ms >= winAt) {
    const c = ms - winAt;
    o.energy = 0.7 + 0.75 * decay(c, 3200);
    o.stand = 1 - 0.3 * rise(c - 3000, 2500);
    o.arms = 0.95 * rise(c, 220) * (1 - 0.55 * rise(c - 2200, 1600));
    o.wave = 0.85 * rise(c - 150, 600);
    o.hands = 0.3 * rise(c - 900, 700);
    o.clap = 0.55 * rise(c - 1800, 1000);
    o.flash = 0.25 + 0.6 * decay(c, 2000);
    o.phones = 0.3;
    return finish(o);
  }
  distancesAt(s, ms, dist);
  let lead = -Infinity;
  for (let i = 0; i < s.splits.length; i++) lead = Math.max(lead, dist[i]);
  const lap = Math.max(1, Math.min(LAPS, Math.floor(lead / LAP) + 1));
  const inLap = lead - (lap - 1) * LAP;
  const a = ms - plan.runStart;
  // "and they're off": the surge as the gates open, settling to a murmur down the back
  const surge = rise(a, 250) * decay(a - 250, 2200);
  o.energy = 0.36 + 0.55 * surge + 0.04 * (lap - 1);
  o.stand = 0.2 + 0.35 * surge;
  o.arms = 0.3 * surge;
  o.lean = 0.3;
  // every lap the field passes the stands: a swell as they go by
  const passing = inLap > SEGMENTS.b2 || inLap < SEGMENTS.a ? 1 : 0;
  if (lap < LAPS) o.energy += 0.12 * passing;
  if (lap === LAPS) {
    // the last lap: building from the back straight, a swelling roar from the final turn to the post
    const back = sm(SEGMENTS.b1, SEGMENTS.c, inLap);
    const home = clamp01((inLap - SEGMENTS.c) / (LAP - SEGMENTS.c));
    o.energy += 0.15 * back + 0.85 * home ** 1.3;
    // on its feet as the field swings into the straight, everyone up by the post
    o.stand += 0.15 * back + 0.85 * sm(SEGMENTS.c, SEGMENTS.b2 + (LAP - SEGMENTS.b2) * 0.35, inLap);
    o.arms += 0.75 * home ** 2;
    o.lean += 0.45 * home;
    o.wave += 0.35 * home ** 2;
  }
  return finish(o);
}
