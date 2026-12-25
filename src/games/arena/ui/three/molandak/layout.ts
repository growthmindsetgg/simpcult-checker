/**
 * Molandak Derby: the oval, and the race as pure functions of the show clock.
 *
 * The track is a stadium oval (two straights joined by two half circles), so distance along it is
 * closed-form: `pathAt(s, d)` gives the point `s` metres round the inside rail from the finish
 * post, pushed `d` metres out from the rail. The field runs counter-clockwise (rail on the left),
 * three laps; the gate stands on the finish line.
 *
 * Everything that moves in a round (racers, gate, camera, dust, confetti, the HUD) is computed from
 * the show clock here, never integrated frame by frame, so a slow device, the reduced-motion clock
 * or a skip shows exactly the right moment. Only the legs' stride phase and idle fidgets run on the
 * frame clock.
 *
 * The script contract (timeline.ts): `raceFrame(script, ms)` → per-lane progress 0..1 over the
 * whole race and the finishing order. Laps and positions are derived here from progress, so the
 * scene works whatever the script's split count or run length.
 *
 * The field is the script's (`fieldOf`): 2–MAX_FIELD runners. Every per-lane buffer in the scene
 * is MAX_FIELD long and only its first `n` entries are live.
 */
import type { RaceScript } from "../../../engine";
import { raceFrame, showDuration } from "../../timeline";

/** the biggest field a race can have (DERBY_V4.maxField); a race's own field is `fieldOf(script)` */
export const MAX_FIELD = 10;
/** the v3 field (six runners): the scene's stand-in cast before a lineup arrives */
export const LANES = 6;
export const LAPS = 3;
/** runners in a race */
export const fieldOf = (s: Pick<RaceScript, "splits">) => s.splits.length;

/* ── the oval ─────────────────────────────────────────────────────────────────────────── */

/*
 * TRACK SIZE (tunable). From Derby v5 the oval is 1.5 × the v4 one all round (that one had 8 m bends
 * and 19.4 m straights: 89.1 m a lap), so three laps are about 401 m where they were 267, and the
 * race runs 72 s where it ran 49.5 (DERBY_V5.runMs): the same pace, for longer. The v4 oval was 1.5 × the v3 one (14 m
 * straights, 5 m bends: V3_LAP ≈ 59.4 m). Only the oval grew: the track is as wide as before (ten
 * abreast: lateral.ts needs (n - 1) × SEP_W between its lines) and the runners are the same size. To
 * resize: keep 2·STRAIGHT + 2π·BEND_R ≈ TRACK_SCALE × V3_LAP; everything else (rails, gate, stand,
 * infield, cameras, crowd) is laid out from these.
 */
/** the v3 oval's lap (m), for reference */
export const V3_LAP = 2 * 14 + 2 * Math.PI * 5;
/** how much longer the oval is than Derby v4's */
export const OVAL_GROWTH = 1.5;
/** how much longer a lap is than the v3 oval's */
export const TRACK_SCALE = 1.5 * OVAL_GROWTH;
/** inside rail radius on the bends (m) */
export const BEND_R = 12;
/** length of each straight (m) */
export const STRAIGHT = 29.1;
/** rail to outside rail: a ten-stall gate and ten abreast fit */
export const TRACK_W = 7.6;
/** the finish post's x on the home straight (the home straight runs +x at z = +BEND_R) */
export const FINISH_X = 8.1;
/** one lap along the inside rail */
export const LAP = 2 * STRAIGHT + 2 * Math.PI * BEND_R;

/* the infield, sized to the oval: what the cameras look across */
/** the tote board, facing the stand */
export const TOTE = { x: -6.8, z: -3.4, w: 12, h: 6, y: 1.9 } as const;
/** the big LED board, on the tote's back: low enough that the whole of it is in the back straight's shots */
export const TOTE_BOARD = { x: TOTE.x, z: TOTE.z - 0.56, w: TOTE.w, h: TOTE.w / 4, y: 1.15 } as const;
/** the lakes: the long one past the post, a smaller one inside the last bend */
export const LAKES = [
  { x: 11.6, z: 0.6, rx: 7.9, rz: 3.7 },
  { x: -18.4, z: 1.3, rx: 4.1, rz: 2.8 },
] as const;

/** segment boundaries, as distance from the post */
const SEG_A = STRAIGHT / 2 - FINISH_X; // post → bend 1
const SEG_B1 = SEG_A + Math.PI * BEND_R; // bend 1 → back straight
const SEG_C = SEG_B1 + STRAIGHT; // back straight → bend 2
const SEG_B2 = SEG_C + Math.PI * BEND_R; // bend 2 → home straight
export const SEGMENTS = { a: SEG_A, b1: SEG_B1, c: SEG_C, b2: SEG_B2 } as const;
/** the home straight's run-in to the post */
export const HOME_RUN = LAP - SEG_B2;

