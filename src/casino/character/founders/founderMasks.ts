/**
 * The masks for Keone's outfit layer (outfit.ts): Keone, James, Eunice, Bill Monday, John W Rich Kid
 * and Emo (an original character, nobody's portrait). Oversized costume masks built in code: a
 * sculpted shell painted from one shared canvas, a wig that covers his own hair, ears, a brass edge
 * and a strap whose nameplate faces the hero camera (which sees him 3/4 from behind). No downloaded
 * images, models or photos.
 *
 * Same rules as the masks before them: every mask is a hidden group on the head mesh, four shared
 * materials, one canvas whose texture binding never changes, so wearing one compiles nothing.
 * Geometry is built the first time a mask is worn (a few ms each); `prime` puts one hidden triangle
 * per material on the head up front, so the stage's precompile sees every program.
 */
import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  SphereGeometry,
  TorusGeometry,
  Uint32BufferAttribute,
  type Material,
  type Object3D,
} from "three";
import { EMO, EUNICE, HAIRLINE, JAMES, KEONE, RICHKID } from "./faces";
import { TEX, cx, cy, paintFace, paintPlate, type Ctx, type FacePaint } from "./paint";
import { base, clamp, front, keys, lerp, lips, point, sstep, type Face, type V3 } from "./sculpt";

export const FOUNDER_MASKS = [
  { id: "keone", label: "Keone" },
  { id: "james", label: "James" },
  { id: "eunice", label: "Eunice" },
  { id: "bill", label: "Bill Monday" },
  { id: "wrichkid", label: "John W Rich Kid" },
  { id: "emo", label: "Emo" },
] as const;
export type FounderMaskId = (typeof FOUNDER_MASKS)[number]["id"];

// ── small mesh helpers ──────────────────────────────────────────────────────

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const rgb = (hex: string): V3 => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** one growing vertex-coloured mesh */
class Shape {
  p: number[] = [];
  c: number[] = [];
  uv: number[] = [];
  i: number[] = [];
  vert(p: V3, c: V3, u = 0, v = 0) {
    this.p.push(...p);
    this.c.push(...c);
    this.uv.push(u, v);
    return this.p.length / 3 - 1;
  }
  grid(nu: number, nv: number, f: (u: number, v: number) => { p: V3; c?: V3; uv?: [number, number] }, flip = false) {
    const o = this.p.length / 3;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const r = f(i / nu, j / nv);
        this.vert(r.p, r.c ?? [1, 1, 1], r.uv?.[0], r.uv?.[1]);
      }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = o + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
        if (flip) this.i.push(a, c, b, b, c, d);
        else this.i.push(a, b, c, b, d, c);
      }
  }
  /** a tube along points; r(t) its half width, flat its thickness ratio */
  tube(pts: V3[], r: (t: number) => number, col: V3 | ((t: number) => V3), sides = 5, flat = 1, side: V3 = [1, 0, 0]) {
    const o = this.p.length / 3, n = pts.length;
    let sd = side;
    for (let j = 0; j < n; j++) {
      const t = unit(sub(pts[Math.min(n - 1, j + 1)], pts[Math.max(0, j - 1)]));
      const nn = unit(cross(t, sd));
      sd = unit(cross(nn, t));
      const k = r(j / (n - 1)), c = typeof col === "function" ? col(j / (n - 1)) : col;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.vert(add(add(pts[j], sd, Math.cos(a) * k), nn, Math.sin(a) * k * flat), c);
      }
    }
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < sides; i++) {
        const a = o + j * sides + i, b = o + j * sides + ((i + 1) % sides), c = a + sides, d = b + sides;
        this.i.push(a, c, b, b, c, d);
      }
  }
  /** folds a three.js primitive in, in one colour */
  prim(g: BufferGeometry, hex: string, m: Matrix4) {
    const o = this.p.length / 3, c = rgb(hex);
    g.applyMatrix4(m);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) this.vert([pos.getX(i), pos.getY(i), pos.getZ(i)], c);
    const ix = g.getIndex();
    for (let i = 0; i < (ix ? ix.count : pos.count); i++) this.i.push(o + (ix ? ix.getX(i) : i));
    g.dispose();
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(this.p, 3));
    g.setAttribute("color", new Float32BufferAttribute(this.c, 3));
    g.setAttribute("uv", new Float32BufferAttribute(this.uv, 2));
    g.setIndex(new Uint32BufferAttribute(this.i, 1));
    g.computeVertexNormals();
    return g;
  }
}
const at = (x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) =>
  new Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new Matrix4().makeRotationY(ry))
    .multiply(new Matrix4().makeRotationX(rx))
    .multiply(new Matrix4().makeRotationZ(rz))
    .multiply(new Matrix4().makeScale(sx, sy, sz));

// ── the people ──────────────────────────────────────────────────────────────

type HairKind = "spikes" | "crop" | "long" | "side" | "fringe";
type Spec = {
  face: Face;
  paint: FacePaint;
  /** sculpt units → head-mesh metres: his big toy head is wider and flatter than a real one */
  k: V3;
  hair: { kind: HairKind; a: string; b: string; grey?: string; lift: number; streak?: string };
  ears?: { hex: string; warm: string; h: number; out: number };
  plate: [text: string, bg: string, ink: string];
};

