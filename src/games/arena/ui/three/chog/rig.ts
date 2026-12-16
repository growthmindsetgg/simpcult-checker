/**
 * Chog, built in code after the official art (chog.xyz): the two-legged "curious kid" look — a
 * long onesie body with no neck; a big head (about half the height) crowned by a star of thick
 * leaf-shaped violet spikes that frames the face; the cream face mask with zigzag bangs; big glossy
 * black oval eyes; the pink blush against each eye's lower-outer corner; a tiny pink triangle nose;
 * pink boots with jagged cuffs. For the ring it wears boxing gloves (in the fighter's colours, so a
 * pair is told apart) over its pink mitten hands, and a satin belt.
 *
 * Geometry is shared by both fighters (ChogKit); each fighter owns only its tinted materials. The
 * rig is a tree of groups posed from a Pose every frame:
 *
 *   root (stance, facing) › fall (KO) › base (step, hop, turn, squash) › legs
 *                                                                      › torso (lean) › arms › gloves
 *                                                                                      › head › face, eyes, nose
 */
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { EYE, FACE, HEAD, NOSE, STANCE_X } from "./palette";
import { brassMaterial, eyeMaterial, faceMaterial, furMaterial, gearColor, glintMaterial, glossPinkMaterial, lacquerMaterial, pinkMaterial, satinMaterial, tintFur } from "./materials";
import { EXPR, faceTextures, furNormal } from "./textures";
import type { Pose } from "./pose";

/* ── geometry helpers ─────────────────────────────────────────────────────────────────────── */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** the art's fur ramp as a multiplier on the body colour: deep blue-violet low, light magenta-violet high */
function furRamp(y: number, out: number[]) {
  const t = sm(0.05, 1.45, y);
  out[0] = lerp(0.5, 1.55, t);
  out[1] = lerp(0.46, 1.08, t);
  out[2] = lerp(0.72, 1.16, t);
  return out;
}

/** vertex colours from a function of the (chog-space) position */
function paint(g: BufferGeometry, fn: (x: number, y: number, z: number, out: number[]) => number[]) {
  const p = g.getAttribute("position");
  const c = new Float32Array(p.count * 3);
  const o = [0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), o);
    c[i * 3] = o[0];
    c[i * 3 + 1] = o[1];
    c[i * 3 + 2] = o[2];
  }
  g.setAttribute("color", new BufferAttribute(c, 3));
  return g;
}

const ellipsoid = (rx: number, ry: number, rz: number, w = 32, h = 24) => new SphereGeometry(1, w, h).scale(rx, ry, rz);

/** a point on the head (phi from straight ahead, theta from the crown), relative to the head centre */
export function onHead(phiRel: number, theta: number, out = new Vector3()) {
  const phi = Math.PI / 2 + phiRel;
  return out.set(-Math.cos(phi) * Math.sin(theta) * HEAD.rx, Math.cos(theta) * HEAD.ry, Math.sin(phi) * Math.sin(theta) * HEAD.rz);
}
/** the head ellipsoid's outward normal at a surface point */
export const headNormal = (p: Vector3, out = new Vector3()) => out.set(p.x / HEAD.rx ** 2, p.y / HEAD.ry ** 2, p.z / HEAD.rz ** 2).normalize();

/**
 * One leaf-shaped spike: a lathe flattened to a blade, bent back, its broad face turned to the
 * front wherever it can be (the mane reads from the camera), tip lighter (magenta) than its root.
 */
function spike(dir: Vector3, len: number, width: number): BufferGeometry {
  const pts: Vector2[] = [new Vector2(0, -0.03)];
  for (let i = 0; i <= 10; i++) {
    const v = i / 10;
    // a thick cone with a slight leaf belly and a sharp tip
    pts.push(new Vector2(width * Math.pow(1 - v, 1.15) * (0.95 + 0.55 * v) + 1e-4, v * len));
  }
  const g = new LatheGeometry(pts, 12);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const v = Math.max(0, y / len);
    p.setZ(i, p.getZ(i) * 0.4 - 0.28 * len * v * v);
  }
  // basis: Y along the spike, Z the front-facing broad side
  const Y = dir.clone().normalize();
  const fwd = new Vector3(0, 0.3, 1);
  const Z = fwd.sub(Y.clone().multiplyScalar(fwd.dot(Y)));
  if (Z.lengthSq() < 1e-4) Z.set(0, 1, 0);
  Z.normalize();
  const X = new Vector3().crossVectors(Y, Z).normalize();
  g.applyMatrix4(new Matrix4().makeBasis(X, Y, Z));
  g.userData.len = len;
  return g;
}

