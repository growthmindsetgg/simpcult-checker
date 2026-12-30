/**
 * The people, as vinyl figures: one body plan, and an outfit that dresses it. Built standing at the
 * origin, looking along z, with every joint straight; the bones (people.ts) do the rest.
 *
 * The team wear a mask: a thick, domed, gold-edged shield with the owner's own profile picture on
 * it, strapped round a head that is finished from behind too. The office crew and the dealers show
 * the drawn faces of the atlas.
 */
import type { Form, Hold, Look, Paint, Ring } from "./form";
import { clamp, curve, ease, shade } from "./form";
import { type V3, lin } from "./kit";

export const BONES = 18;
/** hips, chest and head; then arm and leg, left before right */
export const [HIPS, CHEST, HEAD, ARM, LEG, PROP] = [0, 1, 2, 3, 9, 17];
/** shoulder, forearm, hand of side k (0 left, 1 right) */
export const armBone = (k: number, j: number) => ARM + k * 3 + j;
/** thigh, shin, foot, toes */
export const legBone = (k: number, j: number) => LEG + k * 4 + j;

/** the body plan, in metres: heights over the hips, except the ankle and the ball of the foot */
export const BODY = {
  hip: 0.665,
  spine: 0.12,
  neck: 0.47,
  head: 0.696,
  shoulder: [0.161, 0.396] as const,
  upper: 0.235,
  /** elbow to wrist, and on to the middle of the palm */
  fore: 0.185,
  palm: 0.05,
  leg: [0.084, -0.015] as const,
  bone: 0.29,
  ankle: 0.078,
  ball: 0.082,
  sole: 0.02,
} as const;

/** where each bone starts, in the standing figure */
export const REST: readonly V3[] = (() => {
  const h = BODY.hip;
  const out: V3[] = [[0, h, 0], [0, h + BODY.spine, 0], [0, h + BODY.neck, 0]];
  for (const s of [1, -1]) {
    const [x, y] = [s * BODY.shoulder[0], h + BODY.shoulder[1]];
    out.push([x, y, 0], [x, y - BODY.upper, 0], [x, y - BODY.upper - BODY.fore, 0]);
  }
  for (const s of [1, -1]) {
    const [x, y] = [s * BODY.leg[0], h + BODY.leg[1]];
    out.push([x, y, 0], [x, y - BODY.bone, 0], [x, y - BODY.bone * 2, 0], [x, BODY.sole, BODY.ball]);
  }
  out.push([0, 0, 0]);
  return out;
})();

export type Outfit = {
  skin: string;
  top: "hoodie" | "blazer" | "coat" | "tee" | "vest";
  /** the garment, its ribbing or lapels, what shows under it, and the one bright thing on it */
  cloth: string;
  trim: string;
  under: string;
  pop: string;
  legs: string;
  shoe: string;
  sole: string;
  toe: string;
  gloves?: string;
  head: "bucket" | "swept" | "beanie" | "cap" | "crop" | "bun" | "bob";
  hair: string;
  hat?: string;
  band?: string;
  phones?: string;
  /** a cell of the faces' atlas: worn as a mask, or as the face itself */
  mask?: { at: readonly [number, number]; strap: string };
  face?: readonly [number, number];
  /** a head of his own, modelled from his picture; the cell holds the word on his hat's badge */
  own?: readonly [number, number];
  cell: readonly [number, number];
  mug?: boolean;
};

const GOLD = "#f2c25c";
const H = BODY.hip;

/* ── the trunk ────────────────────────────────────────────────────────────────────────── */

const TRUNK = curve([
  [-0.1, 0.152, 0.114],
  [-0.04, 0.155, 0.121],
  [0.04, 0.153, 0.12],
  [0.12, 0.15, 0.116],
  [0.2, 0.156, 0.117],
  [0.28, 0.166, 0.118],
  [0.345, 0.168, 0.112],
  [0.392, 0.155, 0.101],
  [0.428, 0.114, 0.085],
  [0.455, 0.081, 0.071],
  [0.478, 0.061, 0.061],
]);
const SQUARE = 2.35;
/** a point of the trunk's surface: the angle from the front (toward its left), the height, how far off it */
function skinAt(a: number, y: number, off: number): V3 {
  const [rx, rz] = TRUNK(y);
  const k = (Math.abs(Math.sin(a)) ** SQUARE + Math.abs(Math.cos(a)) ** SQUARE) ** (-1 / SQUARE);
  return [Math.sin(a) * k * (rx + off), H + y, Math.cos(a) * k * (rz + off)];
}
const trunkHold: Hold = (x, y, z) => {
  if (y > H + 0.05) return [HIPS, CHEST, ease(H + 0.05, H + 0.21, y)];
  // the hem gives way to a thigh coming up under it
  return [HIPS, legBone(x < 0 ? 1 : 0, 0), 0.72 * ease(H + 0.03, H - 0.075, y) * ease(0.006, 0.075, Math.abs(x)) * ease(-0.09, 0.04, z)];
};
const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

/** a piece of cloth laid on the trunk: from angle a(t) to b(t), at heights y0 to y1, with its edges turned in */
function patch(f: Form, y0: number, y1: number, a: (t: number) => number, b: (t: number) => number, off: number, nu: number, nv: number, look: Omit<Look, "bone">) {
  const us = steps(f.n(nu, 1));
  const vs = steps(f.n(nv, 2));
  const row = (t: number, o: number): V3[] => {
    const y = y0 + (y1 - y0) * t;
    const [l, r] = [a(t), b(t)];
    const line = us.map((u) => skinAt(l + (r - l) * u, y, o));
    return [skinAt(l, y, 0), ...line, skinAt(r, y, 0)];
  };
  f.sheet([row(0, 0), ...vs.map((t) => row(t, off)), row(1, 0)], { ...look, bone: trunkHold });
}

