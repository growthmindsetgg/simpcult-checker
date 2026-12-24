/**
 * Chog Fight's ring ropes as numbers, and how a body gets over them cleanly. Three-free (unit
 * tested): chog/set.ts builds the ring from RING, chog/entrance.ts (the walk-in), chog/ringside.ts
 * (the cornerman between rounds) and chog/moves.ts (the top-rope climb) move bodies with it.
 *
 * The rule (v0.6): nobody passes through the ropes. Anyone who crosses the ring's edge hops up and
 * comes over the top rope (`ropeHop`): a set (the gloves on the top rope, a crouch), a spring
 * straight up while the body is still behind the rope, over the top at full height with the legs
 * out of the way, a drop on the far side once the hips are clear, a landing bend. The tests sweep
 * every crossing with a ball model of the body (`chogBalls`, `crewBalls`) against the rope (`ropeGap`).
 *
 * Coordinates: the ring's (metres): canvas at y = 0, the camera's side +z (open: no ropes there).
 *
 * Tuning: RING (the set), ROPE_HOP (the hop's beats as fractions of the crossing, its heights), CHOG_HOP
 * and CREW_HOP (each crosser's distances and peak height).
 */

/** the ring as chog/set.ts builds it: canvas half-width, apron height, post height, rope heights */
export const RING = { half: 1.5, apron: 0.5, post: 1.12, ropes: [0.36, 0.66, 0.96] } as const;

export const ROPE = {
  /** the rope tubes' radius */
  r: 0.02,
  /** the rope lines: the back ropes at z = -line, the side ropes at x = ±line (the front is open) */
  line: RING.half - 0.04,
  /** the ropes sag this much at the middle of a side */
  sag: 0.025,
  /** the posts at the corners (±line, ±line): the brass column's radius, the finial's centre and radius */
  postR: 0.048,
  finialY: RING.post + 0.03,
  finialR: 0.068,
} as const;

/** rope `i`'s centre height at `along` (the coordinate along its side, -line..line), with the sag */
export function ropeY(i: 0 | 1 | 2, along: number): number {
  const u = Math.min(1, Math.max(0, (along + ROPE.line) / (2 * ROPE.line)));
  return RING.ropes[i] - Math.sin(u * Math.PI) * ROPE.sag;
}

/* ── the hop ──────────────────────────────────────────────────────────────────────────────────── */

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * A monotone cubic through knots (Fritsch–Carlson): smooth, never overshooting a knot, flat where
 * two neighbouring knots are level (a held height stays held). xs ascending.
 */
export function pchip(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const d = (k: number) => (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]);
  const slope = (k: number) => {
    if (k === 0 || k === n - 1) return 0;
    const a = d(k - 1);
    const b = d(k);
    if (a * b <= 0) return 0;
    const wa = 2 * (xs[k + 1] - xs[k]) + (xs[k] - xs[k - 1]);
    const wb = (xs[k + 1] - xs[k]) + 2 * (xs[k] - xs[k - 1]);
    return (wa + wb) / (wa / a + wb / b);
  };
  const h = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / h;
  const m0 = slope(i) * h;
  const m1 = slope(i + 1) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * m1;
}

/**
 * The hop's beats, as fractions of the crossing (`u` 0..1): the set (gloves onto the top rope, the
 * crouch), the spring straight up, over the top (the horizontal way, mostly), the drop, the landing.
 * `at` the knots of the horizontal way and of the height (× the crosser's peak).
 */
export const ROPE_HOP = {
  /** the height's knots in u: set end, spring end, top reached, highest (over the rope), drop starts, landed, done */
  u: [0, 0.164, 0.364, 0.527, 0.69, 0.89, 1] as const,
  /** the height at those knots, × peak (0 on the ground at both ends) */
  h: [0, 0, 1.0, 1.05, 1.0, 0, 0] as const,
  /** a knot in the drop (between "drop starts" and "landed"): the fall starts slow and ends fast */
  drop: { u: 0.79, h: 0.6 },
  /** a knot in the spring: it leaves the ground fast */
  spring: { u: 0.285, h: 0.7 },
  /**
   * the way across (from `from` behind the rope line to `to` past it): one ramp from u `a` to `b`,
   * speeding up over the first `p` of it, an even pace, slowing down over the last `p`. Its top
   * speed is (from + to) / ((b − a)(1 − p)) per crossing: under 1.4 m/s for a chog's 1.2 s hop.
   */
  way: { a: 0.2, b: 0.92, p: 0.3 },
} as const;

