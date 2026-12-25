/**
 * What the people and the animals are modelled with: smooth sheets, lofts and tubes poured into one
 * geometry, each point knowing its colour, its finish and which bones carry it. A whole crowd ends
 * up as one skinned mesh, so it costs one draw however many are in it.
 *
 * `q` is how fine the modelling is: the figure's reflection in the floor is built from the same
 * instructions with fewer points.
 */
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DetachedBindMode,
  Matrix3,
  Matrix4,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  type Texture,
  Vector3,
} from "three";
import { type Place, type V3, lin, matrixOf } from "./kit";

export type Rgb = readonly [number, number, number];
/** a bone, or two and how much of the second */
export type Hold = number | ((x: number, y: number, z: number) => readonly [number, number, number]);
/** a colour, or a colour by place and facing, in the part's own space */
export type Paint = string | Rgb | ((x: number, y: number, z: number, nx: number, ny: number, nz: number) => Rgb);
export type Look = Place & {
  color: Paint;
  bone: Hold;
  /** 0 mirror, 1 chalk */
  rough?: number;
  metal?: number;
  /** cloth and fur catch the light at their edge */
  soft?: number;
  /** the colour takes the picture at this place of it, and this much of it */
  uv?: (x: number, y: number, z: number) => readonly [number, number, number];
  /** false: the picture takes only the light of the room */
  lit?: boolean;
  /** turns the surface inside out */
  flip?: boolean;
};
/** one ring of a loft, lying flat at height y */
export type Ring = {
  y: number;
  rx: number;
  rz: number;
  x?: number;
  z?: number;
  /** 2 is an ellipse, more is squarer */
  n?: number;
  /** nods the ring round x */
  tilt?: number;
  /** the radius and the height by angle: 0 in front, a quarter turn to its left */
  k?: (a: number) => number;
  up?: (a: number) => number;
};

export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
/** 0 at a, 1 at b, easing at both ends; a may be the larger */
export const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const shade = (c: string | Rgb, k: number): Rgb => {
  const [r, g, b] = typeof c === "string" ? lin(c) : c;
  return [r * k, g * k, b * k];
};

/** a smooth line through points sorted by their first number; gives the others at any place between */
export function curve(pts: readonly (readonly number[])[]) {
  const last = pts.length - 1;
  return (t: number): number[] => {
    if (t <= pts[0][0]) return pts[0].slice(1);
    if (t >= pts[last][0]) return pts[last].slice(1);
    let i = 1;
    while (pts[i][0] < t) i++;
    const [p0, p1, p2, p3] = [pts[Math.max(0, i - 2)], pts[i - 1], pts[i], pts[Math.min(last, i + 1)]];
    const h = p2[0] - p1[0];
    const u = (t - p1[0]) / h;
    return p1.slice(1).map((_, k) => {
      const c = k + 1;
      const m1 = p2[0] === p0[0] ? 0 : ((p2[c] - p0[c]) / (p2[0] - p0[0])) * h;
      const m2 = p3[0] === p1[0] ? 0 : ((p3[c] - p1[c]) / (p3[0] - p1[0])) * h;
      return p1[c] + u * (m1 + u * (3 * (p2[c] - p1[c]) - 2 * m1 - m2 + u * (2 * (p1[c] - p2[c]) + m1 + m2)));
    });
  };
}

const vp = new Vector3();
const vn = new Vector3();
const n3 = new Matrix3();

export class Form {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uvs: number[] = [];
  private fin: number[] = [];
  private bones: number[] = [];
  private held: number[] = [];
  private idx: number[] = [];
  /** how fine: may change from one figure to the next */
  q: number;
  /** added to every bone: whose bones these are */
  base = 0;
  constructor(q = 1) {
    this.q = q;
  }
  /** so many points at full detail, fewer in a reflection */
  n(k: number, least = 5) {
    return Math.max(least, Math.round(k * this.q));
  }

  /** rows of points into a smooth surface; `loop` joins each row's end to its start, `lo` and `hi` close it with a point */
  sheet(rows: readonly (readonly V3[])[], look: Look, o: { loop?: boolean; lo?: V3; hi?: V3 } = {}) {
    const w = rows[0].length;
    const p: number[] = [];
    for (const r of rows) for (const v of r) p.push(v[0], v[1], v[2]);
    const tri: number[] = [];
    const wide = o.loop ? w : w - 1;
    for (let j = 1; j < rows.length; j++)
      for (let i = 0; i < wide; i++) {
        const a = (j - 1) * w + i;
        const b = (j - 1) * w + ((i + 1) % w);
        tri.push(a, b, b + w, a, b + w, a + w);
      }
    for (const [end, row, turn] of [
      [o.lo, 0, 1],
      [o.hi, rows.length - 1, 0],
    ] as const) {
      if (!end) continue;
      const c = p.length / 3;
      p.push(end[0], end[1], end[2]);
      for (let i = 0; i < wide; i++) {
        const a = row * w + i;
        const b = row * w + ((i + 1) % w);
        if (turn) tri.push(c, b, a);
        else tri.push(c, a, b);
      }
    }
    this.pour(p, tri, look);
  }