const SPECS: Record<Exclude<FounderMaskId, "bill">, Spec> = {
  keone: {
    face: KEONE,
    k: [0.203, 0.142, 0.182],
    paint: {
      base: "#d89a76", pale: "#e4ae8b", warm: "#cc6652", shade: "#8e523d", lip: "#c4645c", lash: "#1c100c",
      blush: 0.36, nose: 0.34, under: 0.3, liner: 1, lipK: 0.85, stubble: "#5c4034",
      brow: { path: [[0.26, 0.32], [0.5, 0.375], [0.78, 0.385], [1.0, 0.3]], t: 0.092, hex: "#1d1614", hex2: "#3b2b25", n: 170 },
      spots: [[-0.25, 0.14, 0.022], [0.22, 0.14, 0.02], [-0.56, -0.24, 0.02], [1.08, -0.95, 0.03], [0.84, -1.5, 0.026]],
    },
    hair: { kind: "spikes", a: "#0a090d", b: "#1f1e27", grey: "#74767f", lift: 0.026 },
    ears: { hex: "#d99672", warm: "#c96a54", h: 0.15, out: 0.5 },
    plate: ["KEONE", "#2a0a3a", "#ffe9b8"],
  },
  james: {
    face: JAMES,
    k: [0.232, 0.151, 0.182],
    paint: {
      base: "#dca189", pale: "#e7b49d", warm: "#cf6456", shade: "#a0675a", lip: "#c26a62", lash: "#4a3028",
      blush: 0.42, nose: 0.4, under: 0.42, liner: 0.75, lipK: 0.7,
      brow: { path: [[0.17, 0.17], [0.42, 0.25], [0.7, 0.26], [0.94, 0.1]], t: 0.085, hex: "#a08d7e", hex2: "#d8ccc0", n: 150 },
    },
    hair: { kind: "crop", a: "#b9babf", b: "#eceaea", grey: "#77757a", lift: 0.022 },
    ears: { hex: "#eba791", warm: "#dd5f52", h: 0.18, out: 0.85 },
    plate: ["JAMES", "#23262c", "#f4f1ea"],
  },
  eunice: {
    face: EUNICE,
    k: [0.226, 0.15, 0.182],
    paint: {
      base: "#e0a582", pale: "#eebd9d", warm: "#dc6a5e", shade: "#99593f", lip: "#d2555f", lash: "#0c0606",
      blush: 0.44, nose: 0.12, under: 0.12, liner: 1.15, lipK: 0.95, lashes: true,
      brow: { path: [[0.25, 0.3], [0.5, 0.39], [0.76, 0.41], [1.0, 0.25]], t: 0.074, hex: "#160e0d", hex2: "#33231f", n: 150 },
    },
    hair: { kind: "long", a: "#08080c", b: "#1d1e28", lift: 0.01 },
    plate: ["EUNICE", "#ff4fa3", "#fff4fa"],
  },
  wrichkid: {
    face: RICHKID,
    k: [0.215, 0.145, 0.182],
    paint: {
      base: "#e7ae8c", pale: "#f3c5a6", warm: "#e06d5a", shade: "#a5624a", lip: "#cf6660", lash: "#5a3a22",
      blush: 0.5, nose: 0.3, under: 0.1, liner: 0.8, lipK: 0.6, freckles: "#c07a50", goldTooth: true,
      brow: { path: [[0.24, 0.42], [0.5, 0.52], [0.78, 0.52], [1.0, 0.4]], t: 0.066, hex: "#b98838", hex2: "#e3b960", n: 120, lift: 0.07 },
    },
    hair: { kind: "side", a: "#d9a544", b: "#f7d98a", lift: 0.03 },
    ears: { hex: "#f1b898", warm: "#e77f6c", h: 0.14, out: 0.6 },
    plate: ["JOHN W RICH KID", "#12402a", "#ffe08a"],
  },
  emo: {
    face: EMO,
    k: [0.224, 0.15, 0.182],
    paint: {
      base: "#e6dde2", pale: "#f3edf0", warm: "#c78fa6", shade: "#97839d", lip: "#571c38", lash: "#08060a",
      blush: 0.1, nose: 0.1, under: 0.2, liner: 1.7, lipK: 0.9, lashes: true, kohl: "#0d0a12",
      tear: { x: 0.6, y: -0.3, ink: "#0d0a12", fill: "#a9c4f2" },
      brow: { path: [[0.25, 0.43], [0.5, 0.42], [0.76, 0.35], [0.99, 0.22]], t: 0.052, hex: "#0f0c13", hex2: "#26202e", n: 110 },
    },
    hair: { kind: "fringe", a: "#08070b", b: "#1c1a25", lift: 0.022, streak: "#ff2f9c" },
    plate: ["EMO", "#120e19", "#ff7cc4"],
  },
};

