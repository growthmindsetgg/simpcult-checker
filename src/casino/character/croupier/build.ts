/**
 * The croupiers: one original, stylised vinyl-toy woman built entirely in code (lathes, capsules,
 * spheres, tori, a parametric hair shell), dressed per table by a CroupierLook:
 *   ROULETTE_LOOK   dark high ponytail with curtain bangs, gold hoops, an off-white Simp Cult tee
 *                   with Monad-purple ringer trim
 *   BLACKJACK_LOOK  platinum bob with blunt bangs, the same tee in black with pink ringer trim (a
 *                   light one would bloom under that table's lamp), a tattoo on each forearm
 * The tee is one garment for both: a fitted body falling over the hips, set-in short sleeves with
 * ribbed cuffs, a crew neck, the chest print, a small back print and a mark on each sleeve.
 * No downloaded models, rigs, textures or photos. Fan art, not affiliated with Monad.
 *
 * Proportions: big-head toy, 1.40 m to the crown, shoulders at 0.91 m (FD below). She works behind
 * a table, so the scenes set her floor so the table top meets her hips (see each stage).
 *
 * Geometry is shared per quality tier; materials are shared per look (and per environment map, when
 * a scene binds one explicitly); only the Object3D tree is per instance. Every mesh, light and
 * texture exists from build time on, so a stage's precompile covers her before the first frame.
 *
 * Rig (root at the floor between her feet, facing +Z, +X is her left):
 *   root ─ body ─ hips ─ spine ─ chest ─ neck ─ head ─ headMesh (face, hair, ponytail)
 *                     │                └ shoulderL/R ─ upper ─ fore ─ hand
 *                     └ thighL/R ─ shin ─ foot
 */
