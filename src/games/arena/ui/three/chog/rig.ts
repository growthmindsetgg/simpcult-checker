/**
 * Chog, built in code after the official art (chog.xyz) and the community's "sturdy, grumpy
 * two-legged" Chog, grown up for the ring: a deep-chested body with square shoulders; a head about a
 * third of the height crowned by a full mane of leaf-shaped violet spikes (a front star and a back
 * layer, and a low ruff by the cheeks) that frames the whole face; the cream face mask with zigzag
 * bangs; the community art's eyes (white with a black pupil) set under heavy fur brows and cream
 * lids, with the puffy pink bags right under them (weary and unimpressed, not a baby's stare); a
 * pink pig-snout nose with two nostrils; a small deadpan mouth; pink boots with jagged cuffs. For
 * the ring it wears laced boxing gloves (in the fighter's colours, so a pair is told apart) over its
 * pink mitten hands, satin trunks with a waistband and a hem in its corner's colour.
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
  ConeGeometry,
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
  type CanvasTexture,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { CHOG_ACCESSORIES, CHOG_GEAR, CORNER, type ChogAccessory, type ChogAward, type ChogWalkout, type Look } from "../looks";
import { BODY_PROFILE, EYE, FACE, HEAD, MOUTH, NOSE, STANCE_X } from "./palette";
import { brassMaterial, creamMaterial, eyeMaterial, scleraMaterial, faceMaterial, furMaterial, gearColor, glintMaterial, glossPinkMaterial, lacquerMaterial, laceMaterial, pinkMaterial, satinMaterial, tintFur } from "./materials";
import { EXPR, faceTextures, furNormal } from "./textures";
import type { Pose } from "./pose";
import { KIT_DARK, outfitKey, type ChogOutfit } from "./outfit";
import { carriedBelt, disposeWardrobe, hoodieGeometry, kitCanvas, paintKit, wardrobeGeometry, type Wardrobe } from "./wardrobe";
import { brandCanvas, brandKitGeometry, paintBrandKit, type BrandKit } from "./brandkit";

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
/** the back layer: thinner spikes between the front star's, swept further back, so the mane is full from any side */
const BACK_SPIKES: SpikeSpec[] = [
  [0.4, 0.95, 0.38, 0.13],
  [-0.4, 0.95, 0.38, 0.13],
  [1.15, 0.9, 0.36, 0.13],
  [-1.15, 0.9, 0.36, 0.13],
  [1.9, 0.95, 0.3, 0.12],
  [-1.9, 0.95, 0.3, 0.12],
  [0, 1.6, 0.32, 0.14],
  // the low ruff beside the cheeks, so the spikes ring the whole face as in the community art
  [2.62, 0.62, 0.26, 0.13],
  [-2.62, 0.62, 0.26, 0.13],
];

/** a brow: a thick ridge of fur over each eye, its inner end low toward the nose (the glare) */
const BROW = { dTheta: 0.24, phi: 0.35, len: 0.075, r: 0.02, slant: 0.32 } as const;

function headGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const head = ellipsoid(HEAD.rx, HEAD.ry, HEAD.rz, 56, 40).translate(0, HEAD.cy, 0);
  parts.push(paint(head, (_x, y, _z, o) => furRamp(y, o)));
  for (const [a, tilt, len, w] of [...SPIKES, ...BACK_SPIKES]) {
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
  for (const s of [-1, 1]) {
    // the ridge lies along the head's horizontal tangent, rolled so its inner end dips
    const p = onHead(s * BROW.phi, EYE.theta - BROW.dTheta);
    const n = headNormal(p);
    const across = new Vector3(0, 1, 0).cross(n).normalize();
    const up = new Vector3().crossVectors(n, across).normalize();
    const axis = across.clone().multiplyScalar(Math.cos(BROW.slant)).addScaledVector(up, -s * Math.sin(BROW.slant)).normalize();
    const g = new CapsuleGeometry(BROW.r, BROW.len, 4, 12).scale(1, 1, 0.7);
    g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(UP, axis)));
    g.translate(p.x + n.x * 0.006, p.y + HEAD.cy + n.y * 0.006, p.z + n.z * 0.006);
    parts.push(paint(g, (_x, y, _z, o) => {
      furRamp(y, o);
      o[0] *= 0.72;
      o[1] *= 0.66;
      o[2] *= 0.8;
      return o;
    }));
  }
  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()), false);
  parts.forEach((p) => p.dispose());
  if (!merged) throw new Error("chog head merge failed");
  return merged;
}

function bodyGeometry(): BufferGeometry {
  // a fighter's torso: a firm waist under the trunks, then a deep chest and square shoulders
  // rising into a short thick neck under the head (palette.ts BODY_PROFILE)
  const prof = BODY_PROFILE.map(([r, y]) => new Vector2(r + 1e-4, y));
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

/** the glove's laces: a white criss-cross up the inside of the wrist, under the cuff tape */
function laceGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const y = 0.035 + i * 0.026;
    for (const s of [-1, 1]) parts.push(at(new CapsuleGeometry(0.0055, 0.04, 2, 6), -0.092, y, 0.0, 0, 0, Math.PI / 2 + s * 0.55).rotateY(0.25));
  }
  // the bow at the top
  parts.push(at(new TorusGeometry(0.012, 0.0045, 6, 12).scale(1, 0.6, 1), -0.096, 0.112, 0.012, 0, Math.PI / 2, 0));
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()), false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("lace merge failed");
  return g;
}