/**
 * The crown: thick leaf-shaped spikes fanning round the face like a star (the official art's
 * silhouette: up, two upper, two side, two low), tipped back a little so their roots sit on the
 * back of the head, plus two behind for depth. `a` is the angle round the face (0 = straight up,
 * + to Chog's left), `tilt` how far each one leans back, then length and root width.
 */
type SpikeSpec = [a: number, tilt: number, len: number, width: number];
const SPIKES: SpikeSpec[] = [
  [0, 0.55, 0.46, 0.2],
  [0.78, 0.5, 0.43, 0.19],
  [-0.78, 0.5, 0.43, 0.19],
  [1.5, 0.48, 0.4, 0.18],
  [-1.5, 0.48, 0.4, 0.18],
  [2.25, 0.5, 0.32, 0.16],
  [-2.25, 0.5, 0.32, 0.16],
  [0.38, 1.25, 0.36, 0.17],
  [-0.38, 1.25, 0.36, 0.17],
];

function headGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const head = ellipsoid(HEAD.rx, HEAD.ry, HEAD.rz, 56, 40).translate(0, HEAD.cy, 0);
  parts.push(paint(head, (_x, y, _z, o) => furRamp(y, o)));
  for (const [a, tilt, len, w] of SPIKES) {
    const d = new Vector3(-Math.sin(a) * Math.cos(tilt), Math.cos(a) * Math.cos(tilt), -Math.sin(tilt)).normalize();
    const g = spike(d, len, w);
    // root sits inside the head surface along its direction
    const base = new Vector3(d.x * HEAD.rx, d.y * HEAD.ry, d.z * HEAD.rz).multiplyScalar(0.72);
    g.translate(base.x, base.y + HEAD.cy, base.z);
    const root = new Vector3(base.x, base.y + HEAD.cy, base.z);
    parts.push(
      paint(g, (x, y, z, o) => {
        const v = Math.min(1, Math.hypot(x - root.x, y - root.y, z - root.z) / len);
        furRamp(y, o);
        const tip = sm(0.35, 1, v);
        o[0] *= lerp(1, 1.32, tip);
        o[1] *= lerp(1, 1.05, tip);
        o[2] *= lerp(1, 1.08, tip);
        return o;
      }),
    );
  }
  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()), false);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error("chog head merge failed");
  return merged;
}

function bodyGeometry(): BufferGeometry {
  const prof = [
    [0, 0.17],
    [0.09, 0.175],
    [0.15, 0.2],
    [0.185, 0.26],
    [0.198, 0.36],
    [0.2, 0.46],
    [0.197, 0.58],
    [0.19, 0.7],
    [0.172, 0.8],
    [0.128, 0.88],
    [0.0, 0.92],
  ].map(([r, y]) => new Vector2(r + 1e-4, y));
  const g = new LatheGeometry(prof, 44).scale(1, 1, 0.9);
  return paint(g, (_x, y, _z, o) => furRamp(y, o));
}

function gloveGeometry(): BufferGeometry {
  // the fist points down the arm (-y); the thumb rides on the inner (-x) side
  const fist = ellipsoid(0.104, 0.122, 0.112, 36, 28);
  const thumb = ellipsoid(0.04, 0.066, 0.046, 18, 14).translate(-0.082, 0.01, 0.045);
  const pad = ellipsoid(0.09, 0.05, 0.1, 28, 16).translate(0, -0.075, 0);
  const merged = mergeGeometries([fist, thumb, pad].map((p) => p.toNonIndexed()), false);
  [fist, thumb, pad].forEach((p) => p.dispose());
  if (!merged) throw new Error("glove merge failed");
  return merged;
}

/* ── the kit (shared by both fighters) ────────────────────────────────────────────────────── */

const SCRATCH = new Vector3();