export type Seg = "home" | "bend1" | "back" | "bend2" | "run-in";
export function segmentOf(s: number): Seg {
  const u = ((s % LAP) + LAP) % LAP;
  if (u < SEG_A) return "home";
  if (u < SEG_B1) return "bend1";
  if (u < SEG_C) return "back";
  if (u < SEG_B2) return "bend2";
  return "run-in";
}

export type PathPoint = { x: number; z: number; tx: number; tz: number; /** outward normal */ nx: number; nz: number; /** 1/R on the bends, 0 on the straights */ k: number };
export const makePoint = (): PathPoint => ({ x: 0, z: 0, tx: 1, tz: 0, nx: 0, nz: 1, k: 0 });

/** the point `s` m round the inside rail from the post, `d` m out from it (writes into `o`) */
export function pathAt(s: number, d: number, o: PathPoint): PathPoint {
  const u = ((s % LAP) + LAP) % LAP;
  const h = STRAIGHT / 2;
  if (u < SEG_A) {
    o.x = FINISH_X + u;
    o.z = BEND_R;
    o.tx = 1;
    o.tz = 0;
    o.nx = 0;
    o.nz = 1;
    o.k = 0;
  } else if (u < SEG_B1) {
    const th = (u - SEG_A) / BEND_R;
    const sn = Math.sin(th);
    const cs = Math.cos(th);
    o.x = h + BEND_R * sn;
    o.z = BEND_R * cs;
    o.tx = cs;
    o.tz = -sn;
    o.nx = sn;
    o.nz = cs;
    o.k = 1 / BEND_R;
  } else if (u < SEG_C) {
    o.x = h - (u - SEG_B1);
    o.z = -BEND_R;
    o.tx = -1;
    o.tz = 0;
    o.nx = 0;
    o.nz = -1;
    o.k = 0;
  } else if (u < SEG_B2) {
    const th = (u - SEG_C) / BEND_R;
    const sn = Math.sin(th);
    const cs = Math.cos(th);
    o.x = -h - BEND_R * sn;
    o.z = -BEND_R * cs;
    o.tx = -cs;
    o.tz = sn;
    o.nx = -sn;
    o.nz = -cs;
    o.k = 1 / BEND_R;
  } else {
    o.x = -h + (u - SEG_B2);
    o.z = BEND_R;
    o.tx = 1;
    o.tz = 0;
    o.nx = 0;
    o.nz = 1;
    o.k = 0;
  }
  o.x += o.nx * d;
  o.z += o.nz * d;
  return o;
}

const kp = makePoint();
/** curvature eased over ±1.5 m, so leaning into a bend has no pop at the joins */
export function bendAt(s: number): number {
  let k = 0;
  for (let j = -3; j <= 3; j++) k += pathAt(s + j * 0.5, 0, kp).k;
  return (k / 7) * BEND_R;
}

/** heading as a y rotation for a body whose forward is +x */
export const yawOf = (p: PathPoint) => Math.atan2(-p.tz, p.tx);

/* ── racers ───────────────────────────────────────────────────────────────────────────── */

/** the racers are modelled at 1 and drawn larger, so they read at broadcast distance */
export const RACER_SCALE = 1.35;
/** a "length" (for the margins): one Molandak, nose to tail */
export const LENGTH_M = 0.66;
/** body centre at the gate (behind the line) and when the nose is on the line at the finish */
export const S_START = -0.62;
export const S_END = LAPS * LAP - 0.42;

/**
 * The starting gate: one stall per runner (lane 0 on the rail), each a body width across
 * (lateral.ts SEP_W), so even a full gate is already clear of each other.
 */
export const STALL_W = 0.72;
const GATE_D0 = 0.56;
/** the stall each lane starts from, out from the rail */
export const gateD = (lane: number) => GATE_D0 + lane * STALL_W;
/** the k-th stall wall out from the rail (k = 0 … n for an n-stall gate) */
export const stallEdge = (k: number) => GATE_D0 - STALL_W / 2 + k * STALL_W;

/* how far out from the rail each racer runs (the pack, passing, the fan-out) is lateral.ts */

/** lap 1..LAPS from distance covered */
export const lapOf = (s: number) => Math.max(1, Math.min(LAPS, Math.floor(s / LAP) + 1));

/* ── the race, as a function of the show clock (ms) ───────────────────────────────────── */

/** per-script facts computed once: when each lane crosses, its speed there, the show length */
export type RacePlan = { cross: number[]; vEnd: number[]; total: number; runStart: number };
const plans = new WeakMap<RaceScript, RacePlan>();

const progressToS = (p: number) => S_START + p * (S_END - S_START);