function trunk(f: Form, o: Outfit) {
  const loose = o.top === "hoodie" ? 0.007 : o.top === "coat" ? 0.012 : o.top === "blazer" ? 0.004 : 0;
  const foot = o.top === "blazer" ? -0.085 : o.top === "coat" ? -0.105 : -0.05;
  const rough = o.top === "blazer" ? 0.5 : o.top === "vest" ? 0.45 : 0.82;
  const cloth: Paint = (x, y, z) => {
    // the shade under the arms and at the hem
    const dark = 1 - 0.3 * ease(0.12, 0.17, Math.abs(x)) * ease(0.18, 0.32, y - H) * ease(0.44, 0.36, y - H) - 0.16 * ease(foot + 0.09, foot, y - H);
    return shade(o.cloth, dark * (0.94 + 0.06 * ease(-0.05, 0.1, z)));
  };
  const ys = steps(f.n(17, 7)).map((t) => foot + (0.478 - foot) * t);
  const flare = (y: number) => (o.top === "coat" ? 0.016 : o.top === "blazer" ? 0.007 : 0) * ease(0.1, foot, y);
  const ring = (y: number, off: number): Ring => {
    const [rx, rz] = TRUNK(y);
    // a loose top hangs a little over its hem
    const hang = o.top === "hoodie" ? 0.006 * Math.exp(-(((y - 0.01) / 0.03) ** 2)) : 0;
    const e = off + flare(y) + hang + loose * ease(0.47, 0.4, y);
    return { y: H + y, rx: rx + e, rz: rz + e, n: SQUARE };
  };
  f.loft([{ ...ring(foot, -0.02), y: H + foot + 0.012 }, ring(foot, -0.004), ...ys.map((y) => ring(y, 0))], 30, { color: cloth, bone: trunkHold, rough, soft: 0.5 });

  if (o.top === "hoodie") {
    // ribbed hem, pocket, strings, and the hood asleep on the back
    f.loft([ring(-0.082, -0.012), ring(-0.078, 0.004), ring(-0.062, 0.008), ring(-0.044, 0.007), ring(-0.036, -0.006)], 30, { color: o.trim, bone: trunkHold, rough: 0.85, soft: 0.4 });
    patch(f, 0.012, 0.155, (t) => -0.86 + 0.42 * ease(0.25, 1, t), (t) => 0.86 - 0.42 * ease(0.25, 1, t), 0.017, 10, 7, { color: shade(o.cloth, 1.1), rough: 0.8, soft: 0.5 });
    for (const s of [1, -1]) {
      patch(f, 0.045, 0.142, (t) => s * (0.8 - 0.4 * ease(0, 1, t)) - 0.018, (t) => s * (0.8 - 0.4 * ease(0, 1, t)) + 0.018, 0.0205, 1, 6, { color: o.trim, rough: 0.8 });
      const line = [0.425, 0.39, 0.345, 0.3, s > 0 ? 0.262 : 0.276].map((y, i): V3 => skinAt(s * (0.3 - 0.012 * i), y, 0.019 - 0.002 * i));
      f.tube(line, 0.0052, 6, { color: o.pop, bone: CHEST, rough: 0.6 });
      const end = line[line.length - 1];
      f.ball(0.0085, 0.013, 0.0085, 8, { color: GOLD, bone: CHEST, rough: 0.28, metal: 1, at: [end[0], end[1] - 0.008, end[2]] });
    }
    const hood: Hold = (_x, y) => [CHEST, HEAD, 0.2 * ease(H + 0.42, H + 0.5, y)];
    const round = steps(f.n(24, 12)).slice(0, -1).map((t): V3 => {
      const a = t * Math.PI * 2;
      const back = 0.5 - 0.5 * Math.cos(a);
      return [Math.sin(a) * (0.094 + 0.02 * back), H + 0.418 + 0.052 * ease(0, 0.55, back) - 0.012 * back * back, Math.cos(a) * 0.094 - 0.026 * back];
    });
    f.tube(round, 0.031, 9, { color: (_x, y, _z, _nx, ny) => shade(o.cloth, 0.86 + 0.22 * clamp(ny) + 0.05 * ease(H + 0.4, H + 0.48, y)), bone: hood, rough: 0.82, soft: 0.55 }, { loop: true });
    f.ball(0.108, 0.1, 0.062, 18, { color: (_x, y) => shade(o.cloth, 0.9 + 1.2 * (y + 0.03)), bone: hood, at: [0, H + 0.378, -0.118], rot: [0.16, 0, 0], rough: 0.82, soft: 0.55 }, (p) => {
      // it comes to a soft point low on the back
      const t = clamp(-p[1] / 0.1);
      p[0] *= 1 - 0.34 * t * t;
      p[2] *= 1 - 0.2 * t;
    });
    patch(f, 0.4, 0.47, () => -0.42, () => 0.42, 0.002, 5, 3, { color: o.under, rough: 0.8 });
  } else if (o.top === "blazer") {
    const open = (t: number) => 0.05 + 0.5 * t ** 1.25;
    patch(f, 0.13, 0.468, (t) => -open(t) - 0.05, (t) => open(t) + 0.05, 0.0105, 8, 12, { color: o.under, rough: 0.7, soft: 0.3 });
    for (const s of [1, -1]) {
      // the shirt's collar, then the lapel with its notch
      const inner = (t: number) => s * (0.02 + 0.2 * t);
      patch(f, 0.408, 0.474, inner, (t) => s * (0.42 + 0.3 * t), 0.0165, 3, 3, { color: shade(o.under, 1.04), rough: 0.65, flip: s < 0 });
      const wide = (t: number) => open(t) + 0.06 + 0.42 * ease(0, 0.62, t) * (t > 0.66 ? 0.74 : 1);
      patch(f, 0.118, 0.452, (t) => s * open(t), (t) => s * wide(t), 0.0185, 4, 16, { color: o.trim, rough: 0.34, soft: 0.2, flip: s < 0 });
      patch(f, 0.035, 0.062, () => s * 0.62 - 0.24, () => s * 0.62 + 0.24, 0.0105, 4, 2, { color: o.trim, rough: 0.4 });
    }
    // the opening below the button
    patch(f, -0.08, 0.112, (t) => -0.13 + 0.12 * t, (t) => 0.13 - 0.12 * t, 0.0085, 2, 5, { color: shade(o.cloth, 0.42), rough: 0.9 });
    const [bx, by, bz] = skinAt(0.03, 0.118, 0.019);
    f.ball(0.013, 0.013, 0.007, 10, { color: GOLD, bone: trunkHold, at: [bx, by, bz], rough: 0.25, metal: 1 });
    patch(f, 0.292, 0.318, () => 0.62, () => 0.98, 0.0135, 4, 2, { color: o.pop, rough: 0.5 });
    const [px, py, pz] = skinAt(0.8, 0.322, 0.008);
    f.ball(0.02, 0.018, 0.008, 9, { color: o.pop, bone: CHEST, at: [px, py, pz], rot: [0, 0.8, 0.5], rough: 0.5 });
    const collar = steps(f.n(16, 8)).map((t): V3 => {
      const a = 0.75 + t * (Math.PI * 2 - 1.5);
      return [Math.sin(a) * 0.089, H + 0.448 + 0.016 * (0.5 - 0.5 * Math.cos(a)), Math.cos(a) * 0.08 - 0.004];
    });
    f.tube(collar, (t) => 0.008 + 0.014 * Math.sin(Math.PI * t) ** 0.6, 8, { color: o.trim, bone: CHEST, rough: 0.34, soft: 0.2 }, { flat: 1.35 });
  } else if (o.top === "coat") {
    // a storm flap with gold toggles, pockets, and a scarf
    patch(f, -0.1, 0.42, () => -0.21, () => 0.13, 0.021, 4, 12, { color: shade(o.cloth, 1.14), rough: 0.78, soft: 0.5 });
    for (const y of [0.02, 0.115, 0.21, 0.3]) {
      const [x, h, z] = skinAt(-0.06, y, 0.024);
      f.tube([[x - 0.036, h, z - 0.004], [x, h + 0.001, z + 0.004], [x + 0.036, h, z - 0.002]], 0.0085, 8, { color: GOLD, bone: trunkHold, rough: 0.28, metal: 1 });
    }
    for (const s of [1, -1]) patch(f, -0.02, 0.085, (t) => s * 0.85 - 0.27 + 0.02 * t, (t) => s * 0.85 + 0.27 - 0.02 * t, 0.024, 4, 4, { color: shade(o.cloth, 1.1), rough: 0.78, soft: 0.5 });
    for (const s of [1, -1]) patch(f, 0.07, 0.098, () => s * 0.85 - 0.29, () => s * 0.85 + 0.29, 0.029, 4, 2, { color: o.trim, rough: 0.8, soft: 0.5 });
    f.loft([ring(foot - 0.006, -0.01), ring(foot - 0.004, 0.008), ring(foot + 0.012, 0.011), ring(foot + 0.028, 0.008), ring(foot + 0.032, -0.006)], 30, { color: o.trim, bone: trunkHold, rough: 0.9, soft: 0.6 });
    const wrap = (y: number, r: number, thick: number, lean: number, seg: number) =>
      f.tube(
        steps(f.n(24, 12)).slice(0, -1).map((t): V3 => {
          const a = t * Math.PI * 2;
          return [Math.sin(a) * r, H + y - lean * Math.cos(a) + 0.004 * Math.sin(a * 5), Math.cos(a) * r * 0.94];
        }),
        (t) => thick * (1 + 0.035 * Math.sin(t * 37.7)),
        seg,
        { color: wool(o.pop), bone: (_x, y2) => [CHEST, HEAD, 0.5 * ease(H + 0.42, H + 0.53, y2)], rough: 0.9, soft: 0.7 },
        { loop: true },
      );
    wrap(0.43, 0.088, 0.037, 0.02, 10);
    wrap(0.482, 0.08, 0.034, 0.006, 10);
    // its end hangs down the front, with three cream stripes
    const drop = [0.43, 0.4, 0.36, 0.32, 0.284, 0.28, 0.266, 0.262, 0.25, 0.246, 0.232, 0.228, 0.216, 0.212, 0.198, 0.194, 0.172];
    const stripe = wool(o.pop);
    f.tube(drop.map((y, i): V3 => skinAt(0.42 + 0.004 * i, y, 0.036 - 0.0006 * i)), (t) => 0.03 + 0.007 * t, 10, { color: (x, y, z, nx, ny) => (((y - H > 0.264 && y - H < 0.282) || (y - H > 0.23 && y - H < 0.248) || (y - H > 0.196 && y - H < 0.214)) ? lin(o.under) : stripe(x, y, z, nx, ny)), bone: CHEST, rough: 0.9, soft: 0.7 }, { flat: 0.4, first: [0, 0, 1] });
  } else if (o.top === "tee") {
    f.loft([ring(foot - 0.004, -0.012), ring(foot - 0.002, 0.003), ring(foot + 0.014, 0.004), ring(foot + 0.018, -0.004)], 30, { color: o.trim, bone: trunkHold, rough: 0.85 });
    const neck = steps(f.n(20, 10)).slice(0, -1).map((t): V3 => {
      const a = t * Math.PI * 2;
      return [Math.sin(a) * 0.079, H + 0.456 - 0.014 * Math.cos(a), Math.cos(a) * 0.07];
    });
    f.tube(neck, 0.0095, 6, { color: o.trim, bone: CHEST, rough: 0.85 }, { loop: true });
    // a heart on the chest: this is the Simp Cult's office
    const heart = (t: number): V3 => {
      const a = t * Math.PI * 2;
      const [hx, hy] = [Math.sin(a) ** 3 * 0.95, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16];
      return skinAt(hx * 0.34, 0.262 + hy * 0.042, 0.0035);
    };
    const edge = steps(f.n(22, 12)).slice(0, -1).map(heart);
    f.sheet([edge], { color: o.pop, bone: CHEST, rough: 0.5, flip: true }, { loop: true, hi: skinAt(0, 0.266, 0.006) });
  } else {
    // the dealer's waistcoat: shirt, bow tie, two gold buttons, a chain
    const open = (t: number) => 0.03 + 0.62 * t;
    patch(f, 0.15, 0.47, (t) => -open(t), open, 0.0095, 8, 11, { color: o.under, rough: 0.7, soft: 0.3 });
    for (const y of [0.05, 0.12]) {
      const [x, h, z] = skinAt(0, y, 0.004);
      f.ball(0.011, 0.011, 0.007, 9, { color: GOLD, bone: trunkHold, at: [x, h, z], rough: 0.25, metal: 1 });
    }
    for (const s of [1, -1]) f.ball(0.034, 0.024, 0.014, 11, { color: o.pop, bone: CHEST, at: [s * 0.03, H + 0.44, 0.099], rot: [-0.35, 0, s * 0.12], rough: 0.4, soft: 0.3 }, (p) => {
      p[1] *= 0.45 + 0.75 * clamp(0.5 + (s * p[0]) / 0.068);
    });
    f.ball(0.012, 0.013, 0.013, 9, { color: shade(o.pop, 0.8), bone: CHEST, at: [0, H + 0.44, 0.105], rough: 0.4 });
    const chain = steps(f.n(10, 5)).map((t): V3 => {
      const p = skinAt(-0.05 - 0.75 * t, 0.118 - 0.034 * Math.sin(Math.PI * t), 0.006);
      return p;
    });
    f.tube(chain, 0.0042, 5, { color: GOLD, bone: trunkHold, rough: 0.25, metal: 1 });
  }
}
/** wool: deeper in its folds */
const wool = (c: string) => (_x: number, _y: number, _z: number, _nx: number, ny: number) => shade(c, 0.86 + 0.2 * ny);