export class ChogKit {
  head = headGeometry();
  body = bodyGeometry();
  face: BufferGeometry;
  eyes: BufferGeometry;
  glints: BufferGeometry;
  nose: BufferGeometry;
  eyeY: number;
  arm = paint(new CapsuleGeometry(0.058, 0.2, 6, 16).translate(0, -0.13, 0), (_x, _y, _z, o) => {
    o[0] = 1.12;
    o[1] = 0.95;
    o[2] = 1.05;
    return o;
  });
  leg = paint(new CapsuleGeometry(0.074, 0.16, 6, 16).translate(0, -0.11, 0), (_x, y, _z, o) => furRamp(y + 0.3, o));
  foot = ellipsoid(0.086, 0.056, 0.122, 28, 18);
  /** the boot's cuff: pink, its top edge cut in fur-like points (the art's jagged boots) */
  bootCuff = (() => {
    const g = new CylinderGeometry(0.082, 0.088, 0.09, 32, 2, true);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) < 0.04) continue;
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const zig = Math.abs(((a / (Math.PI * 2)) * 9 + 1e3) % 1 - 0.5) * 2;
      p.setY(i, p.getY(i) - 0.035 * zig);
    }
    g.computeVertexNormals();
    return g;
  })();
  glove = gloveGeometry();
  cuff = new CylinderGeometry(0.07, 0.076, 0.062, 28, 1);
  belt = new TorusGeometry(0.2, 0.03, 14, 56).rotateX(Math.PI / 2).scale(1.0, 1, 0.9);
  buckle = new RoundedBoxGeometry(0.095, 0.072, 0.03, 3, 0.012);

  furNormal = furNormal();
  faces = faceTextures();
  pink = pinkMaterial();
  glossPink = glossPinkMaterial();
  eye = eyeMaterial();
  glint = glintMaterial();
  brass = brassMaterial(0.18);

  constructor() {
    const f = new SphereGeometry(1.004, 44, 36, Math.PI / 2 - FACE.phiHalf, 2 * FACE.phiHalf, FACE.th0, FACE.thLen);
    f.scale(HEAD.rx, HEAD.ry, HEAD.rz).translate(0, HEAD.cy, 0);
    this.face = f;

    const eyes: BufferGeometry[] = [];
    const glints: BufferGeometry[] = [];
    const p = new Vector3();
    const n = new Vector3();
    const Z = new Vector3(0, 0, 1);
    let eyeY = 0;
    for (const s of [-1, 1]) {
      onHead(s * EYE.phi, EYE.theta, p);
      headNormal(p, n);
      eyeY = p.y + HEAD.cy;
      const m = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(Z, n));
      const c = p.clone().addScaledVector(n, 0.002);
      const e = ellipsoid(EYE.rx, EYE.ry, EYE.rz, 32, 24).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z);
      eyes.push(e);
      const g1 = new SphereGeometry(0.019, 14, 10).scale(1, 1.25, 0.5).translate(s * 0.014, 0.03, EYE.rz * 0.95).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z);
      const g2 = new SphereGeometry(0.008, 10, 8).scale(1, 1, 0.5).translate(-s * 0.018, -0.032, EYE.rz * 0.9).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z);
      glints.push(g1, g2);
    }
    this.eyeY = eyeY;
    const em = mergeGeometries(eyes.map((g) => g.toNonIndexed()), false);
    const gm = mergeGeometries(glints.map((g) => g.toNonIndexed()), false);
    [...eyes, ...glints].forEach((g) => g.dispose());
    if (!em || !gm) throw new Error("eye merge failed");
    // eyes blink about their own centre line
    this.eyes = em.translate(0, -eyeY, 0);
    this.glints = gm.translate(0, -eyeY, 0);

    onHead(0, NOSE.theta, p);
    headNormal(p, n);
    const nm = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(Z, n));
    const c = p.clone().addScaledVector(n, 0.008);
    // the nose: a tiny rounded triangle, point down
    const nose = ellipsoid(0.03, 0.02, 0.014, 20, 14);
    const np = nose.getAttribute("position");
    for (let i = 0; i < np.count; i++) {
      const y = np.getY(i);
      const pinch = y < 0 ? 1 + (y / 0.02) * 0.78 : 1 + (y / 0.02) * 0.08;
      np.setX(i, np.getX(i) * pinch);
    }
    nose.computeVertexNormals();
    this.nose = nose.applyMatrix4(nm).translate(c.x, c.y + HEAD.cy, c.z);
  }

  dispose() {
    [this.head, this.body, this.face, this.eyes, this.glints, this.nose, this.arm, this.leg, this.foot, this.bootCuff, this.glove, this.cuff, this.belt, this.buckle].forEach((g) => g.dispose());
    [this.furNormal, ...this.faces].forEach((t) => t.dispose());
    [this.pink, this.glossPink, this.eye, this.glint, this.brass].forEach((m) => m.dispose());
  }
}

