/**
 * Chog, Molandak and Moyaki, and their ball: modelled from the mascots' own drawings with the same
 * smooth sheets as the people (form.ts). Facing +z, standing on y 0.
 *
 * Eyes are round, set into the head, with a pupil that slides over them and a lid that turns down
 * over them. Whatever is soft (the leaves, the quills, the ears) hangs partly on a bone that lags
 * behind, and a leg is one smooth sleeve from the body to a paw that stands where it is put.
 */
import { type Form, type Hold, type Look, type Paint, clamp, ease, mixRgb, shade } from "./form";
import { type V3, lin } from "./kit";
import { BALL_R } from "./play";

/** the bones each one has; the ball's single bone comes after all of theirs */
export const [BODY, HEAD, SOFT, TAIL, TIP, PAW, LID, EYE] = [0, 1, 2, 3, 4, 5, 9, 11];
export const CRITTER = 13;
/** left before right, front before back: +x is its left */
const SIDES = [1, -1] as const;

export type Build = {
  /** where every bone sits at rest */
  rest: readonly V3[];
  /** what the soft bone hangs from */
  soft: typeof BODY | typeof HEAD;
  /** the middle of the body, for turning over */
  mid: number;
  /** where the lids rest: -1 wide open, 0 half way, 1 shut */
  lids: number;
  /** its eyes turn out a little: how far */
  out: number;
  /** legs: how long a stride is */
  stride: number;
  /** the top of its head, for a bubble over it */
  top: number;
};

const build = (o: { neck: V3; soft: V3; tail: V3; tip: V3; paw: readonly [number, number, number]; eye: V3 }) => {
  const [x, f, b] = o.paw;
  const paws: V3[] = [
    [x, 0, f],
    [-x, 0, f],
    [x, 0, b],
    [-x, 0, b],
  ];
  const eyes: V3[] = SIDES.map((s) => [s * o.eye[0], o.eye[1], o.eye[2]]);
  return [[0, 0, 0] as V3, o.neck, o.soft, o.tail, o.tip, ...paws, ...eyes, ...eyes];
};
const EYES: readonly V3[] = [
  [0.098, 0.478, 0.142],
  [0.094, 0.392, 0.235],
  [0.086, 0.385, 0.25],
];
const EYE_R = [0.076, 0.079, 0.072];

export const BUILDS: readonly Build[] = [
  { rest: build({ neck: [0, 0.37, -0.03], soft: [0, 0.48, 0], tail: [0, 0.26, -0.25], tip: [0, 0.32, -0.35], paw: [0.1, 0.05, -0.18], eye: EYES[0] }), soft: HEAD, mid: 0.36, lids: -0.75, out: 0.16, stride: 0.3, top: 0.92 },
  { rest: build({ neck: [0, 0.32, 0.03], soft: [0, 0.31, -0.05], tail: [0, 0.27, -0.34], tip: [0, 0.29, -0.4], paw: [0.135, 0.13, -0.17], eye: EYES[1] }), soft: BODY, mid: 0.3, lids: -0.06, out: 0.2, stride: 0.27, top: 0.7 },
  { rest: build({ neck: [0, 0.33, 0.04], soft: [0, 0.47, 0.08], tail: [0, 0.34, -0.33], tip: [0, 0.35, -0.43], paw: [0.105, 0.14, -0.15], eye: EYES[2] }), soft: HEAD, mid: 0.33, lids: -0.12, out: 0.2, stride: 0.31, top: 0.76 },
];

/* ── shapes the three share ─────────────────────────────────────────────────────────── */