/* ── arms and hands ───────────────────────────────────────────────────────────────────── */

function arm(f: Form, o: Outfit, k: number) {
  const s = k ? -1 : 1;
  const at: V3 = [s * BODY.shoulder[0], H + BODY.shoulder[1], 0];
  const hold: Hold = (_x, y) => {
    const d = at[1] - y;
    if (d < 0.13) return [CHEST, armBone(k, 0), ease(-0.06, 0.035, d)];
    if (d < 0.36) return [armBone(k, 0), armBone(k, 1), ease(0.185, 0.285, d)];
    return [armBone(k, 1), armBone(k, 2), ease(0.405, 0.435, d)];
  };
  const short = o.top === "tee";
  const puff = o.top === "hoodie" ? 0.004 : o.top === "coat" ? 0.01 : 0;
  const slim = o.top === "vest" ? 0.004 : 0;
  const sleeve = curve([[-0.05, 0.012], [-0.044, 0.032], [-0.026, 0.05], [0.008, 0.0605], [0.06, 0.0625], [0.14, 0.057], [0.235, 0.0535], [0.3, 0.052], [0.345, 0.0535], [0.37, 0.054], [0.392, 0.047]]);
  const cloth = o.top === "vest" ? o.under : o.cloth;
  const rough = o.top === "blazer" ? 0.5 : 0.8;
  if (short) {
    const tee = curve([[-0.05, 0.012], [-0.044, 0.032], [-0.026, 0.05], [0.008, 0.062], [0.06, 0.066], [0.115, 0.067], [0.14, 0.068]]);
    const ds = [-0.05, -0.046, -0.038, -0.025, -0.008, 0.015, 0.05, 0.085, 0.12, 0.138];
    f.loft([...ds.map((d): Ring => ({ y: -d, rx: tee(d)[0], rz: tee(d)[0] })), { y: -0.139, rx: 0.06, rz: 0.06 }, { y: -0.12, rx: 0.05, rz: 0.05 }], 16, { color: o.cloth, bone: hold, at, rough: 0.82, soft: 0.45 }, { down: true, hi: true });
    const bare = curve([[0.08, 0.04], [0.16, 0.043], [0.235, 0.039], [0.3, 0.04], [0.37, 0.034], [0.43, 0.029]]);
    f.loft([0.08, 0.13, 0.175, 0.205, 0.235, 0.265, 0.3, 0.35, 0.4, 0.43].map((d): Ring => ({ y: -d, rx: bare(d)[0], rz: bare(d)[0] })), 13, { color: o.skin, bone: hold, at, rough: 0.5, soft: 0.25 }, { down: true });
  } else {
    const ds = [-0.05, -0.046, -0.038, -0.025, -0.008, 0.015, 0.05, 0.09, 0.13, 0.165, 0.19, 0.212, 0.235, 0.258, 0.28, 0.31, 0.34, 0.362, 0.38, 0.392];
    // cloth gathers inside the elbow and above the cuff
    const fold = (d: number) => 0.0026 * Math.sin(d * 150) * ease(0.29, 0.37, d) + 0.0022 * Math.sin(d * 120) * Math.exp(-(((d - 0.235) / 0.05) ** 2));
    f.loft(ds.map((d): Ring => {
      const r = sleeve(d)[0] + (puff - slim) * ease(-0.05, 0, d) + fold(d) * (o.top === "blazer" ? 0.5 : 1.3);
      return { y: -d, rx: r, rz: r * 1.03 };
    }), 18, { color: (_x, y, _z, nx) => shade(cloth, 1 - 0.16 * clamp(-nx * s) * ease(0.02, -0.12, y)), bone: hold, at, rough, soft: 0.5 }, { down: true, hi: true });
    const c = 0.045 + puff * 0.5;
    const rib = o.top === "blazer" || o.top === "vest" ? o.under : o.trim;
    f.loft([{ y: -0.374, rx: c, rz: c }, { y: -0.38, rx: c + 0.006, rz: c + 0.006 }, { y: -0.402, rx: c + 0.003, rz: c + 0.003 }, { y: -0.42, rx: c, rz: c }, { y: -0.424, rx: c - 0.007, rz: c - 0.007 }, { y: -0.412, rx: 0.02, rz: 0.02 }], 18, { color: rib, bone: hold, at, rough: 0.82, soft: 0.4 }, { down: true });
    if (o.top === "blazer") for (const z of [-0.012, 0.012]) f.ball(0.006, 0.006, 0.006, 6, { color: GOLD, bone: hold, at: [at[0] + s * 0.05, at[1] - 0.355, z - 0.018], rough: 0.25, metal: 1 });
    f.loft([{ y: -0.4, rx: 0.027, rz: 0.029 }, { y: -0.435, rx: 0.027, rz: 0.031 }], 10, { color: o.gloves ?? o.skin, bone: armBone(k, 2), at, rough: 0.5 }, { down: true });
  }
  hand(f, o, k);
}
function hand(f: Form, o: Outfit, k: number) {
  const s = k ? -1 : 1;
  const wool = !!o.gloves;
  // drawn for the left, palm toward the body, and turned over for the right
  const look: Look = { color: o.gloves ?? o.skin, bone: armBone(k, 2), at: REST[armBone(k, 2)], scale: [s, 1, 1], rough: wool ? 0.9 : 0.46, soft: wool ? 0.6 : 0.22 };
  const g = wool ? 0.002 : 0;
  f.loft([[0.004, 0.024, 0.026], [-0.014, 0.0265, 0.034], [-0.036, 0.0275, 0.0435], [-0.06, 0.026, 0.0455], [-0.078, 0.022, 0.042], [-0.087, 0.012, 0.03]].map(([y, rx, rz]): Ring => ({ y, rx: rx + g, rz: rz + g, n: 2.5 })), 13, look, { down: true, lo: true });
  for (const [z, l] of [[0.0295, 0.9], [0, 1], [-0.0295, 0.88]] as const) {
    f.tube([[0.001, -0.066, z * 0.94], [-0.001, -0.09, z], [-0.008, -0.09 - 0.024 * l, z], [-0.02, -0.09 - 0.041 * l, z * 0.97]], (t) => (0.0158 - 0.002 * t) * (t > 0.95 ? 0.8 : 1) + g, 8, look);
  }
  f.tube([[-0.002, -0.014, 0.022], [-0.004, -0.034, 0.045], [-0.008, -0.056, 0.058], [-0.012, -0.073, 0.061]], (t) => (0.0175 - 0.002 * t) * (t > 0.95 ? 0.8 : 1) + g, 8, look);
}