const DEG = Math.PI / 180;
/** where the hair starts round the head (sculpt y at azimuth th): the front line, sideburns, over the ear, nape */
function hairY(id: string, th: number, x: number) {
  const a = Math.abs(th) / DEG;
  const front = HAIRLINE[id]?.(x) ?? 1.15;
  const side = keys([[50, 0.95], [60, 0.55], [68, 0.05], [74, -0.32], [82, -0.34], [90, 0.1], [104, 0.12], [118, -0.4], [132, -0.95], [180, -1.05]], a);
  return front + (side - front) * sstep(46, 58, a);
}
/** the ring parameter at height y for azimuth th */
function vAt(F: Face, th: number, y: number) {
  let lo = 0, hi = 0.9;
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (base(F, th, m)[1] > y) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

function buildPerson(S: Spec, hi: boolean) {
  const { face: F, k, hair: H } = S;
  // (a nose keeps two thirds of its depth: on so wide a head the full length reads as a beak from the side)
  const toy = (p: V3): V3 => [p[0] * k[0], p[1] * k[1] + 0.004, (p[2] < 1.52 ? p[2] : 1.52 + (p[2] - 1.52) * 0.66) * k[2] + 0.018];
  const face = new Shape(), vinyl = new Shape(), hair = new Shape(), brass = new Shape();
  const uv = (x: number, y: number): [number, number] => [cx(x) / TEX.w, 1 - Math.min(cy(y), TEX.strip - 4) / TEX.h];
  const TH = 1.66, V0 = 0.12, V1 = 0.865;

  // the sculpted shell, ear to ear, tucked in under the chin; rows and columns gather on the features
  face.grid(hi ? 72 : 44, hi ? 84 : 50, (u, v) => {
    const s = u * 2 - 1, th = TH * (0.66 * s + 0.34 * s * s * s);
    const vv = V0 + (V1 - V0) * v, b = base(F, th, vv);
    return { p: toy(point(F, th, vv)), uv: uv(b[0], b[1]) };
  }, true);
  // a brass edge down both sides: it is a mask, and it shows
  for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (let i = 0; i <= 22; i++) pts.push(toy(point(F, s * TH, 0.3 + (V1 - 0.3) * (i / 22))));
    brass.tube(pts, () => 0.0065, [1, 1, 1], hi ? 7 : 5);
  }

  // the wig: a cap over the same skull, then locks
  const ca = rgb(H.a), cb = rgb(H.b), cg = H.grey ? rgb(H.grey) : ca;
  const long = H.kind === "long", fringe = H.kind === "fringe";
  const drapes = long || fringe; // hair hangs over the ears: the cap only has to cover the skull above them
  const tone = (th: number, y: number, r: number): V3 => {
    let c = mix(ca, cb, r);
    if (H.kind === "spikes") c = mix(c, cg, sstep(0.95, 0.1, y) * sstep(50 * DEG, 70 * DEG, Math.abs(th)) * sstep(125 * DEG, 95 * DEG, Math.abs(th)) * clamp(r * 1.3 - 0.25, 0, 0.8));
    if (H.kind === "crop") c = mix(c, cg, clamp(sstep(1.0, 0.1, y) * (0.2 + r * 0.7) + 0.25 * sstep(100 * DEG, 160 * DEG, Math.abs(th)), 0, 0.8));
    return c;
  };
  const cap = (th: number, t: number): { p: V3; n: V3; y: number } => {
    const x0 = base(F, th, 0.3)[0];
    const y0 = drapes ? Math.max(hairY(S.face.id, th, x0), 0.3) : hairY(S.face.id, th, x0);
    const v = vAt(F, th, y0) * (1 - t);
    const b = base(F, th, v), p = toy(b);
    const n = unit([p[0] / k[0] ** 2, (p[1] - 0.02) / k[1] ** 2 / 1.4, p[2] / k[2] ** 2]);
    const groove = Math.abs(Math.sin(th * (H.kind === "crop" ? 19 : 12) + Math.sin(b[1] * 5) * 0.8)) ** 0.7;
    const full = H.lift * (0.35 + 0.65 * sstep(0, 0.12, t)) * (H.kind === "side" || drapes ? 1 : 0.55 + 0.45 * sstep(0.2, 1.1, b[1]));
    return { p: add(p, n, 0.004 + full + 0.006 * (groove - 0.5) * sstep(0, 0.1, t) * (1 - sstep(0.8, 1, t))), n, y: b[1] };
  };
  hair.grid(hi ? 96 : 56, hi ? 20 : 13, (u, v) => {
    const th = (u * 2 - 1) * Math.PI, q = cap(th, v);
    return { p: v === 0 ? add(q.p, q.n, -0.03) : q.p, c: tone(th, q.y, hash(Math.floor(u * 96) + 7) * 0.55) };
  });
  /** a lock standing off the wig */
  const stand = (th: number, t: number, i: number, d0: V3, len: number, w: number, bend: V3 = [0, 0, 0]) => {
    const q = cap(th, t), d = unit(d0), pts: V3[] = [];
    for (let j = 0; j <= 3; j++) {
      const f = j / 3;
      pts.push(add(add(add(q.p, q.n, -0.014), d, len * f), bend, f * f * len));
    }
    hair.tube(pts, (f) => w * (1 - f ** 1.7) + 0.0014, tone(th, q.y, hash(i + 40)), 5, 0.7, unit(cross(d, q.n)));
  };
  /** a lock combed along the wig, its tip lifting a touch */
  const lay = (th: number, t: number, i: number, dth: number, dt: number, w: number, lift: number) => {
    const pts: V3[] = [];
    let y = 0;
    for (let j = 0; j <= 5; j++) {
      const f = j / 5, q = cap(th + dth * f, clamp(t + dt * f, 0, 1));
      if (j === 2) y = q.y;
      pts.push(add(q.p, q.n, -0.004 + 0.012 * Math.sin(Math.PI * Math.min(1, f * 1.15)) + lift * f * f));
    }
    hair.tube(pts, (f) => w * Math.sin(Math.PI * clamp(0.2 + f * 0.78, 0, 1)) + 0.001, tone(th, y, hash(i + 40)), 6, 0.42, unit(cross(sub(pts[1], pts[0]), cap(th, t).n)));
  };
  const combed = (n: number, from: number, down: number, w: number, lift: number) => {
    for (let i = 0; i < n; i++) {
      const s = i % 2 ? 1 : -1, th = s * (from + hash(i + 20) * (Math.PI - from)), t = 0.12 + hash(i + 30) * 0.62;
      lay(th, t, i + 700, s * (hash(i + 33) - 0.35) * 0.16, -Math.min(t, down * (0.7 + 0.6 * hash(i + 34))), w * (0.75 + 0.5 * hash(i + 35)), lift);
    }
  };
  /** where a strand hangs (th: 0 front, pi back) from a part at x = px; f: 0 at the part, 1 at the tips */
  const hang = (px: number, drop: number, flare: number) => (th: number, f: number, o: number): V3 => {
    const s = Math.sin(th), c = Math.cos(th);
    const a = clamp(f / 0.42, 0, 1) * (Math.PI / 2), d = clamp((f - 0.42) / 0.58, 0, 1);
    const w = 0.298 + o + 0.018 * sstep(0.1, 0.6, d) + flare * sstep(0.7, 1, d);
    const x0 = px * (1 - Math.abs(c) * 0.5), z0 = clamp(c, -1, 1) * 0.11;
    return [
      x0 + (s * w - x0) * Math.sin(a),
      0.05 + (0.25 + o) * Math.cos(a) - drop * d + 0.012 * Math.sin(th * 9) * d,
      z0 + (c * (0.305 + o) + 0.012 - z0) * Math.sin(a) ** 0.85 - 0.02 * d * Math.max(0, c),
    ];
  };
  if (H.kind === "spikes") {
    combed(hi ? 110 : 60, 0.95, 0.3, 0.017, 0.004);
    const n = hi ? 210 : 120;
    for (let i = 0; i < n; i++) {
      const th = ((i * 2.39996) % (Math.PI * 2)) - Math.PI, t = 0.3 + 0.7 * Math.sqrt((i + 0.5) / n);
      const q = cap(th, t), top = sstep(1.0, 1.55, q.y);
      if (top < 0.12) continue;
      const m = q.n;
      stand(th, t, i, [m[0] * 0.9 + (hash(i) - 0.4) * 1.1, 0.9, m[2] * 0.6 + 0.45 + (hash(i + 300) - 0.5) * 0.8], 0.04 + 0.045 * top * (0.5 + 0.9 * hash(i + 90)), 0.024, [(hash(i + 44) - 0.4) * 0.35, 0.1, 0.15]);
    }
    // the front row, pushed up off the forehead
    for (let i = 0; i < 30; i++) {
      const th = -0.88 + (i / 29) * 1.76, m = cap(th, 0.06).n;
      stand(th, 0.015 + hash(i + 5) * 0.1, i + 500, [m[0] * 0.5 + (hash(i + 60) - 0.35) * 0.9, 1, 0.5], 0.055 + hash(i + 70) * 0.035, 0.024, [0.12, 0, 0.1]);
    }
  } else if (H.kind === "crop") {
    combed(hi ? 130 : 70, 0.95, 0.24, 0.0135, 0.003);
    // the top, brushed forward and a little to his left
    const n = hi ? 150 : 90;
    for (let i = 0; i < n; i++) {
      const th = -1.25 + hash(i) * 2.5, t = 0.2 + hash(i + 300) * 0.72;
      lay(th, t, i, 0.1 + hash(i + 7) * 0.12, -Math.min(t - 0.01, 0.2 + hash(i + 8) * 0.12), 0.0135, 0.009 + 0.008 * hash(i + 9));
    }
    for (let i = 0; i < 34; i++) {
      const th = -0.86 + (i / 33) * 1.72, m = cap(th, 0.04).n;
      stand(th, 0.03 + hash(i + 5) * 0.04, i + 500, [0.35 + (hash(i + 60) - 0.5) * 0.7, 0.75, m[2]], 0.032 + hash(i + 70) * 0.016, 0.0125, [0, -0.25, 0.1]);
    }
  } else if (H.kind === "side") {
    combed(hi ? 90 : 50, 1.0, 0.32, 0.022, 0.003);
    // a neat side part on his right, swept over to his left
    const n = hi ? 120 : 70;
    for (let i = 0; i < n; i++) {
      const th = -0.62 + hash(i) * 1.35, t = 0.05 + hash(i + 300) * 0.7;
      lay(th, t, i, 0.36 + hash(i + 7) * 0.2, -Math.min(t - 0.02, 0.04 + hash(i + 8) * 0.12), 0.024, 0.01);
    }
    for (let i = 0; i < 16; i++) lay(-0.55 + (i / 15) * 1.0, 0.1 + hash(i + 50) * 0.05, i + 900, 0.34, -0.05, 0.03, 0.022);
  } else if (H.kind === "fringe") {
    emoHair(hair, F, toy, (th, t, o) => { const q = cap(th, t); return add(q.p, q.n, o); }, hang(0.09, 0.335, -0.03), { a: ca, b: cb, streak: rgb(H.streak ?? H.b) }, hi);
  } else {
    // long and straight: off a part a little to her left, over the ears and down past the jaw.
    // One curtain wraps the back and sides; strands lie over it from the part to the ends.
    const fall = hang(0.06, 0.43, 0.02);
    const F0 = 1.12; // the curtain's front edge
    hair.grid(hi ? 110 : 64, hi ? 30 : 18, (u, v) => {
      const th = F0 + u * (Math.PI * 2 - 2 * F0), g = Math.abs(Math.sin(u * 46 + Math.sin(v * 4) * 0.7)) ** 0.7;
      return { p: fall(th, 0.06 + v * 0.94, 0.007 * (g - 0.5)), c: mix(ca, cb, hash(Math.floor(u * 110) + 3) * 0.8) };
    }, true);
    const n = hi ? 96 : 54;
    for (let i = 0; i < n; i++) {
      const th = F0 - 0.14 + ((i + hash(i)) / n) * (Math.PI * 2 - 2 * F0 + 0.28), pts: V3[] = [];
      const len = 0.9 + 0.1 * hash(i + 60);
      for (let j = 0; j <= 11; j++) pts.push(fall(th + (hash(i + 21) - 0.5) * 0.06 * (j / 11), (j / 11) * len, 0.006 + 0.006 * hash(i + 31)));
      hair.tube(pts, (f) => 0.021 * Math.sin(Math.PI * clamp(0.16 + f * 0.8, 0, 1)) ** 0.8 + 0.002, mix(ca, cb, hash(i + 11)), 6, 0.36, [Math.cos(th), 0, -Math.sin(th)]);
    }
    // little silver flower studs
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.6;
      brass.prim(new SphereGeometry(0.0085, 10, 8), "#ffffff", at(s * 0.262, -0.105 + Math.sin(a) * 0.009, 0.09 + Math.cos(a) * 0.009));
    }
  }

  // ears
  if (S.ears) {
    const E = S.ears, c0 = rgb(E.hex), c1 = rgb(E.warm);
    for (const s of [-1, 1]) {
      vinyl.grid(hi ? 28 : 16, hi ? 10 : 7, (u, v) => {
        const a = u * Math.PI * 2, py = Math.sin(a) * v, px = Math.cos(a) * v * (0.62 + 0.08 * Math.sin(a));
        const rim = Math.exp(-(((v - 0.86) / 0.13) ** 2)) * 0.2 - 0.3 * Math.exp(-((px + 0.06) ** 2 + (py - 0.02) ** 2) / 0.12) - 0.18 * v ** 9;
        const r = E.h / 2, back = (px + 0.5) * r, o = rim * r;
        const sw = E.out;
        return { p: [s * (0.27 + Math.sin(sw) * back + Math.cos(sw) * o), -0.03 + py * r, 0.012 - Math.cos(sw) * back + Math.sin(sw) * o], c: mix(c1, c0, clamp(rim * 3 + 0.75, 0, 1)) };
      }, s > 0);
    }
  }

  // the strap: under the wig's crown at the back, a brass buckle plate with the name on it
  const sy = drapes ? 0.07 : 0.045;
  const bk = cap(Math.PI, drapes ? 0.4 : 0.55).p, sd = cap(1.75, 0.25).p;
  const rx = drapes ? 0.322 : Math.max(0.3, Math.abs(sd[0]) + 0.02), rz = drapes ? 0.328 : Math.abs(bk[2]) + 0.036;
  const ring = (th: number, y: number, o = 0): V3 => [Math.sin(th) * (rx + o), y, Math.cos(th) * (rz + o) + 0.012];
  const strapHex = S.face.id === "eunice" ? "#ff4fa3" : S.face.id === "wrichkid" ? "#1d6b3a" : S.face.id === "emo" ? "#17131f" : "#3a1466";
  vinyl.grid(hi ? 56 : 32, 1, (u, v) => ({ p: ring(1.42 + u * (Math.PI * 2 - 2.84), sy + (v - 0.5) * 0.04, 0.004), c: rgb(strapHex) }));
  const half = clamp(0.2 + S.plate[0].length * 0.035, 0.36, 0.6);
  face.grid(hi ? 20 : 12, 1, (u, v) => ({ p: ring(Math.PI - half + u * half * 2, sy + (v - 0.5) * 0.074, 0.011), uv: [u, (1 - TEX.strip / TEX.h) * v] }));

  if (S.face.id === "wrichkid") glasses(vinyl, hi);
  if (S.face.id === "wrichkid") collar(vinyl);
  if (S.face.id === "emo") {
    // a small steel ring through the lower lip, turned a little so it reads as a ring from the front
    const lx = 0.17, q = toy(front(F, lx, lips(F, lx)[3] + 0.03));
    vinyl.prim(new TorusGeometry(0.0125, 0.0028, hi ? 10 : 6, hi ? 28 : 18), "#8d93a6", at(q[0], q[1] - 0.004, q[2] + 0.001, 1, 1, 1, 0, 0.85));
    // steel studs along the strap, either side of the plate
    for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
      const p = ring(Math.PI + s * (half + 0.13 + i * 0.17), sy, 0.006);
      vinyl.prim(new SphereGeometry(0.0095, hi ? 10 : 6, hi ? 8 : 5), "#a9afbf", at(...p));
    }
  }
  return { face, vinyl, hair, brass };
}

