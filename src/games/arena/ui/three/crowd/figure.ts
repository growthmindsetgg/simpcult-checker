/**
 * The spectators' bodies: one merged geometry per kind of crowd, about 1 unit tall, feet at y = 0,
 * facing +z, in the rest pose the shader (crowd.ts) moves.
 *
 *   figureGeometry()    the ringside crowd (Chog arena, Moncock pit): people with a chog's spikes, a
 *                       rooster's comb and beak or a molandak's ears
 *   fanGeometry(lod)    the Derby crowd: Molandaks in tees. A round head in a mane of spines, two big
 *                       half-lidded eyes, the flat orange lip, and by seat a jockey cap, a spiky foam
 *                       wig or a scarf in their runner's colour, and a flag, phone, foam finger or
 *                       sign. "full" is for the people near the cameras ("mid": the same on a phone,
 *                       with coarser rounds); "lite" (about a quarter of the triangles) fills the
 *                       stands, where a fan is 10 to 40 px tall
 *
 * Every vertex carries `aPart` = (part, gate, tint): which part it moves with, who has it (−1
 * everyone; 0-9 the seat's species or headwear; 10 + n the holders of prop n) and its colour slot.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** what a vertex moves with */
export const PART = { body: 0, head: 1, armL: 2, armR: 3, flag: 4, phone: 5, legs: 6, sign: 7 } as const;
/** its colour slot (the shader's palette) */
export const TINT = { cloth: 0, skin: 1, accent: 2, dark: 3, flag: 4, phone: 5, hand: 6, beak: 7, eye: 8, quill: 9, tip: 10, lip: 11, lane: 12, lid: 13, foot: 14, sign: 15 } as const;
/** what a Derby fan holds (aFan.z) */
export const PROP = { none: 0, flag: 1, phone: 2, finger: 3, sign: 4 } as const;
/** and wears on its head or neck (aSeat.x) */
export const WEAR = { none: 0, cap: 1, wig: 2, scarf: 3 } as const;

export const SHOULDER_Y = 0.745;
export const SHOULDER_X = 0.14;
export const HAND_Y = 0.41;
/** the flag's cloth and the sign's board in the rest pose (width, height), for their print's UV */
export const FLAG = { w: 0.23, h: 0.3, y0: 0.24 } as const;
export const SIGN = { w: 0.33, h: 0.44 } as const;

function tag(g: BufferGeometry, part: number, gate: number, tint: number): BufferGeometry {
  // every part is an indexed primitive: keep the index, so shared vertices run the shader once
  g.deleteAttribute("uv");
  const n = g.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([part, gate, tint], i * 3);
  g.setAttribute("aPart", new BufferAttribute(a, 3));
  return g;
}

function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("crowd: figure merge failed");
  return g;
}

/* ── ringside ──────────────────────────────────────────────────────────────────────────── */

