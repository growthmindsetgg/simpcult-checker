/**
 * Chog Fight's corner teams: two cornermen a side (shirts in the corner's colour) at ringside, who
 * come up into the corner between rounds with the stool, water, a towel and an ice pack, and are
 * out of the ring by the next bell; before the bell one of them takes the walk-out robe.
 *
 * Positions and timing come from chog/ringside.ts (CREW, cornerAt, crewAt), so it is all a pure
 * function of the show clock. Cheap: the four figures are two instanced draws (by corner colour),
 * their arms one more, and each prop kind one instanced draw that is hidden when not in use.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { CORNER } from "../looks";
import { envLevel } from "./materials";
import { CHOG, CHOG_VIOLET } from "./palette";
import { crewAt, type Corner, type CrewMan } from "./ringside";

/** a geometry painted one colour (vertex colours), so different parts share one material */
function painted(g: BufferGeometry, hex: string) {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  const c = new Color(hex);
  const n = ng.getAttribute("position").count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute("color", new BufferAttribute(col, 3));
  return ng;
}
const merge = (parts: BufferGeometry[]) => {
  const m = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!m) throw new Error("corner merge failed");
  return m;
};

const SHOULDER = { x: 0.16, y: 0.6 };

/** a cornerman: a small chog in team colours (head, spikes, face mask, eyes, shirt, trousers), without arms */
function figure(shirt: string) {
  const fur = new Color(CHOG_VIOLET).lerp(new Color("#8a7bb8"), 0.3).getHexString();
  const parts = [
    painted(new CapsuleGeometry(0.055, 0.14, 4, 10).translate(0.065, 0.13, 0), "#1c1a22"),
    painted(new CapsuleGeometry(0.055, 0.14, 4, 10).translate(-0.065, 0.13, 0), "#1c1a22"),
    painted(new SphereGeometry(1, 18, 12).scale(0.165, 0.22, 0.15).translate(0, 0.43, 0), shirt),
    painted(new SphereGeometry(0.165, 20, 14).translate(0, 0.76, 0), `#${fur}`),
    painted(new SphereGeometry(1, 16, 10).scale(0.12, 0.1, 0.06).translate(0, 0.73, 0.125), CHOG.cream),
    painted(new SphereGeometry(0.019, 8, 6).translate(0.045, 0.76, 0.175), CHOG.eye),
    painted(new SphereGeometry(0.019, 8, 6).translate(-0.045, 0.76, 0.175), CHOG.eye),
    painted(new SphereGeometry(0.016, 8, 6).scale(1.4, 1, 1).translate(0, 0.715, 0.182), CHOG.pink),
  ];
  for (let i = 0; i < 5; i++) {
    const a = -0.9 + i * 0.45;
    parts.push(painted(new ConeGeometry(0.045, 0.14, 8).rotateX(-0.5).rotateZ(-a * 0.8).translate(Math.sin(a) * 0.1, 0.88 + 0.03 * Math.cos(a), -0.05), `#${fur}`));
  }
  return merge(parts);
}

const stoolGeometry = () =>
  merge([
    painted(new CylinderGeometry(0.15, 0.14, 0.035, 20).translate(0, 0.16, 0), "#5a1236"),
    ...[0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return painted(new CylinderGeometry(0.012, 0.012, 0.18, 6).rotateX(0.18 * Math.cos(a)).rotateZ(-0.18 * Math.sin(a)).translate(0.1 * Math.sin(a), 0.07, 0.1 * Math.cos(a)), "#c9c3cf");
    }),
  ]);
const bottleGeometry = () => merge([painted(new CylinderGeometry(0.03, 0.032, 0.15, 12), "#7fd3ff"), painted(new CylinderGeometry(0.015, 0.02, 0.04, 8).translate(0, 0.09, 0), "#ffffff")]);
const towelGeometry = () => painted(new RoundedBoxGeometry(0.28, 0.02, 0.16, 2, 0.01), "#f4f0ea");
const iceGeometry = () => painted(new RoundedBoxGeometry(0.11, 0.05, 0.08, 2, 0.018), "#9fd8ff");

const HIDE = new Matrix4().makeScale(0, 0, 0);

export class CornerTeams {
  group = new Group();
  private men: [InstancedMesh, InstancedMesh];
  private arms: InstancedMesh;
  private stools: InstancedMesh;
  private bottles: InstancedMesh;
  private towels: InstancedMesh | null;
  private ice: InstancedMesh | null;
  private mat: MeshStandardMaterial;
  private geos: BufferGeometry[] = [];
  private mats: Material[] = [];
  private m = new Matrix4();
  private m2 = new Matrix4();
  private q = new Quaternion();
  private e = new Euler(0, 0, 0, "YXZ");
  private p = new Vector3();
  private s = new Vector3(1, 1, 1);