/**
 * The Emo mask's hair: choppy and black, off a part on the viewer's right. A long fringe is swept right
 * across the brow and hangs over the viewer's left eye, one bright streak in it; razored lengths cover
 * the ears and the nape.
 */
function emoHair(hair: Shape, F: Face, toy: (p: V3) => V3, crown: (th: number, t: number, o: number) => V3, fall: (th: number, f: number, o: number) => V3, C: { a: V3; b: V3; streak: V3 }, hi: boolean) {
  const skull = (th: number, y: number, o: number): { p: V3; n: V3 } => {
    const p = toy(base(F, th, vAt(F, th, y))), n = unit([p[0] / 0.05, (p[1] - 0.02) / 0.032, p[2] / 0.033]);
    return { p: add(p, n, o), n };
  };
  const dark = (i: number) => mix(C.a, C.b, hash(i + 11) * 0.9);
  // the back and sides: one curtain with a ragged hem, then pointed locks over it
  const F0 = 1.1, turn = Math.PI * 2 - 2 * F0;
  hair.grid(hi ? 110 : 64, hi ? 26 : 16, (u, v) => {
    const g = Math.abs(Math.sin(u * 40 + Math.sin(v * 4) * 0.7)) ** 0.7, rag = 0.1 * Math.abs(((u * 23) % 1) * 2 - 1);
    return { p: fall(F0 + u * turn, 0.06 + v * (0.86 - rag), 0.007 * (g - 0.5)), c: mix(C.a, C.b, hash(Math.floor(u * 110) + 3) * 0.7) };
  }, true);
  const n = hi ? 92 : 52;
  for (let i = 0; i < n; i++) {
    const th = F0 - 0.1 + ((i + hash(i)) / n) * (turn + 0.2), len = 0.78 + 0.24 * hash(i + 60), kick = (hash(i + 21) - 0.5) * 0.24, pts: V3[] = [];
    // combed down the skull from the crown, then hanging free below the temples
    for (let j = 0; j <= 14; j++) {
      const f = (j / 14) * len, a = th + kick * f * f, b = sstep(0.28, 0.5, f), o = 0.008 * hash(i + 31);
      const p = crown(a, 0.985 * clamp(1 - f / 0.44, 0, 1), 0.001 + o), q = fall(a, f, 0.006 + o + 0.016 * f ** 4 * hash(i + 77));
      pts.push(add(p, sub(q, p), b));
    }
    hair.tube(pts, (f) => 0.025 * Math.min(1, 0.35 + f * 2) * (1 - f ** 2.6) + 0.0012, dark(i), 6, 0.36, [Math.cos(th), 0, -Math.sin(th)]);
  }
  // the fringe. s: 0 the short end by the part, 1 the long end by the far temple; f: root to tip
  const sweep = (s: number, f: number): [number, number] => {
    const th0 = lerp(0.95, -0.75, s), y0 = lerp(1.5, 1.66, sstep(0, 0.7, s));
    const th1 = keys([[0, 0.1], [0.3, -0.16], [0.6, -0.5], [1, -1.16]], s), y1 = keys([[0, 0.62], [0.2, 0.3], [0.42, -0.42], [0.65, -0.86], [1, -1.05]], s);
    return [lerp(th0, th1, 1 - Math.max(0, 1 - f) ** 1.7), lerp(y0, y1, f ** 1.45)];
  };
  const lift = (f: number) => lerp(0.036, 0.024, sstep(0, 0.5, f)) + 0.012 * Math.sin(Math.PI * f);
  const lit = (s: number) => s > 0.5 && s < 0.64;
  hair.grid(hi ? 40 : 24, hi ? 22 : 14, (u, v) => {
    const [th, y] = sweep(u, v * 0.9);
    return { p: skull(th, y, lift(v * 0.9) - 0.008 - 0.012 * sstep(0.75, 1, v)).p, c: lit(u) ? C.streak : dark(Math.floor(u * 40)) };
  });
  const lock = (path: (f: number) => [number, number], w: number, o: number, c: V3) => {
    const at = [...Array(10)].map((_, j) => skull(...path(j / 9), lift(j / 9) + o));
    hair.tube(at.map((q) => q.p), (f) => w * Math.min(1, 0.4 + f * 2.2) * (1 - f ** 3) + 0.0012, c, 6, 0.34, unit(cross(sub(at[1].p, at[0].p), at[0].n)));
  };
  // from the crown to the fringe's roots, and down to the hairline where the part leaves the scalp bare
  const top = hi ? 34 : 22;
  for (let i = 0; i < top; i++) {
    const th = lerp(-1.15, 1.15, (i + 0.5 * hash(i + 2)) / top), y1 = th > 0.1 ? 1.2 + 0.05 * hash(i + 6) : 1.5;
    lock((f) => [th + 0.1 * f * (hash(i + 4) - 0.5), lerp(1.865, y1, f ** 1.2)], 0.024, -0.012 + 0.004 * hash(i + 12), dark(i + 400));
  }
  const m = hi ? 40 : 26;
  for (let i = 0; i < m; i++) {
    const s = (i + 0.5) / m, reach = 0.93 + 0.12 * hash(i + 5);
    lock((f) => sweep(clamp(s + (hash(i + 9) - 0.5) * 0.05, 0, 1), f * reach), 0.0155, (lit(s) ? 0.012 : 0.002) + 0.007 * hash(i + 15), lit(s) ? mix(C.streak, [1, 1, 1], 0.12 * hash(i)) : dark(i + 200));
  }
  // the short side of the part, tucked back past the open eye
  const r = hi ? 15 : 10;
  for (let i = 0; i < r; i++) {
    const s = i / (r - 1), th1 = lerp(0.86, 1.3, s), y1 = lerp(-0.25, -1.05, s) + 0.2 * (hash(i + 8) - 0.5);
    lock((f) => [lerp(lerp(0.62, 1.0, s), th1, 1 - (1 - f) ** 2.4), lerp(1.76, y1, f ** 1.3)], 0.021, 0.004 * hash(i + 70), dark(i + 300));
  }
}