import {
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  SRGBColorSpace,
  SphereGeometry,
  SplineCurve,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import type { Quality } from "../../contract";
import { capDirectSpecular } from "@/games/slot/ui/three/materials";
import { hairStrandMap } from "../build";
import { onCalloutFont } from "@/lib/brand/marks";
import { TATTOO_CELLS, TEE_CELLS, drawBlush, drawTattoos, drawTeePrints } from "./prints";

// ── looks ───────────────────────────────────────────────────────────────────

export type CroupierLook = {
  id: string;
  hair: "ponytail" | "bob";
  hairColor: string;
  hairSheen: string;
  skin: string;
  skinShade: string;
  iris: string;
  lips: string;
  /** the Simp Cult tee: cloth, its sheen, the ribbed collar, cuffs and hem, and whether its ink is light */
  tee: { color: string; sheen: string; trim: string; trimSheen: string; dark: boolean };
  /** the dealer's forearm tattoos (prints.ts drawTattoos) */
  tattoos: boolean;
};

export const ROULETTE_LOOK: CroupierLook = {
  id: "roulette",
  hair: "ponytail",
  hairColor: "#1d1216",
  hairSheen: "#6a4a5e",
  skin: "#d9a078",
  skinShade: "#b97f5c",
  iris: "#4a2a1c",
  lips: "#c94a68",
  tee: { color: "#ece6df", sheen: "#ffffff", trim: "#6e54ff", trimSheen: "#c3b6ff", dark: false },
  tattoos: false,
};

export const BLACKJACK_LOOK: CroupierLook = {
  id: "blackjack",
  hair: "bob",
  hairColor: "#eadcc6",
  hairSheen: "#fff6e6",
  skin: "#f0c8a6",
  skinShade: "#d7a582",
  iris: "#5c4a8a",
  lips: "#d2506e",
  tee: { color: "#1d1624", sheen: "#6a5a86", trim: "#ff4fa3", trimSheen: "#ffc4e0", dark: true },
  tattoos: true,
};

// ── body measurements (metres) ──────────────────────────────────────────────

export const FD = {
  ankleH: 0.07,
  shin: 0.23,
  thigh: 0.24,
  thighR: 0.06,
  shinR: 0.05,
  hipX: 0.075,
  hipDrop: 0.055,
  hipsY: 0.58, // hips group height standing
  spineUp: 0.07,
  chestUp: 0.14,
  shoulderX: 0.152,
  shoulderUp: 0.112,
  neckUp: 0.15,
  headUp: 0.03,
  headCenter: 0.2,
  upperArm: 0.2,
  forearm: 0.185,
  handReach: 0.055,
  upperArmR: 0.034,
  forearmR: 0.031,
} as const;
/** shoulder height above her floor, standing upright */
export const SHOULDER_Y = FD.hipsY + FD.spineUp + FD.chestUp + FD.shoulderUp;
/** crown height above her floor (hair included) */
export const CROWN_Y = FD.hipsY + FD.spineUp + FD.chestUp + FD.neckUp + FD.headUp + FD.headCenter + 0.23;
export const ARM_REACH = FD.upperArm + FD.forearm + FD.handReach;

// ── head shape ──────────────────────────────────────────────────────────────

/** the head's profile (radius at height y, head-mesh local): a soft oval, a small rounded chin */
const HEAD_PROFILE: [number, number][] = [
  [0, -0.19],
  [0.085, -0.186],
  [0.145, -0.158],
  [0.182, -0.1],
  [0.197, -0.025],
  [0.195, 0.05],
  [0.178, 0.12],
  [0.128, 0.176],
  [0, 0.2],
];
export const HEAD_W = 1.05;
export const HEAD_D = 0.94;
const HEAD_TOP = 0.2;
/** the widest height of the head (the bob falls straight from here) */
const Y_WIDE = -0.03;

export function headRadius(y: number) {
  const p = HEAD_PROFILE;
  if (y <= p[0][1]) return 0;
  for (let i = 0; i < p.length - 1; i++) {
    const [r0, y0] = p[i];
    const [r1, y1] = p[i + 1];
    if (y >= y0 && y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}
/** z of the face's surface at (x, y), head-mesh local */
export function faceZ(x: number, y: number) {
  const r = headRadius(y);
  const u = x / HEAD_W;
  return HEAD_D * Math.sqrt(Math.max(0, r * r - u * u));
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const R_WIDE = headRadius(Y_WIDE);

// ── hair ────────────────────────────────────────────────────────────────────

/** the hair's lower edge (head-mesh y) round the head; az is 0 at the face, ±π at the nape */
function hairBottom(style: CroupierLook["hair"], az: number) {
  const a = Math.abs(az);
  if (style === "bob") {
    // blunt bangs to the brows, then a sharp drop into a chin-length bob, a touch longer at the front
    const bangs = 0.074 + 0.004 * Math.cos(az * 14);
    const length = -0.16 + 0.025 * sstep(1.2, Math.PI, a) + 0.005 * Math.cos(az * 11);
    return bangs + (length - bangs) * sstep(0.64, 0.86, a);
  }
  // curtain bangs: parted high in the middle, sweeping down past the eyes to frame the cheeks, then
  // tucked up behind the ears and pulled back sleek to the nape (the ponytail ties on above it)
  if (a < 0.8) return 0.138 - 0.088 * sstep(0, 0.8, a);
  if (a < 1.2) return 0.05 - 0.07 * sstep(0.8, 1.12, a) + 0.0 * a;
  if (a < 1.7) return -0.02 + 0.06 * sstep(1.2, 1.55, a);
  return 0.04 - 0.16 * sstep(1.7, 2.6, a);
}

/** hair thickness off the skull at (az, y) */
function hairThick(style: CroupierLook["hair"], az: number, y: number, bottom: number) {
  const a = Math.abs(az);
  const rise = y - bottom;
  const front = 1 - sstep(0.6, 1.1, a);
  if (style === "bob") {
    const top = 0.018;
    const low = 0.018 + 0.004 * sstep(1.2, 2.4, a);
    let t = low + (top - low) * sstep(-0.05, 0.15, y);
    t += 0.004 * front * (1 - sstep(0, 0.03, rise)); // the bangs' blunt edge
    return t;
  }
  // sleek, pulled back: thin on the sides and back, a little lift at the crown, soft bangs
  let t = 0.008 + 0.01 * sstep(0.08, 0.19, y) * (1 - 0.5 * sstep(2, 3, a));
  const frame = sstep(0.55, 0.85, a) * (1 - sstep(1.15, 1.4, a));
  t += 0.012 * front * (1 - sstep(0, 0.05, rise)) + 0.008 * frame * (1 - sstep(0, 0.09, rise));
  return t;
}

/** a point on the hair surface (head-mesh local) for azimuth az and height fraction v (0 edge, 1 crown) */
function hairPoint(style: CroupierLook["hair"], az: number, v: number, out: Vector3) {
  const bottom = hairBottom(style, az);
  const y = bottom + (HEAD_TOP - bottom) * Math.pow(v, 1.08);
  let r = headRadius(Math.min(HEAD_TOP - 1e-4, y));
  if (style === "bob" && y < Y_WIDE) {
    // the bob falls straight past the jaw, curling under a little at the ends
    r = R_WIDE - 0.006 * sstep(Y_WIDE, bottom, y) - 0.012 * sstep(bottom + 0.05, bottom, y);
  }
  const t = hairThick(style, az, y, bottom);
  const sx = Math.sin(az);
  const cz = Math.cos(az);
  if (v >= 1) return out.set(0, HEAD_TOP + t, 0);
  // outward: the profile's own normal (1, −r′) in (radial, y), horizontal below the widest point
  const yy = Math.min(HEAD_TOP - 0.002, y);
  const slope = y > Y_WIDE ? Math.min(14, Math.max(0, -(headRadius(yy + 0.002) - headRadius(yy - 0.002)) / 0.004)) : 0;
  const nx = sx / HEAD_W;
  const nz = cz / HEAD_D;
  const ny = slope * Math.hypot(nx, nz);
  const l = Math.hypot(nx, ny, nz) || 1;
  out.set(HEAD_W * r * sx + (nx / l) * t, y + (ny / l) * t, HEAD_D * r * cz + (nz / l) * t);
  if (style === "bob") {
    // a soft volume over the crown, and the bangs standing a little proud of the forehead
    const front = 1 - sstep(0.5, 0.9, Math.abs(az));
    out.z += 0.006 * front * (1 - sstep(0.07, 0.13, y));
  }
  return out;
}

function hairShell(style: CroupierLook["hair"], nAz: number, nV: number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new Vector3();
  for (let j = 0; j <= nV; j++) {
    const v = j / nV;
    for (let i = 0; i < nAz; i++) {
      const az = -Math.PI + (i / nAz) * Math.PI * 2;
      hairPoint(style, az, v, p);
      pos.push(p.x, p.y, p.z);
      uv.push(i / nAz, p.y * 2.4);
    }
  }
  // a skirt row tucked inside the edge, so no gap shows where the hair meets skin
  for (let i = 0; i < nAz; i++) {
    const az = -Math.PI + (i / nAz) * Math.PI * 2;
    hairPoint(style, az, 0, p);
    const tuck = style === "bob" ? 0.012 : 0.006;
    p.x *= 1 - tuck / Math.max(0.05, Math.hypot(p.x, p.z));
    p.z *= 1 - tuck / Math.max(0.05, Math.hypot(p.x, p.z));
    p.y += style === "bob" ? 0.004 : -0.004;
    pos.push(p.x, p.y, p.z);
    uv.push(i / nAz, p.y * 2.4);
  }
  const skirt = nV + 1;
  const row = (j: number) => (j < 0 ? skirt : j);
  for (let j = -1; j < nV; j++) {
    for (let i = 0; i < nAz; i++) {
      const i1 = (i + 1) % nAz;
      const a = row(j) * nAz + i;
      const b = row(j) * nAz + i1;
      const c = (j + 1) * nAz + i;
      const e = (j + 1) * nAz + i1;
      idx.push(a, b, c, b, e, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** where the ponytail ties on (head-mesh local): high on the back of the crown */
export const TAIL_ANCHOR = new Vector3(0, 0.115, -(HEAD_D * headRadius(0.115) + 0.012));
export const TAIL_SEGS = [0.105, 0.1, 0.085] as const;

// ── materials (per look, and per environment map) ───────────────────────────

function vinyl(color: string, extra: Partial<ConstructorParameters<typeof MeshPhysicalMaterial>[0]> = {}) {
  return new MeshPhysicalMaterial({ color: new Color(color), roughness: 0.45, clearcoat: 0.7, clearcoatRoughness: 0.3, ...extra });
}
function fabric(color: string, sheen: string, extra: Partial<ConstructorParameters<typeof MeshPhysicalMaterial>[0]> = {}) {
  return new MeshPhysicalMaterial({ color: new Color(color), roughness: 0.8, sheen: 1, sheenColor: new Color(sheen), sheenRoughness: 0.45, ...extra });
}
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, anisotropy = 4) {
  let c: HTMLCanvasElement | undefined;
  if (typeof document !== "undefined") {
    c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    if (g) draw(g, w, h);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
/** …for a sheet lettered in the site's callout face: painted again if the face arrives after it */
function letteredTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const t = canvasTexture(w, h, draw);
  let gone = false;
  t.addEventListener("dispose", () => (gone = true));
  onCalloutFont(() => {
    const g = (t.image as HTMLCanvasElement | undefined)?.getContext("2d");
    if (gone || !g) return;
    draw(g, w, h);
    t.needsUpdate = true;
  });
  return t;
}

let strands: Texture | null = null;
let blushTex: Texture | null = null;

function makeMaterials(look: CroupierLook, env: Texture | null) {
  const envOpts = env ? { envMap: env, envMapIntensity: 0.55 } : {};
  strands ??= hairStrandMap();
  blushTex ??= canvasTexture(64, 64, drawBlush);
  const m = {
    skin: capDirectSpecular(vinyl(look.skin, { roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.4, sheen: 0.3, sheenColor: new Color("#ffe0cc"), ...envOpts })),
    skinShade: capDirectSpecular(vinyl(look.skinShade, { roughness: 0.55, clearcoat: 0.25, ...envOpts })),
    lips: capDirectSpecular(vinyl(look.lips, { roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.12, ...envOpts })),
    mouth: vinyl("#4a1a26", { roughness: 0.6, clearcoat: 0.2 }),
    teeth: vinyl("#fbf3e6", { roughness: 0.35, clearcoat: 0.9 }),
    sclera: vinyl("#fbf6f0", { roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.08 }),
    iris: vinyl(look.iris, { roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }),
    pupil: vinyl("#0d0a10", { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
    glint: new MeshBasicMaterial({ color: "#fffaf4" }),
    lash: new MeshPhysicalMaterial({ color: new Color("#120c12"), roughness: 0.5, clearcoat: 0.4 }),
    brow: new MeshPhysicalMaterial({ color: new Color(look.hair === "bob" ? "#8a7058" : "#1d1216"), roughness: 0.75 }),
    // (capped, dark hair far lower: the table lamp hangs right over her crown and streaked it white)
    hair: capDirectSpecular(new MeshPhysicalMaterial({
      normalMap: strands,
      normalScale: new Vector2(1.1, 1.1),
      color: new Color(look.hairColor),
      roughness: look.hair === "bob" ? 0.5 : 0.55,
      sheen: 0.8,
      sheenColor: new Color(look.hairSheen),
      sheenRoughness: 0.45,
      clearcoat: 0.25,
      clearcoatRoughness: 0.4,
      side: DoubleSide,
      ...envOpts,
      ...(look.hair === "bob" ? null : { envMapIntensity: 0.35, sheen: 0.35, clearcoat: 0.08 }),
    }), look.hair === "bob" ? 0.25 : 0.06),
    top: fabric(look.tee.color, look.tee.sheen, { roughness: 0.88, sheen: 0.7 }),
    trim: fabric(look.tee.trim, look.tee.trimSheen, { roughness: 0.8, sheen: 0.5 }),
    pants: fabric("#24222b", "#545066"),
    shoe: vinyl("#1a161d", { roughness: 0.35, clearcoat: 0.9 }),
    gold: capDirectSpecular(new MeshStandardMaterial({ color: new Color("#f0c060"), metalness: 1, roughness: 0.25, ...envOpts })),
    print: new MeshStandardMaterial({
      map: canvasTexture(1024, 1024, (g, w, h) => drawTeePrints(g, w, h, look.tee.dark), 8),
      transparent: true,
      depthWrite: false,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    tattoo: capDirectSpecular(
      new MeshPhysicalMaterial({
        map: letteredTexture(512, 256, drawTattoos),
        transparent: true,
        depthWrite: false,
        roughness: 0.5,
        clearcoat: 0.35,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    ),
    blush: new MeshBasicMaterial({ map: blushTex, color: new Color("#ff6f9a"), transparent: true, opacity: 0.32, depthWrite: false }),
  };
  return m;
}
export type CroupierMaterials = ReturnType<typeof makeMaterials>;
const matCache = new Map<string, CroupierMaterials>();
export function croupierMaterials(look: CroupierLook, env: Texture | null = null) {
  const key = `${look.id}|${env?.uuid ?? "-"}`;
  let m = matCache.get(key);
  if (!m) matCache.set(key, (m = makeMaterials(look, env)));
  return m;
}

// ── shared geometry per tier ────────────────────────────────────────────────

function lathe(points: [number, number][], segs: number, radial: number, phiStart = 0, phiLength = Math.PI * 2) {
  const curve = new SplineCurve(points.map(([x, y]) => new Vector2(x, y)));
  const pts = curve.getPoints(segs).map((p) => new Vector2(Math.max(0, p.x), p.y));
  pts[0].x = 0;
  pts[pts.length - 1].x = 0;
  return new LatheGeometry(pts, radial, phiStart, phiLength);
}

/** the torso's chest profile (on the chest group), shared by the top mesh and the print patch */
const CHEST: [number, number][] = [
  [0, -0.095],
  [0.085, -0.0945],
  [0.114, -0.082],
  [0.126, -0.055],
  [0.139, -0.015],
  [0.149, 0.035],
  [0.146, 0.08],
  [0.118, 0.116],
  [0.064, 0.134],
  [0, 0.134],
];
const TORSO_D = 0.8;

/**
 * A patch over a lathe-like surface of radius r(y), azimuth phi0..phi1 (0 = front), heights y0..y1,
 * `out` proud of it, squashed by `depth` in z; UVs straight across (u with phi, v with height).
 */
function patch(r: (y: number) => number, phi0: number, phi1: number, y0: number, y1: number, out: number, depth: number, nu: number, nv: number, uv0 = [0, 0, 1, 1]) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    const y = y0 + (y1 - y0) * v;
    const rr = r(y) + out;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const phi = phi0 + (phi1 - phi0) * u;
      pos.push(rr * Math.sin(phi), y, rr * Math.cos(phi) * depth);
      uv.push(uv0[0] + u * uv0[2], uv0[1] + v * uv0[3]);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** a ribbed band `h` tall (radius r0 at the bottom, r1 at the top), centred on y = 0, its edges rolled in */
function band(r0: number, r1: number, h: number, radial: number) {
  const t = Math.min(0.004, h * 0.3);
  return new LatheGeometry(
    [
      [r0 - t * 1.6, -h / 2],
      [r0 - t * 0.4, -h / 2],
      [r0, -h / 2 + t],
      [r1, h / 2 - t],
      [r1 - t * 0.4, h / 2],
      [r1 - t * 1.6, h / 2],
    ].map(([x, y]) => new Vector2(x, y)),
    radial,
  );
}

function chestRadius() {
  const curve = new SplineCurve(CHEST.map(([x, y]) => new Vector2(x, y)));
  const prof = curve.getPoints(160);
  return (y: number) => {
    for (let i = 0; i < prof.length - 1; i++) {
      const a = prof[i];
      const b = prof[i + 1];
      if ((y - a.y) * (y - b.y) <= 0 && a.y !== b.y) return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
    }
    return 0.14;
  };
}

/** a canvas cell (x, y, w, h from the top left) as a UV rectangle with v up (flipY) */
const cellUV = ([x, y, w, h]: readonly [number, number, number, number]) => [x, 1 - y - h, w, h];

/** the sleeve's profile on the upper arm (radius, y from the shoulder joint): a set-in cap easing out to the cuff */
const SLEEVE: [number, number][] = [
  [0, -0.088],
  [0.042, -0.09],
  [0.0435, -0.05],
  [0.0435, -0.012],
  [0.0405, 0.014],
  [0.026, 0.035],
  [0, 0.041],
];
/** the sleeve's radius where its marks sit */
const SLEEVE_R = 0.0445;

/**
 * Soft folds pressed into a lathe: shallow vertical waves that fade in towards `y1` (the hem) from
 * `y0`, so the cloth hangs instead of reading as turned plastic.
 */
function drape(g: BufferGeometry, y0: number, y1: number, depth: number) {
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 0.02) continue;
    const a = Math.atan2(x, z);
    const k = sstep(y0, y1, p.getY(i)) * depth * (0.6 * Math.sin(a * 5 + 0.8) + 0.4 * Math.sin(a * 8 - 1.3));
    p.setX(i, x * (1 + k / r));
    p.setZ(i, z * (1 + k / r));
  }
  g.computeVertexNormals();
  return g;
}

function makeGeometry(q: Quality) {
  const hi = q === "high";
  const cap = hi ? 8 : 4;
  const rad = hi ? 18 : 11;
  const lseg = hi ? 26 : 14;
  const lrad = hi ? 36 : 20;
  // the tee's two parts share one count round, so their crossing is a clean line
  const body = hi ? 60 : 32;
  const cr = chestRadius();
  const g = {
    head: lathe(HEAD_PROFILE, lseg, lrad),
    sphere: new SphereGeometry(1, hi ? 28 : 16, hi ? 20 : 11),
    sphereLo: new SphereGeometry(1, hi ? 14 : 9, hi ? 10 : 7),
    hairPonytail: hairShell("ponytail", hi ? 120 : 72, hi ? 24 : 14),
    hairBob: hairShell("bob", hi ? 140 : 84, hi ? 28 : 16),
    // the ponytail: three tapering lengths whose ends match, each capped inside the next
    tail: TAIL_SEGS.map((len, i) => {
      const r0 = [0.03, 0.041, 0.033][i];
      const r1 = [0.041, 0.033, 0.006][i];
      return lathe(
        [
          [0, 0.012],
          [r0 * 0.8, 0.006],
          [r0, -0.004],
          [(r0 + r1) / 2 + 0.002, -len * 0.5],
          [r1, -len],
          [r1 * 0.6, -len - 0.01],
          [0, -len - (i === 2 ? 0.02 : 0.014)],
        ],
        hi ? 16 : 9,
        hi ? 16 : 10,
      );
    }),
    tie: new TorusGeometry(0.03, 0.011, hi ? 8 : 5, hi ? 20 : 12),
    hoop: new TorusGeometry(0.016, 0.0028, hi ? 6 : 4, hi ? 20 : 12),
    thigh: new CapsuleGeometry(FD.thighR, FD.thigh, cap, rad),
    shin: new CapsuleGeometry(FD.shinR, FD.shin - 0.02, cap, rad),
    upperArm: new CapsuleGeometry(FD.upperArmR, FD.upperArm, cap, rad),
    forearm: new CapsuleGeometry(FD.forearmR, FD.forearm, cap, rad),
    sleeve: lathe(SLEEVE, hi ? 26 : 14, hi ? 28 : 16),
    // ribbed cuffs and hem: flat bands with a rounded lip, standing just proud of the cloth
    cuff: band(0.0474, 0.0462, 0.017, hi ? 28 : 16),
    thumb: new CapsuleGeometry(0.015, 0.024, cap, hi ? 10 : 7),
    pelvis: lathe(
      [
        [0, -0.12],
        [0.09, -0.115],
        [0.138, -0.085],
        [0.152, -0.03],
        [0.146, 0.03],
        [0.128, 0.06],
        [0, 0.066],
      ],
      lseg,
      lrad,
    ),
    // the tee below the chest: in at the waist, then falling over the hips (it covers the trousers'
    // top). Its top runs up inside the chest, so the two cross at a shallow angle and read as one cloth
    waist: drape(
      lathe(
        [
          [0, -0.094],
          [0.156, -0.092],
          [0.1655, -0.078],
          [0.163, -0.05],
          [0.15, -0.012],
          [0.131, 0.025],
          [0.1205, 0.055],
          [0.1195, 0.08],
          [0.122, 0.105],
          [0.1, 0.14],
          [0, 0.15],
        ],
        lseg,
        body,
      ),
      0.02,
      -0.09,
      0.0024,
    ),
    chest: lathe(CHEST, lseg, body),
    crew: new TorusGeometry(0.0615, 0.0105, hi ? 10 : 6, lrad),
    hem: band(0.1672, 0.1665, 0.017, body),
    // the tee's prints (prints.ts TEE_CELLS): chest, between the shoulders, the outer front of each sleeve
    teeFront: patch(cr, -0.95, 0.95, -0.072, 0.106, 0.0025, TORSO_D, hi ? 30 : 16, hi ? 14 : 8, cellUV(TEE_CELLS.front)),
    teeBack: patch(cr, Math.PI - 0.55, Math.PI + 0.55, 0.018, 0.094, 0.0025, TORSO_D, hi ? 16 : 9, hi ? 8 : 5, cellUV(TEE_CELLS.back)),
    teeSleeveL: patch(() => SLEEVE_R, Math.PI / 2 - 1.02, Math.PI / 2 - 0.18, -0.068, -0.02, 0.001, 1, 8, 4, cellUV(TEE_CELLS.sleeveL)),
    teeSleeveR: patch(() => SLEEVE_R, -Math.PI / 2 + 0.18, -Math.PI / 2 + 1.02, -0.068, -0.02, 0.001, 1, 8, 4, cellUV(TEE_CELLS.sleeveR)),
    // tattoos: patches on the forearm capsules (the capsule's cylinder runs y −L/2..L/2 about its centre)
    tatForeR: patch(() => FD.forearmR, -1.0, 1.0, -0.08, 0.06, 0.0012, 1, 16, 10, cellUV(TATTOO_CELLS.foreR)),
    tatForeL: patch(() => FD.forearmR, -1.0, 1.0, -0.08, 0.06, 0.0012, 1, 16, 10, cellUV(TATTOO_CELLS.foreL)),
    // face
    lash: new TorusGeometry(0.029, 0.0042, hi ? 6 : 4, hi ? 18 : 10, Math.PI * 0.78),
    wing: new CapsuleGeometry(0.0032, 0.012, cap, 6),
    brow: new TorusGeometry(0.042, 0.0034, hi ? 6 : 4, hi ? 16 : 8, Math.PI * 0.42),
    lipTop: new TorusGeometry(0.022, 0.0058, hi ? 8 : 5, hi ? 20 : 10, Math.PI * 0.62),
    grin: new CircleGeometry(0.028, hi ? 20 : 10, Math.PI, Math.PI),
    teeth: new CircleGeometry(0.025, hi ? 16 : 8, Math.PI * 1.02, Math.PI * 0.96),
    oRing: new TorusGeometry(0.011, 0.0055, hi ? 8 : 5, hi ? 16 : 10),
    blush: new PlaneGeometry(0.06, 0.04),
  };
  return g;
}
export type CroupierGeometry = ReturnType<typeof makeGeometry>;
const geoCache: Partial<Record<Quality, CroupierGeometry>> = {};
export function croupierGeometry(q: Quality) {
  return (geoCache[q] ??= makeGeometry(q));
}

// ── the rig ─────────────────────────────────────────────────────────────────

export type CArm = {
  shoulder: Group;
  upper: Group;
  upperMesh: Mesh;
  fore: Group;
  foreMesh: Mesh;
  hand: Group;
  palm: Mesh;
  thumb: Mesh;
};
export type CLeg = { thigh: Group; shin: Group; foot: Group };
export type CFace = {
  eyes: [Group, Group];
  brows: [Mesh, Mesh];
  smile: Group;
  o: Group;
  grin: Group;
};
export type CroupierRig = {
  root: Group;
  body: Group;
  hips: Group;
  spine: Group;
  chest: Group;
  neck: Group;
  head: Group;
  headMesh: Group;
  arms: { l: CArm; r: CArm };
  legs: { l: CLeg; r: CLeg };
  face: CFace;
  tail: Group[];
  look: CroupierLook;
  shadowCasters: Mesh[];
};

function mesh(g: BufferGeometry, m: Material, parent: Object3D, cast: Mesh[] | null) {
  const o = new Mesh(g, m);
  parent.add(o);
  if (cast) cast.push(o);
  return o;
}
function group(parent: Group | null, x = 0, y = 0, z = 0, name?: string) {
  const g = new Group();
  g.position.set(x, y, z);
  if (name) g.name = name;
  parent?.add(g);
  return g;
}

function buildArm(chest: Group, side: 1 | -1, G: CroupierGeometry, M: CroupierMaterials, look: CroupierLook, cast: Mesh[]): CArm {
  const shoulder = group(chest, side * FD.shoulderX, FD.shoulderUp, 0, side > 0 ? "shoulderL" : "shoulderR");
  const upper = group(shoulder);
  const upperMesh = mesh(G.upperArm, M.skin, upper, cast);
  upperMesh.position.y = -FD.upperArm / 2;
  mesh(G.sleeve, M.top, upper, cast);
  const cuff = mesh(G.cuff, M.trim, upper, cast);
  cuff.position.y = -0.086;
  mesh(side > 0 ? G.teeSleeveL : G.teeSleeveR, M.print, upper, null).renderOrder = 1;
  const fore = group(upper, 0, -FD.upperArm, 0);
  const foreMesh = mesh(G.forearm, M.skin, fore, cast);
  foreMesh.position.y = -FD.forearm / 2;
  const hand = group(fore, 0, -FD.forearm, 0);
  const palm = mesh(G.sphere, M.skin, hand, cast);
  palm.scale.set(0.036, 0.052, 0.045);
  palm.position.set(0, -FD.handReach + 0.004, 0.004);
  const thumb = mesh(G.thumb, M.skin, hand, cast);
  thumb.position.set(-side * 0.021, -0.03, 0.028);
  thumb.rotation.set(0.5, 0, side * 0.55);
  // forearms: on the face that turns up as she reaches across the felt
  if (look.tattoos) mesh(side < 0 ? G.tatForeR : G.tatForeL, M.tattoo, foreMesh, null).renderOrder = 1;
  return { shoulder, upper, upperMesh, fore, foreMesh, hand, palm, thumb };
}

function buildLeg(hips: Group, side: 1 | -1, G: CroupierGeometry, M: CroupierMaterials, cast: Mesh[]): CLeg {
  const thigh = group(hips, side * FD.hipX, -FD.hipDrop, 0);
  const tm = mesh(G.thigh, M.pants, thigh, cast);
  tm.position.y = -FD.thigh / 2;
  const shin = group(thigh, 0, -FD.thigh, 0);
  const sm = mesh(G.shin, M.pants, shin, cast);
  sm.position.y = -FD.shin / 2 + 0.01;
  const foot = group(shin, 0, -FD.shin, 0);
  const shoe = mesh(G.sphere, M.shoe, foot, cast);
  shoe.scale.set(0.05, 0.04, 0.095);
  shoe.position.set(0, -0.03, 0.035);
  return { thigh, shin, foot };
}

function buildHead(head: Group, G: CroupierGeometry, M: CroupierMaterials, look: CroupierLook, cast: Mesh[]) {
  const c = group(head, 0, FD.headCenter, 0, "headMesh");
  const skull = mesh(G.head, M.skin, c, cast);
  skull.scale.set(HEAD_W, 1, HEAD_D);

  const onFace = (o: Group | Mesh, x: number, y: number, out = 0) => {
    o.position.set(x, y, faceZ(x, y) + out);
    const r = Math.max(0.05, headRadius(y));
    o.rotation.y = Math.asin(Math.max(-1, Math.min(1, x / HEAD_W / r))) * 0.85;
    c.add(o);
    return o;
  };

  // ears with gold hoops (the bob hides the ears; the hoops peek out under it)
  for (const s of [1, -1]) {
    const ear = mesh(G.sphereLo, M.skin, c, cast);
    ear.scale.set(0.017, 0.032, 0.025);
    ear.position.set(s * HEAD_W * 0.192, -0.035, -0.01);
    const hoop = mesh(G.hoop, M.gold, c, null);
    hoop.position.set(s * (HEAD_W * 0.192 + 0.006), -0.082, -0.004);
    hoop.rotation.y = Math.PI / 2;
  }

  // hair: the parametric shell; the ponytail is a chain the controller swings
  const hair = mesh(look.hair === "bob" ? G.hairBob : G.hairPonytail, M.hair, c, cast);
  hair.name = "hair";
  const tail: Group[] = [];
  if (look.hair === "ponytail") {
    // a rosy scrunchie (the lip colour): it reads on dark hair
    const tie = mesh(G.tie, M.lips, c, null);
    tie.position.copy(TAIL_ANCHOR);
    tie.rotation.x = 0.9;
    let parent: Group = group(c, TAIL_ANCHOR.x, TAIL_ANCHOR.y, TAIL_ANCHOR.z, "tail0");
    tail.push(parent);
    G.tail.forEach((geo, i) => {
      const m = mesh(geo, M.hair, parent, cast);
      m.name = `tailMesh${i}`;
      if (i < G.tail.length - 1) {
        parent = group(parent, 0, -TAIL_SEGS[i], 0, `tail${i + 1}`);
        tail.push(parent);
      }
    });
  }

  // eyes: big and warm, a dark iris, two glints, a lash line with a little wing
  const eyes: Group[] = [];
  const EY = -0.018;
  const EX = 0.07;
  for (const s of [1, -1]) {
    const eg = new Group();
    onFace(eg, s * EX, EY, -0.006);
    const white = mesh(G.sphere, M.sclera, eg, null);
    white.scale.set(0.029, 0.026, 0.009);
    const iris = mesh(G.sphere, M.iris, eg, null);
    iris.scale.set(0.019, 0.022, 0.006);
    iris.position.set(-s * 0.002, -0.001, 0.0055);
    const pupil = mesh(G.sphereLo, M.pupil, eg, null);
    pupil.scale.set(0.009, 0.011, 0.004);
    pupil.position.set(-s * 0.002, -0.001, 0.0085);
    const g1 = mesh(G.sphereLo, M.glint, eg, null);
    g1.scale.set(0.0045, 0.0045, 0.002);
    g1.position.set(-s * 0.002 + 0.006, 0.007, 0.011);
    const g2 = mesh(G.sphereLo, M.glint, eg, null);
    g2.scale.set(0.0022, 0.0022, 0.0015);
    g2.position.set(-s * 0.002 - 0.006, -0.008, 0.0105);
    const lash = mesh(G.lash, M.lash, eg, null);
    lash.position.set(0, -0.003, 0.004);
    lash.rotation.z = Math.PI * 0.11 + (s > 0 ? 0.04 : -0.04);
    lash.scale.set(1, 1, 0.7);
    const wing = mesh(G.wing, M.lash, eg, null);
    wing.position.set(s * 0.031, 0.009, 0.002);
    wing.rotation.z = s * -1.05;
    eyes.push(eg);
  }

  // brows: thin soft arcs
  const brows: Mesh[] = [];
  for (const s of [1, -1]) {
    // the arc's centre sits its radius below the apex (apex at y = 0.044)
    const b = new Mesh(G.brow, M.brow);
    onFace(b, s * 0.072, 0.044, -0.003);
    b.position.y -= 0.042;
    b.rotation.z = Math.PI * 0.29 + s * 0.06;
    brows.push(b);
  }

  // a small button nose
  const nose = new Mesh(G.sphereLo, M.skin);
  nose.scale.set(0.014, 0.011, 0.012);
  onFace(nose, 0, -0.07, -0.006);

  // cheeks: a soft blush
  for (const s of [1, -1]) {
    const b = new Mesh(G.blush, M.blush);
    onFace(b, s * 0.112, -0.078, 0.002);
    b.renderOrder = 1;
  }

  // mouths: one visible at a time. Neutral is a small rosy smile with a fuller lower lip.
  const smile = new Group();
  onFace(smile, 0, -0.118, -0.004);
  const top = mesh(G.lipTop, M.lips, smile, null);
  top.rotation.z = Math.PI + Math.PI * 0.19;
  top.position.y = 0.017;
  const lower = mesh(G.sphereLo, M.lips, smile, null);
  lower.scale.set(0.015, 0.0065, 0.006);
  lower.position.set(0, -0.009, 0.001);

  const o = new Group();
  onFace(o, 0, -0.118, -0.003);
  const ring = mesh(G.oRing, M.lips, o, null);
  ring.scale.set(1, 1.25, 0.6);
  const hole = mesh(G.sphereLo, M.mouth, o, null);
  hole.scale.set(0.009, 0.012, 0.003);
  o.visible = false;

  const grin = new Group();
  onFace(grin, 0, -0.108, -0.005);
  const gm = mesh(G.grin, M.mouth, grin, null);
  gm.scale.set(1.15, 0.85, 1);
  const teeth = mesh(G.teeth, M.teeth, grin, null);
  teeth.position.set(0, -0.002, 0.001);
  teeth.scale.set(1.1, 0.3, 1);
  const lipLine = mesh(G.lipTop, M.lips, grin, null);
  lipLine.rotation.z = Math.PI + Math.PI * 0.19;
  lipLine.scale.set(1.35, 1.1, 1);
  lipLine.position.y = 0.012;
  grin.visible = false;

  return { headMesh: c, face: { eyes: [eyes[0], eyes[1]] as [Group, Group], brows: [brows[0], brows[1]] as [Mesh, Mesh], smile, o, grin }, tail };
}

export function buildCroupier(q: Quality, look: CroupierLook, env: Texture | null = null): CroupierRig {
  const G = croupierGeometry(q);
  const M = croupierMaterials(look, env);
  const cast: Mesh[] = [];

  const root = group(null, 0, 0, 0, `croupier-${look.id}`);
  const body = group(root, 0, 0, 0, "body");
  const hips = group(body, 0, FD.hipsY, 0, "hips");
  const pelvis = mesh(G.pelvis, M.pants, hips, cast);
  pelvis.scale.set(0.98, 1, 0.78); // inside the tee

  const spine = group(hips, 0, FD.spineUp, 0, "spine");
  const waist = mesh(G.waist, M.top, spine, cast);
  waist.scale.z = TORSO_D;
  waist.position.y = -0.02;

  const chest = group(spine, 0, FD.chestUp, 0, "chest");
  const torso = mesh(G.chest, M.top, chest, cast);
  torso.scale.set(1, 1, TORSO_D);
  const crew = mesh(G.crew, M.trim, chest, cast);
  crew.rotation.x = Math.PI / 2 + 0.05;
  crew.position.set(0, 0.1335, 0.001);
  crew.scale.set(1, 0.86, 1);
  const hem = mesh(G.hem, M.trim, spine, null);
  hem.position.y = -0.106;
  hem.scale.z = TORSO_D;
  for (const g of [G.teeFront, G.teeBack]) mesh(g, M.print, chest, null).renderOrder = 1;

  const neck = group(chest, 0, FD.neckUp, 0, "neck");
  const neckMesh = mesh(G.sphereLo, M.skin, neck, cast);
  neckMesh.scale.set(0.05, 0.07, 0.048);
  neckMesh.position.y = -0.012;
  const head = group(neck, 0, FD.headUp, 0, "head");
  const { headMesh, face, tail } = buildHead(head, G, M, look, cast);

  // a warm fill in front of and above her face, so she reads true under the tables' coloured light,
  // and a cool rim from behind on the high tier (both parented to the chest: they follow her lean)
  const fill = new PointLight("#ffe2cc", 0.55, 1.1, 2);
  fill.position.set(0, 0.36, 0.55);
  fill.name = "croupierFill";
  chest.add(fill);
  if (q === "high") {
    const rim = new PointLight("#c3b4ff", 0.8, 1.1, 2);
    rim.position.set(0, 0.5, -0.45);
    rim.name = "croupierRim";
    chest.add(rim);
  }

  const arms = { l: buildArm(chest, 1, G, M, look, cast), r: buildArm(chest, -1, G, M, look, cast) };
  const legs = { l: buildLeg(hips, 1, G, M, cast), r: buildLeg(hips, -1, G, M, cast) };

  return { root, body, hips, spine, chest, neck, head, headMesh, arms, legs, face, tail, look, shadowCasters: cast };
}