  /** rings stacked from the bottom up (`down`: from the top); closed where asked */
  loft(rings: readonly Ring[], seg: number, look: Look, o: { lo?: boolean; hi?: boolean; down?: boolean } = {}) {
    const list = o.down ? [...rings].reverse() : rings;
    const n = this.n(seg, 6);
    const rows = list.map((r) => {
      const [c, s] = [Math.cos(r.tilt ?? 0), Math.sin(r.tilt ?? 0)];
      return Array.from({ length: n }, (_, i): V3 => {
        const a = (i / n) * Math.PI * 2;
        const e = r.n ?? 2;
        const k = (e === 2 ? 1 : (Math.abs(Math.sin(a)) ** e + Math.abs(Math.cos(a)) ** e) ** (-1 / e)) * (r.k?.(a) ?? 1);
        const z = Math.cos(a) * k * r.rz;
        const y = r.up?.(a) ?? 0;
        return [(r.x ?? 0) + Math.sin(a) * k * r.rx, r.y + y * c - z * s, (r.z ?? 0) + y * s + z * c];
      });
    });
    const mid = (row: readonly V3[]): V3 => {
      const m: [number, number, number] = [0, 0, 0];
      for (const v of row) for (let k = 0; k < 3; k++) m[k] += v[k] / row.length;
      return m;
    };
    this.sheet(rows, look, { loop: true, lo: o.lo ? mid(rows[0]) : undefined, hi: o.hi ? mid(rows[rows.length - 1]) : undefined });
  }

  /** an egg, and anything `warp` makes of it (points come as directions times the radii) */
  ball(rx: number, ry: number, rz: number, seg: number, look: Look, warp?: (p: [number, number, number]) => void, tall = 0.62) {
    const n = this.n(seg, 6);
    const m = Math.max(4, Math.round(n * tall));
    const point = (a: number, f: number): V3 => {
      const p: [number, number, number] = [Math.sin(a) * Math.sin(f) * rx, -Math.cos(f) * ry, Math.cos(a) * Math.sin(f) * rz];
      warp?.(p);
      return p;
    };
    const rows = Array.from({ length: m - 1 }, (_, j) => Array.from({ length: n }, (_, i) => point((i / n) * Math.PI * 2, ((j + 1) / m) * Math.PI)));
    this.sheet(rows, look, { loop: true, lo: point(0, 0), hi: point(0, Math.PI) });
  }