/** satin trunks: a short flared shell round the hips, open at the hem (the belt is its waistband) */
function trunksGeometry(): BufferGeometry {
  const prof = [
    [0.238, 0.205],
    [0.232, 0.25],
    [0.222, 0.31],
    [0.212, 0.37],
    [0.208, 0.405],
  ].map(([r, y]) => new Vector2(r, y));
  return new LatheGeometry(prof, 40).scale(1, 1, 0.92);
}

/* ── accessories (one look each; built once, shared, toggled per fighter) ─────────────────── */

const mergeParts = (parts: BufferGeometry[]) => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("chog accessory merge failed");
  return g;
};
const at = (g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
/** flip a geometry's faces and normals (an inner wall seen from inside) */
function insideOut(g: BufferGeometry) {
  const idx = g.index;
  if (idx) for (let i = 0; i < idx.count; i += 3) {
    const t = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, t);
  }
  const n = g.getAttribute("normal");
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}
const UP = new Vector3(0, 1, 0);
const ZAX = new Vector3(0, 0, 1);
/** a part modelled about the Y axis, stood on the head surface at (phi, theta) along its normal */
function onHeadPart(g: BufferGeometry, phi: number, theta: number, sink: number) {
  const p = onHead(phi, theta);
  const n = headNormal(p);
  g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(UP, n)));
  return g.translate(p.x - n.x * sink, p.y + HEAD.cy - n.y * sink, p.z - n.z * sink);
}
/** the spike basis (as spike() builds it) for a crown spike of SPIKES */
function spikeFrame([a, tilt]: SpikeSpec) {
  const d = new Vector3(-Math.sin(a) * Math.cos(tilt), Math.cos(a) * Math.cos(tilt), -Math.sin(tilt)).normalize();
  const fwd = new Vector3(0, 0.3, 1);
  const Z = fwd.sub(d.clone().multiplyScalar(fwd.dot(d))).normalize();
  const X = new Vector3().crossVectors(d, Z).normalize();
  const base = new Vector3(d.x * HEAD.rx, d.y * HEAD.ry, d.z * HEAD.rz).multiplyScalar(0.72);
  base.y += HEAD.cy;
  return { X, Y: d, Z, base, m: new Matrix4().makeBasis(X, d, Z).setPosition(base) };
}

/**
 * Accessory geometry in chog space (feet at 0). `main` is painted in the fighter's accent; `metal`
 * (optional) is brass. Head pieces ride the head, arm pieces both arms (in the arm's own space:
 * the shoulder at 0, the glove 0.3 down), the others the torso.
 */