export function figureGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, part: number, tint: number, kind = -1) => parts.push(tag(g, part, kind, tint));
  // legs and shoes
  for (const sx of [-1, 1]) {
    add(new CylinderGeometry(0.044, 0.036, 0.47, 6, 1, true).translate(sx * 0.056, 0.235, 0), PART.legs, TINT.dark);
    add(new BoxGeometry(0.07, 0.04, 0.12).translate(sx * 0.058, 0.02, 0.025), PART.legs, TINT.dark);
  }
  // hips and torso: a tee, flatter front to back
  add(new CylinderGeometry(0.122, 0.1, 0.32, 10, 1).scale(1, 1, 0.66).translate(0, 0.6, 0), PART.body, TINT.cloth);
  add(new SphereGeometry(1, 8, 4).scale(0.135, 0.05, 0.09).translate(0, 0.748, 0), PART.body, TINT.cloth);
  add(new CylinderGeometry(0.032, 0.038, 0.08, 6, 1, true).translate(0, 0.79, 0), PART.head, TINT.skin);
  // the head
  add(new SphereGeometry(0.074, 10, 7).scale(0.95, 1.06, 1.0).translate(0, 0.875, 0), PART.head, TINT.skin);
  // arms and hands, hanging from the shoulders
  for (const [sx, part] of [
    [-1, PART.armL],
    [1, PART.armR],
  ] as const) {
    add(new CylinderGeometry(0.036, 0.028, 0.31, 5, 1, true).translate(sx * SHOULDER_X, SHOULDER_Y - 0.165, 0), part, TINT.cloth);
    add(new SphereGeometry(0.032, 5, 3).translate(sx * SHOULDER_X, HAND_Y, 0), part, TINT.hand);
  }
  // a chog: a crown of spikes swept back
  const up = new Vector3(0, 1, 0);
  const q = new Quaternion();
  const m = new Matrix4();
  for (let i = 0; i < 7; i++) {
    const a = -1.15 + (2.3 * i) / 6;
    const d = new Vector3(Math.sin(a) * 0.75, 0.55 + 0.35 * Math.cos(a), -0.55).normalize();
    q.setFromUnitVectors(up, d);
    const g = new ConeGeometry(0.026, 0.1, 4, 1, true).translate(0, 0.05, 0);
    g.applyMatrix4(m.compose(new Vector3(0, 0.875, 0).addScaledVector(d, 0.05), q, new Vector3(1, 1, 1)));
    add(g, PART.head, TINT.accent, 0);
  }
  // a rooster: a comb, a beak, a wattle
  for (const [y, z, r] of [
    [0.955, 0.035, 0.03],
    [0.968, -0.005, 0.032],
    [0.958, -0.045, 0.028],
  ] as const)
    add(new SphereGeometry(r, 5, 4).scale(0.42, 1, 1).translate(0, y, z), PART.head, TINT.accent, 1);
  add(new ConeGeometry(0.02, 0.055, 5, 1).rotateX(Math.PI / 2).translate(0, 0.865, 0.093), PART.head, TINT.beak, 1);
  add(new SphereGeometry(0.017, 4, 3).scale(0.6, 1.3, 1).translate(0, 0.82, 0.062), PART.head, TINT.accent, 1);
  // a molandak: two upright ears
  for (const sx of [-1, 1]) add(new SphereGeometry(1, 6, 4).scale(0.028, 0.055, 0.016).rotateZ(-sx * 0.3).translate(sx * 0.047, 0.955, -0.005), PART.head, TINT.skin, 2);
  // a flag on a short pole (raised from the right hand)
  add(new CylinderGeometry(0.006, 0.006, 0.44, 3, 1, true).translate(SHOULDER_X, HAND_Y + 0.22, 0), PART.flag, TINT.dark);
  add(new PlaneGeometry(0.22, 0.14, 3, 1).translate(SHOULDER_X + 0.11, HAND_Y + 0.37, 0), PART.flag, TINT.flag);
  // a phone (its torch faces the ring)
  add(new BoxGeometry(0.042, 0.075, 0.01).translate(SHOULDER_X, HAND_Y + 0.04, 0.03), PART.phone, TINT.phone);
  return mergeParts(parts);
}

/* ── the Derby's Molandaks ─────────────────────────────────────────────────────────────── */

const HEAD = new Vector3(0, 0.905, 0);
const HEAD_R = new Vector3(0.132, 0.117, 0.118);

/** a bunch of three-sided spines (4 vertices, 3 triangles each), dark at the root, light at the tip */
function spines(list: { base: Vector3; tip: Vector3; r: number }[], part: number, gate: number, root: number, tip: number): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const prt: number[] = [];
  const idx: number[] = [];
  const u = new Vector3();
  const v = new Vector3();
  const d = new Vector3();
  const p = new Vector3();
  for (const s of list) {
    d.copy(s.tip).sub(s.base).normalize();
    u.set(0, 1, 0);
    if (Math.abs(d.y) > 0.9) u.set(1, 0, 0);
    v.crossVectors(d, u).normalize();
    u.crossVectors(v, d);
    const o = pos.length / 3;
    pos.push(s.tip.x, s.tip.y, s.tip.z);
    nrm.push(d.x, d.y, d.z);
    prt.push(part, gate, tip);
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3 + 0.5;
      p.set(0, 0, 0).addScaledVector(u, Math.cos(a)).addScaledVector(v, Math.sin(a));
      pos.push(s.base.x + p.x * s.r, s.base.y + p.y * s.r, s.base.z + p.z * s.r);
      p.addScaledVector(d, 0.6).normalize();
      nrm.push(p.x, p.y, p.z);
      prt.push(part, gate, root);
      idx.push(o, o + 1 + k, o + 1 + ((k + 1) % 3));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute("aPart", new BufferAttribute(new Float32Array(prt), 3));
  g.setIndex(idx);
  return g;
}