/* ── one fighter ──────────────────────────────────────────────────────────────────────────── */

type ArmRig = { g: Group; mesh: Mesh; glove: Group; gloveMesh: Mesh };
type LegRig = { g: Group; mesh: Mesh; foot: Mesh };

const NECK_Y = 0.83;
const HIP_Y = 0.3;
const SHOULDER = { x: 0.2, y: 0.69 };

export class ChogFighter {
  root = new Group();
  fallG = new Group();
  base = new Group();
  torso = new Group();
  head = new Group();
  eyesG = new Group();
  armL: ArmRig;
  armR: ArmRig;
  legL: LegRig;
  legR: LegRig;
  fur: MeshPhysicalMaterial;
  gear: MeshPhysicalMaterial;
  belt: MeshPhysicalMaterial;
  faceMat: MeshPhysicalMaterial;
  private accent = new Color();
  private owned: Material[];

  constructor(
    readonly side: 0 | 1,
    private kit: ChogKit,
    shadows: boolean,
  ) {
    this.fur = furMaterial(kit.furNormal);
    this.gear = lacquerMaterial();
    this.belt = satinMaterial();
    this.faceMat = faceMaterial(kit.faces[EXPR.happy]);
    this.owned = [this.fur, this.gear, this.belt, this.faceMat];

    const mesh = (g: BufferGeometry, m: Material, cast = true) => {
      const o = new Mesh(g, m);
      o.castShadow = shadows && cast;
      return o;
    };
    this.root.add(this.fallG);
    this.fallG.add(this.base);
    this.root.position.x = side === 0 ? -STANCE_X : STANCE_X;
    this.root.rotation.y = side === 0 ? Math.PI / 2 : -Math.PI / 2;

    // legs and feet
    const leg = (x: number): LegRig => {
      const g = new Group();
      g.position.set(x, HIP_Y, 0);
      const m = mesh(kit.leg, this.fur);
      const foot = mesh(kit.foot, kit.pink);
      foot.position.set(0, -0.255, 0.036);
      const cuff = mesh(kit.bootCuff, kit.pink);
      foot.add(cuff);
      cuff.position.set(0, 0.055, -0.036);
      g.add(m, foot);
      this.base.add(g);
      return { g, mesh: m, foot };
    };
    this.legL = leg(0.086);
    this.legR = leg(-0.086);

    // torso (pivots at the hips), the belt and buckle
    this.torso.position.y = HIP_Y;
    this.base.add(this.torso);
    const body = mesh(kit.body, this.fur);
    body.position.y = -HIP_Y;
    const belt = mesh(kit.belt, this.belt);
    belt.position.y = 0.4 - HIP_Y;
    const buckle = mesh(kit.buckle, kit.brass);
    buckle.position.set(0, 0.4 - HIP_Y, 0.2 * 0.9 + 0.022);
    this.torso.add(body, belt, buckle);

    // arms with gloves (the right glove is mirrored so both thumbs sit inside)
    const arm = (x: number): ArmRig => {
      const g = new Group();
      g.rotation.order = "YXZ";
      g.position.set(x, SHOULDER.y - HIP_Y, 0);
      const m = mesh(kit.arm, this.fur);
      const glove = new Group();
      const gm = mesh(kit.glove, this.gear);
      if (x < 0) gm.scale.x = -1;
      const cuff = mesh(kit.cuff, kit.brass);
      cuff.position.y = 0.112;
      glove.add(gm, cuff);
      glove.position.y = -0.3;
      g.add(m, glove);
      this.torso.add(g);
      return { g, mesh: m, glove, gloveMesh: gm };
    };
    this.armL = arm(SHOULDER.x);
    this.armR = arm(-SHOULDER.x);

    // the head (pivots at the neck)
    this.head.rotation.order = "YXZ";
    this.head.position.y = NECK_Y - HIP_Y;
    this.torso.add(this.head);
    const headMesh = mesh(kit.head, this.fur);
    headMesh.position.y = -NECK_Y;
    const face = mesh(kit.face, this.faceMat, false);
    face.position.y = -NECK_Y;
    const nose = mesh(kit.nose, kit.glossPink, false);
    nose.position.y = -NECK_Y;
    this.eyesG.position.y = kit.eyeY - NECK_Y;
    this.eyesG.add(mesh(kit.eyes, kit.eye, false), mesh(kit.glints, kit.glint, false));
    this.head.add(headMesh, face, nose, this.eyesG);
  }