type AccessoryGeo = { on: "head" | "torso" | "arms"; main: BufferGeometry; metal?: BufferGeometry; /** a part worn on both arms too (arm space): the hoodie's sleeves */ arms?: BufferGeometry };
function accessoryGeometry(kind: ChogAccessory): AccessoryGeo {
  switch (kind) {
    case "headband": {
      // a sweatband across the bangs, tipped down at the front, two tails knotted at the back
      const dy = 0.165;
      const k = Math.sqrt(1 - (dy / HEAD.ry) ** 2) * 1.07;
      const band = new TorusGeometry(1, 0.026, 10, 56).rotateX(Math.PI / 2).scale(HEAD.rx * k, 1.6, HEAD.rz * k);
      band.rotateX(0.12).translate(0, HEAD.cy + dy, 0);
      const tails = [-1, 1].map((s) => at(new CapsuleGeometry(0.022, 0.13, 4, 10).scale(1.5, 1, 0.45), s * 0.045, HEAD.cy + dy - 0.03, -HEAD.rz * k - 0.035, -0.55, 0, s * 0.35));
      const knot = at(new SphereGeometry(0.03, 12, 10), 0, HEAD.cy + dy + 0.02, -HEAD.rz * k - 0.012);
      return { on: "head", main: mergeParts([band, ...tails, knot]) };
    }
    case "earrings": {
      // brass bands round both side spikes (the "ears"), each with an accent bead hanging below
      const rings: BufferGeometry[] = [];
      const beads: BufferGeometry[] = [];
      for (const spec of [SPIKES[3], SPIKES[4]]) {
        const f = spikeFrame(spec);
        const v = 0.3;
        const len = spec[2];
        const w = spec[3] * Math.pow(1 - v, 1.15) * (0.95 + 0.55 * v);
        const ring = new TorusGeometry(1, 0.11, 8, 28).rotateX(Math.PI / 2).scale(w + 0.012, 0.085, w * 0.4 + 0.014);
        ring.translate(0, v * len, -0.28 * len * v * v).applyMatrix4(f.m);
        rings.push(ring);
        const c = new Vector3(0, v * len, -0.28 * len * v * v).applyMatrix4(f.m);
        const down = f.X.y > 0 ? -1 : 1;
        c.addScaledVector(f.X, down * (w + 0.04));
        beads.push(new SphereGeometry(0.024, 12, 10).scale(1, 1.25, 1).translate(c.x, c.y, c.z));
      }
      return { on: "head", main: mergeParts(beads), metal: mergeParts(rings) };
    }
    case "eyepatch": {
      // a patch over Chog's left eye, its strap a great circle tipped across the brow
      const patch = new SphereGeometry(1, 20, 14).scale(EYE.rx * 1.45, EYE.ry * 1.3, 0.022);
      const p = onHead(EYE.phi, EYE.theta);
      const n = headNormal(p);
      patch.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(ZAX, n)));
      patch.translate(p.x + n.x * 0.012, p.y + HEAD.cy + n.y * 0.012, p.z + n.z * 0.012);
      const u = p.clone().normalize();
      const plane = new Vector3().crossVectors(u, new Vector3(-0.55, 0.85, 0)).normalize();
      const strap = new TorusGeometry(1, 0.03, 6, 64);
      strap.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(ZAX, plane)));
      strap.scale(HEAD.rx * 1.035, HEAD.ry * 1.035, HEAD.rz * 1.035).translate(0, HEAD.cy, 0);
      return { on: "head", main: mergeParts([patch, strap]) };
    }
    case "scarf": {
      // a thick knit scarf under the chin, one end hanging beside the chest print (never over it)
      const ring = new TorusGeometry(0.205, 0.045, 12, 40).rotateX(Math.PI / 2).scale(1, 1, 0.92).translate(0, 0.775, 0.005);
      const end = at(new RoundedBoxGeometry(0.075, 0.2, 0.03, 2, 0.012), 0, 0.62, 0.22, -0.12, 0, 0.1).rotateY(0.98);
      const fringe = at(new CylinderGeometry(0.041, 0.037, 0.025, 12), -0.01, 0.515, 0.232, -0.12, 0, 0.1).rotateY(0.98);
      return { on: "torso", main: mergeParts([ring, end, fringe]) };
    }
    case "crown": {
      // a tiny brass crown worn rakishly on the brow, a velvet cap inside and accent gems on the band
      const band = new CylinderGeometry(0.07, 0.062, 0.07, 30, 2, true);
      const bp = band.getAttribute("position");
      for (let i = 0; i < bp.count; i++) {
        if (bp.getY(i) < 0.03) continue;
        const a = Math.atan2(bp.getZ(i), bp.getX(i));
        const zig = Math.abs(((a / (Math.PI * 2)) * 5 + 1e3) % 1 - 0.5) * 2;
        bp.setY(i, bp.getY(i) + 0.03 * (1 - zig));
      }
      band.computeVertexNormals();
      band.translate(0, 0.035, 0);
      const inner = insideOut(band.clone().scale(0.96, 1, 0.96)); // the band's inside face
      const cap = new SphereGeometry(0.06, 18, 12).scale(1, 0.75, 1).translate(0, 0.03, 0);
      const gems = [0, 1, 2, 3, 4].map((i) => {
        const a = Math.PI / 2 + ((i - 2) * Math.PI) / 5;
        return new SphereGeometry(0.012, 8, 6).translate(Math.cos(a) * 0.069, 0.03, Math.sin(a) * 0.069);
      });
      const metal = mergeParts([band, inner]);
      const main = mergeParts([cap, ...gems]);
      for (const g of [metal, main]) onHeadPart(g.scale(1.35, 1.35, 1.35).rotateZ(-0.25), 0.33, 0.52, 0.045);
      return { on: "head", main, metal };
    }
    case "medal": {
      // a champion's medal on a ribbon: the ribbon round the neck in the accent, the disc brass
      const ribbon = new TorusGeometry(0.2, 0.014, 6, 40).rotateX(Math.PI / 2).scale(1, 1, 0.94).translate(0, 0.78, 0.005);
      const legs = [-1, 1].map((s) => at(new RoundedBoxGeometry(0.03, 0.17, 0.01, 1, 0.004), s * 0.03, 0.67, 0.212, -0.1, 0, -s * 0.33));
      const disc = new CylinderGeometry(0.052, 0.052, 0.014, 26).rotateX(Math.PI / 2).translate(0, 0.57, 0.224);
      const rim = new TorusGeometry(0.052, 0.007, 6, 26).translate(0, 0.57, 0.224);
      return { on: "torso", main: mergeParts([ribbon, ...legs]), metal: mergeParts([disc, rim]) };
    }
    case "beads": {
      // a string of wooden prayer beads round the neck, a bigger brass-banded bead at the breastbone, above the chest print
      const beads: BufferGeometry[] = [];
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        const dip = 0.05 * ((Math.cos(a) + 1) / 2) ** 2;
        beads.push(new SphereGeometry(0.019, 10, 8).translate(Math.sin(a) * 0.212, 0.785 - dip, Math.cos(a) * 0.2));
      }
      beads.push(new SphereGeometry(0.026, 14, 10).translate(0, 0.716, 0.214));
      const band = new TorusGeometry(0.026, 0.005, 6, 20).rotateX(Math.PI / 2).translate(0, 0.716, 0.214);
      return { on: "torso", main: mergeParts(beads), metal: band };
    }
    case "wraps": {
      // heavy hand wraps taped up the forearm above the glove cuff, a criss-cross over the top band
      const lo = new CylinderGeometry(0.073, 0.075, 0.05, 20, 1).translate(0, -0.132, 0);
      const hi = new CylinderGeometry(0.07, 0.072, 0.03, 20, 1).translate(0, -0.078, 0);
      const cross = [-1, 1].map((s) => at(new CapsuleGeometry(0.008, 0.07, 2, 6), 0, -0.105, 0.068, 0, 0, s * 0.6));
      return { on: "arms", main: mergeParts([lo, hi, ...cross]) };
    }
    case "collar": {
      // a studded leather collar round the neck, brass studs across the front
      const band = new TorusGeometry(0.196, 0.026, 10, 44).rotateX(Math.PI / 2).scale(1, 1.25, 0.93).translate(0, 0.8, 0.004);
      const studs: BufferGeometry[] = [];
      for (let i = 0; i < 9; i++) {
        const a = -1.6 + (i / 8) * 3.2;
        const g = new ConeGeometry(0.013, 0.032, 8, 1).rotateX(Math.PI / 2);
        g.rotateY(a).translate(Math.sin(a) * 0.22, 0.8, Math.cos(a) * 0.205);
        studs.push(g);
      }
      return { on: "torso", main: band, metal: mergeParts(studs) };
    }
    case "mouthguard": {
      // a bright gumshield showing across the mouth (the brawler's grin)
      const p = onHead(0, MOUTH.theta - 0.02);
      const n = headNormal(p);
      const g = new CapsuleGeometry(0.017, 0.07, 4, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.55);
      g.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(ZAX, n)));
      g.translate(p.x + n.x * 0.01, p.y + HEAD.cy + n.y * 0.01, p.z + n.z * 0.01);
      return { on: "head", main: g };
    }
    case "robe": {
      // the walk-out robe: satin, open down the front, a sash at the waist, the hood bunched behind
      // the neck and a gold trim on the hem
      const prof = [
        [0.15, 0.9],
        [0.21, 0.86],
        [0.258, 0.79],
        [0.266, 0.7],
        [0.26, 0.58],
        [0.255, 0.46],
        [0.268, 0.34],
        [0.29, 0.22],
        [0.305, 0.13],
      ].map(([r, y]) => new Vector2(r, y));
      const open = 0.42;
      const shell = new LatheGeometry(prof, 36, open, Math.PI * 2 - 2 * open).scale(1, 1, 0.94);
      const lining = insideOut(shell.clone().scale(0.985, 1, 0.985));
      const sash = new TorusGeometry(0.262, 0.022, 8, 40).rotateX(Math.PI / 2).scale(1, 1, 0.94).translate(0, 0.45, 0);
      const hood = new TorusGeometry(0.19, 0.055, 8, 18, Math.PI).rotateX(-Math.PI / 2).scale(1, 1, 0.82).translate(0, 0.85, -0.02);
      const trim = new TorusGeometry(0.305, 0.011, 6, 40, Math.PI * 2 - 2 * open).rotateZ(Math.PI / 2 + open).rotateX(Math.PI / 2).scale(1, 1, 0.94).translate(0, 0.13, 0);
      return { on: "torso", main: mergeParts([shell, lining, sash, hood]), metal: trim };
    }
    case "hoodie": {
      // the walk-out hoodie: hood down behind the neck, a front pocket, drawstrings, sleeves
      const h = hoodieGeometry();
      return { on: "torso", main: h.main, metal: h.metal, arms: h.arms };
    }
    case "towel": {
      // a towel round the neck, both ends hanging down the chest
      const ring = new TorusGeometry(0.205, 0.042, 10, 40).rotateX(Math.PI / 2).scale(1, 0.6, 0.93).translate(0, 0.795, 0.006);
      const ends = [-1, 1].map((s) => at(new RoundedBoxGeometry(0.085, 0.26, 0.024, 2, 0.01), s * 0.092, 0.64, 0.214, -0.14, 0, s * 0.06));
      return { on: "torso", main: mergeParts([ring, ...ends]) };
    }
    case "beltCarry": {
      // the title belt carried over the shoulder down the aisle (handed to the corner before the bell)
      const strap = new TorusGeometry(0.207, 0.04, 10, 48).rotateX(Math.PI / 2).scale(1.55, 0.9, 0.98).rotateZ(0.9).translate(0, 0.6, 0);
      const plate = new RoundedBoxGeometry(0.19, 0.12, 0.026, 3, 0.012).rotateZ(0.9).translate(0, 0.6, 0.216);
      const gem = new SphereGeometry(0.028, 16, 10).scale(1, 1, 0.5).translate(0, 0.6, 0.232);
      return { on: "torso", main: mergeParts([strap, gem]), metal: plate };
    }
    case "champBelt": {
      // a title belt over the waistband: a wide strap in the accent and a big brass plate in front
      const strap = new TorusGeometry(0.207, 0.042, 10, 48).rotateX(Math.PI / 2).scale(1, 0.9, 0.9).translate(0, 0.4, 0);
      const plate = at(new RoundedBoxGeometry(0.2, 0.13, 0.026, 3, 0.012), 0, 0.4, 0.205);
      const sides = [-1, 1].map((s) => at(new RoundedBoxGeometry(0.07, 0.085, 0.02, 2, 0.008), s * 0.15, 0.4, 0.16, 0, s * 0.62, 0));
      const gem = at(new SphereGeometry(0.03, 16, 10).scale(1, 1, 0.5), 0, 0.405, 0.222);
      return { on: "torso", main: mergeParts([strap, gem]), metal: mergeParts([plate, ...sides]) };
    }
  }
}

