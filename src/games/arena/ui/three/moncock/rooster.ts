/**
 * Moncock, built in code after the community's Moncock: a lean, upright purple game-fowl fighter
 * (a tapering body rather than a ball), its smallish head carried on a long hackle cape, a ragged
 * pink comb swept back, a striped wattle, lacquered boxing gloves in its corner's colour, a short pointed tail of
 * sickles over coverts, and thin scaled shanks with horn spurs. The face: bare red skin round
 * each eye, an earlobe behind it, a broad flat salmon beak (the community art's wide "lips"), and
 * big white eyes with small pupils under a heavy hooded lid (the flat, unimpressed stare), with
 * brow tufts slanting down toward the beak.
 *
 * The rig is a tree of groups the pose code writes each frame (pose.ts). Local +z is forward,
 * +y up, feet at y = 0. Each fighter gets its own materials so it can be tinted by its colours
 * (body → feathers, accent → comb tint; gloves, cuff tape and tail tips by corner) and carry its own rim and flash.
 *
 * v0.6: every fighter wears the SIMPCULT headband (a white terry band at the brow line, printed on
 * both temples and the back, the heart on the forehead; one shared texture), whatever its look.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  SplineCurve,
  Vector3,
  CatmullRomCurve3,
  Quaternion,
  TubeGeometry,
  type Texture,
} from "three";
import { COCK_ACCESSORIES, CORNER, CORNER_LIT, type CockAccessory, type Look } from "../looks";
import { brass, fighterFx, mix, shiftHsl, shine, type FighterFx } from "./materials";
import { Bag, merge, place } from "./util";

export type RoosterTextures = { feather: Texture; body: Texture; eye: Texture; stripes: Texture; /** the SIMPCULT headband print (textures.ts headbandTexture) */ band: Texture };

export type Arm = { shoulder: Group; mesh: Mesh; glove: Group; side: number };

export type Rooster = {
  root: Group;
  /** pivots at the heel line behind the feet, so a fall lands the bird on its back */
  fall: Group;
  hips: Group;
  torso: Group;
  /** squash and stretch lives here (scaled about the hips) */
  bulk: Group;
  head: Group;
  beakLower: Group;
  wattle: Group;
  /** pivots at the eyes' and brows' centres (a squint scales the eyes; a glare lowers the brows) */
  eyes: Group;
  brows: Group;
  /** index 0 is the +x side (s = +1), index 1 the −x side */
  arms: [Arm, Arm];
  wings: [Group, Group];
  legs: [Group, Group];
  tail: Group;
  fx: FighterFx;
  /** body → feathers, accent → comb tint and the accessory; the look shifts the plumage and picks the accessory */
  setColors(body: string, accent: string, look?: Look): void;
};

export const HIP_Y = 0.46;
export const SHOULDER: [number, number, number] = [0.35, 0.6, 0.1];
export const ARM_REST = 0.3;
/** the whole bird's scale (the rig is modelled ~2 m tall; the pit wants ~1.6) */
export const SCALE = 0.8;
export const GLOVE = 1.3;
/** the face (head ball, comb, beak, eyes, wattle) is drawn at this size about the head pivot: a grown bird's small head */
export const FACE_SCALE = 0.84;