/** black rectangular frames, temple arms running back to the ears */
function glasses(G: Shape, hi: boolean) {
  const c = rgb("#0c0b10"), z = 0.312;
  for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2, e = 0.42;
      const x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** e * 0.084, y = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** e * 0.042;
      pts.push([s * 0.121 + x, 0.003 + y, z - 0.55 * (Math.abs(s * 0.121 + x)) ** 2]);
    }
    G.tube(pts, () => 0.0105, c, hi ? 8 : 5, 0.8, [0, 0, 1]);
    G.tube([[s * 0.203, 0.022, z - 0.024], [s * 0.262, 0.024, 0.2], [s * 0.298, 0.02, 0.03]], () => 0.008, c, 5);
  }
  G.tube([[-0.04, 0.014, z], [0, 0.024, z + 0.012], [0.04, 0.014, z]], () => 0.0085, c, 6);
}
/** a white collar, a navy lapel and a tie with a gold pin, hung under the chin */
function collar(G: Shape) {
  const y = -0.268, z = 0.2;
  for (const s of [-1, 1]) {
    G.prim(new SphereGeometry(1, 14, 10), "#fbf8f2", at(s * 0.052, y - 0.012, z + 0.018, 0.058, 0.02, 0.018, 0.3, 0, s * -0.75));
    G.prim(new SphereGeometry(1, 14, 10), "#1c2750", at(s * 0.098, y - 0.04, z - 0.012, 0.074, 0.03, 0.02, 0.2, s * 0.35, s * -0.9));
  }
  G.prim(new SphereGeometry(1, 12, 10), "#c22f45", at(0, y - 0.022, z + 0.032, 0.022, 0.018, 0.016));
  G.prim(new SphereGeometry(1, 14, 12), "#c22f45", at(0, y - 0.075, z + 0.022, 0.028, 0.05, 0.012, 0.12));
  G.prim(new SphereGeometry(1, 10, 8), "#f0bf4a", at(0, y - 0.066, z + 0.038, 0.011, 0.011, 0.005));
}

