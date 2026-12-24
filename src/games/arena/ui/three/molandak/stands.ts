/**
 * Where the Derby's crowd is: the grandstand and the lawn in front of it, the infield enclosure
 * along the home straight, the insides of the two bends, and the Quill End (a low terrace outside
 * the bend into the home straight). The cameras spend most of a race looking across the track into
 * the infield or down the straight at that bend, so that is where people are, not only in the stand.
 *
 * Pure and seeded (every viewer sees the same people), and built from the oval in layout.ts. Nobody
 * stands on the track, on the apron the trackside cameras work from, or behind the inside rail of
 * the back straight (the running view there is over the infield to the lit grandstand). Each seat
 * knows where it is round the course (the wave) and which part of its stand it is in (whose colours
 * it wears): see crowd.ts.
 */
import type { Seat } from "../crowd/crowd";
import { BEND_R, FINISH_X, LAP, SEGMENTS, STRAIGHT, TRACK_W, rng } from "./layout";

/** the grandstand: along the home straight (and past both ends of it), outside the outer rail */
export const STAND = { z0: BEND_R + TRACK_W + 5, step: 0.85, rise: 0.42, rows: 9, halfLen: 25 } as const;

const H = STRAIGHT / 2;
/** a fan's size: a shade taller than a runner on all fours */
const FAN_SCALE = 1.14;
/**
 * the infield enclosure: rows back from the inside rail along the home straight, each a step up
 */
export const ENCLOSURE = { z0: BEND_R - 1.78, step: 0.58, rise: 0.2, rows: 3, halfLen: H + 1 } as const;
/**
 * Head on down the straight, the infield crowd stands between the camera and the field coming round
 * the last bend. For that shot (from one cut to the next) everyone in the infield from x0 to x1
 * keeps their head down behind the fence, `by` metres lower, and the runners stay in plain view.
 */
export const DUCK = { x0: -(H + BEND_R - 1.3), x1: FINISH_X - 0.9, by: 0.62 } as const;
/** the insides of the bends: rows on an arc round each bend's centre, over these angles (0: toward the home straight) */
export const INNER = { r0: BEND_R - 2.1, step: 0.62, rise: 0.16, rows: 2, from: 0.2, to: 1.85 } as const;
/** the Quill End: a terrace round the outside of the second bend (angle 0: toward the home straight) */
export const QUILL_END = { cx: -H, r0: BEND_R + TRACK_W + 2, step: 0.82, rise: 0.34, rows: 5, from: 0.5, to: 2.35 } as const;

export type StandTier = "high" | "mid" | "low";
export const standTier = (t: { quality: "high" | "mid"; constrained: boolean }): StandTier => (t.quality === "high" ? "high" : t.constrained ? "low" : "mid");

/**
 * per tier: how close people sit (m; `row`, along the long rows of the grandstand and the Quill End),
 * how full each part is, how many are on the lawn. The bigger the oval, the longer the rows: these
 * keep a phone's crowd the size it was on the last one.
 */
const FILL = {
  high: { gap: 0.52, row: 0.58, stand: 0.96, enclosure: 0.95, inner: 0.9, end: 0.92, endRows: 5, lawn: 130 },
  mid: { gap: 0.63, row: 0.71, stand: 0.88, enclosure: 0.92, inner: 0.85, end: 0.84, endRows: 5, lawn: 90 },
  low: { gap: 0.74, row: 0.82, stand: 0.84, enclosure: 0.9, inner: 0.8, end: 0.8, endRows: 4, lawn: 50 },
} as const;

/** how far round the course the nearest point of the track is, in laps from the post (0..1) */
export function trackAt(x: number, z: number): number {
  let s: number;
  if (x > H) s = SEGMENTS.a + BEND_R * Math.atan2(x - H, z);
  else if (x < -H) s = SEGMENTS.c + BEND_R * Math.atan2(-(x + H), -z);
  else s = z > 0 ? x - FINISH_X : SEGMENTS.b1 + (H - x);
  const u = s / LAP;
  return u - Math.floor(u);
}

/** how far out from the inside rail a point is (m, negative in the infield) */
export function outFrom(x: number, z: number): number {
  return (Math.abs(x) <= H ? Math.abs(z) : Math.hypot(Math.abs(x) - H, z)) - BEND_R;
}

export type Stands = {
  /** the enclosure and on round the inside of the first bend: the people the cameras get close to */
  near: Seat[];
  /** the grandstand and its lawn */
  stand: Seat[];
  /** the Quill End and the inside of the second bend */
  bends: Seat[];
};

