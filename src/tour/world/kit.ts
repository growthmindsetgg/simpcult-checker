/**
 * The builder's bench. A room is dozens of small parts, but the graphics card should see a handful of
 * meshes, so every part is poured into one of four buckets per room:
 *   matte  walls, cloth, paint: unlit, with the light worked out here once and kept in the vertices
 *   gloss  lacquer, leather, stone: lit live (it has to shine as you walk past)
 *   brass  the same, as metal
 *   glow   neon, bulbs, light strips: above 1 so they bloom where there's bloom
 * The baked light is why the rooms can have thirty lamps each on a phone: they cost nothing per frame.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  LatheGeometry,
  Matrix4,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";

export type V3 = readonly [number, number, number];
export type Bucket = "matte" | "gloss" | "brass" | "glow";
export const BUCKETS: readonly Bucket[] = ["matte", "gloss", "brass", "glow"];

/** a lamp: a point, or a strip from a to b. `down` narrows it to a downlight (the cosine of its edge) */
export type Lamp = { a: V3; b?: V3; color: string; power: number; reach: number; down?: number };
export type Box6 = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
export type Light = {
  lamps: readonly Lamp[];
  /** light from everywhere: on things facing up, and facing down */
  up: string;
  under: string;
  ambient: number;
  /** the room's own walls: corners and skirtings darken toward them */
  room?: Box6;
};

const hexCache = new Map<string, readonly [number, number, number]>();
/** "#rrggbb" → linear rgb */
export function lin(hex: string): readonly [number, number, number] {
  let c = hexCache.get(hex);
  if (!c) {
    const k = new Color(hex);
    c = [k.r, k.g, k.b];
    hexCache.set(hex, c);
  }
  return c;
}

export type Baker = (p: Vector3, n: Vector3, out: [number, number, number]) => void;
/** the light arriving at a point facing n: ambient, every lamp, and the dark of the corners */
export function baker(light: Light): Baker {
  const up = lin(light.up);
  const under = lin(light.under);
  const lamps = light.lamps.map((l) => ({ ...l, rgb: lin(l.color), b: l.b ?? l.a }));
  const r = light.room;
  return (p, n, out) => {
    const k = n.y * 0.5 + 0.5;
    let R = (under[0] + (up[0] - under[0]) * k) * light.ambient;
    let G = (under[1] + (up[1] - under[1]) * k) * light.ambient;
    let B = (under[2] + (up[2] - under[2]) * k) * light.ambient;
    for (const l of lamps) {
      const ex = l.b[0] - l.a[0];
      const ey = l.b[1] - l.a[1];
      const ez = l.b[2] - l.a[2];
      const ee = ex * ex + ey * ey + ez * ez;
      let t = ee > 0 ? ((p.x - l.a[0]) * ex + (p.y - l.a[1]) * ey + (p.z - l.a[2]) * ez) / ee : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const lx = l.a[0] + ex * t - p.x;
      const ly = l.a[1] + ey * t - p.y;
      const lz = l.a[2] + ez * t - p.z;
      const d = Math.sqrt(lx * lx + ly * ly + lz * lz) + 1e-4;
      // wrapped a little: soft lamps in a room full of bounce light
      const lam = ((n.x * lx + n.y * ly + n.z * lz) / d + 0.22) / 1.22;
      if (lam <= 0) continue;
      let a = (l.power * lam) / (1 + (d / l.reach) ** 2);
      if (l.down !== undefined) {
        const c = (ly / d - l.down) / (1 - l.down);
        a *= c <= 0 ? 0 : c >= 0.5 ? 1 : c * 2 * (2 - c * 2);
      }
      R += a * l.rgb[0];
      G += a * l.rgb[1];
      B += a * l.rgb[2];
    }
    if (r) {
      // how close the nearest walls are, leaving out the one this point is on
      const occ = (d: number) => (d < 0.02 || d > 1.6 ? 0 : 0.34 * Math.exp(-d / 0.32));
      const ao = (1 - occ(p.x - r.x0)) * (1 - occ(r.x1 - p.x)) * (1 - occ(p.y - r.y0)) * (1 - occ(r.y1 - p.y)) * (1 - occ(p.z - r.z0)) * (1 - occ(r.z1 - p.z));
      R *= ao;
      G *= ao;
      B *= ao;
    }
    out[0] = R;
    out[1] = G;
    out[2] = B;
  };
}

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
}

export type Place = { at?: V3; rot?: V3; scale?: V3 | number };
export type Part = Place & {
  bucket?: Bucket;
  /** matte only: skip the lamps (already the colour it should be) */
  flat?: boolean;
  /** multiply the colour by height or place: a cheap gradient */
  tint?: (p: Vector3, n: Vector3) => number;
};
/** a rectangle of an atlas, in uv: u0, v0 (bottom), u1, v1 (top) */
export type UvRect = readonly [number, number, number, number];