export function planOf(s: RaceScript): RacePlan {
  const hit = plans.get(s);
  if (hit) return hit;
  const total = showDuration(s);
  const n = s.splits.length;
  // when the run starts: the first ms any lane has moved (binary search; robust to timing changes)
  let lo = 0;
  let hi = total;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    const f = raceFrame(s, mid);
    if (f.phase === "intro" || f.progress.every((p) => p <= 0)) lo = mid;
    else hi = mid;
  }
  const runStart = hi;
  const cross: number[] = [];
  const vEnd: number[] = [];
  for (let lane = 0; lane < n; lane++) {
    lo = runStart;
    hi = total;
    for (let k = 0; k < 26; k++) {
      const mid = (lo + hi) / 2;
      if (raceFrame(s, mid).finished.includes(lane)) hi = mid;
      else lo = mid;
    }
    cross.push(hi);
    const a = progressToS(raceFrame(s, hi - 1).progress[lane]);
    const b = progressToS(raceFrame(s, hi - 161).progress[lane]);
    vEnd.push(Math.max(0.5, (a - b) / 0.16));
  }
  const plan = { cross, vEnd, total, runStart };
  plans.set(s, plan);
  return plan;
}

/**
 * Every lane's distance round the track at `ms` (writes into `out`): the script's progress, then
 * a coast past the line once it has crossed. Returns the timeline frame.
 */
export function distancesAt(s: RaceScript, ms: number, out: number[]) {
  const plan = planOf(s);
  const f = raceFrame(s, Math.max(0, ms));
  for (let i = 0; i < s.splits.length; i++) {
    let d = progressToS(f.progress[i]);
    const after = (ms - plan.cross[i]) / 1000;
    if (after > 0) {
      const v = plan.vEnd[i];
      // eased up over a few strides (not slammed to a stop), so those still finishing come round them
      const tau = Math.min(1.4, 8 / v);
      d = S_END + v * tau * (1 - Math.exp(-after / tau));
    }
    out[i] = d;
  }
  return f;
}

const tmpA: number[] = [];
const tmpB: number[] = [];
/** speeds (m/s) at ms, by a short backward difference */
export function speedsAt(s: RaceScript, ms: number, out: number[]) {
  distancesAt(s, ms, tmpA);
  distancesAt(s, ms - 60, tmpB);
  for (let i = 0; i < s.splits.length; i++) out[i] = (tmpA[i] - tmpB[i]) / 0.06;
}

/**
 * The running order (lane indices, first to last): lanes past the line in finishing order, then
 * by distance, then by lane (so the board doesn't shuffle while they stand in the gate). `n` is the
 * field (default: every entry of `dist`; pass it when `dist` is a reused, longer buffer).
 */
export function orderOf(dist: readonly number[], finished: readonly number[], out: number[], n = dist.length): number[] {
  out.length = 0;
  for (const l of finished) out.push(l);
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (!finished.includes(i)) rest.push(i);
  rest.sort((a, b) => dist[b] - dist[a] || a - b);
  for (const l of rest) out.push(l);
  return out;
}

/** where the cameras watch: the leader and the top three (or the whole of a smaller field), averaged over the last ~half second */
export function focusS(s: RaceScript, ms: number): number {
  let acc = 0;
  const K = 6;
  const n = fieldOf(s);
  const top = Math.min(3, n);
  const ord: number[] = [];
  for (let k = 0; k < K; k++) {
    const f = distancesAt(s, ms - k * 80, tmpA);
    orderOf(tmpA, f.finished, ord, n);
    let lead = -Infinity;
    for (let i = 0; i < n; i++) lead = Math.max(lead, tmpA[i]);
    let sum = 0;
    for (let q = 0; q < top; q++) sum += tmpA[ord[q]];
    acc += lead * 0.55 + (sum / top) * 0.45;
  }
  return acc / K;
}

/** the gate's front doors spring open just before the run, then the gate sinks into the track */
export function gateOf(s: RaceScript, ms: number) {
  const start = planOf(s).runStart;
  return {
    open: ms < 0 ? 0 : clamp01((ms - (start - 240)) / 320),
    sink: ms < 0 ? 0 : smooth(start + 700, start + 1700, ms),
  };
}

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
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** a billboard nearer the camera than this (m along the view, or behind it) is hidden */
export const BILLBOARD_NEAR = 0.9;
/**
 * A camera-facing billboard's world size, capped so it never covers more than `share` of the view's
 * height: `depth` is its distance along the camera's heading, `tanHalf` tan(fov / 2). 0 when it's
 * nearer than BILLBOARD_NEAR or behind the camera (a runner brushing past the lens).
 */
export function capOnScreen(size: number, depth: number, tanHalf: number, share: number, near = BILLBOARD_NEAR): number {
  if (!(depth >= near) || size <= 0) return 0;
  return Math.min(size, share * 2 * depth * tanHalf);
}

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

/*
 * Frame-loop writes to three.js objects a memo owns (uniforms, attribute flags). Those objects live
 * outside React's render, but the React compiler's immutability lint can't tell; routing the
 * write through a function keeps the loop readable without disabling the rule.
 */
export const setValue = <T>(u: { value: T }, v: T) => {
  u.value = v;
};
export const assign = <T extends object>(o: T, patch: Partial<T>) => Object.assign(o, patch);
export const markDirty = (o: { needsUpdate: boolean }) => {
  o.needsUpdate = true;
};
