/**
 * Chog Fight's referee: a chog in the black-and-white stripes, a bow tie and black trousers. It
 * shares the fighters' head, face, eyes and limbs (chog/rig.ts ChogKit) with its own fur and face
 * materials, and is posed each frame from chog/ringside.ts's RefPose (a pure function of the show
 * clock): where it stands, where it faces, the walk, and its calls (the instructions, breaking a
 * clinch, the count, waving it off, raising the winner's hand, hanging the medal). Chog Fight v3
 * adds (chog/v3.ts RefExtra): down on his knees slapping the canvas for a pin's count, and a wrist
 * of each fighter held through a decision's cards.
 *
 * About a dozen draw calls (the head's parts, the shirt, the trousers and tie, two arms, two legs).
 */
import { BufferGeometry, CanvasTexture, ConeGeometry, Group, Mesh, MeshStandardMaterial, RepeatWrapping, SphereGeometry, SRGBColorSpace, type Material, type Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { envLevel, faceMaterial, furMaterial, tintFur } from "./materials";
import type { RefPose } from "./ringside";
import type { RefExtra } from "./v3";
import type { ChogKit } from "./rig";
import { EXPR } from "./textures";

const NECK_Y = 0.86;
const HIP_Y = 0.3;
const SHOULDER = { x: 0.222, y: 0.71 };

const merge = (parts: BufferGeometry[]) => {
  const m = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!m) throw new Error("referee merge failed");
  return m;
};

function stripes() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 4;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? "#141218" : "#ece9f2";
    g.fillRect(i * 8, 0, 8, 4);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(3, 1);
  t.anisotropy = 4;
  return t;
}

type Limb = { g: Group };

export class Referee {
  root = new Group();
  private base = new Group();
  private torso = new Group();
  private head = new Group();
  private armL: Limb;
  private armR: Limb;
  private legL: Limb;
  private legR: Limb;
  private owned: Material[] = [];
  private geos: BufferGeometry[] = [];
  private tex: CanvasTexture;

  constructor(kit: ChogKit, shadows: boolean) {
    const fur = furMaterial(kit.furNormal);
    tintFur(fur, "#9a90b8", { hue: 0, light: 0.07, sat: 0.55 });
    const face = faceMaterial(kit.faces[EXPR.focus]);
    this.tex = stripes();
    const shirt = envLevel(new MeshStandardMaterial({ map: this.tex, roughness: 0.62 }), 0.25);
    const black = envLevel(new MeshStandardMaterial({ color: "#0e0c12", roughness: 0.45, metalness: 0.1 }), 0.35);
    this.owned.push(fur, face, shirt, black);
    const mesh = (g: BufferGeometry, m: Material, cast = true) => {
      const o = new Mesh(g, m);
      o.castShadow = shadows && cast;
      return o;
    };

    this.root.add(this.base);
    // legs: trouser leg and shoe as one piece
    const trouser = kit.leg.clone();
    trouser.deleteAttribute("color");
    const legGeo = merge([trouser, kit.foot.clone().translate(0, -0.255, 0.036)]);
    this.geos.push(legGeo);
    const leg = (x: number): Limb => {
      const g = new Group();
      g.position.set(x, HIP_Y, 0);
      g.rotation.order = "YXZ";
      g.add(mesh(legGeo, black));
      this.base.add(g);
      return { g };
    };
    this.legL = leg(0.086);
    this.legR = leg(-0.086);

    // the shirt is the body (the stripes run round it), the trousers' seat and the bow tie
    this.torso.position.y = HIP_Y;
    this.base.add(this.torso);
    const body = mesh(kit.body, shirt);
    body.position.y = -HIP_Y;
    const tie = merge([
      kit.trunks.clone(),
      new ConeGeometry(0.03, 0.06, 10).rotateZ(Math.PI / 2).translate(-0.03, 0.82, 0.155),
      new ConeGeometry(0.03, 0.06, 10).rotateZ(-Math.PI / 2).translate(0.03, 0.82, 0.155),
      new SphereGeometry(0.014, 10, 8).translate(0, 0.82, 0.16),
    ]);
    this.geos.push(tie);
    const tieMesh = mesh(tie, black);
    tieMesh.position.y = -HIP_Y;
    this.torso.add(body, tieMesh);

    const arm = (x: number): Limb => {
      const g = new Group();
      g.rotation.order = "YXZ";
      g.position.set(x, SHOULDER.y - HIP_Y, 0);
      g.add(mesh(kit.arm, fur));
      this.torso.add(g);
      return { g };
    };
    this.armL = arm(SHOULDER.x);
    this.armR = arm(-SHOULDER.x);

    // the head: the fighters' own, without the glints and nostrils (it is never in close-up)
    this.head.rotation.order = "YXZ";
    this.head.position.y = NECK_Y - HIP_Y;
    this.torso.add(this.head);
    for (const [g, m, cast] of [
      [kit.head, fur, true],
      [kit.face, face, false],
      [kit.nose, kit.glossPink, false],
      [kit.lids, kit.cream, false],
    ] as const) {
      const o = mesh(g, m, cast);
      o.position.y = -NECK_Y;
      this.head.add(o);
    }
    const eyes = new Group();
    eyes.position.y = kit.eyeY - NECK_Y;
    eyes.add(mesh(kit.sclera, kit.white, false), mesh(kit.eyes, kit.eye, false));
    this.head.add(eyes);
    this.root.scale.setScalar(0.96);
  }