/* ── the kit (shared by both fighters) ────────────────────────────────────────────────────── */

const SCRATCH = new Vector3();

export class ChogKit {
  head = headGeometry();
  body = bodyGeometry();
  face: BufferGeometry;
  /** the pupils (glossy black); the whites are `sclera` */
  eyes: BufferGeometry;
  sclera: BufferGeometry;
  glints: BufferGeometry;
  nose: BufferGeometry;
  nostrils: BufferGeometry;
  eyeY: number;
  arm = paint(new CapsuleGeometry(0.065, 0.2, 6, 16).translate(0, -0.13, 0), (_x, _y, _z, o) => {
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
  /** the glove laces: only at the high tier (two draw calls a fighter saved on phones) */
  laces: BufferGeometry | null;
  /** the old satin trunks: the referee's trousers seat (the fighters wear chog/wardrobe.ts's kit) */
  trunks = trunksGeometry();
  /** cream upper lids over the top of each eye, the lid line sloping down toward the nose */
  lids: BufferGeometry;
  cuff = new CylinderGeometry(0.07, 0.076, 0.07, 28, 1);
  /** the fight kit's pieces (outfit.ts chooses, wardrobe.ts builds), and the favourite's title belt over a robe or hoodie */
  wardrobe: Wardrobe = wardrobeGeometry();
  /** v0.6: the branded rash guard, its sleeves and the SIMPCULT headband (chog/brandkit.ts) */
  brand: BrandKit = brandKitGeometry();
  beltOver = carriedBelt(true);

  furNormal = furNormal();
  faces = faceTextures();
  pink = pinkMaterial();
  glossPink = glossPinkMaterial();
  eye = eyeMaterial();
  white = scleraMaterial();
  glint = glintMaterial();
  brass = brassMaterial(0.18);
  cream = creamMaterial();
  lace = laceMaterial();
  /** every accessory, built once and shared by both fighters */
  accessories = Object.fromEntries(CHOG_ACCESSORIES.map((k) => [k, accessoryGeometry(k)])) as Record<ChogAccessory, AccessoryGeo>;

  constructor(quality: "high" | "mid" = "high") {
    this.laces = quality === "high" ? laceGeometry() : null;
    const f = new SphereGeometry(1.004, 44, 36, Math.PI / 2 - FACE.phiHalf, 2 * FACE.phiHalf, FACE.th0, FACE.thLen);
    f.scale(HEAD.rx, HEAD.ry, HEAD.rz).translate(0, HEAD.cy, 0);
    this.face = f;

    const eyes: BufferGeometry[] = [];
    const whites: BufferGeometry[] = [];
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
      whites.push(ellipsoid(EYE.rx, EYE.ry, EYE.rz, 32, 24).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z));
      // the pupil: a black disc on the front of the white, a little low and toward the nose (the glare)
      const e = ellipsoid(EYE.rx * 0.56, EYE.ry * 0.6, EYE.rz * 0.55, 24, 18).translate(-s * EYE.rx * 0.12, -EYE.ry * 0.12, EYE.rz * 0.62);
      eyes.push(e.applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z));
      // catchlights on the pupil, under the lid line
      const g1 = new SphereGeometry(0.0075, 12, 8).scale(1, 1.2, 0.5).translate(-s * EYE.rx * 0.12 + s * 0.007, -EYE.ry * 0.05, EYE.rz * 1.2).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z);
      const g2 = new SphereGeometry(0.0035, 8, 6).scale(1, 1, 0.5).translate(-s * EYE.rx * 0.12 - s * 0.008, -EYE.ry * 0.3, EYE.rz * 1.15).applyMatrix4(m).translate(c.x, c.y + HEAD.cy, c.z);
      glints.push(g1, g2);
    }
    this.eyeY = eyeY;
    const lids: BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      onHead(s * EYE.phi, EYE.theta, p);
      headNormal(p, n);
      const m = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(Z, n));
      // the upper cap of a slightly larger eye, rolled so the inner corner sits lower
      const lid = new SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.34);
      lid.scale(EYE.rx * 1.16, EYE.ry * 1.12, EYE.rz * 1.9).rotateZ(-s * 0.32).translate(0, EYE.ry * 0.08, 0.002);
      lids.push(lid.applyMatrix4(m).translate(p.x + n.x * 0.003, p.y + HEAD.cy + n.y * 0.003, p.z + n.z * 0.003));
    }
    const lm = mergeGeometries(lids.map((g) => g.toNonIndexed()), false);
    lids.forEach((g) => g.dispose());
    if (!lm) throw new Error("lid merge failed");
    this.lids = lm;
    const em = mergeGeometries(eyes.map((g) => g.toNonIndexed()), false);
    const wm = mergeGeometries(whites.map((g) => g.toNonIndexed()), false);
    const gm = mergeGeometries(glints.map((g) => g.toNonIndexed()), false);
    [...eyes, ...whites, ...glints].forEach((g) => g.dispose());
    if (!em || !wm || !gm) throw new Error("eye merge failed");
    // eyes blink about their own centre line
    this.eyes = em.translate(0, -eyeY, 0);
    this.sclera = wm.translate(0, -eyeY, 0);
    this.glints = gm.translate(0, -eyeY, 0);

    onHead(0, NOSE.theta, p);
    headNormal(p, n);
    const nm = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(Z, n));
    const c = p.clone().addScaledVector(n, 0.008);
    // the nose: the community art's pink pig snout, a broad flat oval with two nostrils
    const nose = ellipsoid(0.042, 0.028, 0.018, 24, 16);
    const np = nose.getAttribute("position");
    for (let i = 0; i < np.count; i++) {
      const y = np.getY(i);
      // a touch wider at the bottom
      np.setX(i, np.getX(i) * (1 - (y / 0.028) * 0.12));
      // flat across the front
      if (np.getZ(i) > 0.009) np.setZ(i, 0.009 + (np.getZ(i) - 0.009) * 0.35);
    }
    nose.computeVertexNormals();
    this.nose = nose.applyMatrix4(nm).translate(c.x, c.y + HEAD.cy, c.z);
    const nostrils = [-1, 1].map((s) => ellipsoid(0.0085, 0.0115, 0.006, 12, 8).rotateZ(s * 0.35).translate(s * 0.0155, -0.002, 0.0105).applyMatrix4(nm).translate(c.x, c.y + HEAD.cy, c.z));
    const nm2 = mergeGeometries(nostrils.map((g) => g.toNonIndexed()), false);
    nostrils.forEach((g) => g.dispose());
    if (!nm2) throw new Error("nostril merge failed");
    this.nostrils = nm2;
  }

  dispose() {
    [this.head, this.body, this.face, this.eyes, this.sclera, this.glints, this.nose, this.nostrils, this.lids, this.arm, this.leg, this.foot, this.bootCuff, this.glove, this.laces, this.trunks, this.cuff, this.beltOver.strap, this.beltOver.plate].forEach((g) => g?.dispose());
    disposeWardrobe(this.wardrobe);
    for (const g of Object.values(this.brand)) g.dispose();
    for (const a of Object.values(this.accessories)) [a.main, a.metal, a.arms].forEach((g) => g?.dispose());
    [this.furNormal, ...this.faces].forEach((t) => t.dispose());
    [this.pink, this.glossPink, this.eye, this.white, this.glint, this.brass, this.cream, this.lace].forEach((m) => m.dispose());
  }
}