/* ── legs and shoes ───────────────────────────────────────────────────────────────────── */

function leg(f: Form, o: Outfit, k: number) {
  const s = k ? -1 : 1;
  const at: V3 = [s * BODY.leg[0], H + BODY.leg[1], 0];
  const [TH, SH, FT, TO] = [0, 1, 2, 3].map((j) => legBone(k, j));
  const hold: Hold = (_x, y) => {
    const d = at[1] - y;
    if (d < 0.17) return [HIPS, TH, ease(-0.06, 0.07, d)];
    if (d < 0.45) return [TH, SH, ease(0.23, 0.35, d)];
    return [SH, FT, 0.35 * ease(0.5, 0.56, d)];
  };
  const r = curve([[-0.07, 0.056], [-0.02, 0.066], [0.05, 0.075], [0.13, 0.0765], [0.22, 0.071], [0.29, 0.067], [0.36, 0.064], [0.44, 0.063], [0.49, 0.066], [0.52, 0.071], [0.538, 0.069]]);
  const fold = (d: number) => 0.003 * Math.sin(d * 130) * ease(0.44, 0.52, d) + 0.002 * Math.sin(d * 115) * Math.exp(-(((d - 0.29) / 0.05) ** 2));
  const ds = [-0.07, -0.035, 0, 0.045, 0.095, 0.15, 0.2, 0.235, 0.262, 0.29, 0.318, 0.348, 0.39, 0.435, 0.47, 0.495, 0.515, 0.53, 0.54];
  f.loft([...ds.map((d): Ring => ({ y: -d, rx: r(d)[0] + fold(d), rz: (r(d)[0] + fold(d)) * 1.04, z: 0.004 * ease(0.1, 0.29, d) - 0.008 * ease(0.3, 0.5, d) })), { y: -0.542, rx: 0.06, rz: 0.062, z: -0.008 }, { y: -0.52, rx: 0.045, rz: 0.045, z: -0.008 }], 18, { color: (_x, y, _z, nx) => shade(o.legs, 1 - 0.26 * clamp(-nx * s) * ease(-0.36, -0.02, y)), bone: hold, at, rough: 0.78, soft: 0.45 }, { down: true });

  const shoe: V3 = [at[0], 0, 0];
  const foot: Hold = (_x, _y, z) => [FT, TO, ease(0.062, 0.104, z)];
  const row = (y: number, front: number, back: number, wide: number): V3[] => {
    const n = f.n(24, 10);
    return Array.from({ length: n }, (_, i): V3 => {
      const a = (i / n) * Math.PI * 2;
      const q = (Math.abs(Math.sin(a)) ** 2.5 + Math.abs(Math.cos(a)) ** 2.5) ** (-1 / 2.5);
      const c = Math.cos(a) * q;
      // broad at the toes, narrow at the waist, a shade straighter on the inside
      return [Math.sin(a) * q * wide * (1 + 0.1 * c - 0.05 * (1 - c * c)) - s * 0.005 * c, y, (front + back) / 2 + (c * (front - back)) / 2];
    });
  };
  f.sheet([row(0.001, 0.14, -0.066, 0.046), row(0.0045, 0.149, -0.073, 0.053), row(0.02, 0.153, -0.076, 0.056), row(0.031, 0.151, -0.075, 0.055), row(0.035, 0.142, -0.068, 0.048)], { color: o.sole, bone: foot, at: shoe, rough: 0.55, soft: 0.1 }, { loop: true, lo: [0, 0.001, 0.04] });
  f.sheet([row(0.0135, 0.1525, -0.0755, 0.0555), row(0.015, 0.1545, -0.0775, 0.0575), row(0.0205, 0.1545, -0.0775, 0.0575), row(0.022, 0.1525, -0.0755, 0.0555)], { color: o.pop, bone: foot, at: shoe, rough: 0.45 }, { loop: true });
  f.sheet(
    [row(0.03, 0.147, -0.07, 0.0505), row(0.046, 0.144, -0.0705, 0.052), row(0.062, 0.13, -0.0695, 0.0505), row(0.078, 0.1, -0.0675, 0.048), row(0.094, 0.066, -0.064, 0.0455), row(0.112, 0.049, -0.061, 0.044), row(0.126, 0.046, -0.06, 0.0435), row(0.13, 0.041, -0.056, 0.039), row(0.118, 0.034, -0.05, 0.033)],
    { color: o.shoe, bone: foot, at: shoe, rough: 0.5, soft: 0.25 },
    { loop: true },
  );
  f.ball(0.051, 0.034, 0.048, 14, { color: o.toe, bone: foot, at: [shoe[0] - s * 0.004, 0.034, 0.104], rough: 0.4 }, (p) => {
    if (p[1] < 0) p[1] *= 0.2;
  });
  for (const t of [0.12, 0.42, 0.72]) {
    const [y, z] = [0.119 - 0.054 * t, 0.055 + 0.052 * t];
    f.tube([[-0.027, y - 0.011, z - 0.004], [0, y, z + 0.0015], [0.027, y - 0.011, z - 0.004]], 0.0052, 5, { color: o.sole, bone: foot, at: shoe, rough: 0.6 });
  }
  f.ball(0.013, 0.022, 0.008, 8, { color: o.pop, bone: FT, at: [shoe[0], 0.102, -0.065], rough: 0.5 });
}