  /** a pipe along a line; `r` may change along it (0..1), `flat` squashes it across its first normal */
  tube(line: readonly V3[], r: number | ((t: number) => number), seg: number, look: Look, o: { loop?: boolean; flat?: number; open?: boolean; first?: V3 } = {}) {
    const pts = line.map((p) => new Vector3(...p));
    const n = this.n(seg, 4);
    const m = pts.length;
    const T = pts.map((_, i) => {
      const a = o.loop ? pts[(i + m - 1) % m] : pts[Math.max(0, i - 1)];
      const b = o.loop ? pts[(i + 1) % m] : pts[Math.min(m - 1, i + 1)];
      return b.clone().sub(a).normalize();
    });
    const N = o.first ? new Vector3(...o.first) : Math.abs(T[0].y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
    const rows: V3[][] = [];
    const B = new Vector3();
    for (let i = 0; i < m; i++) {
      N.addScaledVector(T[i], -N.dot(T[i])).normalize();
      B.crossVectors(T[i], N);
      const k = typeof r === "number" ? r : r(m > 1 ? i / (m - 1) : 0);
      rows.push(
        Array.from({ length: n }, (_, j): V3 => {
          const a = (j / n) * Math.PI * 2;
          const c = Math.cos(a) * k * (o.flat ?? 1);
          const s = Math.sin(a) * k;
          return [pts[i].x + N.x * c + B.x * s, pts[i].y + N.y * c + B.y * s, pts[i].z + N.z * c + B.z * s];
        }),
      );
    }
    if (o.loop) rows.push(rows[0]);
    const cap = !o.loop && !o.open;
    this.sheet(rows, look, { loop: true, lo: cap ? line[0] : undefined, hi: cap ? line[m - 1] : undefined });
  }

  private pour(p: number[], tri: number[], look: Look) {
    const count = p.length / 3;
    // normals from the faces round each point, in the part's own space
    const nn = new Float32Array(p.length);
    for (let i = 0; i < tri.length; i += 3) {
      const [a, b, c] = [tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3];
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const [wx, wy, wz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      for (const k of [a, b, c]) {
        nn[k] += x;
        nn[k + 1] += y;
        nn[k + 2] += z;
      }
    }
    // a seam (first row laid over the last) would show: points in the same place share a normal
    const same = new Map<string, number[]>();
    for (let i = 0; i < count; i++) {
      const key = `${Math.round(p[i * 3] * 2e4)},${Math.round(p[i * 3 + 1] * 2e4)},${Math.round(p[i * 3 + 2] * 2e4)}`;
      const l = same.get(key);
      if (l) l.push(i);
      else same.set(key, [i]);
    }
    for (const l of same.values()) {
      if (l.length < 2) continue;
      const s = [0, 0, 0];
      for (const i of l) for (let k = 0; k < 3; k++) s[k] += nn[i * 3 + k];
      for (const i of l) for (let k = 0; k < 3; k++) nn[i * 3 + k] = s[k];
    }
    const M = matrixOf(look);
    n3.getNormalMatrix(M);
    const turned = M.determinant() < 0 !== !!look.flip;
    const start = this.pos.length / 3;
    const k = look.flip ? -1 : 1;
    const flat: Rgb | null = typeof look.color === "function" ? null : typeof look.color === "string" ? lin(look.color) : look.color;
    const f = [look.rough ?? 0.6, look.metal ?? 0, 0, look.soft ?? 0].map((x) => Math.round(clamp(x) * 255));
    const full = look.lit === false ? 127 : 255;
    for (let i = 0; i < count; i++) {
      const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      const l = Math.hypot(nn[i * 3], nn[i * 3 + 1], nn[i * 3 + 2]) || 1;
      const [nx, ny, nz] = [(nn[i * 3] / l) * k, (nn[i * 3 + 1] / l) * k, (nn[i * 3 + 2] / l) * k];
      const c = flat ?? (look.color as (x: number, y: number, z: number, nx: number, ny: number, nz: number) => Rgb)(x, y, z, nx, ny, nz);
      this.col.push(c[0], c[1], c[2]);
      const u = look.uv?.(x, y, z) ?? [0, 0, 0];
      this.uvs.push(u[0], u[1]);
      vp.set(x, y, z).applyMatrix4(M);
      vn.set(nx, ny, nz).applyMatrix3(n3).normalize();
      this.pos.push(vp.x, vp.y, vp.z);
      this.nor.push(vn.x, vn.y, vn.z);
      this.fin.push(f[0], f[1], u[2] * full, f[3]);
      const h = typeof look.bone === "number" ? ([look.bone, 0, 0] as const) : look.bone(vp.x, vp.y, vp.z);
      const t = Math.round(clamp(h[2]) * 255);
      this.bones.push(this.base + h[0], this.base + h[1], 0, 0);
      this.held.push(255 - t, t, 0, 0);
    }
    for (let i = 0; i < tri.length; i += 3) this.idx.push(start + tri[i], start + tri[i + (turned ? 2 : 1)], start + tri[i + (turned ? 1 : 2)]);
  }

  /** how many corners so far: for drawing only the first few figures */
  get size() {
    return this.idx.length;
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    const at = (name: string, a: BufferAttribute) => g.setAttribute(name, a);
    at("position", new BufferAttribute(new Float32Array(this.pos), 3));
    at("normal", new BufferAttribute(new Float32Array(this.nor), 3));
    at("color", new BufferAttribute(new Float32Array(this.col), 3));
    at("uv", new BufferAttribute(new Float32Array(this.uvs), 2));
    at("aFin", new BufferAttribute(new Uint8Array(this.fin), 4, true));
    at("skinIndex", new BufferAttribute(new Uint8Array(this.bones), 4));
    at("skinWeight", new BufferAttribute(new Uint8Array(this.held), 4, true));
    g.setIndex(new BufferAttribute(this.pos.length / 3 > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    return g;
  }
}

/** lit vinyl, cloth, fur and gold in one material: every point brings its own finish */
export function formMaterial(env: Texture, map: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMap: env, envMapIntensity: 0.85, map });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aFin;\nvarying vec4 vFin;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\n  vFin = aFin;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vFin;")
      .replace("#include <map_fragment>", "")
      .replace("#include <color_fragment>", "diffuseColor.rgb = vColor.rgb * mix(vec3(1.0), texture2D(map, vMapUv).rgb, min(1.0, vFin.z * 2.0));")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vFin.x;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vFin.y;")
      // a picture carries some light of its own: a face must read across the room
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * max(0.0, vFin.z * 2.0 - 1.0) * 0.42;")
      .replace(
        "#include <opaque_fragment>",
        `float fEdge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
        outgoingLight += (diffuseColor.rgb * 0.75 + vec3(0.05, 0.03, 0.09)) * vFin.w * fEdge * fEdge * fEdge;
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => "tour-form";
  return m;
}

/** bones that are simply told where they are, each frame, in the room's own space */
export function makeRig(rest: readonly V3[]) {
  const bones = rest.map(() => {
    const b = new Bone();
    b.matrixAutoUpdate = false;
    return b;
  });
  const skeleton = new Skeleton(
    bones,
    rest.map((p) => new Matrix4().makeTranslation(-p[0], -p[1], -p[2])),
  );
  return {
    skeleton,
    /** the matrix to write for a bone */
    at: (i: number) => bones[i].matrixWorld,
    mesh(g: BufferGeometry, m: MeshStandardMaterial) {
      const s = new SkinnedMesh(g, m);
      // its place comes from the bones alone, so a mirrored copy can share them
      s.bindMode = DetachedBindMode;
      s.bind(skeleton, new Matrix4());
      // whoever moves the bones moves this along, or it would be measured from all of them
      s.boundingSphere = new Sphere();
      return s;
    },
  };
}
export type Rig = ReturnType<typeof makeRig>;