/* ── one fighter ──────────────────────────────────────────────────────────────────────────── */

/** an arm and its hands: one of the boxing glove (+ cuff, laces), the MMA glove (paw, pad, strap) or the taped paw is shown */
type ArmRig = { g: Group; mesh: Mesh; glove: Group; gloveMesh: Mesh; boxing: Mesh[]; mma: Mesh[]; tape: Mesh[] };
/** a leg, with the kit's thigh sleeve, knee pad / boot and ankle wrap (each hidden when not worn) */
type LegRig = { g: Group; mesh: Mesh; foot: Mesh; sleeve: Mesh; gear: Mesh; ankle: Mesh; left: boolean };

const NECK_Y = 0.86;
const HIP_Y = 0.3;
const SHOULDER = { x: 0.222, y: 0.71 };

export class ChogFighter {
  root = new Group();
  fallG = new Group();
  base = new Group();
  torso = new Group();
  head = new Group();
  eyesG = new Group();
  lidsG = new Group();
  armL: ArmRig;
  armR: ArmRig;
  legL: LegRig;
  legR: LegRig;
  fur: MeshPhysicalMaterial;
  /** the gloves (boxing gloves, MMA padding) in the corner's shade */
  gear: MeshPhysicalMaterial;
  /** the shorts / singlet: satin over the fighter's painted kit texture */
  shortsMat: MeshPhysicalMaterial;
  faceMat: MeshPhysicalMaterial;
  /** the accessory paint (the accent) and the trim on the glove cuffs (the kit's trim) */
  accMat: MeshPhysicalMaterial;
  trim: MeshPhysicalMaterial;
  /** boots, knee pads, MMA wrist straps */
  kitMat: MeshPhysicalMaterial;
  private kitTex: CanvasTexture;
  private kitCanvas: HTMLCanvasElement;
  private kitKey = "";
  /** v0.6: the rash guard, its sleeves and the headband, on one painted canvas (chog/brandkit.ts) */
  brandMat: MeshPhysicalMaterial;
  private brandTex: CanvasTexture;
  private brandCanvas: HTMLCanvasElement;
  /** the guard, its sleeves and the band: hidden until the first kit paints them (wear) */
  private brandMeshes: Mesh[] = [];
  private shorts: Mesh;
  /** the outfit on now (null until the first lineup) */
  outfit: ChogOutfit | null = null;
  private gearOf = {} as Record<ChogAccessory, Mesh[]>;
  /** each accessory mesh's resting height (the award drops in from above it) */
  private restY = new Map<Mesh, number>();
  private gearKind: ChogAccessory | null = null;
  private accent = new Color();
  private owned: Material[];