type Warp = (p: [number, number, number]) => void;
/** a point on a body: how far round (0 ahead, + to its left), how high (0 level), how far off it */
type Skin = (a: number, e: number, out?: number) => V3;
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** an egg poured into the form, and the way to find places on it */
function egg(f: Form, at: V3, r: V3, seg: number, look: Omit<Look, "at" | "rot" | "scale">, warp?: Warp): Skin {
  f.ball(r[0], r[1], r[2], seg, { ...look, at }, warp, 0.66);
  const on = (a: number, e: number): V3 => {
    const p: [number, number, number] = [Math.sin(a) * Math.cos(e) * r[0], Math.sin(e) * r[1], Math.cos(a) * Math.cos(e) * r[2]];
    warp?.(p);
    return add(p, at);
  };
  return (a, e, out = 0) => {
    const p = on(a, e);
    if (!out) return p;
    const d = 0.02;
    return add(p, unit(cross(sub(on(a + d, e), on(a - d, e)), sub(on(a, e + d), on(a, e - d)))), out);
  };
}
/** a soft-edged patch laid on a body: a nose, a cheek, the inside of an ear */
function patch(f: Form, skin: Skin, a: number, e: number, w: number, h: number, out: number, look: Look, turn = 0, seg = 16) {
  const n = f.n(seg, 8);
  const rows = [1, 0.86, 0.5].map((t) =>
    Array.from({ length: n }, (_, i): V3 => {
      const k = (i / n) * Math.PI * -2;
      const [u, v] = [Math.sin(k) * w * t, Math.cos(k) * h * t];
      return skin(a + u * Math.cos(turn) - v * Math.sin(turn), e + u * Math.sin(turn) + v * Math.cos(turn), t === 1 ? -0.006 : out * (1 - t * t * 0.55));
    }),
  );
  f.sheet(rows, look, { loop: true, hi: skin(a, e, out) });
}
/** a raised line drawn along a body, tapering to its ends */
function line(f: Form, skin: Skin, path: readonly (readonly [number, number])[], r: number, look: Look, out = 0, seg = 6) {
  f.tube(
    path.map(([a, e]) => skin(a, e, out)),
    (t) => r * (0.35 + 0.65 * Math.sin(Math.PI * clamp(t, 0.04, 0.96)) ** 0.5),
    seg,
    look,
  );
}
/** a flat band laid along a body */
function band(f: Form, skin: Skin, path: readonly (readonly [number, number])[], w: (t: number) => number, out: number, look: Look) {
  const m = path.length - 1;
  const rows = path.map(([a, e], i) => {
    const p = skin(a, e);
    const n = unit(sub(skin(a, e, 0.02), p));
    const [q0, q1] = [path[Math.max(0, i - 1)], path[Math.min(m, i + 1)]];
    const s = unit(cross(n, sub(skin(q1[0], q1[1]), skin(q0[0], q0[1]))));
    const k = w(i / m) / 2;
    return ([[1, -0.008], [0.72, out], [0, out * 1.25], [-0.72, out], [-1, -0.008]] as const).map(([x, y]) => add(add(p, s, x * k), n, y));
  });
  f.sheet(rows, look);
}
/** a leaf standing on y: pointed, fattest a third of the way up, with a rib down the middle */
function leaf(f: Form, len: number, w: number, thick: number, bend: number, seg: number, look: Look, fat = 0.36) {
  const n = f.n(seg, 6);
  const m = Math.max(4, Math.round(7 * Math.min(1, f.q + 0.15)));
  const wide = (t: number) => (t < fat ? 0.62 + 0.38 * Math.sin((t / fat) * (Math.PI / 2)) : Math.cos(((t - fat) / (1 - fat)) * (Math.PI / 2)) ** 0.85);
  const rows = Array.from({ length: m }, (_, j) => {
    const t = (j / m) ** 0.92;
    const k = wide(t);
    return Array.from({ length: n }, (_, i): V3 => {
      const a = (i / n) * Math.PI * 2;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      // between a diamond and an egg: the rib shows, the edge is never sharp
      const e = (Math.abs(s) ** 1.45 + Math.abs(c) ** 1.45) ** (-1 / 1.45);
      return [s * e * w * k, len * t, c * e * thick * k + bend * t * t];
    });
  });
  f.sheet(rows, look, { loop: true, lo: [0, 0, 0], hi: [0, len, bend] });
}
/** the way a thing standing on y must be turned to point along d */
const toward = (d: V3): V3 => [Math.acos(clamp(d[1], -1, 1)), Math.atan2(d[0], d[2]), 0];

