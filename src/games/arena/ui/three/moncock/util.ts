/**
 * Small helpers for the Moncock pit: a dispose bag, a seeded PRNG (no Math.random, so every
 * burst replays the same way), and the easing curves the poses are made of.
 */
import type { BufferGeometry } from "three";
import { Matrix4, Quaternion, Euler, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Disposable = { dispose(): void };

/** everything a factory allocates goes in here, so the scene frees it on unmount */
export class Bag {
  private items: Disposable[] = [];
  add<T extends Disposable>(x: T): T {
    this.items.push(x);
    return x;
  }
  dispose() {
    for (const i of this.items) i.dispose();
  }
}

/** mulberry32: a tiny deterministic stream in [0, 1) */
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

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** progress of u through [a, b], clamped */
export const seg = (u: number, a: number, b: number) => clamp01((u - a) / (b - a));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
export const easeIn = (t: number) => t * t * t;
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutBack = (t: number, s = 1.70158) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;
export function easeOutBounce(t: number) {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}
/** a punch that peaks (1) at tau ms and decays: (t/τ)·e^(1 − t/τ) */
export const pulse = (t: number, tau: number) => (t <= 0 ? 0 : (t / tau) * Math.exp(1 - t / tau));
/** a damped spring that starts at 1 */
export const spring = (t: number, decay: number, freq: number) => Math.exp(-t / decay) * Math.cos(t / freq);

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();

/** bake a transform into a geometry (position, euler rotation, scale) */
export function place(g: BufferGeometry, p: [number, number, number], r: [number, number, number] = [0, 0, 0], s: [number, number, number] = [1, 1, 1]) {
  _q.setFromEuler(_e.set(r[0], r[1], r[2]));
  g.applyMatrix4(_m.compose(_p.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2])));
  return g;
}

/** merge parts (all indexed or all not) and free the parts */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!g) throw new Error("moncock: merge failed");
  return g;
}