  constructor(
    readonly side: 0 | 1,
    private kit: ChogKit,
    shadows: boolean,
  ) {
    this.fur = furMaterial(kit.furNormal);
    this.gear = lacquerMaterial(CORNER[side]);
    const kc = kitCanvas();
    this.kitCanvas = kc.canvas;
    this.kitTex = kc.tex;
    this.shortsMat = satinMaterial("#ffffff");
    this.shortsMat.map = this.kitTex;
    this.faceMat = faceMaterial(kit.faces[EXPR.happy]);
    this.accMat = lacquerMaterial();
    this.trim = satinMaterial(CORNER[side]);
    this.kitMat = lacquerMaterial(KIT_DARK);
    this.kitMat.roughness = 0.42;
    this.kitMat.clearcoat = 0.5;
    const bc = brandCanvas();
    this.brandCanvas = bc.canvas;
    this.brandTex = bc.tex;
    this.brandMat = satinMaterial("#ffffff");
    this.brandMat.map = this.brandTex;
    this.brandMat.clearcoat = 0.35;
    this.brandMat.roughness = 0.45;
    this.owned = [this.fur, this.gear, this.shortsMat, this.faceMat, this.accMat, this.trim, this.kitMat, this.brandMat];
    const W = kit.wardrobe;

    const mesh = (g: BufferGeometry, m: Material, cast = true) => {
      const o = new Mesh(g, m);
      o.castShadow = shadows && cast;
      return o;
    };
    this.root.add(this.fallG);
    this.fallG.add(this.base);
    this.root.position.x = side === 0 ? -STANCE_X : STANCE_X;
    this.root.rotation.y = side === 0 ? Math.PI / 2 : -Math.PI / 2;

    // legs and feet, and the kit's pieces on each leg (hidden until an outfit shows them)
    const leg = (x: number): LegRig => {
      const g = new Group();
      g.position.set(x, HIP_Y, 0);
      const m = mesh(kit.leg, this.fur);
      const foot = mesh(kit.foot, kit.pink);
      foot.position.set(0, -0.255, 0.036);
      const cuff = mesh(kit.bootCuff, kit.pink);
      foot.add(cuff);
      cuff.position.set(0, 0.055, -0.036);
      const left = x > 0;
      const sleeve = mesh(W.sleeves.shorts[left ? 0 : 1], this.shortsMat, false);
      const gear = mesh(W.kneeBoot, this.kitMat, false);
      const ankle = mesh(W.ankle, kit.lace, false);
      for (const o of [sleeve, gear, ankle]) o.visible = false;
      g.add(m, foot, sleeve, gear, ankle);
      this.base.add(g);
      return { g, mesh: m, foot, sleeve, gear, ankle, left };
    };
    this.legL = leg(0.086);
    this.legR = leg(-0.086);

    // torso (pivots at the hips) and the kit's body piece: trunks, shorts, tights or a singlet in the
    // corner's shade (the band, the hem, the stripes and the lettering are painted on it)
    this.torso.position.y = HIP_Y;
    this.base.add(this.torso);
    const body = mesh(kit.body, this.fur);
    body.position.y = -HIP_Y;
    this.shorts = mesh(W.shells.trunks, this.shortsMat);
    this.shorts.position.y = -HIP_Y;
    this.torso.add(body, this.shorts);

    // arms with gloves (the right hand is mirrored so both thumbs sit inside): boxing gloves, MMA
    // gloves or taped paws, whichever the kit has (the others hidden)
    const arm = (x: number): ArmRig => {
      const g = new Group();
      g.rotation.order = "YXZ";
      g.position.set(x, SHOULDER.y - HIP_Y, 0);
      const m = mesh(kit.arm, this.fur);
      const glove = new Group();
      const gm = mesh(kit.glove, this.gear);
      const cuff = mesh(kit.cuff, this.trim);
      cuff.position.y = 0.112;
      const boxing = [gm, cuff];
      if (kit.laces) boxing.push(mesh(kit.laces, kit.lace, false));
      const paw = () => mesh(W.paw, kit.pink);
      const mma = [paw(), mesh(W.mmaPad, this.gear, false), mesh(W.mmaStrap, this.kitMat, false)];
      const tape = [paw(), mesh(W.tape, kit.lace, false)];
      for (const o of [...boxing, ...mma, ...tape]) {
        if (x < 0 && o !== cuff) o.scale.x = -1;
        glove.add(o);
      }
      for (const o of [...mma, ...tape]) o.visible = false;
      glove.position.y = -0.3;
      g.add(m, glove);
      this.torso.add(g);
      return { g, mesh: m, glove, gloveMesh: gm, boxing, mma, tape };
    };
    this.armL = arm(SHOULDER.x);
    this.armR = arm(-SHOULDER.x);

    // v0.6: the branded rash guard (under the shorts' band and a singlet) and its short sleeves
    // (no shadow of its own: the body under it casts the same one)
    const guard = mesh(kit.brand.guard, this.brandMat, false);
    guard.position.y = -HIP_Y;
    this.torso.add(guard);
    this.brandMeshes.push(guard);
    for (const a of [this.armL, this.armR]) {
      const sl = mesh(kit.brand.sleeve, this.brandMat, false);
      a.g.add(sl);
      this.brandMeshes.push(sl);
    }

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
    this.eyesG.add(mesh(kit.sclera, kit.white, false), mesh(kit.eyes, kit.eye, false), mesh(kit.glints, kit.glint, false));
    const nostrils = mesh(kit.nostrils, kit.eye, false);
    nostrils.position.y = -NECK_Y;
    const lids = mesh(kit.lids, kit.cream, false);
    lids.position.y = -NECK_Y;
    this.lidsG.add(lids);
    this.head.add(headMesh, face, nose, nostrils, this.eyesG, this.lidsG);
    // v0.6: every fighter's SIMPCULT headband
    const band = mesh(kit.brand.band, this.brandMat, false);
    band.position.y = -NECK_Y;
    this.head.add(band);
    this.brandMeshes.push(band);
    for (const m of this.brandMeshes) m.visible = false;

    // every accessory is mounted (hidden) once, so the environment binding reaches it; a look shows
    // its gear, the walk-out item and the award are switched per frame (extras)
    for (const k of CHOG_ACCESSORIES) {
      const a = kit.accessories[k];
      const ms: Mesh[] = [];
      const parents = a.on === "head" ? [this.head] : a.on === "arms" ? [this.armL.g, this.armR.g] : [this.torso];
      for (const parent of parents) {
        const y = a.on === "head" ? -NECK_Y : a.on === "arms" ? 0 : -HIP_Y;
        for (const m of [mesh(a.main, this.accMat, false), ...(a.metal ? [mesh(a.metal, kit.brass, false)] : [])]) {
          m.position.y = y;
          this.restY.set(m, y);
          // one-sided pieces (the eyepatch, the crown's rake) are modelled on +x, the camera side of
          // the right-hand fighter; the left-hand one wears them mirrored so the camera still sees them
          if (side === 0 && a.on !== "arms") m.scale.x = -1;
          m.visible = false;
          parent.add(m);
          ms.push(m);
        }
      }
      // the hoodie's sleeves, one per arm
      if (a.arms)
        for (const parent of [this.armL.g, this.armR.g]) {
          const m = mesh(a.arms, this.accMat, false);
          m.visible = false;
          parent.add(m);
          ms.push(m);
        }
      this.gearOf[k] = ms;
    }
    // the favourite's title belt, carried over a robe or a hoodie on the walk-out
    this.beltOver = [mesh(kit.beltOver.strap, this.accMat, false), mesh(kit.beltOver.plate, kit.brass, false)];
    for (const m of this.beltOver) {
      m.position.y = -HIP_Y;
      m.visible = false;
      this.torso.add(m);
    }
  }