/* ── the head ─────────────────────────────────────────────────────────────────────────── */

const FACE: V3 = [0, H + BODY.head, 0];
const SKULL = [0.17, 0.19, 0.178] as const;

/** hair or a hat's crown: a shell over the skull from the edge (how far down from the top, by angle) to the top */
function shell(f: Form, seg: number, rows: number, edge: (a: number) => number, swell: (a: number, t: number) => number, look: Omit<Look, "bone">) {
  const n = f.n(seg, 10);
  const m = f.n(rows, 4);
  const at = (a: number, t: number, k: number): V3 => {
    const r = k * swell(a, t);
    return [Math.sin(a) * Math.sin(t) * SKULL[0] * r, Math.cos(t) * SKULL[1] * r, Math.cos(a) * Math.sin(t) * SKULL[2] * r];
  };
  const ring = (fn: (a: number) => V3) => Array.from({ length: n }, (_, i) => fn((i / n) * Math.PI * 2));
  const list = [ring((a) => at(a, edge(a), 0.93)), ring((a) => at(a, edge(a) + 0.03, 0.985))];
  for (let j = 0; j < m; j++) list.push(ring((a) => at(a, edge(a) * (1 - j / m), 1)));
  f.sheet(list, { at: FACE, ...look, bone: HEAD }, { loop: true, hi: at(0, 0, 1) });
}

const inCell = (at: readonly [number, number], cell: readonly [number, number], u: number, v: number) => [at[0] + clamp(u, 0.012, 0.988) * cell[0], at[1] + clamp(v, 0.012, 0.988) * cell[1]] as const;

function head(f: Form, o: Outfit) {
  const own = lin(o.skin);
  const flat: Look = { color: o.skin, bone: HEAD, rough: 0.46, soft: 0.22 };
  f.loft([0.42, 0.45, 0.485, 0.52, 0.56, 0.59].map((y, i): Ring => ({ y: H + y, rx: [0.07, 0.064, 0.061, 0.06, 0.062, 0.072][i], rz: [0.066, 0.061, 0.059, 0.059, 0.062, 0.072][i] })), 14, { ...flat, color: (_x, y) => shade(own, 0.55 + 0.4 * ease(H + 0.56, H + 0.46, y)), bone: (_x, y) => [CHEST, HEAD, ease(H + 0.45, H + 0.54, y)] });
  if (o.own) return ownHead(f, o, o.own, flat);
  const face = o.face;
  f.ball(
    SKULL[0], SKULL[1], SKULL[2], 26,
    {
      ...flat,
      at: FACE,
      lit: false,
      // the drawn face is laid on from the front; behind the ears it is plain skin
      uv: face && ((x, y, z) => [...inCell(face, o.cell, 0.5 + (z > 0 ? x : Math.sign(x) * SKULL[0]) / (SKULL[0] * 2.32), 0.5 + (y + 0.004) / (SKULL[1] * 2.2)), z > 0.012 ? 1 : 0] as const),
    },
    (p) => {
      const t = clamp(-p[1] / SKULL[1]);
      p[0] *= 1 - 0.15 * t * t;
      p[2] *= 1 - 0.06 * t * t;
    },
  );
  for (const s of [1, -1]) {
    f.ball(0.021, 0.037, 0.028, 12, { ...flat, at: [s * 0.171, FACE[1] - 0.008, -0.006], rot: [0, s * 0.35, s * -0.1] });
    f.ball(0.008, 0.02, 0.014, 8, { ...flat, color: shade(own, 0.6), at: [s * 0.187, FACE[1] - 0.008, 0.0], rot: [0, s * 0.35, s * -0.1] });
  }
  if (face) f.ball(0.022, 0.018, 0.018, 10, { ...flat, at: [0, FACE[1] - 0.014, SKULL[2] + 0.002] });
  if (o.mask) mask(f, o, o.mask);
  topOff(f, o);
}

/**
 * The founder's own head, as his picture draws it: a purple reptile's, with heavy half-shut eyes and
 * long lashes, a wide tan beak of a mouth, and a purple bucket hat with its GROWTH badge.
 */