/** a round eye set into the head: white, a pupil with two lights in it, and a lid */
function eye(f: Form, i: number, k: number, o: { pupil: number; tall: number; iris?: string; lid: Paint; lash: string; look: V3 }) {
  const s = SIDES[k];
  const [x, y, z] = EYES[i];
  const r = EYE_R[i];
  const at: V3 = [s * x, y, z];
  const out = BUILDS[i].out * s;
  f.ball(r, r, r, 20, { color: "#fffaf4", bone: HEAD, at, rough: 0.16 });
  // a round thing lying on the eye, `a` round and `e` up from straight ahead
  const cap = (a: number, e: number, w: number, h: number, up: number, color: Paint, bone: number, rough: number) => {
    const n = f.n(20, 8);
    const point = (t: number, b: number): V3 => {
      const [u, v] = [a + Math.sin(b) * w * t, e + Math.cos(b) * h * t];
      const q = r * (t === 1 ? 0.99 : 1 + up);
      return [Math.sin(u) * Math.cos(v) * q, Math.sin(v) * q, Math.cos(u) * Math.cos(v) * q];
    };
    f.sheet([1, 0.93, 0.62, 0.3].map((t) => Array.from({ length: n }, (_, j) => point(t, (j / n) * Math.PI * -2))), { color, bone, at, rot: [0, out, 0], rough }, { loop: true, hi: point(0, 0) });
  };
  const e = EYE + k;
  cap(0, 0, o.pupil, o.pupil * o.tall, 0.022, "#120720", e, 0.1);
  if (o.iris) cap(0, -o.pupil * 0.34, o.pupil * 0.66, o.pupil * o.tall * 0.42, 0.034, o.iris, e, 0.14);
  cap(o.look[0], o.look[1], o.look[2], o.look[2] * 1.1, 0.048, "#ffffff", e, 0.1);
  cap(-o.look[0] * 0.8, -o.look[1] * 0.72, o.look[2] * 0.46, o.look[2] * 0.46, 0.048, "#ffffff", e, 0.1);
  // the lid: half a shell, its edge a dark line; it turns about the eye's own middle
  const n = f.n(22, 10);
  const rings: readonly (readonly [number, number])[] = [[0.02, 0.985], [-0.055, 1.05], [0.0, 1.095], [0.1, 1.1], [0.125, 1.092], [0.45, 1.09], [0.85, 1.085], [1.2, 1.08]];
  f.sheet(
    rings.map(([v, q]) => Array.from({ length: n }, (_, j): V3 => {
      const b = (j / n) * Math.PI * 2;
      return [Math.sin(b) * Math.cos(v) * q * r, Math.sin(v) * q * r, Math.cos(b) * Math.cos(v) * q * r];
    })),
    { color: (px, py, pz) => (py < r * 0.11 ? lin(o.lash) : typeof o.lid === "function" ? o.lid(px, py, pz, 0, 1, 0) : typeof o.lid === "string" ? lin(o.lid) : o.lid), bone: LID + k, at, rot: [0, out, 0], rough: 0.5, soft: 0.25 },
    { loop: true, hi: [0, r * 1.08, 0] },
  );
}