/** the sickle tail feather: a tapering ribbon with a raised shaft, arching up and back */
function sickleGeometry(): BufferGeometry {
  const N = 28;
  const p0 = new Vector3(0, 0, 0);
  const p1 = new Vector3(0, 0.42, -0.02);
  const p2 = new Vector3(0, 0.58, -0.36);
  const p3 = new Vector3(0, 0.34, -0.62);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new Vector3();
  const d = new Vector3();
  const nrm = new Vector3();
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const it = 1 - t;
    c.set(0, 0, 0)
      .addScaledVector(p0, it * it * it)
      .addScaledVector(p1, 3 * it * it * t)
      .addScaledVector(p2, 3 * it * t * t)
      .addScaledVector(p3, t * t * t);
    d.set(0, 0, 0)
      .addScaledVector(p1.clone().sub(p0), 3 * it * it)
      .addScaledVector(p2.clone().sub(p1), 6 * it * t)
      .addScaledVector(p3.clone().sub(p2), 3 * t * t)
      .normalize();
    // the ribbon's face normal in the yz plane (perpendicular to the tangent)
    nrm.set(0, -d.z, d.y);
    const w = 0.085 * Math.pow(1 - t, 0.55) * (0.35 + 0.65 * Math.min(1, t * 6)) + 0.008;
    const ridge = 0.014 * (1 - t);
    pos.push(-w, c.y - nrm.y * 0.0, c.z);
    pos.push(0, c.y + nrm.y * ridge, c.z + nrm.z * ridge);
    pos.push(w, c.y, c.z);
    uv.push(0, t, 0.5, t, 1, t);
    if (i < N) {
      const a = i * 3;
      const b = a + 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** a lean pear: breast pushed forward, narrow across, back slightly flatter, tapering up into the neck */
function bodyGeometry(): BufferGeometry {
  const prof = new SplineCurve(
    [
      [0.0, -0.08],
      [0.22, -0.055],
      [0.38, 0.03],
      [0.47, 0.17],
      [0.5, 0.32],
      [0.48, 0.47],
      [0.43, 0.61],
      [0.35, 0.75],
      [0.27, 0.87],
      [0.17, 0.97],
      [0.0, 1.03],
    ].map(([r, y]) => new Vector2(r, y)),
  );
  const pts = prof.getSpacedPoints(44).map((p) => new Vector2(Math.max(0, p.x), p.y));
  pts[0].x = 0;
  pts[pts.length - 1].x = 0;
  const g = new LatheGeometry(pts, 64, Math.PI, Math.PI * 2);
  const a = g.attributes.position as BufferAttribute;
  for (let i = 0; i < a.count; i++) {
    let x = a.getX(i);
    const y = a.getY(i);
    let z = a.getZ(i);
    x *= 0.8;
    if (z > 0) z *= 1 + 0.1 * Math.exp(-(((y - 0.42) / 0.26) ** 2));
    else z *= 0.94;
    z += 0.05 * Math.max(0, y - 0.3);
    a.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function headGeometry() {
  return place(new SphereGeometry(0.3, 56, 36), [0, 0, 0], [0, 0, 0], [0.9, 1, 0.98]);
}

function combGeometry() {
  const parts: BufferGeometry[] = [];
  const hs = [0.15, 0.21, 0.2, 0.16, 0.11];
  const ws = [0.07, 0.08, 0.075, 0.065, 0.055];
  for (let i = 0; i < hs.length; i++) {
    const a = 0.62 - i * 0.36;
    const r = 0.27;
    const sx = Math.sin(a);
    const cy = Math.cos(a);
    const h = hs[i];
    const jitter = i % 2 ? 0.14 : -0.1;
    parts.push(place(new SphereGeometry(1, 22, 16), [0, cy * r + cy * h * 0.62, sx * r + sx * h * 0.62], [a, 0, jitter], [0.045, h, ws[i]]));
  }
  // the blade the lobes rise from
  parts.push(place(new SphereGeometry(1, 22, 14), [0, 0.27, -0.02], [0.15, 0, 0], [0.042, 0.06, 0.24]));
  return merge(parts);
}

function beakUpperGeometry() {
  const g = new ConeGeometry(0.072, 0.23, 28, 10);
  g.rotateX(Math.PI / 2);
  const a = g.attributes.position as BufferAttribute;
  for (let i = 0; i < a.count; i++) {
    const z = a.getZ(i);
    const t = (z + 0.115) / 0.23;
    // broad and flat like the community art's wide mouth, the tip curving down over the lower mandible
    a.setXYZ(i, a.getX(i) * (1.45 - 0.25 * t), a.getY(i) * 0.62 - 0.05 * t * t * t - 0.015 * t, z);
  }
  g.computeVertexNormals();
  g.translate(0, -0.01, 0.335);
  return g;
}

function beakLowerGeometry() {
  const g = new ConeGeometry(0.052, 0.14, 24, 4);
  g.rotateX(Math.PI / 2);
  g.scale(1.4, 0.55, 1);
  g.translate(0, -0.012, 0.07);
  return g;
}

function wattleGeometry() {
  return merge([
    place(new SphereGeometry(1, 22, 18), [0.03, -0.085, 0], [0, 0, -0.12], [0.04, 0.1, 0.048]),
    place(new SphereGeometry(1, 22, 18), [-0.03, -0.09, 0.005], [0, 0, 0.12], [0.04, 0.105, 0.048]),
  ]);
}

function eyesGeometry() {
  const parts: BufferGeometry[] = [];
  for (const s of [1, -1]) parts.push(place(new SphereGeometry(0.06, 32, 22), [s * 0.118, 0.07, 0.228], [0, s * 0.14, 0]));
  return merge(parts);
}

/** the hooded upper lid over each eye (its line slanting down to the beak) and the bare red skin round it */
function lidsGeometry() {
  const parts: BufferGeometry[] = [];
  for (const s of [1, -1]) {
    parts.push(place(new SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), [s * 0.118, 0.07, 0.232], [0.2, s * 0.14, -s * 0.18], [0.066, 0.066, 0.066]));
  }
  return merge(parts);
}

/** bare facial skin round the eyes and down to the wattle, and the earlobe behind each eye */
function faceSkinGeometry() {
  const parts: BufferGeometry[] = [];
  for (const s of [1, -1]) {
    parts.push(place(new SphereGeometry(1, 24, 16), [s * 0.12, 0.03, 0.2], [0, s * 0.5, 0], [0.11, 0.12, 0.06]));
    // the earlobe: a small oval behind and below the eye
    parts.push(place(new SphereGeometry(1, 16, 12), [s * 0.2, -0.04, 0.09], [0, s * 1.1, 0], [0.04, 0.05, 0.018]));
  }
  return merge(parts);
}

function browsGeometry() {
  const parts: BufferGeometry[] = [];
  for (const s of [1, -1]) {
    parts.push(place(new CapsuleGeometry(0.027, 0.1, 6, 14), [s * 0.108, 0.205, 0.196], [-0.5, s * 0.42, Math.PI / 2 + s * 0.44], [1, 1, 0.8]));
  }
  return merge(parts);
}

function armGeometry() {
  const g = new CapsuleGeometry(0.06, 0.22, 6, 14);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, 0.15);
  return g;
}

function gloveGeometry() {
  return merge([
    place(new SphereGeometry(0.138, 40, 28), [0, 0, 0.11], [0, 0, 0], [0.95, 0.9, 1.12]),
    // the thumb, on the inner side
    place(new SphereGeometry(0.052, 24, 16), [-0.098, 0.04, 0.075], [0.3, 0, 0.3], [0.9, 1.0, 1.55]),
  ]);
}

function cuffGeometry() {
  return merge([
    place(new CylinderGeometry(0.086, 0.098, 0.1, 32, 1), [0, 0, -0.02], [Math.PI / 2, 0, 0]),
    place(new TorusGeometry(0.09, 0.014, 10, 32), [0, 0, 0.03], [0, 0, 0]),
  ]);
}

function wingGeometry() {
  const parts: BufferGeometry[] = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const phi = 0.2 - (i / (n - 1)) * 1.05;
    const L = 0.27 - i * 0.022;
    const dir = new Vector3(0, Math.sin(phi), -Math.cos(phi));
    parts.push(place(new SphereGeometry(1, 18, 10), [0.004 * i, dir.y * L * 0.85, dir.z * L * 0.85], [phi, 0, 0], [0.02, 0.055, L]));
  }
  // the coverts over the feather roots
  parts.push(place(new SphereGeometry(1, 20, 12), [0.012, -0.03, -0.08], [-0.25, 0, 0], [0.034, 0.11, 0.16]));
  return merge(parts);
}

function withColor(g: BufferGeometry, hex: string) {
  const c = new Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new BufferAttribute(arr, 3));
  return g;
}