/**
 * Bill Monday: an original cartoon mascot head after the mood of his public avatar (black and white
 * graffiti face, tall red eyes, tongue out, rays, a rainbow). A full helmet: glossy black, white
 * piping, two eye domes above the brow line, a rainbow strap round the back.
 */
function buildBill(hi: boolean) {
  const vinyl = new Shape(), face = new Shape();
  const K = "#0b0a0f", W = "#fbf7ef", RED = "#e3122d";
  const sph = (n = 1) => new SphereGeometry(1, hi ? 28 * n : 18, hi ? 20 * n : 12);
  const A: V3 = [0.292, 0.262, 0.262];
  const C: V3 = [0, 0.012, 0];
  // the helmet: a squashed superellipsoid
  const surf = (th: number, ph: number, o = 0): V3 => {
    const p = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
    const cp = p(Math.cos(ph), 0.82);
    return [C[0] + (A[0] + o) * cp * p(Math.sin(th), 0.9), C[1] + (A[1] + o) * p(Math.sin(ph), 0.88), C[2] + (A[2] + o) * cp * p(Math.cos(th), 0.9)];
  };
  vinyl.grid(hi ? 56 : 34, hi ? 34 : 20, (u, v) => ({ p: surf((u * 2 - 1) * Math.PI, (v - 0.5) * Math.PI * 0.985), c: rgb(K) }));
  // eyes: black domes, white piping, a white eye, a tall red pupil with a bite of light
  for (const s of [-1, 1]) {
    const x = s * 0.112, y = 0.15, z = 0.19, r = s * 0.1;
    vinyl.prim(sph(), K, at(x, y, z, 0.106, 0.166, 0.082, -0.1, r));
    vinyl.prim(new TorusGeometry(1, 0.085, 8, hi ? 48 : 30), W, at(x, y + 0.002, z + 0.034, 0.099, 0.158, 0.1, -0.1, r));
    vinyl.prim(sph(), W, at(x, y - 0.014, z + 0.05, 0.068, 0.12, 0.05, -0.1, r));
    vinyl.prim(sph(), RED, at(x + s * -0.012, y - 0.036, z + 0.076, 0.04, 0.084, 0.032, -0.1, r));
    vinyl.prim(sph(), W, at(x + s * -0.026, y + 0.022, z + 0.1, 0.015, 0.013, 0.01, -0.1, r));
  }
  // the nose: a small black button with a white line
  vinyl.prim(sph(), W, at(0, 0.0, 0.272, 0.036, 0.026, 0.02));
  vinyl.prim(sph(), K, at(0, 0.004, 0.282, 0.028, 0.02, 0.02));
  // the grin: a wide open crescent with white lips, round teeth, then the tongue
  const lipY = (x: number, o: number) => -0.062 + 2.1 * x * x + o * Math.sqrt(Math.max(0, 1 - (x / 0.205) ** 2));
  const on = (x: number, y: number, o: number): V3 => {
    let th = Math.asin(clamp(x / A[0], -1, 1)), ph = Math.asin(clamp((y - C[1]) / A[1], -1, 1));
    for (let i = 0; i < 14; i++) {
      const p = surf(th, ph, o);
      th += (x - p[0]) * 2.4;
      ph += (y - p[1]) * 2.4;
    }
    return surf(th, ph, o);
  };
  vinyl.grid(hi ? 40 : 24, 8, (u, v) => {
    const x = (u * 2 - 1) * 0.203;
    return { p: on(x, lipY(x, 0.012) + (lipY(x, -0.088) - lipY(x, 0.012)) * (1 - v), 0.006), c: rgb("#17060d") };
  });
  for (const o of [0.012, -0.088]) {
    const pts: V3[] = [];
    for (let i = 0; i <= 36; i++) {
      const x = Math.sin(((i / 36) * 2 - 1) * (Math.PI / 2)) * 0.205;
      pts.push(on(x, lipY(x, o), 0.01));
    }
    vinyl.tube(pts, () => 0.0125, rgb(W), hi ? 8 : 5);
  }
  // round bubbles along the top and bottom of the grin, as cheerful as his avatar's
  for (let i = 0; i < 7; i++) {
    const x = -0.15 + (i / 6) * 0.3;
    vinyl.prim(sph(), W, at(...on(x, lipY(x, -0.006), 0.004), 0.021, 0.017, 0.012, 0, x * 2.6));
    if (i < 6 && (i < 2 || i > 4)) vinyl.prim(sph(), W, at(...on(x + 0.025, lipY(x + 0.025, -0.078), 0.004), 0.015, 0.012, 0.01, 0, x * 2.6));
  }
  const tongue: V3[] = [[0.035, -0.11, 0.232], [0.04, -0.118, 0.292], [0.046, -0.152, 0.33], [0.05, -0.204, 0.336], [0.052, -0.252, 0.322]];
  const soft: V3[] = [];
  for (let i = 0; i <= 24; i++) soft.push([0, 1, 2].map((q) => keys(tongue.map((p, j) => [j / 4, p[q]]), i / 24)) as V3);
  vinyl.tube(soft, (t) => 0.056 * Math.sqrt(Math.max(0.0004, 1 - Math.max(0, (t - 0.55) / 0.455) ** 2)), rgb(RED), hi ? 18 : 10, 0.34);
  vinyl.tube(soft.slice(8, 21).map((p) => add(p, [0, 0.004, 0.0185])), () => 0.0035, rgb("#8d0a1c"), 5);
  // rays, round the crown and the back: this is what the hero camera sees
  for (let i = 0; i < 17; i++) {
    const a = i / 17, th = a * Math.PI * 2;
    for (const [ph, len] of i % 2 ? [[0.35, 0.034]] : [[0.78, 0.05]]) {
      if (Math.cos(th) > 0.25) continue;
      const p = surf(th, ph, 0.012), n = unit(sub(p, C));
      vinyl.tube([add(p, n, -0.008), add(p, n, len)], () => 0.0125, rgb(W), hi ? 8 : 6);
      vinyl.prim(new SphereGeometry(0.0125, 8, 6), W, at(...add(p, n, len)));
    }
  }
  // the rainbow: five glossy bands as his strap, the nameplate on top
  ["#ff5d6c", "#ffb03a", "#ffe45e", "#5fe08a", "#5cc3ff", "#b07cff"].forEach((hex, i) => {
    vinyl.grid(hi ? 48 : 28, 2, (u, v) => ({ p: surf(1.35 + u * (Math.PI * 2 - 2.7), 0.13 - (i + v) * 0.052, 0.008 + 0.005 * Math.sin(v * Math.PI)), c: rgb(hex) }), true);
  });
  face.grid(hi ? 20 : 12, 1, (u, v) => {
    const th = Math.PI - 0.62 + u * 1.24;
    return { p: surf(th, -0.075 + (v - 0.5) * 0.3, 0.018), uv: [u, (1 - TEX.strip / TEX.h) * v] };
  });
  return { face, vinyl };
}