function ownHead(f: Form, o: Outfit, own: readonly [number, number], flat: Look) {
  const skin = lin(o.skin);
  const hide: Paint = (_x, y, z) => shade(skin, 0.9 + 0.5 * clamp(z) + 0.35 * clamp(y));
  const vinyl = { bone: HEAD, rough: 0.42, soft: 0.3 } as const;
  // the skull, wide at the cheeks, and the muzzle pushed out of it
  f.ball(SKULL[0] * 0.98, SKULL[1], SKULL[2] * 0.96, 26, { ...flat, color: hide, at: FACE }, (p) => {
    const cheek = 1 + 0.07 * Math.exp(-(((p[1] + 0.06) / 0.07) ** 2));
    p[0] *= cheek;
  });
  f.ball(0.118, 0.07, 0.08, 20, { ...vinyl, color: hide, at: [0, FACE[1] - 0.062, 0.105] });
  for (const s of [1, -1]) {
    const x = s * 0.07;
    const y = FACE[1] + 0.022;
    // the eye: a bulge of hide, the white, a big dark pupil with its glint
    f.ball(0.064, 0.058, 0.046, 16, { ...vinyl, color: hide, at: [x, y + 0.004, 0.128] });
    f.ball(0.051, 0.043, 0.032, 18, { ...vinyl, color: "#fbf7ff", at: [x, y, 0.164], rough: 0.2 });
    f.ball(0.03, 0.027, 0.012, 14, { ...vinyl, color: "#0d0620", at: [x - s * 0.004, y - 0.008, 0.191], rough: 0.12 });
    f.ball(0.008, 0.008, 0.005, 8, { ...vinyl, color: "#ffffff", at: [x - s * 0.014, y - 0.004, 0.203], rough: 0.1 });
    // the heavy lid over the top half, its dark edge, and the long lashes off its outer end
    f.ball(0.057, 0.05, 0.043, 18, { ...vinyl, color: shade(skin, 0.82), at: [x, y, 0.165] }, (p) => {
      if (p[1] < 0.003) p[1] = 0.003;
    });
    const edge = (t: number, up = 0): V3 => {
      const a = (t - 0.5) * 2.5;
      return [x + s * Math.sin(a) * 0.058, y + 0.003 + up - 0.006 * t, 0.165 + Math.cos(a) * 0.045];
    };
    f.tube(steps(f.n(10, 5)).map((t) => edge(t)), 0.0055, 6, { color: "#12061f", bone: HEAD, rough: 0.5 });
    for (const [t, out, up] of [[0.66, 0.02, 0.022], [0.8, 0.032, 0.016], [0.93, 0.04, 0.006]] as const) {
      const from = edge(t);
      f.tube([from, [from[0] + s * out * 0.6, from[1] + up * 0.45, from[2] + 0.008], [from[0] + s * out, from[1] + up, from[2] + 0.004]], (k) => 0.005 * (1 - 0.8 * k), 5, { color: "#12061f", bone: HEAD, rough: 0.5 });
    }
    // nostrils
    f.ball(0.007, 0.006, 0.004, 6, { ...vinyl, color: shade(skin, 0.4), at: [s * 0.022, FACE[1] - 0.033, 0.183] });
  }
  // the beak of a mouth: a wide upper lip, the dark line, and the lip under it
  const lip = (y: number, z: number, rx: number, ry: number, rz: number, c: string) =>
    f.ball(rx, ry, rz, 24, { ...vinyl, color: c, at: [0, FACE[1] + y, z], rough: 0.36 }, (p) => {
      const t = (p[0] / rx) ** 2;
      p[1] = p[1] * (1 - 0.45 * t) - 0.016 * t;
      p[2] *= 1 - 0.3 * t;
    });
  lip(-0.066, 0.15, 0.122, 0.028, 0.072, "#c79a6e");
  lip(-0.108, 0.14, 0.096, 0.021, 0.058, "#a97c58");
  f.tube(steps(f.n(14, 7)).map((t): V3 => {
    const u = t * 2 - 1;
    return [u * 0.108, FACE[1] - 0.088 - 0.016 * u * u, 0.14 + 0.066 * (1 - 0.6 * u * u)];
  }), 0.005, 6, { color: "#3a1c2a", bone: HEAD, rough: 0.6 });
  topOff(f, { ...o, head: "bucket", own });
}
/** the white badge on the front of his hat, with the word from the faces' sheet */
function growthBadge(f: Form, o: Outfit, own: readonly [number, number], at: V3, tilt: number) {
  const w = 0.078;
  const h = 0.034;
  const point = (x: number, y: number, off: number): V3 => [x, 0.172 + y, Math.sqrt(Math.max(0, 1 - (x / 0.18) ** 2)) * 0.188 + off - y * 0.16];
  const ring = (k: number, off: number) =>
    steps(f.n(30, 16)).slice(0, -1).map((t): V3 => {
      const a = t * Math.PI * 2;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      return point(Math.sign(s) * Math.abs(s) ** 0.55 * w * k, -Math.sign(c) * Math.abs(c) ** 0.55 * h * k, off);
    });
  f.sheet([ring(1, 0.006), ring(0.7, 0.008), ring(0.35, 0.009)], { color: "#ffffff", bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.7, uv: (x, y) => [...inCell(own, o.cell, 0.5 + x / (w * 2), 0.5 + (y - 0.172) / (h * 2)), 1] as const }, { loop: true, hi: point(0, 0, 0.0095) });
}

/** how far the mask stands out in front at x, y from its middle */
const dome = (x: number, y: number) => 0.232 - x * x * 2.45 - y * y * 0.8;
const MASK = { w: 0.176, h: 0.176, y: -0.014, n: 3.3 } as const;

function mask(f: Form, o: Outfit, m: NonNullable<Outfit["mask"]>) {
  const at: V3 = [0, FACE[1] + MASK.y, 0];
  const n = 4 * f.n(13, 6);
  const edge = (i: number, k: number, back: number): V3 => {
    const a = (i / n) * Math.PI * 2;
    // even steps along the edge would leave its corners in facets: more of them go there
    const [sa, ca] = [Math.sin(a), Math.cos(a)];
    const e = 2 / MASK.n;
    const [x, y] = [Math.sign(sa) * Math.abs(sa) ** e * k * MASK.w, -Math.sign(ca) * Math.abs(ca) ** e * k * MASK.h];
    return [x, y, dome(x, y) - back];
  };
  const ring = (k: number, back: number) => Array.from({ length: n }, (_, i) => edge(i, k, back));
  // the picture, corner to corner, on a shield that bends round the face
  f.sheet([ring(0.985, 0.004), ...[0.94, 0.86, 0.7, 0.5, 0.26].map((k) => ring(k, 0))], {
    color: "#ffffff",
    bone: HEAD,
    at,
    rough: 0.2,
    uv: (x, y) => [...inCell(m.at, o.cell, 0.5 + x / (MASK.w * 2), 0.5 + y / (MASK.h * 2)), 1] as const,
  }, { loop: true, hi: [0, 0, dome(0, 0)] });
  f.sheet([ring(0.985, 0.022), ring(0.7, 0.024), ring(0.3, 0.024)], { color: "#1c0f33", bone: HEAD, at, rough: 0.8, flip: true }, { loop: true, hi: [0, 0, dome(0, 0) - 0.024] });
  // its edge: a flat gold band with a bead on the front
  const rim: V3[][] = [ring(0.96, 0.026), ring(1.005, 0.0265), ring(1.035, 0.019), ring(1.04, 0.009), ring(1.03, -0.001), ring(1.005, -0.0065), ring(0.975, -0.005), ring(0.955, 0.003)];
  f.sheet(rim, { color: GOLD, bone: HEAD, at, rough: 0.24, metal: 1 }, { loop: true });

  // the strap, all the way round over whatever is on the head
  const [rx, rz, y] = o.head === "swept" ? [0.196, 0.205, 0.03] : o.head === "bucket" ? [0.178, 0.186, 0.012] : [0.186, 0.196, 0.02];
  const lift = (a: number) => 0.02 * (0.5 - 0.5 * Math.cos(a));
  const band = (h: number, off: number): Ring => ({ y: h, rx: rx + off, rz: rz + off, up: lift });
  const low = at[1] + y;
  f.loft([band(low - 0.016, 0), band(low - 0.014, 0.0055), band(low, 0.0065), band(low + 0.014, 0.0055), band(low + 0.016, 0)], 40, { color: m.strap, bone: HEAD, rough: 0.6, soft: 0.3 });
  for (const s of [1, -1]) {
    // where it meets the mask: a gold stud and its loop
    f.ball(0.014, 0.022, 0.014, 10, { color: GOLD, bone: HEAD, at: [s * (MASK.w * 1.035), low + 0.002, dome(MASK.w, 0.02) - 0.012], rough: 0.24, metal: 1 });
  }
  const back = -rz - 0.009;
  const b = low + 0.02;
  f.tube([[-0.027, b - 0.021, back], [0.027, b - 0.021, back], [0.027, b + 0.021, back], [-0.027, b + 0.021, back]].flatMap((p, i, l): V3[] => {
    const q = l[(i + 1) % 4];
    return [0.12, 0.5, 0.88].map((t): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, back]);
  }), 0.0052, 7, { color: GOLD, bone: HEAD, rough: 0.24, metal: 1 }, { loop: true });
  f.tube([[0, b - 0.02, back - 0.001], [0, b + 0.02, back - 0.001]], 0.004, 6, { color: GOLD, bone: HEAD, rough: 0.24, metal: 1 });
}