const M = new Matrix4();
const Q = new Quaternion();
const E = new Euler();
const vp = new Vector3();
const vn = new Vector3();
const out: [number, number, number] = [0, 0, 0];

export function matrixOf(p: Place): Matrix4 {
  const s = p.scale ?? 1;
  const [x, y, z] = p.at ?? [0, 0, 0];
  const [rx, ry, rz] = p.rot ?? [0, 0, 0];
  Q.setFromEuler(E.set(rx, ry, rz, "YXZ"));
  return M.compose(new Vector3(x, y, z), Q, typeof s === "number" ? new Vector3(s, s, s) : new Vector3(...s));
}

export class Builder {
  private bufs: Record<Bucket, Buf> = { matte: new Buf(), gloss: new Buf(), brass: new Buf(), glow: new Buf() };
  /** signs and pictures, by atlas */
  private quads = new Map<string, Buf>();
  private bake: Baker;
  /** everything added while this is set is moved by it: one prop, built around its own middle */
  private frame: Matrix4 | null = null;

  constructor(light: Light) {
    this.bake = baker(light);
  }

  /** build something around its own origin, then stand it in the room */
  within(p: Place, fn: () => void) {
    const before = this.frame;
    const m = matrixOf(p).clone();
    this.frame = before ? before.clone().multiply(m) : m;
    fn();
    this.frame = before;
  }

  /** pour a geometry in (it is thrown away) */
  add(g: BufferGeometry, color: string | V3, part: Part = {}): this {
    const bucket = part.bucket ?? "matte";
    const buf = this.bufs[bucket];
    let m = matrixOf(part).clone();
    if (this.frame) m = this.frame.clone().multiply(m);
    g.applyMatrix4(m);
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const base = buf.pos.length / 3;
    const c = typeof color === "string" ? lin(color) : color;
    for (let i = 0; i < pos.count; i++) {
      vp.fromBufferAttribute(pos, i);
      vn.fromBufferAttribute(nor, i).normalize();
      buf.pos.push(vp.x, vp.y, vp.z);
      buf.nor.push(vn.x, vn.y, vn.z);
      const k = part.tint ? part.tint(vp, vn) : 1;
      if (bucket === "matte" && !part.flat) {
        this.bake(vp, vn, out);
        buf.col.push(c[0] * out[0] * k, c[1] * out[1] * k, c[2] * out[2] * k);
      } else buf.col.push(c[0] * k, c[1] * k, c[2] * k);
    }
    // a mirrored part would turn inside out: keep its faces facing out
    const flip = m.determinant() < 0;
    const tri = (a: number, b: number, d: number) => (flip ? buf.idx.push(base + a, base + d, base + b) : buf.idx.push(base + a, base + b, base + d));
    if (g.index) for (let i = 0; i < g.index.count; i += 3) tri(g.index.getX(i), g.index.getX(i + 1), g.index.getX(i + 2));
    else for (let i = 0; i < pos.count; i += 3) tri(i, i + 1, i + 2);
    g.dispose();
    return this;
  }