// ── the layer ───────────────────────────────────────────────────────────────

export type FounderMasks = {
  /** show one mask, or none */
  wear(id: FounderMaskId | null): void;
  dispose(): void;
};

/**
 * Keeps a mask's direct light under the stage's bloom threshold (scene/Post.tsx, 1.1 linear). The key
 * spot is strong enough to push silver hair, white piping and pale skin past it, where they glow and
 * lose their drawing: above `KNEE` the diffuse light rolls off toward `CEIL` with its hue kept, and
 * the glints (base and clear coat together) stop at `spec`.
 */
const KNEE = 0.34;
const CEIL = 0.72;
function underBloom<M extends MeshStandardMaterial>(m: M, spec: number): M {
  const f = (n: number) => n.toFixed(3);
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      float maskPeak = max(max(reflectedLight.directDiffuse.r, reflectedLight.directDiffuse.g), reflectedLight.directDiffuse.b);
      if (maskPeak > ${f(KNEE)}) reflectedLight.directDiffuse *= (${f(KNEE)} + ${f(CEIL - KNEE)} * (1.0 - exp(-(maskPeak - ${f(KNEE)}) / ${f(CEIL - KNEE)}))) / maskPeak;
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${f(spec)}));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect = min(clearcoatSpecularDirect, max(vec3(${f(spec)}) - reflectedLight.directSpecular, vec3(0.0)));
      #endif
      #ifdef USE_SHEEN
        sheenSpecularDirect = min(sheenSpecularDirect, vec3(${f(spec)}));
      #endif`,
    );
  };
  m.customProgramCacheKey = () => `mask-under-bloom-${spec}`;
  return m;
}