/** four legs, each a sleeve from the body to a paw with toes */
function legs(f: Form, i: number, top: number, r: readonly [number, number], leg: Paint, paw: { color: Paint; toes: Paint; w: number; claws?: boolean }) {
  for (let k = 0; k < 4; k++) {
    const [x, , z] = BUILDS[i].rest[PAW + k];
    const s = Math.sign(x);
    const bone: Hold = (_, y) => [BODY, PAW + k, ease(top * 0.92, 0.05, y)];
    f.tube(
      [0, 0.2, 0.45, 0.7, 0.88, 1].map((t): V3 => [x * (0.78 + 0.22 * ease(0, 0.6, t)), top + (0.03 - top) * t, z + (z > 0 ? -0.03 : 0.035) * (1 - ease(0, 0.7, t))]),
      (t) => r[0] + (r[1] - r[0]) * ease(0, 0.8, t),
      12,
      { color: leg, bone, rough: 0.62, soft: 0.45 },
      { open: true, first: [0, 0, 1] },
    );
    const w = paw.w;
    // flat underneath: it stands on the floor, not in it
    f.ball(w, w * 0.72, w * 1.16, 14, { color: paw.color, bone: PAW + k, at: [x + s * 0.004, w * 0.5, z + w * 0.32], rough: 0.5, soft: 0.25 }, (p) => {
      p[1] = Math.max(p[1], -w * 0.5);
    });
    for (const t of [-1, 0, 1]) {
      const at: V3 = [x + s * 0.004 + t * w * 0.56, w * 0.36, z + w * (1.22 - Math.abs(t) * 0.2)];
      f.ball(w * 0.36, w * 0.36, w * 0.42, 9, { color: paw.toes, bone: PAW + k, at, rough: 0.48, soft: 0.2 });
      if (paw.claws) f.tube([[at[0], at[1], at[2] + w * 0.2], [at[0], at[1] + w * 0.03, at[2] + w * 0.5], [at[0], at[1] - w * 0.2, at[2] + w * 0.78]], (u) => w * 0.15 * (1 - u * 0.9), 6, { color: "#e9dcf6", bone: PAW + k, rough: 0.3 });
    }
  }
}

/* ── the three ──────────────────────────────────────────────────────────────────────── */