/** a tuft that starts thick and ends in a point */
function lock(f: Form, o: Outfit, pts: V3[], r: number, flat = 0.7) {
  const c = curve(pts.map((p, i) => [i / (pts.length - 1), ...p]));
  const line = steps(f.n(9, 5)).map((t) => c(t) as unknown as V3);
  f.tube(line, (t) => r * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.7) * Math.PI * 0.5)) * (1 - 0.93 * ease(0.35, 1, t)), 9, { color: hairPaint(o.hair), bone: HEAD, at: FACE, rough: 0.36, soft: 0.35 }, { flat });
}
const hairPaint = (c: string): Paint => (_x, y, _z, _nx, ny) => shade(c, 0.82 + 0.34 * clamp(ny) + 0.25 * clamp(y * 2));
/** combed: shallow grooves that run from the crown to the edge */
const combed = (k: number, lean: number) => (a: number, t: number) => 0.011 * Math.cos(k * (a + lean * t)) * ease(0.1, 0.7, t);

function topOff(f: Form, o: Outfit) {
  const hair: Omit<Look, "bone"> = { color: hairPaint(o.hair), rough: 0.36, soft: 0.35 };
  if (o.head === "swept") {
    const g = combed(13, 0.55);
    shell(f, 52, 14, (a) => 1.02 + 0.52 * ease(0.5, 1.4, Math.abs(wrap(a))) + 0.62 * ease(1.7, 2.7, Math.abs(wrap(a))), (a, t) => 1.075 + 0.085 * Math.exp(-(((wrap(a) - 0.7) / 1.1) ** 2)) * ease(1.5, 0.5, t) + 0.05 * ease(1.1, 0.2, t) + g(a, t), hair);
    // the fringe goes up and over to one side
    lock(f, o, [[-0.1, 0.165, 0.09], [-0.03, 0.225, 0.142], [0.07, 0.226, 0.16], [0.158, 0.165, 0.135]], 0.05);
    lock(f, o, [[-0.118, 0.13, 0.105], [-0.065, 0.196, 0.165], [0.02, 0.21, 0.19], [0.105, 0.178, 0.18]], 0.042);
    lock(f, o, [[-0.055, 0.2, 0.05], [0.03, 0.25, 0.09], [0.13, 0.225, 0.09], [0.19, 0.135, 0.06]], 0.05);
    lock(f, o, [[-0.13, 0.11, 0.07], [-0.158, 0.09, 0.105], [-0.165, 0.045, 0.108], [-0.166, 0.0, 0.092]], 0.03);
    lock(f, o, [[0.13, 0.13, 0.07], [0.17, 0.09, 0.09], [0.176, 0.035, 0.092], [0.17, -0.012, 0.08]], 0.03);
    for (const [x, l] of [[-0.085, 0.9], [-0.03, 1.1], [0.03, 1], [0.088, 0.9]] as const) lock(f, o, [[x * 0.8, 0.02, -0.19], [x, -0.05, -0.196], [x * 1.08, -0.1, -0.176], [x * 1.12, -0.135 * l, -0.15]], 0.036);
  } else if (o.head === "bucket") {
    const hat = o.hat ?? o.cloth;
    const tilt = -0.13;
    const at: V3 = [0, FACE[1] + 0.006, -0.008];
    const body = (y: number, r: number): Ring => ({ y, rx: 0.186 * r, rz: 0.194 * r });
    f.loft([body(0.09, 0.96), body(0.1, 1.02), body(0.14, 1.005), body(0.19, 0.965), body(0.235, 0.925), body(0.252, 0.905), body(0.262, 0.87), body(0.266, 0.8), body(0.2665, 0.5)], 34, { color: (_x, y) => shade(hat, 0.86 + 1.1 * (y - 0.1)), bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.8, soft: 0.5 }, { hi: true });
    f.loft([body(0.232, 0.92), body(0.236, 0.945), body(0.24, 0.945), body(0.244, 0.92)], 34, { color: shade(hat, 0.7), bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.8 });
    // the brim: down all round, and turned up a touch over the mask
    const up = (k: number) => (a: number) => k * (0.052 * Math.max(0, Math.cos(a)) ** 2 - 0.012 * Math.abs(Math.sin(a)));
    const b = (y: number, r: number, k: number): Ring => ({ y, rx: r, rz: r * 1.045, up: up(k) });
    f.loft([b(0.104, 0.18, 0), b(0.088, 0.21, 0.4), b(0.068, 0.245, 0.85), b(0.058, 0.262, 1), b(0.061, 0.268, 1), b(0.067, 0.264, 1), b(0.078, 0.246, 0.85), b(0.1, 0.211, 0.4), b(0.118, 0.184, 0)], 34, { color: (_x, y, _z, _nx, ny) => shade(hat, ny < 0 ? 0.55 : 0.92 + y * 0.6), bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.8, soft: 0.5 });
    f.loft([b(0.0725, 0.2505, 0.88), b(0.0755, 0.2505, 0.88), b(0.0775, 0.246, 0.85)], 34, { color: o.pop, bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.6 });
    // a stitched badge on the front
    if (o.own) return growthBadge(f, o, o.own, at, tilt);
    const badge = steps(f.n(26, 12)).slice(0, -1).map((t): V3 => {
      const a = t * Math.PI * 2;
      const [x, y] = [Math.sin(a) * 0.062, -Math.cos(a) * 0.026];
      return [x, 0.182 + y, Math.sqrt(Math.max(0, 1 - (x / 0.18) ** 2)) * 0.188 + 0.0035 - y * 0.16];
    });
    f.sheet([badge], { color: "#fff4e4", bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.7 }, { loop: true, hi: [0, 0.182, 0.194] });
    f.tube(badge, 0.0036, 5, { color: o.pop, bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.6 }, { loop: true });
  } else if (o.head === "beanie") {
    const hat = o.hat ?? o.cloth;
    shell(f, 48, 9, (a) => 1.5 + 0.6 * ease(1.5, 2.6, Math.abs(wrap(a))), (a, t) => 1.07 + combed(12, 0)(a, t), hair);
    const rib = (a: number) => 1 + 0.016 * Math.cos(a * 22);
    const tilt = -0.17;
    const at: V3 = [0, FACE[1] + 0.012, -0.01];
    const r = (y: number, k: number): Ring => ({ y, rx: 0.188 * k, rz: 0.197 * k, k: rib });
    const knit: Paint = (x, y, z) => shade(hat, 0.86 + 0.16 * Math.cos(Math.atan2(x, z) * 22) + 0.5 * (y - 0.1));
    f.loft([r(0.12, 0.98), r(0.16, 0.985), r(0.2, 0.93), r(0.235, 0.83), r(0.262, 0.68), r(0.28, 0.48), r(0.289, 0.24)], 88, { color: knit, bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.92, soft: 0.6 }, { hi: true });
    f.loft([r(0.064, 0.97), r(0.062, 1.03), r(0.07, 1.075), r(0.1, 1.09), r(0.126, 1.08), r(0.136, 1.03), r(0.134, 0.96)], 88, { color: (x, _y, z) => shade(o.band ?? hat, 0.9 + 0.14 * Math.cos(Math.atan2(x, z) * 22)), bone: HEAD, at, rot: [tilt, 0, 0], rough: 0.92, soft: 0.6 });
    f.ball(0.052, 0.05, 0.052, 20, { color: (x, y, z) => shade(o.under, 0.82 + 0.2 * Math.sin(x * 260) * Math.sin(y * 240) * Math.sin(z * 250) + 2 * clamp(y, -0.05, 0.05)), bone: HEAD, at: [0, FACE[1] + 0.322, -0.068], rough: 0.95, soft: 0.9 }, (p) => {
      const k = 1 + 0.07 * Math.sin(p[0] * 210) * Math.sin(p[1] * 190 + 1) * Math.sin(p[2] * 200 + 2);
      for (let i = 0; i < 3; i++) p[i] *= k;
    });
  } else if (o.head === "cap") {
    const hat = o.hat ?? o.cloth;
    // worn back to front, so nothing covers the mask: everything here is drawn forward and turned round
    const turned: Omit<Look, "color" | "bone"> = { at: FACE, rot: [0.06, Math.PI, 0] };
    const edge = (a: number) => 1.35 + 0.1 * ease(0.7, 1.6, Math.abs(wrap(a))) - 0.16 * ease(2, 2.9, Math.abs(wrap(a)));
    shell(f, 36, 12, edge, (a, t) => 1.085 + 0.05 * ease(1.25, 0.6, t) * ease(1.6, 0.2, Math.abs(wrap(a))) + 0.028 * ease(0.9, 0.1, t), { ...turned, color: (_x, y) => shade(hat, 0.86 + 0.9 * clamp(y, 0, 0.2)), rough: 0.7, soft: 0.45 });
    const over = (a: number, t: number): V3 => {
      const r = 1.093 + 0.05 * ease(1.25, 0.6, t) * ease(1.6, 0.2, Math.abs(wrap(a))) + 0.028 * ease(0.9, 0.1, t);
      return [Math.sin(a) * Math.sin(t) * SKULL[0] * r, Math.cos(t) * SKULL[1] * r, Math.cos(a) * Math.sin(t) * SKULL[2] * r];
    };
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      f.tube(steps(f.n(8, 4)).map((t) => over(a, 0.05 + (edge(a) - 0.05) * t)), 0.0032, 4, { ...turned, color: shade(hat, 0.62), bone: HEAD, rough: 0.8 });
    }
    f.ball(0.013, 0.008, 0.013, 9, { color: hat, bone: HEAD, at: [0, FACE[1] + over(0, 0)[1] + 0.001, 0], rough: 0.6 });
    // the visor: a stiff leaf, bent down at its sides
    const visor = (u: number, v: number, th: number): V3 => {
      const a = u * 0.98;
      const root: V3 = [Math.sin(a) * 0.18, 0.056 - 0.012 * u * u, Math.cos(a) * 0.188];
      const len = 0.138 * Math.sqrt(Math.max(0, 1 - (u * 0.97) ** 2)) ** 0.8;
      return [root[0] * (1 + 0.1 * v), root[1] - 0.012 * v - 0.026 * v * v - 0.03 * u * u * v + th, root[2] + len * v];
    };
    const us = steps(f.n(16, 8)).map((t) => t * 2 - 1);
    const leaf = (v: number, th: number) => us.map((u) => visor(u, v, th));
    f.sheet([leaf(0, -0.005), leaf(0.5, -0.005), leaf(0.94, -0.005), leaf(1, -0.002), leaf(1.005, 0.002), leaf(0.97, 0.006), leaf(0.5, 0.006), leaf(0, 0.006)], { color: (_x, _y, _z, _nx, ny) => shade(o.band ?? hat, ny < -0.2 ? 0.5 : 1), ...turned, bone: HEAD, rough: 0.62, soft: 0.3 });
    // a small stitched heart
    const h = steps(f.n(20, 10)).slice(0, -1).map((t): V3 => {
      const a = t * Math.PI * 2;
      const [x, y] = [Math.sin(a) ** 3 * 0.03, ((13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16) * 0.028];
      const p = over(x / 0.19, 0.78 - y / 0.2);
      return [p[0] * 1.012, p[1] + 0.002, p[2] * 1.012];
    });
    const m = over(0, 0.78);
    f.sheet([h], { ...turned, color: "#fff4fb", bone: HEAD, rough: 0.6, flip: true }, { loop: true, hi: [0, m[1] + 0.003, m[2] * 1.02] });
  } else {
    // the office: three ways to wear it
    const back = o.head === "bob" ? 1.05 : 0.62;
    const g = combed(o.head === "crop" ? 11 : 9, 0.3);
    shell(f, 36, 9, (a) => 0.9 + 0.62 * ease(0.55, 1.35, Math.abs(wrap(a))) + back * ease(1.5, 2.5, Math.abs(wrap(a))), (a, t) => 1.075 + 0.04 * ease(1.2, 0.3, t) + (o.head === "bob" ? 0.05 * ease(1.2, 2, t) : 0) + g(a, t), hair);
    lock(f, o, [[-0.1, 0.15, 0.1], [-0.02, 0.19, 0.155], [0.07, 0.17, 0.168], [0.14, 0.09, 0.13]], 0.042);
    lock(f, o, [[-0.06, 0.18, 0.07], [0.04, 0.215, 0.115], [0.13, 0.17, 0.105], [0.176, 0.075, 0.07]], 0.04);
    if (o.head === "bun") {
      f.ball(0.075, 0.07, 0.072, 14, { ...hair, bone: HEAD, at: [0, FACE[1] + 0.205, -0.1] });
      f.tube(steps(f.n(12, 8)).slice(0, -1).map((t): V3 => [Math.sin(t * 6.283) * 0.045, 0.165 + Math.cos(t * 6.283) * 0.03, -0.075 + Math.cos(t * 6.283) * 0.034]), 0.011, 6, { color: o.pop, bone: HEAD, at: FACE, rough: 0.6 }, { loop: true });
    }
    if (o.phones) {
      const c = o.phones;
      f.tube(steps(f.n(16, 8)).map((t): V3 => [Math.cos(t * Math.PI) * 0.204, 0.018 + Math.sin(t * Math.PI) * 0.205, -0.004]), 0.0135, 7, { color: c, bone: HEAD, at: FACE, rough: 0.4 });
      for (const s of [1, -1]) {
        f.ball(0.032, 0.054, 0.05, 14, { color: c, bone: HEAD, at: [s * 0.197, FACE[1] - 0.004, -0.004], rough: 0.36 });
        f.ball(0.012, 0.028, 0.026, 10, { color: "#fff0fa", bone: HEAD, at: [s * 0.222, FACE[1] - 0.004, -0.004], rough: 0.3 });
      }
    }
  }
}
/** an angle as -pi..pi */
const wrap = (a: number) => (a > Math.PI ? a - Math.PI * 2 : a);