/** 0..1 along a ramp: speeding up over the first `p`, an even pace, slowing down over the last `p` */
export function ramp(x: number, p: number): number {
  const t = clamp01(x);
  const k = 1 / (2 * p * (1 - p));
  if (t < p) return t * t * k;
  if (t > 1 - p) return 1 - (1 - t) * (1 - t) * k;
  return (t - p / 2) / (1 - p);
}

export type HopSpec = {
  /** at the set, the feet this far behind the rope line (m): the body (its head, the widest part up there) clear of the rope */
  from: number;
  /** landed, the feet this far past it (m): the body clear of the rope behind it */
  to: number;
  /** the feet's height over the ground (take-off to landing, interpolated) at the top of the hop (m) */
  peak: number;
  /** the way across, if not ROPE_HOP.way's */
  way?: { a: number; b: number; p: number };
};

/**
 * A chog fighter over the top rope (any scale, 0.94–1.06): from the top step at the corner, a hop of
 * 0.95 m, into the ring. The walk-in's rope leg is chog/entrance.ts WALK.ropes (1150 ms).
 */
export const CHOG_HOP: HopSpec = { from: 0.32, to: 0.5, peak: 0.95 };
/**
 * A cornerman (chog/corner.ts: a small chog, no leg rig; its feet are its lowest point all the way
 * over): from the apron's edge over the side rope to behind the stool (chog/ringside.ts crewAt).
 */
export const CREW_HOP: HopSpec = { from: 0.2, to: 0.4, peak: 1.0 };

export type Hop = {
  /** 0..1 of the crossing */
  u: number;
  /** signed distance of the feet from the rope line (m): -from at the set, 0 over it, +to landed */
  d: number;
  /** 0..1 of the way across (for the ground's height under it: take-off to landing) */
  k: number;
  /** the feet's height above that ground (m) */
  h: number;
  /** 0..1: the gloves on the top rope (the set, the spring, until the hips pass over them) */
  plant: number;
  /** 0..1: the legs swung out of the way (a straddle), from the spring until the drop */
  tuck: number;
  /** 0..1: the bend: loading the spring, and absorbing the landing */
  crouch: number;
  /** 0..1 in the air (for the arms and the face) */
  air: number;
};

/** the hop at `u` (0..1 of the crossing) for crosser `spec` */
export function ropeHop(u: number, spec: HopSpec): Hop {
  const U = ROPE_HOP.u;
  const x = clamp01(u);
  const W = spec.way ?? ROPE_HOP.way;
  const d = -spec.from + (spec.from + spec.to) * ramp((x - W.a) / (W.b - W.a), W.p);
  const hu = [U[0], U[1], ROPE_HOP.spring.u, U[2], U[3], U[4], ROPE_HOP.drop.u, U[5], U[6]];
  const hk = [0, 0, ROPE_HOP.spring.h, ROPE_HOP.h[2], ROPE_HOP.h[3], ROPE_HOP.h[4], ROPE_HOP.drop.h, 0, 0];
  const h = Math.max(0, pchip(hu, hk, x)) * spec.peak;
  return {
    u: x,
    d,
    k: (d + spec.from) / (spec.from + spec.to),
    h,
    plant: smooth(0.02, 0.13, x) * (1 - smooth(0.5, 0.62, x)),
    tuck: smooth(0.2, 0.34, x) * (1 - smooth(0.7, 0.84, x)),
    crouch: smooth(0.02, 0.15, x) * (1 - smooth(0.16, 0.24, x)) + 0.45 * smooth(0.87, 0.92, x) * (1 - smooth(0.94, 1, x)),
    air: smooth(0.17, 0.25, x) * (1 - smooth(0.85, 0.9, x)),
  };
}

/** a chog's shoulder height over its feet (× scale; chog/rig.ts SHOULDER.y) */
const SHOULDER_Y = 0.71;

/**
 * A chog fighter's body through a hop (chog/world.ts walkPose adds it to the walk; the tests' ball
 * model takes the same lean, crouch and legs): the set leans back a touch with the gloves reaching
 * for the top rope, the arms then follow the rope down as the body rises over it (pushing off it),
 * the legs swing out to the sides (and trail, then reach for the landing), arms out for balance.
 * `y` the feet's height (m), `ropeAt` the top rope's centre height, `s` the fighter's scale.
 */
