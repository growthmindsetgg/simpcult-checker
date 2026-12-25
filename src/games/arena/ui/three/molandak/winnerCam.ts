/**
 * Where the winner shot stands. The camera orbits the winner from inside the rails, but the beaten
 * runners pull up all round it and used to hide it in most races. The whole shot is known from the
 * script, so the orbit is turned once, before it starts: by the smallest angle that keeps the winner
 * clear of every rival to the end of the show, or the freest one where no angle does.
 *
 * Pure (no three): Director.tsx reads it, and a test runs it over many rounds.
 */
import type { RaceScript } from "../../../engine";
import { lateralAt, makeLatFrame } from "./lateral";
import { RACER_SCALE, TRACK_W, distancesAt, fieldOf, makePoint, pathAt, smooth } from "./layout";

/** the camera's height, and its distance from the winner on the 16:8 stage */
export const WINNER_CAM = { y: 1.8, r: 2.5 } as const;
/** the turns tried (rad, positive = toward the front of the winner), the smallest first */
const TURNS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5] as const;
/** a share of the winner that may be behind somebody without it counting as hidden */
const CLEAR = 0.25;
const STEP_MS = 400;
/** the shot outlives the show by a moment (the stage empties after it) */
const AFTER_MS = 3500;

// a runner as an egg, quills in: half its width and height, and its middle above the track
const EGG = { r: 0.32 * RACER_SCALE, h: 0.285 * RACER_SCALE, y: 0.29 * RACER_SCALE } as const;

/** the slow drift round the winner, `t` seconds into the shot */
export const winnerDrift = (t: number, reduced: boolean) => (reduced ? 0.1 : 0.4) * Math.sin(t * 0.16);

/** the camera's distance `t` seconds in; `k` is how much further back a narrow stage puts it */
export const winnerDist = (t: number, k: number) => WINNER_CAM.r * k * (1 - 0.1 * smooth(0, 6, t));

const pt = makePoint();
/**
 * the orbit's angle at a winner `s` metres round and `d` metres out, turned by `turn`: from inside
 * the rails, toward the middle of the track and a little ahead of the winner
 */
export function winnerAngle(s: number, d: number, turn: number): number {
  pathAt(s, 0, pt);
  const outward = d < TRACK_W / 2 ? 1 : -1;
  const base = Math.atan2(pt.nz * outward, pt.nx * outward);
  const ahead = Math.atan2(pt.tz, pt.tx);
  const toAhead = Math.atan2(Math.sin(ahead - base), Math.cos(ahead - base));
  return base + toAhead * 0.45 + Math.sign(toAhead) * turn;
}

/** the share (0..1) of the runner at `at[w]` that the others hide from a camera at (cx, cy, cz) */
export function hiddenShare(cx: number, cy: number, cz: number, at: readonly { x: number; z: number }[], w: number): number {
  const dx = at[w].x - cx;
  const dz = at[w].z - cz;
  const len = Math.hypot(dx, dz) || 1;
  let rays = 0;
  let blocked = 0;
  for (let a = -2; a <= 2; a++) {
    for (let b = -2; b <= 2; b++) {
      if (a * a + b * b > 5) continue;
      rays++;
      // a ray to a point on the winner's outline, in the space where a rival is a unit ball
      const ex = (at[w].x - (dz / len) * EGG.r * a * 0.42 - cx) / EGG.r;
      const ey = (EGG.y + EGG.h * b * 0.42 - cy) / EGG.h;
      const ez = (at[w].z + (dx / len) * EGG.r * a * 0.42 - cz) / EGG.r;
      const e2 = ex * ex + ey * ey + ez * ez;
      for (let i = 0; i < at.length; i++) {
        if (i === w) continue;
        const ox = (cx - at[i].x) / EGG.r;
        const oy = (cy - EGG.y) / EGG.h;
        const oz = (cz - at[i].z) / EGG.r;
        const half = ox * ex + oy * ey + oz * ez;
        const q = half * half - e2 * (ox * ox + oy * oy + oz * oz - 1);
        if (q <= 0) continue;
        const root = Math.sqrt(q);
        if ((-half + root) / e2 > 0 && (-half - root) / e2 < 0.97) {
          blocked++;
          break;
        }
      }
    }
  }
  return blocked / rays;
}

/** the turn (rad, for `winnerAngle`) of the winner shot that is on from `from` to the show's end; `k` as in `winnerDist` */
export function winnerTurn(s: RaceScript, winner: number, from: number, showMs: number, k: number, reduced = false): number {
  const n = fieldOf(s);
  const dist: number[] = [];
  const lat = makeLatFrame();
  // where everybody is through the shot, worked out once for all the turns
  const steps: { t: number; s: number; d: number; at: { x: number; z: number }[] }[] = [];
  for (let ms = from; ms <= showMs + AFTER_MS; ms += STEP_MS) {
    distancesAt(s, ms, dist);
    lateralAt(s, ms, lat);
    const at = Array.from({ length: n }, (_, i) => {
      pathAt(dist[i], lat.d[i], pt);
      return { x: pt.x, z: pt.z };
    });
    steps.push({ t: (ms - from) / 1000, s: dist[winner], d: lat.d[winner], at });
  }
  let best = 0;
  let least = Infinity;
  for (const turn of TURNS) {
    let worst = 0;
    let sum = 0;
    for (const p of steps) {
      const a = winnerAngle(p.s, p.d, turn) + winnerDrift(p.t, reduced);
      const r = winnerDist(p.t, k);
      const w = p.at[winner];
      const h = hiddenShare(w.x + Math.cos(a) * r, WINNER_CAM.y, w.z + Math.sin(a) * r, p.at, winner);
      worst = Math.max(worst, h);
      sum += h;
    }
    if (worst <= CLEAR) return turn;
    if (sum < least) {
      least = sum;
      best = turn;
    }
  }
  return best;
}
