/**
 * Molandak Derby: the set's dimensions and the show as pure functions of the show clock.
 *
 * Everything that moves in a round (racers, gate, camera, dust, confetti) is computed from
 * `arenaShow.elapsed()` here, never integrated frame by frame, so a slow device (or the 2.5×
 * reduced-motion clock) shows exactly the right moment, and the scene ends when the shell's
 * timeline does. Only idle fidgets at the gate run on the frame clock.
 */
import type { RaceScript } from "../../../engine";
import { RACE, raceFrame } from "../../timeline";

export const LANES = 6;
/** lane pitch (m) */
export const LANE_W = 0.86;
/** the racers' noses at the gate, and the finish line */
export const START_X = -7.6;
export const FINISH_X = 8.4;
export const TRACK_L = FINISH_X - START_X;
/** felt beyond the line, for the coast and the celebration */
export const RUNOUT = 3.6;
/** where the felt starts behind the gate */
export const TRACK_BACK = START_X - 1.6;
export const TRACK_HALF_W = (LANES * LANE_W) / 2 + 0.22;
/** the ride: a lacquered pool ball */
export const BALL_R = 0.2;
/** the racers are modelled at 1 and drawn a little larger, so they read at broadcast distance */
export const RACER_SCALE = 1.18;
/** the gate bar's distance in front of the racers' ball centres */
export const GATE_X = START_X + 0.42;

/** lane 0 is the far lane (top of the frame), lane 5 the near one */
export const laneZ = (lane: number) => (lane - (LANES - 1) / 2) * LANE_W;

/* ── easing ───────────────────────────────────────────────────────────────────────────── */
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const easeOutBack = (t: number, s = 1.70158) => {
  const u = clamp01(t) - 1;
  return 1 + (s + 1) * u * u * u + s * u * u;
};
export const easeInOut = (t: number) => {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** a small seeded PRNG (mulberry32): deterministic looks without Math.random */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── the race, as a function of the show clock (ms) ───────────────────────────────────── */

/** ms into the show at which a lane crosses the line */
export const crossMs = (s: RaceScript, lane: number) => RACE.introMs + s.splits[lane][s.splits[lane].length - 1] * RACE.runMs;

/** the gate swings open just before the intro ends */
export const GATE_OPEN_MS = RACE.introMs - 260;
export const gateOpenT = (ms: number) => (ms < 0 ? 0 : clamp01((ms - GATE_OPEN_MS) / 380));

/** coast past the line: speed at the line decaying over TAU seconds */
const TAU = 0.6;
function endSpeed(s: RaceScript, lane: number): number {
  const sp = s.splits[lane];
  const n = sp.length;
  const dt = ((sp[n - 1] - sp[n - 2]) * RACE.runMs) / 1000;
  return TRACK_L / n / Math.max(0.05, dt);
}

/**
 * Every lane's x at `ms` (writes into `out`): the script's progress along the track, then a
 * coast beyond the line once it has crossed. Returns the frame (phase, finished order).
 */
export function lanesAt(s: RaceScript, ms: number, out: number[]) {
  const f = raceFrame(s, Math.max(0, ms));
  for (let i = 0; i < s.splits.length; i++) {
    let x = START_X + f.progress[i] * TRACK_L;
    const after = (ms - crossMs(s, i)) / 1000;
    if (after > 0) x += endSpeed(s, i) * TAU * (1 - Math.exp(-after / TAU));
    out[i] = x;
  }
  return f;
}

const tmpA: number[] = [];
const tmpB: number[] = [];
/** speeds (m/s) at ms, by a short backward difference */
export function speedsAt(s: RaceScript, ms: number, out: number[]) {
  lanesAt(s, ms, tmpA);
  lanesAt(s, ms - 60, tmpB);
  for (let i = 0; i < s.splits.length; i++) out[i] = (tmpA[i] - tmpB[i]) / 0.06;
}

/** where the camera watches during the run: led by the leader, weighted to the top three, averaged over the last half second */
export function focusX(s: RaceScript, ms: number): number {
  let acc = 0;
  const K = 6;
  for (let k = 0; k < K; k++) {
    lanesAt(s, ms - k * 90, tmpA);
    const sorted = tmpA.slice(0, s.splits.length).sort((a, b) => b - a);
    const lead = sorted[0];
    const top3 = (sorted[0] + sorted[1] + sorted[2]) / 3;
    acc += lead * 0.55 + top3 * 0.45;
  }
  return acc / K;
}

/*
 * Frame-loop writes to three.js objects a memo owns (uniforms, attribute flags). Those objects live
 * outside React's render, but the React compiler's immutability lint can't tell; routing the
 * write through a function keeps the loop readable without disabling the rule.
 */
export const setValue = <T>(u: { value: T }, v: T) => {
  u.value = v;
};
export const markDirty = (o: { needsUpdate: boolean }) => {
  o.needsUpdate = true;
};