  private beltOver: Mesh[];

  /**
   * The fighter's colours, look and fight kit (`outfit`: chog/outfit.ts outfitFor; omitted, the kit
   * stays as it was). Only visibility, colours and the kit texture change: every mesh and material
   * exists from the constructor, so the stage's environment binding reaches all of them.
   */
  setColors(body: string, accent: string, look?: Look, outfit?: ChogOutfit) {
    tintFur(this.fur, body, look);
    gearColor(accent, this.accMat.color);
    this.accent.set(accent);
    // in the ring a chog only ever wears fight gear (never an award)
    this.gearKind = look && (CHOG_GEAR as readonly string[]).includes(look.chog) ? look.chog : null;
    // v0.6: every fighter wears the SIMPCULT headband (brandkit.ts), so the old sweatband stays off
    // (a look's "headband" gear and the kit's own both read as that band now)
    for (const k of CHOG_ACCESSORIES) for (const m of this.gearOf[k]) m.visible = this.gearKind === k && k !== "headband";
    this.root.scale.setScalar(look?.scale ?? 1);
    if (outfit) this.wear(outfit);
  }

  /** put on a fight kit: the body piece and its texture, the sleeves, the hands, the leg gear */
  private wear(o: ChogOutfit) {
    this.outfit = o;
    const W = this.kit.wardrobe;
    const key = outfitKey(o);
    if (key !== this.kitKey) {
      this.kitKey = key;
      paintKit(this.kitCanvas, o);
      this.kitTex.needsUpdate = true;
      paintBrandKit(this.brandCanvas, o);
      this.brandTex.needsUpdate = true;
      for (const m of this.brandMeshes) m.visible = true;
    }
    this.gear.color.set(o.main);
    this.trim.color.set(o.trim);
    this.shorts.geometry = W.shells[o.bottoms];
    for (const l of [this.legL, this.legR]) {
      l.sleeve.visible = o.bottoms !== "trunks";
      if (o.bottoms !== "trunks") l.sleeve.geometry = W.sleeves[o.bottoms][l.left ? 0 : 1];
      l.gear.visible = o.kneePads || o.boots;
      l.gear.geometry = o.kneePads && o.boots ? W.kneeBoot : o.boots ? W.boot : W.knee;
      l.ankle.visible = o.ankleWraps;
    }
    for (const a of [this.armL, this.armR]) {
      for (const m of a.boxing) m.visible = o.hands === "boxing";
      for (const m of a.mma) m.visible = o.hands === "mma";
      for (const m of a.tape) m.visible = o.hands === "tape";
    }
  }