  /** pose from the ring side's RefPose at show `ms` (the arms' waves run on it), standing at height `y`; `x`: v3's extra calls */
  apply(p: RefPose, ms: number, y = 0, x?: RefExtra) {
    this.root.position.set(p.x, y, p.z);
    this.root.rotation.y = p.yaw;
    const sw = Math.sin(p.step);
    const crouch = p.crouch;
    const kneel = x ? x.kneel : 0;
    this.base.position.y = -0.07 * crouch + 0.014 * p.gait * Math.abs(sw) - 0.3 * kneel;
    this.torso.rotation.set(0.32 * crouch + 0.04 * p.gait + 0.5 * kneel, 0, 0);
    this.head.rotation.set(-0.2 * crouch + 0.05 * p.medal - 0.25 * kneel, 0, 0);
    // legs: the stride, and a knee bend over the count (v3: down on both knees, the shins back)
    this.legL.g.rotation.set(0.5 * p.gait * sw - 0.25 * crouch + 1.35 * kneel, 0, 0.04);
    this.legR.g.rotation.set(-0.5 * p.gait * sw - 0.15 * crouch + 1.35 * kneel, 0, -0.04);

    // arms: rest, swing, then each call laid over the last (L is the arm at local +x)
    const cw = Math.cos(p.yaw) >= 0 ? 1 : -1;
    const L = { pitch: -0.35 * p.gait * sw + 0.05, roll: 0.14 };
    const R = { pitch: 0.35 * p.gait * sw + 0.05, roll: -0.14 };
    const to = (a: { pitch: number; roll: number }, pitch: number, roll: number, w: number) => {
      if (w <= 0) return;
      a.pitch += (pitch - a.pitch) * w;
      a.roll += (roll - a.roll) * w;
    };
    // the instructions: an arm out to each fighter in turn
    const ps = p.pointSide * cw;
    to(ps > 0 ? L : R, -0.3, ps > 0 ? 1.35 : -1.35, p.point);
    // between them: both arms out
    to(L, -0.95, 0.95, p.part);
    to(R, -0.95, -0.95, p.part);
    // "fight!": hands up, then the chop down between them
    if (p.chop > 0) {
      const c = -0.95 * p.chopP - 1.55 * Math.sin(Math.PI * p.chopP);
      to(L, c, 0.2, p.chop);
      to(R, c, -0.2, p.chop);
    }
    // the count: the right arm up, chopping down on each number, the left hand on the knee
    to(R, -2.1 + 1.25 * p.beat, -0.8 + 0.55 * p.beat, p.count);
    to(L, -0.45, 0.25, p.count);
    // waving it off: both arms crossing overhead
    const wv = 0.3 + 0.35 * Math.sin(ms / 85);
    to(L, -2.75, -wv, p.wave);
    to(R, -2.75, wv, p.wave);
    // v3: a wrist of each fighter, arms out and down to them (the raise below takes the winner's up)
    if (x && x.hold > 0) {
      to(L, -0.4, 0.78, x.hold);
      to(R, -0.4, -0.78, x.hold);
    }
    // v3: the pin count, the right hand from overhead down flat on the canvas on each number, the left posted
    if (x && x.slap > 0) {
      to(R, -1.0 - 1.6 * x.hand, -0.25, x.slap);
      to(L, -0.95, 0.3, x.slap);
    }
    // the winner's hand up (the arm toward the winner), then the medal over its head
    const rs = p.raiseSide * cw;
    to(rs > 0 ? L : R, -2.95, rs > 0 ? 0.3 : -0.3, p.raise);
    to(L, -1.55, -0.15, p.medal);
    to(R, -1.55, 0.15, p.medal);
    this.armL.g.rotation.set(L.pitch, 0, L.roll);
    this.armR.g.rotation.set(R.pitch, 0, R.roll);
  }

  /** where his head and his chest are, in the world (the count and K.O. plates keep off him) */
  headWorld(out: Vector3) {
    return this.head.getWorldPosition(out);
  }
  torsoWorld(out: Vector3) {
    return this.torso.getWorldPosition(out);
  }

  dispose() {
    this.owned.forEach((m) => m.dispose());
    this.geos.forEach((g) => g.dispose());
    this.tex.dispose();
  }
}