function chog(f: Form) {
  const deep = lin("#24125e");
  const mid = lin("#3c22a0");
  const tip = lin("#6b45e0");
  const head: V3 = [0, 0.48, 0];
  // one side of the rib catches the light, as in his drawings
  const folded = (len: number, k = 1): Paint => (x, y) => {
    const t = clamp(y / len);
    const c = t < 0.55 ? mixRgb(deep, mid, t / 0.55) : mixRgb(mid, tip, (t - 0.55) / 0.45);
    return shade(mixRgb(c, x > 0.002 ? tip : deep, x > 0.002 ? 0.22 : 0.42), k);
  };
  const loose: Hold = (x, y, z) => [HEAD, SOFT, ease(0.2, 0.46, Math.hypot(x, y - head[1], z)) * 0.9];
  const stem = (d: V3, len: number, w: number, bend: number, from: number, k = 1, thick = 0.34) => {
    const rot = toward(d);
    leaf(f, len, w, w * thick, bend, 10, { color: folded(len, k), bone: loose, at: add(head, d, from), rot, rough: 0.46, soft: 0.5 });
  };
  // the skull behind the face
  egg(f, [0, 0.47, -0.02], [0.218, 0.205, 0.175], 22, { color: deep, bone: HEAD, rough: 0.6, soft: 0.5 });
  // the star round the face: nine big ones, the crown's tallest, and nine between them set further back
  const star: readonly (readonly [number, number, number])[] = [
    [0, 0.31, 0.072],
    [0.56, 0.27, 0.086],
    [1.1, 0.25, 0.088],
    [1.66, 0.225, 0.08],
    [2.24, 0.185, 0.068],
    [2.86, 0.12, 0.056],
  ];
  for (const [a, len, w] of star)
    for (const s of a ? [1, -1] : [1]) {
      const lean = -0.13;
      const d = unit([Math.sin(a) * s, Math.cos(a), lean]);
      // turned so the rib faces the front
      leaf(f, len, w, w * 0.36, -0.07 * (len / 0.3), 10, { color: folded(len), bone: loose, at: add(head, d, 0.13), rot: [Math.asin(clamp(d[2], -1, 1)), 0, -a * s], rough: 0.46, soft: 0.5 });
    }
  for (let i = 0; i < 9; i++) {
    const a = ((i + 0.5) / 9) * Math.PI * 2;
    const len = 0.2 + 0.05 * Math.cos(a);
    leaf(f, len, 0.075, 0.026, -0.08, 10, { color: folded(len, 0.86), bone: loose, at: add(head, [Math.sin(a) * 0.12, Math.cos(a) * 0.12, -0.075]), rot: [-0.42, 0, -a], rough: 0.48, soft: 0.5 });
  }
  // and down the back of the head
  for (const [count, k, len, w, from] of [[8, 0.86, 0.25, 0.092, 0.1], [6, 0.42, 0.215, 0.088, 0.1]] as const)
    for (let i = 0; i < count; i++) {
      const a = ((i + (count === 8 ? 0 : 0.5)) / count) * Math.PI * 2;
      // each lies down and out over the next, like the petals of a dahlia
      stem(unit([Math.sin(a) * k, Math.cos(a) * k + 0.1, -0.72]), len + 0.03 * Math.cos(a), w, 0.06, from);
    }
  stem(unit([0, 0.2, -1]), 0.17, 0.07, 0.04, 0.12);

  // the face
  const cream = lin("#fdeccd");
  const under = lin("#efcfa6");
  const face = egg(f, [0, 0.455, 0.075], [0.222, 0.178, 0.14], 30, { color: (_, y) => mixRgb(cream, under, ease(-0.05, -0.17, y)), bone: HEAD, rough: 0.6, soft: 0.2 }, (p) => {
    p[0] *= 1 + 0.07 * clamp(-p[1] / 0.17, -1, 1);
  });
  // the tuft on his brow
  const tuft: readonly (readonly [number, number, number])[] = [[0, 0.085, 0], [0.13, 0.07, -0.3], [-0.13, 0.072, 0.3], [0.26, 0.05, -0.55], [-0.26, 0.052, 0.55]];
  for (const [a, len, roll] of tuft) {
    const p = face(a, 0.98, -0.012);
    leaf(f, len, 0.024, 0.012, -0.015, 7, { color: "#fffaf0", bone: HEAD, at: p, rot: [-0.32, a * 0.8, roll], rough: 0.5, soft: 0.3 }, 0.2);
  }
  for (const s of SIDES) {
    // the blush sits under the outer corner of each eye
    patch(f, face, s * 0.9, -0.3, 0.33, 0.16, 0.007, { color: "#ff6fb4", bone: HEAD, rough: 0.55 }, -s * 0.18);
  }
  patch(f, face, 0, -0.16, 0.15, 0.115, 0.02, { color: "#ff76b2", bone: HEAD, rough: 0.28 });
  for (const s of SIDES) patch(f, (a, e, o) => face(a, e, (o ?? 0) + 0.0165), s * 0.058, -0.165, 0.024, 0.04, 0.003, { color: "#a32c63", bone: HEAD, rough: 0.6 }, 0, 9);
  // a small smile, higher on one side
  line(f, face, [[-0.2, -0.462], [-0.13, -0.5], [-0.03, -0.518], [0.07, -0.508], [0.16, -0.468], [0.215, -0.42]], 0.0062, { color: "#5b2142", bone: HEAD, rough: 0.6 }, 0.001);
  for (const k of [0, 1]) eye(f, 0, k, { pupil: 0.78, tall: 1.12, iris: "#3b2470", lid: "#fbe3bf", lash: "#2a1238", look: [0.27, 0.42, 0.2] });

  const coat: Paint = (_, y) => mixRgb(deep, mid, ease(-0.12, 0.1, y));
  egg(f, [0, 0.245, -0.075], [0.148, 0.122, 0.19], 22, { color: coat, bone: BODY, rough: 0.6, soft: 0.5 });
  legs(f, 0, 0.21, [0.062, 0.043], (_, y) => mixRgb(deep, mid, ease(0.02, 0.2, y)), { color: "#ff79bb", toes: "#ff9ccd", w: 0.052 });
  // a leaf for a tail, and a small one each side
  const wag: Hold = (_, y, z) => (z > -0.33 ? [BODY, TAIL, ease(-0.2, -0.3, z)] : [TAIL, TIP, ease(-0.3, -0.42, z)]);
  for (const [s, len] of [[0, 0.26], [1, 0.17], [-1, 0.17]] as const)
    leaf(f, len, 0.055, 0.022, -0.03, 10, { color: folded(len), bone: wag, at: [s * 0.03, 0.27, -0.21], rot: toward(unit([s * 0.5, 0.62, -0.8])), rough: 0.46, soft: 0.5 });
}