/** the mane: spines spread evenly over the skull (a golden spiral), clear of the face and the neck */
function mane(total: number, len: number, r: number): { base: Vector3; tip: Vector3; r: number }[] {
  const out: { base: Vector3; tip: Vector3; r: number }[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < total; i++) {
    const y = 1 - (2 * (i + 0.5)) / total;
    const k = Math.sqrt(1 - y * y);
    const d = new Vector3(Math.cos(g * i) * k, y, Math.sin(g * i) * k);
    // the face looks out of a clearing: forward and a little down
    if (d.z * 0.93 - d.y * 0.36 > 0.36 || d.y < -0.42) continue;
    const base = d.clone().multiply(HEAD_R).multiplyScalar(0.86).add(HEAD);
    const l = len * (0.9 + 0.25 * ((i * 7) % 5) * 0.25);
    // combed back a little, like the art's dome
    const tip = d.clone().multiply(HEAD_R).normalize().multiplyScalar(l).add(new Vector3(0, 0.008, -0.03)).add(base);
    out.push({ base, tip, r });
  }
  return out;
}

export type FanLod = "full" | "mid" | "lite";
/** a Derby fan; see the file's head for what each seat wears and holds */
export function fanGeometry(lod: FanLod): BufferGeometry {
  const full = lod !== "lite";
  const fine = lod === "full";
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, part: number, tint: number, gate = -1) => parts.push(tag(g, part, gate, tint));

  /* legs and paws */
  for (const sx of [-1, 1]) {
    add(new CylinderGeometry(0.05, 0.042, 0.46, full ? 6 : 3, 1, true).translate(sx * 0.058, 0.235, 0), PART.legs, TINT.dark);
    if (full) add(new SphereGeometry(1, fine ? 6 : 4, 3).scale(0.05, 0.034, 0.08).translate(sx * 0.06, 0.028, 0.03), PART.legs, TINT.foot);
  }
  /* the tee */
  add(new CylinderGeometry(0.122, 0.112, 0.32, full ? 10 : 6, 1, true).scale(1, 1, 0.72).translate(0, 0.6, 0), PART.body, TINT.cloth);
  if (full) add(new SphereGeometry(1, 8, fine ? 4 : 3).scale(0.135, 0.05, 0.095).translate(0, 0.748, 0), PART.body, TINT.cloth);
  else add(new ConeGeometry(0.124, 0.06, 6, 1, true).scale(1, 1, 0.72).translate(0, 0.79, 0), PART.body, TINT.cloth);
  /* arms */
  for (const [sx, part] of [
    [-1, PART.armL],
    [1, PART.armR],
  ] as const) {
    add(new CylinderGeometry(0.041, 0.03, 0.31, fine ? 6 : full ? 4 : 3, 1, true).translate(sx * SHOULDER_X, SHOULDER_Y - 0.165, 0), part, TINT.cloth);
    if (full) add(new SphereGeometry(0.036, fine ? 5 : 4, fine ? 3 : 2).translate(sx * SHOULDER_X, HAND_Y, 0), part, TINT.hand);
  }

  /* the head, its mane and the face */
  add(new SphereGeometry(1, fine ? 10 : full ? 8 : 6, fine ? 7 : full ? 5 : 4).scale(HEAD_R.x, HEAD_R.y, HEAD_R.z).translate(HEAD.x, HEAD.y, HEAD.z), PART.head, TINT.skin);
  parts.push(spines(fine ? mane(58, 0.108, 0.03) : full ? mane(44, 0.114, 0.035) : mane(24, 0.125, 0.052), PART.head, -1, TINT.quill, TINT.tip));
  for (const sx of [-1, 1]) {
    const x = sx * 0.053;
    if (full) {
      add(new SphereGeometry(1, 8, fine ? 3 : 2, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(0.048, 0.037, 0.026).translate(x, 0.922, 0.098), PART.head, TINT.eye);
      add(new CircleGeometry(0.0165, 7).translate(sx * 0.047, 0.916, 0.1265), PART.head, TINT.phone);
      // the heavy lid, a third of the way down
      add(new SphereGeometry(1, 8, 2, 0, Math.PI * 2, 0, Math.PI * 0.38).scale(0.054, 0.046, 0.036).rotateX(0.32).translate(x, 0.918, 0.096), PART.head, TINT.lid);
      add(new SphereGeometry(1, fine ? 5 : 4, fine ? 3 : 2).scale(0.026, 0.034, 0.014).rotateZ(-sx * 0.55).translate(sx * 0.108, 1.0, 0.028), PART.head, TINT.lid);
    } else {
      add(new CircleGeometry(1, 5).scale(0.05, 0.036, 1).translate(x, 0.92, 0.122), PART.head, TINT.eye);
      add(new CircleGeometry(1, 4).scale(0.021, 0.024, 1).translate(sx * 0.047, 0.913, 0.126), PART.head, TINT.phone);
    }
  }
  if (full) add(new SphereGeometry(1, fine ? 8 : 6, 3).scale(0.066, 0.0165, 0.03).translate(0, 0.856, 0.098), PART.head, TINT.lip);
  else add(new PlaneGeometry(0.12, 0.03).translate(0, 0.856, 0.122), PART.head, TINT.lip);

  /* in their runner's colour: a jockey cap, a foam wig of fat spikes, a scarf */
  add(new SphereGeometry(1, full ? 8 : 6, full ? 3 : 2, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.118, 0.1, 0.12).rotateX(-0.1).translate(0, 0.962, 0.006), PART.head, TINT.lane, WEAR.cap);
  add(new CircleGeometry(1, full ? 7 : 4).scale(0.085, 0.075, 1).rotateX(-1.32).translate(0, 0.966, 0.135), PART.head, TINT.lane, WEAR.cap);
  {
    const fat: { base: Vector3; tip: Vector3; r: number }[] = [];
    for (let i = 0; i < 9; i++) {
      const a = -1.45 + (2.9 * i) / 8;
      const d = new Vector3(Math.sin(a), Math.cos(a) * 0.95 + 0.12, i % 2 ? 0.18 : -0.3).normalize();
      fat.push({ base: d.clone().multiply(HEAD_R).multiplyScalar(0.8).add(HEAD), tip: d.clone().multiplyScalar(0.27).add(HEAD), r: 0.056 });
    }
    parts.push(spines(fat, PART.head, WEAR.wig, TINT.lane, TINT.lane));
  }
  add(new CylinderGeometry(0.083, 0.105, 0.06, full ? 9 : 5, 1, true).translate(0, 0.79, 0.006), PART.body, TINT.lane, WEAR.scarf);
  add(new PlaneGeometry(0.05, 0.2).rotateZ(0.12).translate(0.04, 0.68, 0.1), PART.body, TINT.lane, WEAR.scarf);

  /* what they hold */
  const holds = (p: number) => 10 + p;
  const pole = FLAG.y0 + FLAG.h;
  add(full ? new CylinderGeometry(0.007, 0.007, pole, 3, 1, true).translate(SHOULDER_X, HAND_Y + pole / 2, 0) : new PlaneGeometry(0.014, pole).translate(SHOULDER_X, HAND_Y + pole / 2, 0), PART.flag, TINT.dark, holds(PROP.flag));
  add(new PlaneGeometry(FLAG.w, FLAG.h, full ? 4 : 2, 1).translate(SHOULDER_X + FLAG.w / 2, HAND_Y + FLAG.y0 + FLAG.h / 2, 0), PART.flag, TINT.flag, holds(PROP.flag));
  add((full ? new BoxGeometry(0.05, 0.085, 0.012) : new PlaneGeometry(0.05, 0.085)).translate(SHOULDER_X, HAND_Y + 0.04, 0.03), PART.phone, TINT.phone, holds(PROP.phone));
  // a foam finger on the right hand (it hangs with the arm and points up with it)
  add(new BoxGeometry(0.1, 0.1, 0.05).translate(SHOULDER_X, HAND_Y - 0.03, 0), PART.armR, TINT.lane, holds(PROP.finger));
  add(new BoxGeometry(0.044, 0.15, 0.046).translate(SHOULDER_X - 0.02, HAND_Y - 0.15, 0), PART.armR, TINT.lane, holds(PROP.finger));
  if (full) add(new BoxGeometry(0.036, 0.07, 0.044).rotateZ(-0.7).translate(SHOULDER_X + 0.062, HAND_Y - 0.06, 0), PART.armR, TINT.lane, holds(PROP.finger));
  // a sign, held in both hands (placed by the shader: at the chest, or up over the head)
  add(new PlaneGeometry(SIGN.w, SIGN.h), PART.sign, TINT.sign, holds(PROP.sign));
  return mergeParts(parts);
}