export function standSeats(tier: StandTier): Stands {
  const F = FILL[tier];
  const near: Seat[] = [];
  const stand: Seat[] = [];
  const bends: Seat[] = [];
  const put = (list: Seat[], x: number, y: number, z: number, yaw: number, size: number, section: number, standing: boolean) =>
    list.push({ x, y, z, yaw, scale: size * FAN_SCALE, standing, track: trackAt(x, z), section: section - Math.floor(section) });

  /* the grandstand: every row filled end to end, the front and the middle fullest */
  {
    const r = rng(31);
    const S = STAND;
    for (let k = 0; k < S.rows; k++)
      for (let x = -S.halfLen + 0.35 + (k % 2) * F.row * 0.5; x < S.halfLen - 0.3; x += F.row) {
        const jx = (r() - 0.5) * 0.14;
        const sc = 0.9 + r() * 0.17;
        const turn = (r() - 0.5) * 0.4;
        const want = F.stand * (1.1 - 0.12 * (k / (S.rows - 1)) - 0.14 * Math.min(1, Math.abs(x - FINISH_X) / S.halfLen));
        if (r() > want) continue;
        put(stand, x + jx, S.rise * (k + 1), S.z0 + (k + 0.6) * S.step, Math.PI + turn, sc, (x + S.halfLen) / (2 * S.halfLen + 1e-6), false);
      }
    // the lawn: people on their feet along the front of the stand, thickest at the post
    for (let i = 0; i < F.lawn; i++) {
      const x = FINISH_X + (r() - 0.5) * 2 * S.halfLen * (0.35 + 0.65 * r());
      const z = S.z0 - 1.2 + r() * 0.85;
      const turn = (r() - 0.5) * 0.5;
      const sc = 0.88 + r() * 0.16;
      if (Math.abs(x) > S.halfLen - 0.5) continue;
      put(stand, x, 0, z, Math.PI + turn + (FINISH_X - x) * 0.02, sc, (x + S.halfLen) / (2 * S.halfLen), true);
    }
  }
  /* the enclosure: three steps facing the home straight; every runner's backers have two spots in it */
  {
    const r = rng(47);
    const E = ENCLOSURE;
    for (let k = 0; k < E.rows; k++)
      for (let x = -E.halfLen + 0.3 + (k % 2) * F.gap * 0.5; x < E.halfLen - 0.2; x += F.gap) {
        const jx = (r() - 0.5) * 0.16;
        const jz = (r() - 0.5) * 0.12;
        const turn = (r() - 0.5) * 0.45;
        const sc = 0.88 + r() * 0.18;
        if (r() > F.enclosure) continue;
        put(near, x + jx, E.rise * k, E.z0 - k * E.step + jz, turn + (FINISH_X - x) * 0.03, sc, (x + E.halfLen) / E.halfLen, true);
      }
  }
  /* the insides of the bends, facing out over the rail */
  {
    const r = rng(59);
    const I = INNER;
    for (const side of [1, -1])
      for (let k = 0; k < I.rows; k++) {
        const R = I.r0 - k * I.step;
        const step = F.gap / R;
        for (let a = I.from + (k % 2) * step * 0.5; a < I.to; a += step) {
          const ja = a + (r() - 0.5) * step * 0.3;
          const turn = (r() - 0.5) * 0.4;
          const sc = 0.88 + r() * 0.17;
          if (r() > F.inner) continue;
          // the first bend's are close by when the winner pulls up: the enclosure's detail
          put(side > 0 ? near : bends, side * (H + Math.sin(ja) * R), I.rise * k, Math.cos(ja) * R, side * ja + turn, sc, (a - I.from) / (I.to - I.from), true);
        }
      }
  }
  /* the Quill End, facing in */
  {
    const r = rng(73);
    const Q = QUILL_END;
    for (let k = 0; k < F.endRows; k++) {
      const R = Q.r0 + k * Q.step;
      const step = F.row / R;
      for (let a = Q.from + 0.02 + (k % 2) * step * 0.5; a < Q.to - 0.01; a += step) {
        const ja = a + (r() - 0.5) * step * 0.3;
        const turn = (r() - 0.5) * 0.4;
        const sc = 0.9 + r() * 0.17;
        if (r() > F.end) continue;
        put(bends, Q.cx - Math.sin(ja) * R, Q.rise * (k + 1), Math.cos(ja) * R, Math.PI - ja + turn, sc, (a - Q.from) / (Q.to - Q.from), true);
      }
    }
  }
  return { near, stand, bends };
}