/** half-lidded and not amused: the eyes and lips the other two share */
function deadpan(f: Form, i: number, skin: Skin, o: { lid: Paint; wide: number; low: number; r: number }) {
  for (const k of [0, 1]) eye(f, i, k, { pupil: 0.56, tall: 1, lid: o.lid, lash: "#2c1650", look: [0.2, 0.24, 0.17] });
  const { wide: w, low: e, r } = o;
  const arc = (drop: number, k = 1) => [-1, -0.7, -0.36, 0, 0.36, 0.7, 1].map((t) => [t * w * k, e - drop - 0.09 * t * t * t * t - 0.03 * Math.cos(t * 2.4)] as const);
  line(f, skin, arc(0.13, 0.93), r * 1.06, { color: "#c56a2c", bone: HEAD, rough: 0.36 }, r * 0.35, 9);
  line(f, skin, arc(0), r, { color: "#e58d45", bone: HEAD, rough: 0.34 }, r * 0.5, 9);
  line(f, skin, arc(0.068, 0.97), r * 0.36, { color: "#6d2f1a", bone: HEAD, rough: 0.6 }, r * 1.02, 6);
}

function molandak(f: Form) {
  const fur = lin("#8a63d8");
  const pale = lin("#b79af2");
  const dusk = lin("#5a3aa6");
  const C: V3 = [0, 0.3, -0.04];
  const R: V3 = [0.248, 0.222, 0.325];
  const warp: Warp = (p) => {
    // a hump behind, a broad flat face in front
    const t = p[2] / R[2];
    p[1] += 0.03 * Math.max(0, -t) * (1 - t * t) - 0.012 * Math.max(0, t);
    p[0] *= 1 - 0.07 * Math.max(0, t);
  };
  const nod: Hold = (_, y, z) => [BODY, HEAD, ease(0.03, 0.2, z + (y - 0.3) * 0.15)];
  const skin = egg(f, C, R, 34, { color: (_, y, z) => {
    const skinned = mixRgb(mixRgb(dusk, fur, ease(-0.2, 0.02, y)), pale, ease(0.12, 0.3, z) * 0.62);
    // in the shade of its quills
    return mixRgb(skinned, lin("#43278f"), ease(0.16, 0.02, z + (y / R[1]) * 0.32 * R[2] * 0.6 - 0.07) * ease(-0.12, -0.02, y) * 0.9);
  }, bone: nod, rough: 0.62, soft: 0.45 }, warp);

  // the quills: rings of them over the back, short round the face, long at the crown
  const root = lin("#3a2080");
  const fine = lin("#c9adff");
  const loose: Hold = (x, y, z) => [BODY, SOFT, ease(1.02, 1.5, Math.hypot((x - C[0]) / R[0], (y - C[1]) / R[1], (z - C[2]) / R[2]))];
  const n = Math.round(230 * (f.q > 0.9 ? 1 : f.q > 0.6 ? 0.72 : 0.4));
  const bold = f.q > 0.9 ? 1 : f.q > 0.6 ? 1.16 : 1.5;
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 1.16;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.39996;
    const d: V3 = [Math.sin(a) * r, y, Math.cos(a) * r];
    const brow = d[2] - (0.5 - d[1] * 0.32);
    if (brow > 0) continue;
    const e = Math.asin(d[1]);
    const p = skin(a, e, -0.012);
    const out = unit(sub(skin(a, e, 0.05), p));
    // lying back, more so near the face
    const lie = unit(add(out, [0, 0.12, -0.62 - 0.35 * ease(-0.5, 0, brow)]));
    const len = 0.09 + 0.055 * ease(-0.1, -0.9, brow) + 0.018 * Math.sin(i * 7.1);
    const tone = 0.88 + 0.24 * ((i * 0.618) % 1);
    f.tube([p, add(add(p, lie, len * 0.5), [0, 0.006, 0]), add(p, unit(add(lie, [0, -0.1, -0.12])), len)], (t) => 0.0165 * bold * (1 - t * 0.94), 6, {
      color: (x, yy, z) => shade(mixRgb(root, fine, ease(0.1, 1, Math.hypot(x - p[0], yy - p[1], z - p[2]) / len) * 0.9), tone),
      bone: loose,
      rough: 0.4,
      soft: 0.35,
    });
  }
  for (const s of SIDES) {
    // small round ears, just clear of the quills
    const at = skin(s * 0.92, 0.72, 0.012);
    f.ball(0.05, 0.052, 0.024, 14, { color: fur, bone: HEAD, at, rot: [-0.18, s * 0.5, -s * 0.35], rough: 0.6, soft: 0.45 });
    f.ball(0.031, 0.033, 0.02, 12, { color: "#f29ad0", bone: HEAD, at: add(at, [s * 0.006, 0, 0.011]), rot: [-0.18, s * 0.5, -s * 0.35], rough: 0.6 });
  }
  patch(f, skin, 0, 0.1, 0.115, 0.1, 0.022, { color: "#2a1440", bone: HEAD, rough: 0.2 });
  deadpan(f, 1, skin, { lid: "#a583ec", wide: 0.62, low: -0.2, r: 0.0175 });
  legs(f, 1, 0.2, [0.07, 0.054], (_, y) => mixRgb(lin("#4b2f92"), fur, ease(0.03, 0.15, y)), { color: "#432787", toes: "#53349c", w: 0.06, claws: true });
  // a stub of a tail among the quills
  f.ball(0.034, 0.03, 0.06, 10, { color: fur, bone: TAIL, at: [0, 0.27, -0.38], rough: 0.6, soft: 0.4 });
}