/** the whole person, onto bones `base` and on */
export function figure(f: Form, o: Outfit) {
  // the seat of the trousers, inside the top's hem
  f.loft([[-0.118, 0.06, 0.066], [-0.105, 0.108, 0.092], [-0.075, 0.136, 0.11], [-0.03, 0.143, 0.114], [0.02, 0.14, 0.11]].map(([y, rx, rz]): Ring => ({ y: H + y, rx, rz, n: 2.3 })), 22, { color: shade(o.legs, 0.9), bone: HIPS, rough: 0.78, soft: 0.4 }, { lo: true });
  trunk(f, o);
  head(f, o);
  for (const k of [0, 1]) {
    arm(f, o, k);
    leg(f, o, k);
  }
  if (o.mug) {
    f.loft([[0, 0.028], [0.003, 0.033], [0.03, 0.034], [0.062, 0.035], [0.066, 0.033], [0.062, 0.029], [0.05, 0.028]].map(([y, r]): Ring => ({ y, rx: r, rz: r })), 16, { color: "#ff3fae", bone: PROP, rough: 0.3 }, { lo: true });
    f.loft([{ y: 0.05, rx: 0.028, rz: 0.028 }], 16, { color: "#3a1c10", bone: PROP, rough: 0.2 }, { hi: true });
    f.tube([[0, 0.052, -0.032], [0, 0.05, -0.052], [0, 0.032, -0.058], [0, 0.016, -0.05], [0, 0.012, -0.031]], 0.006, 6, { color: "#ff3fae", bone: PROP, rough: 0.3 });
  }
}