/** shin, three front toes, a hind toe and the spur; the pivot is the hip (top). `rich`: scutes and claws (high tier) */
function legGeometry(rich = true) {
  const skin = "#a2524a";
  const parts: BufferGeometry[] = [withColor(place(new CylinderGeometry(0.036, 0.029, 0.44, 14), [0, -0.22, 0]), skin)];
  for (const yaw of [-0.48, 0, 0.48]) {
    parts.push(withColor(place(new CapsuleGeometry(0.018, 0.13, 4, 8), [Math.sin(yaw) * 0.08, -0.435, Math.cos(yaw) * 0.08 + 0.005], [Math.PI / 2, yaw, 0]), skin));
  }
  parts.push(withColor(place(new CapsuleGeometry(0.016, 0.06, 4, 8), [0, -0.43, -0.05], [Math.PI / 2 - 0.3, 0, 0]), skin));
  // the scales (scutes) down the front of the shank: overlapping plates, a touch darker at their edges
  for (let i = 0; i < (rich ? 6 : 0); i++) {
    const y = -0.08 - i * 0.055;
    parts.push(withColor(place(new SphereGeometry(1, 10, 6), [0, y, 0.026 - i * 0.0012], [0.25, 0, 0], [0.03 - i * 0.0012, 0.03, 0.014]), i % 2 ? "#8e443d" : "#b25f55"));
  }
  // claws on the front toes
  for (const yaw of rich ? [-0.48, 0, 0.48] : []) {
    parts.push(withColor(place(new ConeGeometry(0.012, 0.04, 8), [Math.sin(yaw) * 0.165, -0.44, Math.cos(yaw) * 0.165], [Math.PI / 2 + 0.3, yaw, 0]), "#2a1a14"));
  }
  // the spur: a long horn point curving up and back off the inside of the shank
  parts.push(withColor(place(new ConeGeometry(0.02, 0.12, 12, 3), [0, -0.33, -0.065], [-Math.PI / 2 - 0.55, 0, 0]), "#f1e3c2"));
  return merge(parts);
}