  constructor(quality: "high" | "mid", constrained: boolean) {
    this.mat = envLevel(new MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0.02 }), 0.25);
    this.mats.push(this.mat);
    const inst = (g: BufferGeometry, n: number) => {
      const o = new InstancedMesh(g, this.mat, n);
      o.frustumCulled = false;
      for (let i = 0; i < n; i++) o.setMatrixAt(i, HIDE);
      this.geos.push(g);
      this.group.add(o);
      return o;
    };
    this.men = [inst(figure(CORNER[0]), 2), inst(figure(CORNER[1]), 2)];
    const fur = new Color(CHOG_VIOLET).lerp(new Color("#8a7bb8"), 0.3).getHexString();
    this.arms = inst(painted(new CapsuleGeometry(0.04, 0.2, 4, 8).translate(0, -0.12, 0), `#${fur}`), 8);
    this.stools = inst(stoolGeometry(), 2);
    this.bottles = inst(bottleGeometry(), 2);
    this.towels = constrained ? null : inst(towelGeometry(), 2);
    this.ice = quality === "high" && !constrained ? inst(iceGeometry(), 2) : null;
  }

  private place(mesh: InstancedMesh, i: number, x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0, scale = 1) {
    if (scale <= 0.001) {
      mesh.setMatrixAt(i, HIDE);
      return;
    }
    this.q.setFromEuler(this.e.set(pitch, yaw, roll, "YXZ"));
    mesh.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q, this.s.setScalar(scale)));
  }

  /**
   * One frame: each corner's state (from ringside.ts cornerAt), where each fighter's head and body
   * are (the props go to them) and which way it faces, and the free clock `t` for the fidgets.
   */
  update(corners: [Corner, Corner], heads: [Vector3, Vector3], bodies: [Vector3, Vector3], facing: [number, number], t: number) {
    let props = false;
    for (const side of [0, 1] as const) {
      const c = corners[side];
      const men: CrewMan[] = [crewAt(side, 0, c, t), crewAt(side, 1, c, t)];
      men.forEach((cm, i) => {
        // the figure leans as it hops the top rope (ringside.ts crewAt) or reaches
        const pitch = cm.lean + 0.12 * cm.reach;
        this.place(this.men[side], i, cm.x, cm.y, cm.z, cm.yaw, pitch);
        // its arms: hanging, or reaching in to the fighter
        for (const sx of [-1, 1]) {
          this.q.setFromEuler(this.e.set(pitch, cm.yaw, 0, "YXZ"));
          this.m.compose(this.p.set(cm.x, cm.y, cm.z), this.q, this.s.setScalar(1));
          const reach = cm.reach;
          const sway = 0.06 * Math.sin(t * 1.7 + side + i * 2 + sx);
          this.q.setFromEuler(this.e.set(-1.35 * reach + sway, 0, sx * (0.12 + 0.1 * (1 - reach)), "YXZ"));
          this.m2.compose(this.p.set(sx * SHOULDER.x, SHOULDER.y, 0.01), this.q, this.s.setScalar(1));
          this.arms.setMatrixAt(side * 4 + i * 2 + (sx > 0 ? 1 : 0), this.m.multiply(this.m2));
        }
      });
      // the stool slides in under the bottom rope from the apron, under the fighter
      const sx = side === 0 ? -1 : 1;
      const b = bodies[side];
      const k = c.stool;
      const fx = Math.sin(facing[side]);
      const fz = Math.cos(facing[side]);
      this.place(this.stools, side, lerpN(sx * 1.78, b.x - 0.06 * fx, k), 0, lerpN(-0.95, b.z - 0.06 * fz, k), facing[side], 0, 0, k > 0.01 ? 1 : 0);
      // water at the mouth, the towel over the face, ice on the back of the neck
      const h = heads[side];
      const sip = 0.5 + 0.5 * Math.sin(t * 2.6 + side);
      this.place(this.bottles, side, h.x + fx * 0.27, h.y - 0.08 + 0.02 * sip, h.z + fz * 0.27, facing[side], -0.9 - 0.4 * sip, 0, c.bottle);
      if (this.towels) {
        const wipe = Math.sin(t * 8 + side * 2);
        // dabbing the brow, at the side of the face the corner stands on
        const ox = 0.13 + 0.03 * wipe;
        this.place(this.towels, side, h.x + fx * 0.17 + ox * fz, h.y + 0.12, h.z + fz * 0.17 - ox * fx, facing[side] + 0.9, 1.1, 0.25 * wipe, 0.75 * c.towel);
      }
      if (this.ice) this.place(this.ice, side, h.x - fx * 0.2, h.y - 0.14, h.z - fz * 0.2, facing[side], 0.3, 0, c.ice);
      props ||= c.stool > 0.01 || c.bottle > 0.01 || c.towel > 0.01 || c.ice > 0.01;
    }
    for (const o of [...this.men, this.arms, this.stools, this.bottles, this.towels, this.ice]) if (o) o.instanceMatrix.needsUpdate = true;
    this.stools.visible = this.bottles.visible = props;
    if (this.towels) this.towels.visible = props;
    if (this.ice) this.ice.visible = props;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    for (const o of [...this.men, this.arms, this.stools, this.bottles, this.towels, this.ice]) o?.dispose();
  }
}

const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