  /**
   * Per frame: the walk-out item (`walk` 1 worn, shrinking to 0 as the corner takes it), the
   * favourite's title belt carried with it (`belt` 1 carried, 0 not: it goes to the corner with the
   * robe) and the award (`drop` 0 not won, 0..1 dropping in over the head, 1 hung). The gear stays as
   * the look set it.
   */
  extras(walkout: ChogWalkout | null, walk: number, award: ChogAward | null, drop: number, belt = 0) {
    // the belt over the shoulder: on the fur with a towel (or on its own), over the cloth with a robe or a hoodie
    const carry = belt * walk > 0.001;
    const over = carry && (walkout === "robe" || walkout === "hoodie");
    for (const k of ["robe", "towel", "beltCarry", "hoodie"] as const) {
      const on = (walkout === k || (k === "beltCarry" && carry && !over)) && walk > 0.001;
      for (const m of this.gearOf[k]) {
        m.visible = on;
        if (on) m.scale.set((this.side === 0 ? -1 : 1) * walk, walk, walk);
      }
    }
    for (const m of this.beltOver) {
      m.visible = over;
      if (over) m.scale.set((this.side === 0 ? -1 : 1) * walk, walk, walk);
    }
    for (const k of ["medal", "crown", "champBelt"] as const) {
      const on = award === k && drop > 0.001;
      for (const m of this.gearOf[k]) {
        m.visible = on || this.gearKind === k;
        if (!on) continue;
        // it comes down over the head with a little overshoot, a touch large until it lands
        const fall = 1 - drop;
        m.position.y = (this.restY.get(m) ?? 0) + 0.55 * fall * fall - 0.02 * Math.sin(Math.min(1, drop) * Math.PI) * (drop > 0.7 ? 1 : 0);
        const sc = 1 + 0.25 * fall;
        m.scale.set((this.side === 0 ? -1 : 1) * sc, sc, sc);
      }
    }
  }

  /**
   * Sitting on the stool between rounds, laid over the corner pose after `apply` (`k` 0..1): the
   * hips drop onto the seat and the legs come out in front of the body (not down the fight line).
   */
  sit(k: number) {
    if (k <= 0) return;
    this.base.position.y -= 0.12 * k;
    for (const l of [this.legL, this.legR]) {
      l.g.rotation.y *= 1 - k;
      l.g.rotation.x -= 1.15 * k;
    }
  }

  /** a glove's world position: the arm nearer the camera (`near`) or the far one */
  gloveWorld(near: boolean, out: Vector3) {
    const a = (this.side === 0) === near ? this.armR : this.armL;
    return a.glove.getWorldPosition(out);
  }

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
    this.eyesG.visible = this.lidsG.visible = p.face !== EXPR.ko;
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
    this.kitTex.dispose();
    this.brandTex.dispose();
  }
}