/**
 * The SIMPCULT headband (face units, the head ball's own space): a terry band hugging the head at
 * the brow line, a touch higher at the forehead than at the back (BAND.tilt), BAND.half either side
 * of its centre line, standing BAND.out off the feathers, its edges rolled in under the band so no
 * gap shows. The brows sit on it (they stand ~0.035 off the head, the band 0.014); the comb rises
 * from just above it. u runs once round (0.5 the forehead, 0 / 1 the back), v up the band.
 */
export const BAND = { y: 0.1775, tilt: 0.0275, half: 0.04, out: 0.014, cols: 72 } as const;
export function headbandGeometry(): BufferGeometry {
  // the head ball's semi-axes (headGeometry: radius 0.3 scaled 0.9, 1, 0.98)
  const A = 0.27;
  const B = 0.3;
  const C = 0.294;
  const N = BAND.cols;
  // rows bottom → top: [edge (−1 bottom, +1 top), extra height past the edge, standoff]
  const rows: [number, number, number][] = [
    [-1, 0.006, -0.004],
    [-1, 0, BAND.out],
    [1, 0, BAND.out],
    [1, 0.006, -0.004],
  ];
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  rows.forEach(([edge, extra, out]) => {
    for (let i = 0; i <= N; i++) {
      const phi = -Math.PI + (2 * Math.PI * i) / N;
      const y = BAND.y + BAND.tilt * Math.cos(phi) + edge * (BAND.half + extra);
      const s = Math.sqrt(Math.max(0, 1 - (y / B) ** 2));
      let x = A * s * Math.sin(phi);
      let z = C * s * Math.cos(phi);
      const nx = x / (A * A);
      const nz = z / (C * C);
      const nl = Math.hypot(nx, nz) || 1;
      x += (nx / nl) * out;
      z += (nz / nl) * out;
      pos.push(x, y, z);
      uv.push(i / N, edge < 0 ? 0 : 1);
    }
  });
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + N + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ── accessories ──────────────────────────────────────────────────────────────────────────── */

/** the body lathe's control profile (radius by height), as bodyGeometry() shapes it */
const PROFILE = [
  [0.0, -0.08], [0.22, -0.055], [0.38, 0.03], [0.47, 0.17], [0.5, 0.32], [0.48, 0.47], [0.43, 0.61], [0.35, 0.75], [0.27, 0.87], [0.17, 0.97], [0.0, 1.03],
];
/** a point on the body surface at height y, angle a round it (0 = straight ahead), pushed out by `out` */
function bodyPoint(y: number, a: number, out: number) {
  let r = 0;
  for (let i = 1; i < PROFILE.length; i++) {
    const [r0, y0] = PROFILE[i - 1];
    const [r1, y1] = PROFILE[i];
    if (y <= y1) {
      r = r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
      break;
    }
  }
  r += out;
  const ca = Math.cos(a);
  const x = Math.sin(a) * r * 0.8;
  let z = ca * r;
  z *= ca > 0 ? 1 + 0.1 * Math.exp(-(((y - 0.42) / 0.26) ** 2)) : 0.94;
  return new Vector3(x, y, z + 0.05 * Math.max(0, y - 0.3));
}
/** a closed loop hugging the body, dipping `dip` lower at the front (a chain, a scarf) */
function bodyLoop(y: number, dip: number, out: number, tube: number, radial: number) {
  const pts: Vector3[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    pts.push(bodyPoint(y - dip * ((Math.cos(a) + 1) / 2) ** 2, a, out));
  }
  return new TubeGeometry(new CatmullRomCurve3(pts, true), 64, tube, radial, true);
}

const ZAX = new Vector3(0, 0, 1);
/**
 * Accessory geometry in the bird's own space: `main` takes the accent, `metal` (optional) brass.
 * `on` says which part of the rig carries it (the legs carry one copy each).
 */
type AccessoryGeo = { on: "torso" | "head" | "legs" | "tail"; main?: BufferGeometry; metal?: BufferGeometry };
function accessoryGeometry(kind: CockAccessory): AccessoryGeo {
  switch (kind) {
    case "chain": {
      // a heavy gold chain dipping over the breast, an accent medallion on it
      const chain = bodyLoop(0.86, 0.13, 0.03, 0.022, 5);
      const p = bodyPoint(0.71, 0, 0.045);
      const disc = place(new CylinderGeometry(0.075, 0.075, 0.022, 28), [p.x, p.y, p.z], [Math.PI / 2 - 0.35, 0, 0]);
      const rim = place(new TorusGeometry(0.075, 0.012, 8, 28), [p.x, p.y, p.z + 0.004], [-0.35, 0, 0]);
      return { on: "torso", main: disc, metal: merge([chain, rim]) };
    }
    case "eyepatch": {
      // a patch over the bird's right eye (+x), the strap round the head across the brow
      const eye = new Vector3(0.118, 0.07, 0.228);
      const n = eye.clone().normalize();
      const patch = new SphereGeometry(1, 20, 14).scale(0.092, 0.092, 0.03);
      patch.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(ZAX, n)));
      patch.translate(eye.x + n.x * 0.055, eye.y + n.y * 0.055, eye.z + n.z * 0.055);
      const plane = new Vector3().crossVectors(n, new Vector3(-0.6, 0.8, 0)).normalize();
      const strap = new TorusGeometry(1, 0.045, 6, 64);
      strap.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(ZAX, plane)));
      // a touch over the head's size so the strap rides over the SIMPCULT band where they cross
      strap.scale(0.318 * 0.92, 0.318 * 1.02, 0.318 * 1.0);
      return { on: "head", main: merge([patch, strap]) };
    }
    case "spurBands": {
      // two taped bands on each shin, above the spur
      const bands = [
        place(new TorusGeometry(0.035, 0.014, 8, 20), [0, -0.19, 0], [Math.PI / 2, 0, 0]),
        place(new TorusGeometry(0.034, 0.014, 8, 20), [0, -0.27, 0], [Math.PI / 2, 0, 0]),
      ];
      return { on: "legs", main: merge(bands) };
    }
    case "tailFlare":
      // painted in setColors (more accent feathers, a bigger fan): no geometry
      return { on: "tail" };
    case "headband": {
      // v0.6: everyone wears the SIMPCULT band (headbandGeometry); this look ties it at the back
      // with a knot and two tails in the accent (face units, at the band's back: y 0.15, z −0.27)
      const tails = [-1, 1].map((s) => place(new CapsuleGeometry(0.022, 0.12, 4, 8), [s * 0.04, 0.095, -0.3], [-0.7, 0, s * 0.35], [1.4, 1, 0.45]));
      const knot = place(new SphereGeometry(0.032, 12, 10), [0, 0.15, -0.285]);
      return { on: "head", main: merge([...tails, knot]) };
    }
    case "earring": {
      // a brass hoop through each earlobe, an accent bead on it
      const hoops: BufferGeometry[] = [];
      const beads: BufferGeometry[] = [];
      for (const s of [1, -1]) {
        hoops.push(place(new TorusGeometry(0.034, 0.007, 8, 24), [s * 0.215, -0.1, 0.085], [0, Math.PI / 2, 0]));
        beads.push(place(new SphereGeometry(0.016, 12, 10), [s * 0.218, -0.135, 0.085]));
      }
      return { on: "head", main: merge(beads), metal: merge(hoops) };
    }
    case "sash": {
      // a satin sash slung from one shoulder across the breast to the other hip
      const pts: Vector3[] = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        pts.push(bodyPoint(0.6 + 0.2 * Math.sin(a + 0.4), a, 0.03));
      }
      const sash = new TubeGeometry(new CatmullRomCurve3(pts, true), 72, 0.032, 6, true).scale(1, 1, 1);
      return { on: "torso", main: sash };
    }
    case "neckerchief": {
      // a knotted kerchief: a band under the hackles and a triangle over the breast
      const band = bodyLoop(0.86, 0.06, 0.02, 0.03, 8);
      const p = bodyPoint(0.71, 0, 0.03);
      const tri = place(new ConeGeometry(0.17, 0.27, 3, 1), [p.x, p.y, p.z], [Math.PI + 0.32, Math.PI, 0], [1, 1, 0.12]);
      const knot = place(new SphereGeometry(0.04, 12, 10), [0, 0.82, bodyPoint(0.82, 0, 0.045).z]);
      return { on: "torso", main: merge([band, tri, knot]) };
    }
  }
}

