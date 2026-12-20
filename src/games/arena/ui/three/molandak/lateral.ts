/**
 * Where each racer runs across the track, and how hard it is trying: worked out once per script
 * (a fixed-step pass over the whole show, cached), then sampled by interpolation, so it is a pure
 * function of the script and the show clock like everything else in the race.
 *
 * The script owns distance round the rail (`distancesAt`): who is where, and in what order they
 * cross, never changes here. This pass only decides the lateral line (`d`, out from the rail):
 *   - out of the stalls the field jostles, then tucks toward the rail and settles into a pack
 *   - a racer sits in behind (drafting) while it isn't gaining; once it's closing on the one in
 *     front it pulls out early to a clear line, goes round, and drifts back in once it's clear
 *   - down the home straight nobody is pulled back to the rail, so they fan out to finish
 *   - a hard rule on top: any two racers closer than a body length along the track are at least a
 *     body width apart across it (the one behind gives way), so nobody runs through anybody
 *
 * Effort (-1 tiring … +1 driving) comes from the same pass: how a racer's speed over the next
 * second compares with the field's, and whether it is speeding up or fading.
 */
import type { RaceScript } from "../../../engine";
import { HOME_RUN, MAX_FIELD, S_END, TRACK_W, clamp01, distancesAt, gateD, lerp, planOf, rng, smooth } from "./layout";

/** sim step (ms) */
const DT = 50;
/** body length along the track and body width across it, quills and all (m, at RACER_SCALE) */
export const SEP_L = 1.1;
export const SEP_W = 0.72;
/** the lines a racer may run between (centre, out from the inside rail): ten abreast fit, (MAX_FIELD - 1) × SEP_W ≤ OUT - RAIL */
export const RAIL = 0.42;
export const OUT = TRACK_W - 0.32;
/** out of the stalls the field tucks in toward the rail over this much track (m) */
const TUCK_M = 20;
/** lateral speed and acceleration limits for a planned move (m/s, m/s²) */
const VMAX = 1.3;
const AMAX = 4.5;
/** the separation ramps in over this much track before overlap (m) */
const RAMP = 0.9;

export type Lateral = {
  n: number;
  steps: number;
  /** per step × lane */
  d: Float32Array;
  vd: Float32Array;
  push: Float32Array;
  effort: Float32Array;
};

const cache = new WeakMap<RaceScript, Lateral>();

/** a small integer hash of the script, so the jostle differs race to race (deterministically) */
function scriptSeed(s: RaceScript): number {
  let h = 2166136261;
  for (const sp of s.splits) for (const v of sp) h = Math.imul(h ^ Math.round(v * 10000), 16777619);
  return h >>> 0;
}