  box(w: number, h: number, d: number, color: string | V3, part: Part = {}, seg: V3 = [1, 1, 1]) {
    return this.add(new BoxGeometry(w, h, d, seg[0], seg[1], seg[2]), color, part);
  }
  /** a box with its long edges softened: enough for furniture seen from a metre away */
  slab(w: number, h: number, d: number, r: number, color: string | V3, part: Part = {}) {
    return this.add(roundedBox(w, h, d, r), color, part);
  }
  cyl(rTop: number, rBottom: number, h: number, color: string | V3, part: Part = {}, seg = 24, open = false) {
    return this.add(new CylinderGeometry(rTop, rBottom, h, seg, 1, open), color, part);
  }
  ball(r: number, color: string | V3, part: Part = {}, seg = 16) {
    return this.add(new SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7))), color, part);
  }
  capsule(r: number, len: number, color: string | V3, part: Part = {}, seg = 12) {
    return this.add(new CapsuleGeometry(r, len, 4, seg), color, part);
  }
  ring(r: number, tube: number, color: string | V3, part: Part = {}, seg = 48, sides = 8, arc = Math.PI * 2) {
    return this.add(new TorusGeometry(r, tube, sides, seg, arc), color, part);
  }
  /** a turned shape: [radius, height] from the bottom up */
  lathe(profile: readonly (readonly [number, number])[], color: string | V3, part: Part = {}, seg = 32) {
    return this.add(new LatheGeometry(profile.map(([r, y]) => new Vector2(Math.max(r, 1e-4), y)), seg), color, part);
  }
  tube(points: readonly V3[], r: number, color: string | V3, part: Part = {}, seg = 24, closed = false, sides = 6) {
    return this.add(new TubeGeometry(new CatmullRomCurve3(points.map((p) => new Vector3(...p)), closed), seg, r, sides, closed), color, part);
  }
  extrude(shape: Shape, depth: number, color: string | V3, part: Part = {}, bevel = 0, curve = 24) {
    return this.add(
      new ExtrudeGeometry(shape, { depth, curveSegments: curve, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1 }),
      color,
      part,
    );
  }

  /**
   * A wall: a grid from `o` along `u` and `v` (its front is u × v), with enough vertices for the baked
   * light to show. `push(s, t)` moves points along the normal (curtain folds, padding).
   */
  wall(o: V3, u: V3, v: V3, nu: number, nv: number, color: string | V3, part: Part = {}, push?: (s: number, t: number) => number) {
    const U = new Vector3(...u);
    const V = new Vector3(...v);
    const N = U.clone().cross(V).normalize();
    const pos: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const s = i / nu;
        const t = j / nv;
        const k = push ? push(s, t) : 0;
        pos.push(o[0] + U.x * s + V.x * t + N.x * k, o[1] + U.y * s + V.y * t + N.y * k, o[2] + U.z * s + V.z * t + N.z * k);
      }
    const w = nu + 1;
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = j * w + i;
        idx.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return this.add(g, color, part);
  }

  /** a velvet curtain along a wall: folds in the cloth, deeper at the hem */
  drape(o: V3, u: V3, h: number, color: string, folds: number, depth = 0.09, part: Part = {}) {
    const wob = (s: number) => Math.sin(s * Math.PI * 2 * folds) + 0.35 * Math.sin(s * Math.PI * 2 * folds * 0.5 + 1.3);
    return this.wall(o, u, [0, h, 0], folds * 8, 7, color, { tint: (p, n) => 0.72 + 0.5 * Math.max(0, n.y * 0.4 + Math.abs(n.x + n.z) * 0.3), ...part }, (s, t) => depth * (0.62 + 0.38 * (1 - t)) * (0.75 + 0.5 * wob(s)));
  }

  /** a flat picture from an atlas, centred at `at`, facing +z before `rot`. `bright` lifts it (neon signs) */
  quad(atlas: string, uv: UvRect, w: number, h: number, part: Place & { bright?: number; tint?: string } = {}) {
    let buf = this.quads.get(atlas);
    if (!buf) this.quads.set(atlas, (buf = new Buf()));
    let m = matrixOf(part).clone();
    if (this.frame) m = this.frame.clone().multiply(m);
    const base = buf.pos.length / 3;
    const k = part.bright ?? 1;
    const c = part.tint ? lin(part.tint) : [1, 1, 1];
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      vp.set((sx * w) / 2, (sy * h) / 2, 0).applyMatrix4(m);
      buf.pos.push(vp.x, vp.y, vp.z);
      buf.uv.push(sx < 0 ? uv[0] : uv[2], sy < 0 ? uv[1] : uv[3]);
      buf.col.push(c[0] * k, c[1] * k, c[2] * k);
    }
    buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  geometry(b: Bucket): BufferGeometry | null {
    const buf = this.bufs[b];
    if (!buf.idx.length) return null;
    const g = finish(buf);
    if (b === "gloss" || b === "brass") g.setAttribute("normal", new BufferAttribute(new Float32Array(buf.nor), 3));
    return g;
  }
  quadGeometry(atlas: string): BufferGeometry | null {
    const buf = this.quads.get(atlas);
    if (!buf) return null;
    const g = finish(buf);
    g.setAttribute("uv", new BufferAttribute(new Float32Array(buf.uv), 2));
    return g;
  }
}

function finish(buf: Buf): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(buf.pos), 3));
  g.setAttribute("color", new BufferAttribute(new Float32Array(buf.col), 3));
  g.setIndex(buf.pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(buf.idx), 1) : new BufferAttribute(new Uint16Array(buf.idx), 1));
  g.computeBoundingSphere();
  return g;
}

/** a box with rounded vertical edges and a small bevel top and bottom */
export function roundedBox(w: number, h: number, d: number, r: number, curve = 4): BufferGeometry {
  const s = roundedRect(w - r * 0.6, d - r * 0.6, r);
  const b = Math.min(r * 0.3, h * 0.3);
  const g = new ExtrudeGeometry(s, { depth: h - b * 2, curveSegments: curve, bevelEnabled: true, bevelThickness: b, bevelSize: r * 0.3, bevelSegments: 2, steps: 1 });
  g.translate(0, 0, b - h / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}
export function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}