/**
 * Builds one Moncock. Textures are shared between fighters; geometries and materials are
 * tracked in `bag`. `shadows` sets castShadow on every part.
 */
export function buildRooster(tx: RoosterTextures, bag: Bag, shadows: boolean, side: 0 | 1 = 0): Rooster {
  const fx = fighterFx();
  const featherMat = (map?: Texture) =>
    bag.add(
      shine(
        new MeshPhysicalMaterial({
          color: "#7e3fb0",
          map: map ?? null,
          normalMap: tx.feather,
          normalScale: new Vector2(0.4, 0.4),
          roughness: 0.48,
          sheen: 0.7,
          sheenRoughness: 0.42,
          sheenColor: new Color("#b9a6ff"),
          iridescence: 0.5,
          iridescenceIOR: 1.45,
          iridescenceThicknessMaximum: 430,
          clearcoat: 0.28,
          clearcoatRoughness: 0.32,
        }),
        0.6,
        fx,
      ),
    );
  const bodyMat = featherMat(tx.body);
  bodyMat.normalMap = tx.feather;
  const headMat = featherMat();
  const wingMat = featherMat();
  const browMat = bag.add(shine(new MeshPhysicalMaterial({ color: "#1c0826", roughness: 0.6, sheen: 1, sheenColor: new Color("#6a3c8a"), sheenRoughness: 0.5 }), 0.5, fx));
  const tailMat = bag.add(
    shine(
      new MeshPhysicalMaterial({
        color: "#ffffff",
        roughness: 0.32,
        side: DoubleSide,
        iridescence: 0.9,
        iridescenceIOR: 1.6,
        iridescenceThicknessMaximum: 520,
        sheen: 0.6,
        sheenColor: new Color("#c890ff"),
        clearcoat: 0.5,
        clearcoatRoughness: 0.2,
      }),
      0.7,
      fx,
    ),
  );
  const gloveMat = bag.add(shine(new MeshPhysicalMaterial({ color: CORNER_LIT[side], roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 0.25, sheenColor: new Color(CORNER_LIT[side]) }), 0.95, fx));
  // gloves, cuff tape and tail tips are the corner's colour (red for the left fighter, blue for the right), whoever fights
  const cuffMat = bag.add(shine(new MeshPhysicalMaterial({ color: CORNER[side], roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.15 }), 0.8, fx));
  // the accessory: lacquer in the accent (same program as the gloves), its metal brass
  const accMat = bag.add(shine(new MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.08, sheen: 0.25, sheenColor: new Color("#ffffff") }), 0.95, fx));
  const metalMat = bag.add(brass(0.2));
  // the SIMPCULT headband: matte terry, the print shared by both fighters; it takes the rim and flash
  const bandMat = bag.add(shine(new MeshPhysicalMaterial({ map: tx.band, roughness: 0.78, sheen: 0.6, sheenRoughness: 0.6, sheenColor: new Color("#ffffff") }), 0.6, fx));
  const fleshMat = bag.add(shine(new MeshPhysicalMaterial({ color: "#e0449e", roughness: 0.4, clearcoat: 0.45, clearcoatRoughness: 0.25, sheen: 0.7, sheenColor: new Color("#ffd0ea"), sheenRoughness: 0.4 }), 0.7, fx));
  const wattleMat = bag.add(shine(new MeshPhysicalMaterial({ color: "#e0449e", map: tx.stripes, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.2, sheen: 0.5, sheenColor: new Color("#ffd0ea") }), 0.7, fx));
  // a salmon horn beak (the community art's salmon "lips"), satin rather than candy-glossy
  const beakMat = bag.add(shine(new MeshPhysicalMaterial({ color: "#ec8f6c", roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.15, sheen: 0.4, sheenColor: new Color("#ffd8c4") }), 0.9, fx));
  const eyeMat = bag.add(shine(new MeshPhysicalMaterial({ map: tx.eye, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.02 }), 0.95));
  const legMat = bag.add(shine(new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }), 0.7, fx));

  const geo = {
    body: bag.add(bodyGeometry()),
    head: bag.add(headGeometry()),
    comb: bag.add(combGeometry()),
    beakU: bag.add(beakUpperGeometry()),
    beakL: bag.add(beakLowerGeometry()),
    wattle: bag.add(wattleGeometry()),
    eyes: bag.add(eyesGeometry()),
    lids: bag.add(lidsGeometry()),
    faceSkin: bag.add(faceSkinGeometry()),
    band: bag.add(headbandGeometry()),
    brows: bag.add(browsGeometry()),
    arm: bag.add(armGeometry()),
    glove: bag.add(gloveGeometry()),
    cuff: bag.add(cuffGeometry()),
    wing: bag.add(wingGeometry()),
    leg: bag.add(legGeometry(shadows)),
    tail: bag.add(sickleGeometry()),
  };

  const mesh = (g: BufferGeometry, m: MeshPhysicalMaterial, parent: Object3D) => {
    const o = new Mesh(g, m);
    o.castShadow = shadows;
    parent.add(o);
    return o;
  };

  const root = new Group();
  root.scale.setScalar(SCALE);
  const fall = new Group();
  fall.position.z = -0.4;
  root.add(fall);
  const base = new Group();
  base.position.z = 0.4;
  fall.add(base);
  const hips = new Group();
  hips.position.y = HIP_Y;
  base.add(hips);
  const bulk = new Group();
  hips.add(bulk);
  const torso = new Group();
  bulk.add(torso);
  mesh(geo.body, bodyMat, torso);

  const head = new Group();
  head.position.set(0, 1.04, 0.07);
  torso.add(head);
  // everything of the face hangs on `face`, drawn smaller about the pivot and lifted a little on
  // the neck; the pose still writes the eyes, brows, beak and wattle in head units
  const face = new Group();
  face.scale.setScalar(FACE_SCALE);
  face.position.set(0, 0.05, 0.02);
  head.add(face);
  mesh(geo.head, headMat, face);
  mesh(geo.faceSkin, fleshMat, face);
  // never mirrored (the print would read backwards): it is symmetric, SIMPCULT on both temples
  mesh(geo.band, bandMat, face);
  // the comb scales about its root on the crown (a look's taller or smaller comb)
  const combG = new Group();
  combG.position.set(0, 0.22, 0.02);
  face.add(combG);
  mesh(geo.comb, fleshMat, combG).position.set(0, -0.22, -0.02);
  mesh(geo.beakU, beakMat, face);
  // the eyes and brows hang on pivots at their own centres, so a glare can narrow them in place
  const eyes = new Group();
  eyes.position.set(0, 0.07, 0.232);
  face.add(eyes);
  mesh(geo.eyes, eyeMat, eyes).position.set(0, -0.07, -0.232);
  // the heavy lids are plumage (the community art's purple lid over the white), the skin round them red
  mesh(geo.lids, headMat, eyes).position.set(0, -0.07, -0.232);
  const brows = new Group();
  brows.position.set(0, 0.205, 0.196);
  face.add(brows);
  mesh(geo.brows, browMat, brows).position.set(0, -0.205, -0.196);
  const beakLower = new Group();
  beakLower.position.set(0, -0.055, 0.25);
  face.add(beakLower);
  mesh(geo.beakL, beakMat, beakLower);
  // hackles: a cape of pointed neck feathers round the back and sides of the head
  // the moncock world passes its high tier as `shadows`: the fuller cape only there
  const HN = shadows ? 30 : 20;
  const hackleGeo = bag.add(place(new ConeGeometry(1, 1, 8, 1), [0, -0.17, 0], [Math.PI, 0, 0], [0.05, 0.3, 0.016]));
  const hackles = new InstancedMesh(hackleGeo, headMat, HN);
  hackles.castShadow = shadows;
  {
    const d = new Object3D();
    for (let i = 0; i < HN; i++) {
      const a = Math.PI * (0.3 + (1.4 * i) / (HN - 1)); // from the left cheek round the back to the right
      const rr = 0.2 + (i % 2) * 0.02;
      // two layers of long pointed neck feathers draping down over the shoulders (the cape)
      d.position.set(Math.sin(a) * rr * 0.9, -0.02 - (i % 2) * 0.05, Math.cos(a) * rr);
      d.rotation.set(0, a, 0);
      d.rotateX(-0.42 - (i % 2) * 0.1);
      d.scale.setScalar(0.9 + ((i * 7) % 5) * 0.05);
      d.updateMatrix();
      hackles.setMatrixAt(i, d.matrix);
    }
  }
  head.add(hackles);
  bag.add({ dispose: () => hackles.dispose() });
  const wattle = new Group();
  wattle.position.set(0, -0.085, 0.29);
  face.add(wattle);
  mesh(geo.wattle, wattleMat, wattle);

  const makeArm = (s: number): Arm => {
    const shoulder = new Group();
    shoulder.rotation.order = "YXZ";
    shoulder.position.set(s * SHOULDER[0], SHOULDER[1], SHOULDER[2]);
    torso.add(shoulder);
    const m = mesh(geo.arm, wingMat, shoulder);
    const glove = new Group();
    glove.position.z = ARM_REST;
    glove.scale.set(s * GLOVE, GLOVE, GLOVE);
    shoulder.add(glove);
    // thumb inward: the geometry's thumb sits at −x, the inside of the +x arm
    mesh(geo.glove, gloveMat, glove);
    mesh(geo.cuff, cuffMat, glove);
    return { shoulder, mesh: m, glove, side: s };
  };
  const arms: [Arm, Arm] = [makeArm(1), makeArm(-1)];

  const makeWing = (s: number) => {
    const w = new Group();
    w.rotation.order = "ZYX";
    w.position.set(s * 0.37, 0.62, -0.02);
    w.scale.x = s;
    torso.add(w);
    mesh(geo.wing, wingMat, w);
    return w;
  };
  const wings: [Group, Group] = [makeWing(1), makeWing(-1)];

  const makeLeg = (s: number) => {
    const l = new Group();
    l.position.set(s * 0.15, HIP_Y, 0.03);
    l.rotation.y = s * 0.12;
    base.add(l);
    mesh(geo.leg, legMat, l);
    return l;
  };
  const legs: [Group, Group] = [makeLeg(1), makeLeg(-1)];

  const tail = new Group();
  tail.position.set(0, 0.46, -0.36);
  torso.add(tail);
  const N = 9;
  const tailMesh = new InstancedMesh(geo.tail, tailMat, N);
  tailMesh.castShadow = shadows;
  const m4 = new Matrix4();
  const dummy = new Object3D();
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1) - 0.5;
    dummy.position.set(f * 0.07, -Math.abs(f) * 0.08, 0);
    dummy.rotation.set(Math.abs(f) * 0.5, 0, f * 1.5);
    // the two long main sickles in the middle arch highest; the coverts shorten outward
    const sc = (i === 4 ? 1.3 : i === 3 || i === 5 ? 1.18 : 1.08) - Math.abs(f) * 0.55;
    dummy.scale.set(1, sc, sc);
    dummy.updateMatrix();
    m4.copy(dummy.matrix);
    tailMesh.setMatrixAt(i, m4);
    tailMesh.setColorAt(i, new Color("#ffffff"));
  }
  tail.add(tailMesh);
  bag.add({ dispose: () => tailMesh.dispose() });

  // every accessory mounted once (hidden), so the environment binding reaches it; a look shows one
  const gearOf = {} as Record<CockAccessory, Mesh[]>;
  for (const k of COCK_ACCESSORIES) {
    const a = accessoryGeometry(k);
    const ms: Mesh[] = [];
    const add = (g: BufferGeometry | undefined, m: MeshPhysicalMaterial) => {
      if (!g) return;
      bag.add(g);
      const parents = a.on === "legs" ? legs : a.on === "head" ? [face] : a.on === "tail" ? [tail] : [torso];
      for (const p of parents) {
        const o = new Mesh(g, m);
        // one-sided pieces (the eyepatch) are modelled on +x, the camera side of the right-hand
        // bird; the left-hand one wears them mirrored so the camera still sees them
        if (side === 0) o.scale.x = -1;
        o.visible = false;
        p.add(o);
        ms.push(o);
      }
    };
    add(a.main, accMat);
    add(a.metal, metalMat);
    gearOf[k] = ms;
  }

  const c = new Color();
  const plume = new Color();
  const setColors = (body: string, accent: string, look?: Look) => {
    plume.set(body);
    if (look) shiftHsl(plume, look);
    for (const m of [bodyMat, headMat, wingMat]) {
      m.color.copy(plume);
      m.sheenColor.copy(mix(plume, "#c8bcff", 0.4));
    }
    browMat.color.copy(mix(plume, "#0e0214", 0.72));
    const flesh = mix("#d8248f", accent, 0.1);
    fleshMat.color.copy(flesh);
    wattleMat.color.copy(flesh);
    accMat.color.set(accent);
    const flare = look?.cock === "tailFlare";
    for (let i = 0; i < N; i++) {
      const f = Math.abs(i / (N - 1) - 0.5) * 2; // 0 centre → 1 outer
      if (f > (flare ? 0.4 : 0.9)) c.set(CORNER_LIT[side]);
      else if (f > 0.5 || (flare && f > 0.1)) c.copy(mix(plume, "#1a0628", 0.35));
      else c.copy(mix(plume, "#ffffff", flare ? 0.3 : 0.08));
      tailMesh.setColorAt(i, c);
    }
    if (tailMesh.instanceColor) tailMesh.instanceColor.needsUpdate = true;
    tailMesh.scale.set(1, flare ? 1.18 : 1, flare ? 1.12 : 1);
    for (const k of COCK_ACCESSORIES) for (const m of gearOf[k]) m.visible = look?.cock === k;
    const comb = look?.comb ?? 1;
    combG.scale.set(1, comb, 0.85 + 0.15 * comb);
    root.scale.setScalar(SCALE * (look?.scale ?? 1));
  };

  return { root, fall, hips, torso, bulk, head, beakLower, wattle, eyes, brows, arms, wings, legs, tail, fx, setColors };
}