function moyaki(f: Form) {
  const fur = lin("#8158e0");
  const pale = lin("#b592fa");
  const dusk = lin("#5a35b4");
  const rose = "#ff5cb4";
  const C: V3 = [0, 0.32, -0.035];
  const R: V3 = [0.192, 0.186, 0.35];
  const warp: Warp = (p) => {
    // a cat in front, a fish behind
    const t = p[2] / R[2];
    const thin = 1 - 0.42 * ease(-0.05, -1, t);
    p[0] *= thin;
    p[1] = p[1] * thin + 0.035 * ease(-0.2, -1, t);
  };
  const nod: Hold = (_, y, z) => (z < -0.2 ? [BODY, TAIL, ease(-0.24, -0.4, z) * 0.85] : [BODY, HEAD, ease(0.04, 0.19, z + (y - 0.32) * 0.2)]);
  const skin = egg(f, C, R, 34, { color: (_, y, z) => mixRgb(mixRgb(dusk, fur, ease(-0.17, 0.04, y)), pale, Math.max(ease(0.1, 0.3, z) * 0.5, ease(-0.02, -0.15, y) * ease(-0.2, 0.1, z) * 0.75)), bone: nod, rough: 0.42, soft: 0.42 }, warp);
  // three slanting stripes a side, and scales between them
  for (const s of SIDES) {
    for (const [i, a] of [1.42, 1.86, 2.24].entries())
      band(f, skin, Array.from({ length: 9 }, (_, j) => [s * (a - 0.16 + j * 0.05), 0.98 - j * 0.19] as const), (t) => (0.036 - i * 0.005) * (0.25 + 0.75 * Math.sin(Math.PI * clamp(t, 0.05, 0.95)) ** 0.6), 0.0035, { color: i % 2 ? "#ff9ade" : "#f0369f", bone: nod, rough: 0.35 });
    if (f.q > 0.5)
      for (let row = 0; row < 3; row++)
        for (let k = 0; k < 3 - (row % 2); k++) {
          const a = s * (1.66 + row * 0.39);
          const e = 0.72 - k * 0.33 - (row % 2) * 0.17;
          line(f, skin, [-1, -0.5, 0, 0.5, 1].map((t) => [a + s * (0.055 - 0.075 * t * t), e + t * 0.115] as const), 0.0046, { color: "#3f2188", bone: nod, rough: 0.6 }, 0.0005, 5);
        }
  }
  // cat ears that bend, pink inside
  const ear: Hold = (_, y) => [HEAD, SOFT, ease(0.47, 0.64, y)];
  for (const s of SIDES) {
    const at: V3 = [s * 0.108, 0.445, 0.085];
    const rot: V3 = [-0.06, s * 0.3, -s * 0.27];
    leaf(f, 0.215, 0.078, 0.036, -0.012, 14, { color: (_, y) => mixRgb(fur, dusk, ease(0.1, 0.2, y) * 0.5), bone: ear, at, rot, rough: 0.5, soft: 0.45 }, 0.22);
    leaf(f, 0.15, 0.046, 0.022, -0.006, 12, { color: "#ff93cc", bone: ear, at: add(at, [s * 0.008, 0.026, 0.022]), rot, rough: 0.55, soft: 0.2 }, 0.22);
  }
  patch(f, skin, 0, 0.1, 0.1, 0.075, 0.016, { color: "#ff79b6", bone: HEAD, rough: 0.25 });
  deadpan(f, 2, skin, { lid: "#9b75f0", wide: 0.6, low: -0.17, r: 0.0145 });
  legs(f, 2, 0.21, [0.056, 0.042], (_, y) => mixRgb(dusk, fur, ease(0.03, 0.18, y)), { color: "#6a44c8", toes: "#8f68ea", w: 0.05 });
  // the tail: two lobes, rose with a dark rim (the rose leaf is the fatter, so it shows on both sides)
  const swish: Hold = (_x, _y, z) => (z > -0.36 ? [BODY, TAIL, ease(-0.27, -0.36, z)] : [TAIL, TIP, ease(-0.38, -0.5, z)]);
  for (const s of SIDES) {
    const d = unit([0, 0.86 * s + 0.1, -0.86]);
    // lying in the plane of the fish: its flat faces look left and right
    const lobe = (len: number, w: number, thick: number, from: number, color: Paint, rough: number) => {
      const n = f.n(12, 7);
      const across = unit(cross([1, 0, 0], d));
      const rows = [0, 0.12, 0.28, 0.45, 0.62, 0.78, 0.9].map((t) => {
        const k = t < 0.45 ? 0.42 + 0.58 * Math.sin((t / 0.45) * (Math.PI / 2)) : Math.cos(((t - 0.45) / 0.55) * (Math.PI / 2)) ** 0.7;
        const c = add(add([0, 0.352, -0.34], d, from + len * t), across, -s * 0.035 * t * t);
        return Array.from({ length: n }, (_, i): V3 => {
          const a = (i / n) * Math.PI * 2;
          return add(add(c, [1, 0, 0], Math.cos(a) * thick * k), across, Math.sin(a) * w * k);
        });
      });
      f.sheet(rows, { color, bone: swish, rough, soft: 0.4 }, { loop: true, lo: add([0, 0.352, -0.34], d, from), hi: add(add([0, 0.352, -0.34], d, from + len), across, -s * 0.035) });
    };
    lobe(0.255, 0.074, 0.017, 0, dusk, 0.45);
    lobe(0.2, 0.05, 0.023, 0.026, rose, 0.4);
  }
}

/** the ball: eight panels, rose and cream, with gold buttons at its poles */
export function ball(f: Form) {
  const R = BALL_R;
  const n = f.n(5, 3);
  const m = f.n(18, 8);
  for (let i = 0; i < 8; i++)
    f.sheet(
      Array.from({ length: m + 1 }, (_, j) => {
        const e = -1.44 + (j / m) * 2.88;
        return Array.from({ length: n + 1 }, (_, k): V3 => {
          const a = ((i + k / n) / 8) * Math.PI * 2;
          return [Math.sin(a) * Math.cos(e) * R, Math.sin(e) * R, Math.cos(a) * Math.cos(e) * R];
        });
      }),
      { color: i % 2 ? "#fff3df" : "#ff3fa6", bone: 0, rough: 0.16 },
    );
  for (const s of [1, -1]) f.ball(0.034, 0.012, 0.034, 14, { color: "#ffc95c", bone: 0, at: [0, s * (R - 0.004), 0], rough: 0.25, metal: 0.6 });
}

export const critter = (f: Form, i: number) => [chog, molandak, moyaki][i](f);