export function vaultPose(h: Hop, y: number, ropeAt: number, s: number) {
  const sq = 1 - 0.1 * h.crouch;
  // leaning back a touch at the set (the gloves on the rope), forward over the top, into the landing
  const lean = -0.12 * h.plant * (1 - h.air) + 0.08 * h.air * (1 - h.plant) + (h.u > 0.5 ? 0.2 : -0.06) * h.crouch;
  // the gloves on the rope: the arm's pitch from hanging (0) round toward the rope (forward: negative)
  const shoulder = y + SHOULDER_Y * s * sq;
  const toRope = -Math.atan2(-h.d, shoulder - ropeAt);
  const free = -1.9 * h.air;
  return {
    lean,
    sq,
    legSpread: 1.3 * h.tuck,
    /** the legs' pitch (negative: forward): trailing on the way up, reaching for the canvas on the way down */
    legPitch: h.tuck * (0.35 - 0.7 * smooth(0.45, 0.7, h.u)),
    armPitch: h.plant * toRope + (1 - h.plant) * free,
    armSpread: 0.15 * h.plant + 0.7 * h.air * (1 - h.plant),
  };
}

/* ── clearance (the tests' ball model) ────────────────────────────────────────────────────────── */

/** a ball of a body in the crosser's frame: `y` up from the feet, `f` forward (across the rope), radius `r` (m) */
export type Ball = { y: number; f: number; r: number };

/**
 * A chog fighter as balls (scale `s`): the legs (raised and narrower as they swing out to the sides:
 * `tuck`; forward or back with `legPitch`), the hips, the chest, the head, the back of the mane.
 * `lean` (rad, + forward) turns the body over the hips, `sq` (the crouch: < 1) squashes it about the
 * feet keeping its volume.
 */
export function chogBalls(s: number, o: { tuck?: number; lean?: number; sq?: number; legPitch?: number } = {}): Ball[] {
  const tuck = o.tuck ?? 0;
  const lean = o.lean ?? 0;
  const sq = o.sq ?? 1;
  const lp = o.legPitch ?? 0;
  const w = 1 / Math.sqrt(sq);
  const hip = 0.3;
  const upper = (y: number, f: number, r: number): Ball => {
    const dy = y - hip;
    return { y: (hip + dy * Math.cos(lean) - f * Math.sin(lean)) * sq * s, f: (f * Math.cos(lean) + dy * Math.sin(lean)) * s * w, r: r * s * w };
  };
  return [
    { y: (0.15 + 0.09 * tuck + 0.15 * (1 - Math.cos(lp))) * sq * s, f: -0.15 * Math.sin(lp) * s, r: (0.15 - 0.05 * tuck) * s * w },
    upper(0.32, 0, 0.22),
    upper(0.62, 0, 0.22),
    upper(1.0, 0.02, 0.26),
    upper(1.08, -0.3, 0.16),
  ];
}

/**
 * A cornerman's lean through its hop (rad, + forward; it is one rigid figure, so the whole body
 * pitches about its feet): back as it springs (the head away from the rope), forward over the top and into the landing.
 */
export function crewLean(h: Hop): number {
  return -0.28 * smooth(0.08, 0.18, h.u) * (1 - smooth(0.3, 0.45, h.u)) + 0.22 * smooth(0.4, 0.5, h.u) * (1 - smooth(0.86, 0.97, h.u));
}

/** a cornerman as balls (chog/corner.ts figure, facing across the rope: legs, shirt, head, muzzle), leaning `lean` (rad, + forward) about its feet */
export function crewBalls(lean = 0): Ball[] {
  const c = Math.cos(lean);
  const sn = Math.sin(lean);
  return [
    { y: 0.12, f: 0, r: 0.11 },
    { y: 0.43, f: 0, r: 0.17 },
    { y: 0.76, f: 0, r: 0.165 },
    { y: 0.73, f: 0.135, r: 0.055 },
  ].map((b) => ({ y: b.y * c - b.f * sn, f: b.f * c + b.y * sn, r: b.r }));
}

/**
 * The smallest gap (m; negative: through it) between a body's balls and a rope, in the plane across
 * the rope: the feet `d` past the rope line (signed) at height `y`, the rope's centre at `ropeAt`.
 */
export function ropeGap(balls: readonly Ball[], d: number, y: number, ropeAt: number): number {
  let g = Infinity;
  for (const b of balls) g = Math.min(g, Math.hypot(d + b.f, y + b.y - ropeAt) - b.r - ROPE.r);
  return g;
}