  setColors(body: string, accent: string) {
    tintFur(this.fur, body);
    gearColor(accent, this.gear.color);
    gearColor(accent, this.belt.color);
    this.accent.set(accent);
  }

  /** world position of the head centre (for flashes and the dizzy stars) */
  headWorld(out: Vector3) {
    return this.head.localToWorld(out.set(0, HEAD.cy - NECK_Y, 0));
  }

  /**
   * Keep a falling chog inside the ropes: as it goes down, slide its stance in just far enough that
   * the head (and its crown) lands on the canvas, not over the ropes. A pure function of the pose,
   * so it never jitters; a standing chog is left exactly where its pose puts it.
   */
  keepInside(p: Pose, limit = 1.02) {
    const home = this.side === 0 ? -STANCE_X : STANCE_X;
    this.root.position.set(home, 0, 0);
    const k = Math.min(1, Math.max(0, p.fall / 0.9));
    if (k <= 0) return;
    this.root.updateMatrixWorld(true);
    const h = this.headWorld(SCRATCH);
    const over = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - limit);
    this.root.position.x = home - over(h.x) * k;
    this.root.position.z = -over(h.z) * k;
  }

  apply(p: Pose) {
    const s = this.side === 0 ? 1 : -1;
    this.fallG.rotation.set(-p.fall, s * p.fallYaw, 0, "YXZ");
    this.fallG.position.y = p.fallLift;
    this.base.position.set(s * p.back, p.lift, p.fwd);
    this.base.rotation.y = -s * p.turn;
    const sq = Math.max(0.55, p.sq);
    const xz = 1 / Math.sqrt(sq);
    this.base.scale.set(xz, sq, xz);
    this.torso.rotation.set(p.lean, 0, s * p.tilt);
    // the head turns to the opponent by `look`; the fists always aim down the fight line
    this.head.rotation.set(p.hp, s * p.turn * p.look - s * p.hy, p.hr);
    const aim = s * p.turn;

    // near/far: side 0 faces +x, so its right arm (local -x) is the one toward the camera
    const near = this.side === 0 ? this.armR : this.armL;
    const far = this.side === 0 ? this.armL : this.armR;
    const nearX = this.side === 0 ? -1 : 1;
    this.arm(near, p.aN, nearX, aim);
    this.arm(far, p.aF, -nearX, aim);
    const nl = this.side === 0 ? this.legR : this.legL;
    const fl = this.side === 0 ? this.legL : this.legR;
    this.leg(nl, p.lN, p.lNs, nearX * p.legSpread, aim);
    this.leg(fl, p.lF, p.lFs, -nearX * p.legSpread, aim);

    this.eyesG.scale.y = Math.max(0.06, p.eyes);
    this.eyesG.visible = p.face !== EXPR.ko;
    const map = this.kit.faces[p.face];
    if (this.faceMat.map !== map) this.faceMat.map = map;
    this.fur.emissive.copy(this.accent).multiplyScalar(0.22 * p.hit);
  }

  private arm(a: ArmRig, p: Pose["aN"], sx: number, aim: number) {
    a.g.rotation.set(p.pitch, -sx * p.inward + aim, sx * p.spread);
    a.mesh.scale.y = p.reach;
    a.glove.position.y = -0.3 * p.reach;
  }

  /** legs aim down the fight line like the fists, so a kick lands on the opponent, not the camera */
  private leg(l: LegRig, pitch: number, stretch: number, spread: number, aim: number) {
    l.g.rotation.set(pitch, aim, spread * 0.5, "YXZ");
    l.mesh.scale.y = stretch;
    l.foot.position.y = -0.255 * stretch;
  }

  dispose() {
    this.owned.forEach((m) => m.dispose());
  }
}