export function lateralOf(s: RaceScript): Lateral {
  const hit = cache.get(s);
  if (hit) return hit;
  const plan = planOf(s);
  const n = s.splits.length;
  const steps = Math.ceil(plan.total / DT) + 2;
  const S = new Float32Array(steps * n);
  const tmp: number[] = [];
  for (let k = 0; k < steps; k++) {
    distancesAt(s, k * DT, tmp);
    for (let i = 0; i < n; i++) S[k * n + i] = tmp[i];
  }
  const sAt = (k: number, i: number) => S[Math.max(0, Math.min(steps - 1, k)) * n + i];
  // speed over the last 150 ms (m/s)
  const vAt = (k: number, i: number) => (sAt(k, i) - sAt(k - 3, i)) / 0.15;

  const D = new Float32Array(steps * n);
  const VD = new Float32Array(steps * n);
  const P = new Float32Array(steps * n);
  const E = new Float32Array(steps * n);
  const rand = rng(scriptSeed(s));
  const bias = Array.from({ length: n }, () => 0.05 + rand() * 0.4);
  const jog = Array.from({ length: n }, () => ({ f: 2.2 + rand() * 2.4, p: rand() * 6.28, a: 0.12 + 0.14 * rand() }));
  const d = Array.from({ length: n }, (_, i) => gateD(i));
  const vd = new Array<number>(n).fill(0);
  const tgt = new Array<number>(n).fill(0);
  const ord = Array.from({ length: n }, (_, i) => i);
  const bandsLo: number[] = [];
  const bandsHi: number[] = [];
  const bandsHard: boolean[] = [];
  const dt = DT / 1000;
  const runIn = S_END - HOME_RUN;

  /**
   * the lateral gap two racers need at step k: full width once they overlap along the track,
   * ramping in before that over a distance that grows with how fast they're closing (so a fast
   * closer is eased aside over the same time, not shoved)
   */
  const needOf = (k: number, i: number, j: number) => {
    const a = Math.abs(sAt(k, j) - sAt(k, i));
    const ramp = RAMP + 0.55 * Math.abs(vAt(k, j) - vAt(k, i));
    if (a >= SEP_L + ramp) return 0;
    return SEP_W * (a < SEP_L ? 1 : 1 - (a - SEP_L) / ramp);
  };
  const byD = Array.from({ length: n }, (_, i) => i);

  for (let k = 0; k < steps; k++) {
    const ms = k * DT;
    const run = ms >= plan.runStart;
    if (run) {
      ord.sort((a, b) => sAt(k, b) - sAt(k, a) || a - b);
      for (const i of ord) {
        const si = sAt(k, i);
        const vi = vAt(k, i);
        const crossed = ms >= plan.cross[i];
        // where it would like to be: the rail (each with a touch of its own line), not pulled in
        // once it's on the run-in or past the post
        const tuck = smooth(1.2, TUCK_M, si);
        let pref = lerp(gateD(i), RAIL + bias[i], tuck);
        if (si > runIn - 6 || crossed) pref = Math.max(pref, d[i]);
        // the jostle out of the stalls
        const brk = (ms - plan.runStart) / 1000;
        if (brk < 2.2) pref += jog[i].a * Math.sin(brk * jog[i].f * Math.PI + jog[i].p) * (1 - brk / 2.2);
        // what's in the way: racers alongside (hard: can't be crossed) and slower racers just
        // ahead that it is closing on (it pulls out before it gets there)
        bandsLo.length = bandsHi.length = bandsHard.length = 0;
        for (let j = 0; j < n; j++) {
          if (j === i) continue;
          const ds = sAt(k, j) - si;
          const closing = vi - vAt(k, j);
          const alongside = Math.abs(ds) < SEP_L + 0.2;
          const ahead = ds >= SEP_L + 0.2 && closing > 0.05 && ds < SEP_L + 0.6 + closing * 2.6;
          if (!alongside && !ahead) continue;
          bandsLo.push(d[j] - SEP_W - 0.04);
          bandsHi.push(d[j] + SEP_W + 0.04);
          bandsHard.push(alongside);
        }
        const free = (c: number) => {
          if (c < RAIL - 1e-6 || c > OUT + 1e-6) return false;
          const lo = Math.min(c, d[i]);
          const hi = Math.max(c, d[i]);
          for (let b = 0; b < bandsLo.length; b++) {
            if (c > bandsLo[b] && c < bandsHi[b]) return false;
            // the move itself mustn't pass through someone alongside
            if (bandsHard[b] && hi > bandsLo[b] + SEP_W * 0.5 && lo < bandsHi[b] - SEP_W * 0.5) return false;
          }
          return true;
        };
        let best = d[i];
        let bestCost = Infinity;
        const consider = (c: number) => {
          const cc = Math.max(RAIL, Math.min(OUT, c));
          if (!free(cc)) return;
          const cost = Math.abs(cc - pref) + 0.6 * Math.abs(cc - d[i]);
          if (cost < bestCost) {
            bestCost = cost;
            best = cc;
          }
        };
        consider(pref);
        consider(d[i]);
        for (let b = 0; b < bandsLo.length; b++) {
          consider(bandsLo[b] - 0.01);
          consider(bandsHi[b] + 0.01);
        }
        tgt[i] = best;
      }
    }
    // move toward the targets (rate limited), then enforce the separation
    const before = d.slice();
    for (let i = 0; i < n; i++) {
      if (!run) {
        d[i] = gateD(i);
        vd[i] = 0;
        continue;
      }
      const want = Math.max(-VMAX, Math.min(VMAX, (tgt[i] - d[i]) * 2.4));
      vd[i] += Math.max(-AMAX * dt, Math.min(AMAX * dt, want - vd[i]));
      d[i] = Math.max(RAIL, Math.min(OUT, d[i] + vd[i] * dt));
    }
    if (run) {
      for (let it = 0; it < 24; it++) {
        let moved = false;
        for (let i = 0; i < n; i++)
          for (let j = i + 1; j < n; j++) {
            const ds = sAt(k, j) - sAt(k, i);
            const need = needOf(k, i, j) + (it === 0 ? 0.005 : 0);
            if (need <= 0) continue;
            let gap = d[j] - d[i];
            const sg = gap > 1e-6 ? 1 : gap < -1e-6 ? -1 : j > i ? 1 : -1;
            gap = Math.abs(gap);
            if (gap >= need) continue;
            const short = need - gap;
            // the one behind gives way (side by side: both)
            const wj = Math.abs(ds) < 0.25 ? 0.5 : ds < 0 ? 0.75 : 0.25;
            let mj = short * wj;
            let mi = short - mj;
            // against a rail, the other takes it all
            const dj = d[j] + sg * mj;
            const di = d[i] - sg * mi;
            if (dj < RAIL || dj > OUT) {
              const c = Math.max(RAIL, Math.min(OUT, dj));
              mi += Math.abs(dj - c);
              mj -= Math.abs(dj - c);
            } else if (di < RAIL || di > OUT) {
              const c = Math.max(RAIL, Math.min(OUT, di));
              mj += Math.abs(di - c);
              mi -= Math.abs(di - c);
            }
            d[j] = Math.max(RAIL, Math.min(OUT, d[j] + sg * mj));
            d[i] = Math.max(RAIL, Math.min(OUT, d[i] - sg * mi));
            moved = true;
          }
        if (!moved) break;
      }
      // then a final exact pass, rail outward (and back in from the outside rail if that runs
      // out of room), so the rule holds to the centimetre whatever the relaxation left
      byD.sort((a, b) => d[a] - d[b] || a - b);
      for (let q = 1; q < n; q++) {
        const b = byD[q];
        for (let p = 0; p < q; p++) d[b] = Math.max(d[b], d[byD[p]] + needOf(k, byD[p], b));
      }
      if (d[byD[n - 1]] > OUT) {
        d[byD[n - 1]] = OUT;
        for (let q = n - 2; q >= 0; q--) {
          const a = byD[q];
          for (let p = q + 1; p < n; p++) d[a] = Math.min(d[a], d[byD[p]] - needOf(k, a, byD[p]));
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const idx = k * n + i;
      D[idx] = d[i];
      if (run) {
        const planned = before[i] + vd[i] * dt;
        P[idx] = Math.min(1, Math.abs(d[i] - Math.max(RAIL, Math.min(OUT, planned))) / (0.6 * dt));
        vd[i] = Math.max(-VMAX * 1.6, Math.min(VMAX * 1.6, (d[i] - before[i]) / dt));
      }
      VD[idx] = vd[i];
    }
  }

  // effort: speed over the next second against the field's, and the trend (speeding up / fading)
  const W1 = Math.round(1000 / DT);
  const raw = new Float32Array(steps * n);
  for (let k = 0; k < steps; k++) {
    const ms = k * DT;
    if (ms < plan.runStart + 200) continue;
    let mean = 0;
    let live = 0;
    const vf: number[] = [];
    const vp: number[] = [];
    for (let i = 0; i < n; i++) {
      vf.push((sAt(k + W1, i) - sAt(k, i)) / 1);
      vp.push((sAt(k, i) - sAt(k - W1, i)) / 1);
      if (ms < plan.cross[i]) {
        mean += vf[i];
        live++;
      }
    }
    mean = live ? mean / live : 0;
    for (let i = 0; i < n; i++) {
      if (ms >= plan.cross[i]) continue;
      const rel = (vf[i] - mean) / Math.max(0.4, mean * 0.08);
      const trend = (vf[i] - vp[i]) / Math.max(0.3, mean * 0.06);
      // the final furlong: everyone still in it is driving
      const drive = smooth(runIn, S_END, sAt(k, i)) * 0.35;
      raw[k * n + i] = Math.max(-1, Math.min(1, rel * 0.55 + trend * 0.45 + drive));
    }
  }
  // smoothed over ~0.6 s, and eased out after the line
  const R = 6;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < steps; k++) {
      let acc = 0;
      let c = 0;
      for (let q = -R; q <= R; q++) {
        const kk = k + q;
        if (kk < 0 || kk >= steps) continue;
        acc += raw[kk * n + i];
        c++;
      }
      const after = (k * DT - plan.cross[i]) / 1000;
      E[k * n + i] = (acc / c) * (after > 0 ? 1 - clamp01(after / 0.8) : 1);
    }

  const lat = { n, steps, d: D, vd: VD, push: P, effort: E };
  cache.set(s, lat);
  return lat;
}

export type LatFrame = { d: number[]; vd: number[]; push: number[]; effort: number[] };
export const makeLatFrame = (): LatFrame => ({
  d: new Array(MAX_FIELD).fill(0),
  vd: new Array(MAX_FIELD).fill(0),
  push: new Array(MAX_FIELD).fill(0),
  effort: new Array(MAX_FIELD).fill(0),
});

/** every lane's lateral line, lateral speed, shove (0..1) and effort at `ms` (writes into `o`) */
export function lateralAt(s: RaceScript, ms: number, o: LatFrame): LatFrame {
  const L = lateralOf(s);
  const x = Math.max(0, ms) / DT;
  const k0 = Math.min(L.steps - 1, Math.floor(x));
  const k1 = Math.min(L.steps - 1, k0 + 1);
  const u = Math.min(1, x - k0);
  for (let i = 0; i < L.n; i++) {
    const a = k0 * L.n + i;
    const b = k1 * L.n + i;
    o.d[i] = L.d[a] + (L.d[b] - L.d[a]) * u;
    o.vd[i] = L.vd[a] + (L.vd[b] - L.vd[a]) * u;
    o.push[i] = Math.max(L.push[a], L.push[b]);
    o.effort[i] = L.effort[a] + (L.effort[b] - L.effort[a]) * u;
  }
  return o;
}