/** builds the mask layer onto the head mesh, hidden */
export function buildFounderMasks(headMesh: Object3D, hi: boolean): FounderMasks {
  const root = new Group();
  root.name = "masks";
  headMesh.add(root);

  const canvas = typeof document === "undefined" ? null : document.createElement("canvas");
  if (canvas) {
    canvas.width = TEX.w;
    canvas.height = TEX.h;
  }
  const map = new CanvasTexture(canvas ?? undefined);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;

  const face = underBloom(new MeshPhysicalMaterial({ map, roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.45 }), 0.1);
  const vinyl = underBloom(new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.22 }), 0.3);
  const hair = underBloom(new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.55, sheen: 0.6, sheenColor: new Color("#56608a"), sheenRoughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.4 }), 0.16);
  const brass = new MeshStandardMaterial({ color: new Color("#e8b850"), metalness: 1, roughness: 0.28 });
  const mats: Record<string, Material> = { face, vinyl, hair, brass };

  // one hidden speck per material, so the stage's precompile meets every program before a mask is worn
  const speck = new Shape();
  for (let i = 0; i < 3; i++) speck.vert([0, i * 1e-5, 0], [1, 1, 1]);
  speck.i.push(0, 1, 2);
  const speckGeo = speck.geometry();
  const prime = new Group();
  prime.visible = false;
  for (const m of Object.values(mats)) prime.add(new Mesh(speckGeo, m));
  root.add(prime);

  const geos: BufferGeometry[] = [speckGeo];
  const built = new Map<FounderMaskId, Group>();
  const own = ["hair", "hairNubs"].map((n) => headMesh.getObjectByName(n));

  const build = (id: FounderMaskId) => {
    const g = new Group();
    g.name = `mask-${id}`;
    const parts: Record<string, Shape> = id === "bill" ? buildBill(hi) : buildPerson(SPECS[id], hi);
    for (const [k, s] of Object.entries(parts)) {
      if (!s.i.length) continue;
      const geo = s.geometry();
      geos.push(geo);
      const m = new Mesh(geo, mats[k]);
      m.castShadow = hi;
      g.add(m);
    }
    root.add(g);
    built.set(id, g);
    return g;
  };
  const paint = (id: FounderMaskId) => {
    const g: Ctx | null | undefined = canvas?.getContext("2d");
    if (!g) return;
    if (id === "bill") paintPlate(g, "BILL MONDAY", "#0b0a0f", "#ffffff");
    else {
      paintFace(g, SPECS[id].face, SPECS[id].paint);
      paintPlate(g, ...SPECS[id].plate);
    }
    map.needsUpdate = true;
  };

  return {
    wear(id) {
      if (id) {
        if (!built.has(id)) build(id);
        paint(id);
      }
      for (const [k, g] of built) g.visible = k === id;
      // the wig (or helmet) replaces his own hair while a mask is on
      for (const h of own) if (h) h.visible = !id;
    },
    dispose() {
      for (const h of own) if (h) h.visible = true;
      root.removeFromParent();
      geos.forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
      map.dispose();
    },
  };
}
