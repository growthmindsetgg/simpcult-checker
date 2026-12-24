/**
 * Everyone on two legs: the four founders (their public X picture as a medal for a head) walking the
 * casino and the office, the office crew keeping the visitor's hours, and a dealer at each table.
 *
 * One rig for all: a pose is where the hips, hands and feet are; elbows and knees follow (two-bone
 * reach). Each state writes the pose it wants and the body eases toward it, so any state can follow
 * any other without a cut.
 *
 * The founders are real people, so they only walk, look about and wave back. The crew and the
 * dealers are nobody in particular, and they get the jokes.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { AT, DESKS } from "../plan";
import { FOUNDERS } from "../data";
import { type Emoji, type OfficeMode, type Reaction, STATE_EMOJI, type SeatState, seatState } from "../hours";
import { type P, free, route, turn } from "../walk";
import { ROULETTE_TURN } from "./build";
import { hide, instances, join, limb, makeBubbles, paint, reach, wornMaterial } from "./parts";
import { type Spot, crewSpot, founderSpot, moveSpot } from "./spots";
import { FACE_CELL, FACE_COLS, FACE_ROWS, type Textures, emojiCell, skinOf } from "./textures";
import type { World } from "./world";

/** walkers keep about this far from the visitor */
const ROOM = 2.7;
const UPPER = 0.235;
const LEG = 0.3;
const HEAD_R = 0.2;
const COIN_R = 0.25;

/** hipY hipZ lean roll twist · head pitch yaw roll · hands (left, right) · feet (left, right), in the body's own frame: x to its left, z ahead */
type Pose = Float32Array;
const POSE = 20;
const [HIP, HIPZ, LEAN, ROLL, TWIST, NOD, LOOK, TILT, LH, RH, LF, RF] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 14, 17];
const put = (p: Pose, k: number, x: number, y: number, z: number) => {
  p[k] = x;
  p[k + 1] = y;
  p[k + 2] = z;
};

type Mood = SeatState | "standing" | "dealing";
type Person = {
  kind: "founder" | "crew" | "dealer";
  /** its place in its own kind */
  k: number;
  x: number;
  z: number;
  yaw: number;
  want: Pose;
  pose: Pose;
  mood: Mood;
  /** its own clock, so nobody moves in step */
  t: number;
  /** walkers */
  path: P[];
  v: number;
  phase: number;
  wait: number;
  held: number;
  face: number;
  /** a reaction in progress: seconds left */
  wave: number;
  emoji: Emoji | null;
  emojiT: number;
};

/** places worth walking to, and what one looks at there */
const HAUNTS: readonly { x: number; z: number; look: readonly [number, number] }[] = [
  { x: 1.4, z: 4.6, look: [3.5, 2.7] },
  { x: -6.6, z: 1, look: [-4.1, -2.7] },
  { x: -1.4, z: -4.6, look: [0, -8] },
  { x: 1.4, z: -0.2, look: [4.1, -2.6] },
  { x: 7.4, z: 0.4, look: [11, 2] },
  { x: 8.7, z: 4.9, look: [11, 5] },
  { x: 5.2, z: 6.6, look: [5, 12] },
  { x: -5.4, z: 6.9, look: [-6, 12] },
  { x: -9.2, z: 5.4, look: [-11, 5] },
  { x: 6.2, z: -5.3, look: [7, -8] },
  { x: -7.1, z: -5.2, look: [-8.4, -7.4] },
  { x: -13, z: -5, look: [-14.9, -6.3] },
  { x: -16.3, z: -5, look: [-18.4, -6.3] },
  { x: -16.3, z: -2.2, look: [-18.4, -0.9] },
  { x: -12.7, z: -0.7, look: [-14.9, -0.9] },
  { x: 9.7, z: -3.7, look: [16, -3.7] },
];
/** where the office dances: in the gaps between the desks, clear of the doorway */
const FLOOR: readonly P[] = [
  { x: -13.1, z: -5.75 },
  { x: -16.4, z: -3.6 },
  { x: -13.3, z: -1.75 },
];
const SUITS = ["#5b3fd6", "#b3217a", "#2f1a63", "#8a5a1e"] as const;
const SHIRTS = ["#ff5fb8", "#7a5cff", "#f1e4cc", "#36b39a", "#d9a845", "#c4167f"] as const;
const HAIR = ["#2b1320", "#5b2f1c", "#1c1030", "#c98a3a", "#40204f", "#7a2f2a"] as const;
const CREW_LABEL: Record<SeatState, string> = {
  working: "Working on the site",
  thinking: "Thinking it over",
  coffee: "On a coffee break",
  walking: "Stretching their legs",
  dancing: "Dancing",
  sleeping: "Asleep at the desk",
};

const E = new Euler();
const X = new Vector3(1, 1, 1);

export function makePeople(world: World, tex: Textures, o: { mode: OfficeMode; still: boolean; twin: boolean }) {
  const root = new Group();
  root.name = "people";
  const people: Person[] = [];
  const add = (kind: Person["kind"], k: number, x: number, z: number, yaw: number, mood: Mood) =>
    people.push({ kind, k, x, z, yaw, mood, want: new Float32Array(POSE), pose: new Float32Array(POSE), t: people.length * 1.37, path: [], v: 0, phase: k * 1.7, wait: 0.4 + k * 1.6, held: 0, face: yaw, wave: 0, emoji: null, emojiT: 0 });

  // two of them are already on their way across the first view
  const starts: [number, number, number][] = [[-1.5, 1.7, 2.6], [1.7, 0.4, -2.7], [-8.7, 4.4, -1.4], [-13, -4.9, 1.2]];
  FOUNDERS.forEach((_, i) => add("founder", i, ...starts[i % 4], "standing"));
  // the dealers next and the office last: a view without the office can then stop short (update)
  const c = Math.cos(ROULETTE_TURN);
  const sn = Math.sin(ROULETTE_TURN);
  add("dealer", 0, AT.roulette.x + 0.35 * c - 0.98 * sn, AT.roulette.z - 0.35 * sn - 0.98 * c, ROULETTE_TURN, "dealing");
  add("dealer", 1, AT.table21.x + 0.84, AT.table21.z, -Math.PI / 2, "dealing");
  let floor = 0;
  DESKS.forEach((d, i) => {
    const s = seatState(o.mode, i);
    if (s === "dancing") add("crew", i, FLOOR[floor].x, FLOOR[floor++].z, Math.PI / 2 - 0.3 + i * 0.12, s);
    else if (s === "walking") add("crew", i, -12.4, -0.8, 0, s);
    else add("crew", i, d.x + 0.66, d.z, -Math.PI / 2, s);
  });
  const N = people.length;
  const nf = FOUNDERS.length;
  const out = nf + 2;
  const heads = people.filter((p) => p.kind !== "founder");

  /* ── the parts ── */
  const suit = (p: Person) => (p.kind === "founder" ? SUITS[p.k % 4] : p.kind === "dealer" ? "#3a1460" : SHIRTS[p.k % 6]);
  const skin = (p: Person) => (p.kind === "founder" ? "#f6dc95" : skinOf(p.k + (p.kind === "dealer" ? 2 : 0)));
  const legs = (p: Person) => (p.kind === "founder" ? suit(p) : p.kind === "dealer" ? "#1d0d38" : p.k % 2 ? "#2a2350" : "#3a2a6e");
  const cloth = world.keep(wornMaterial(world.env, 0.72));
  const torso = instances(torsoGeometry(), cloth, N, people.map(suit));
  const bones = new CapsuleGeometry(0.058, 0.2, 2, 9);
  const BONE = 0.26;
  const limbs = instances(paint(bones, null), cloth, N * 9, people.flatMap((p) => [suit(p), suit(p), suit(p), suit(p), legs(p), legs(p), legs(p), legs(p), "#ff3fae"]));
  const ends = instances(paint(new SphereGeometry(0.062, 10, 7), null), cloth, N * 4, people.flatMap((p) => [skin(p), skin(p), p.kind === "crew" ? "#f1e4cc" : "#1a0c30", p.kind === "crew" ? "#f1e4cc" : "#1a0c30"]));
  const coins = coinMesh(world, tex, nf);
  const crewHeads = headMesh(world, tex, heads, skin);
  const bubbles = makeBubbles(tex.emoji, N);
  root.add(torso, limbs, ends, coins, crewHeads.mesh, bubbles.mesh);
  const meshes = [torso, limbs, ends, coins, crewHeads.mesh];
  for (const m of meshes) world.keep(m.geometry);
  world.root.add(root);
  const twins: InstancedMesh[] = [];
  if (o.twin) {
    // the same people upside down under the marble: the same numbers, drawn twice
    const under = new Group();
    under.scale.y = -1;
    for (const m of meshes) {
      const t = new InstancedMesh(m.geometry, m.material, m.count);
      t.instanceMatrix = m.instanceMatrix;
      t.instanceColor = m.instanceColor;
      t.frustumCulled = false;
      under.add(t);
      twins.push(t);
    }
    world.root.add(under);
  }

  const spots: Spot[] = [];
  const spotOf = people.map((p) => {
    if (p.kind === "dealer") return null;
    const q = p.kind === "founder" ? founderSpot(p.k) : crewSpot(p.k, CREW_LABEL[p.mood as SeatState]);
    spots.push(q);
    return q;
  });

  /* ── what each state wants ── */
  const stand = (p: Pose) => {
    p.fill(0);
    p[HIP] = 0.635;
    put(p, LH, 0.27, 0.63, 0.04);
    put(p, RH, -0.27, 0.63, 0.04);
    put(p, LF, 0.1, 0.05, 0);
    put(p, RF, -0.1, 0.05, 0);
  };
  const pose = (q: Person, viewer: Vector3) => {
    const p = q.want;
    const t = o.still ? q.k * 2.1 : q.t;
    stand(p);
    // the nod toward the visitor, for anyone awake and standing about
    const see = () => {
      const dx = viewer.x - q.x;
      const dz = viewer.z - q.z;
      const d = Math.hypot(dx, dz);
      if (d > 5.5) return 0;
      const a = turn(q.yaw, Math.atan2(dx, dz));
      return Math.abs(a) < 1.9 ? Math.max(-1.05, Math.min(1.05, a)) : 0;
    };
    if (q.v > 0.05) {
      const k = Math.min(1, q.v / 0.8);
      const a = q.phase;
      const swing = 0.2 * k;
      p[HIP] = 0.625 + Math.abs(Math.cos(a)) * 0.018 * k;
      p[LEAN] = 0.05 * k;
      p[ROLL] = Math.sin(a) * 0.035 * k;
      p[TWIST] = Math.sin(a) * -0.1 * k;
      put(p, LF, 0.085, 0.05 + Math.max(0, Math.cos(a)) * 0.075 * k, Math.sin(a) * swing);
      put(p, RF, -0.085, 0.05 + Math.max(0, -Math.cos(a)) * 0.075 * k, -Math.sin(a) * swing);
      put(p, LH, 0.27, 0.66, 0.04 - Math.sin(a) * swing * 1.05);
      put(p, RH, -0.27, 0.66, 0.04 + Math.sin(a) * swing * 1.05);
      p[LOOK] = see() * 0.6;
    } else if (q.mood === "standing" || q.mood === "walking") {
      p[HIP] += Math.sin(t * 1.6) * 0.005;
      p[ROLL] = Math.sin(t * 0.5) * 0.03;
      p[LOOK] = see() || Math.sin(t * 0.45) * 0.5;
      put(p, LH, 0.26, 0.65 + Math.sin(t * 1.6) * 0.006, 0.07);
    } else if (q.mood === "dealing") {
      // hands on the felt, and now and then along it
      const go = Math.max(0, Math.sin(t * 0.7)) ** 6;
      p[LEAN] = 0.14 + go * 0.12;
      put(p, LH, 0.2, 0.95, 0.38);
      put(p, RH, -0.2 + go * 0.34, 0.95 + go * 0.03, 0.4 + go * 0.12);
      p[LOOK] = see() * (1 - go);
      p[NOD] = 0.16 * go;
    } else if (q.mood === "dancing") {
      const a = t * 5.4;
      const b = Math.sin(a);
      const up = Math.sin(t * 1.35) > 0;
      p[HIP] = 0.6 + Math.abs(Math.sin(a)) * 0.035;
      p[ROLL] = b * 0.13;
      p[TWIST] = Math.sin(a * 0.5) * 0.4;
      p[TILT] = -b * 0.16;
      p[NOD] = Math.abs(b) * 0.12;
      put(p, LF, 0.13, 0.05 + Math.max(0, b) * 0.06, 0.02);
      put(p, RF, -0.13, 0.05 + Math.max(0, -b) * 0.06, 0.02);
      if (up) {
        put(p, LH, 0.3 + b * 0.08, 1.38 + b * 0.06, 0.12);
        put(p, RH, -0.3 + b * 0.08, 1.38 - b * 0.06, 0.12);
      } else {
        put(p, LH, 0.3, 0.98 + b * 0.1, 0.22);
        put(p, RH, -0.3, 0.98 - b * 0.1, 0.22);
      }
    } else {
      // at the desk: the chair, the keyboard half a metre ahead
      p[HIP] = 0.575;
      put(p, LF, 0.12, 0.05, 0.3);
      put(p, RF, -0.12, 0.05, 0.26);
      if (q.mood === "sleeping") {
        const breath = Math.sin(t * 1.1) * 0.016;
        p[LEAN] = 0.98 + breath;
        p[NOD] = -0.1;
        p[TILT] = 0.72;
        p[LOOK] = 0.35;
        put(p, LH, -0.1, 0.83, 0.52);
        put(p, RH, 0.14, 0.83, 0.42);
      } else if (q.mood === "coffee") {
        const sip = Math.max(0, Math.sin(t * 0.6)) ** 3;
        p[LEAN] = -0.08;
        p[NOD] = -0.16 * sip;
        put(p, LH, 0.2, 0.72, 0.28);
        put(p, RH, -0.13 + 0.05 * sip, 0.9 + 0.29 * sip, 0.36 - 0.09 * sip);
      } else if (q.mood === "thinking") {
        p[LEAN] = 0.02;
        p[TWIST] = 0.1;
        p[NOD] = -0.2 + Math.sin(t * 0.7) * 0.05;
        p[TILT] = 0.12;
        p[LOOK] = 0.2 + Math.sin(t * 0.3) * 0.2;
        put(p, LH, 0.1, 0.83, 0.34);
        put(p, RH, -0.05, 1.09, 0.27);
      } else {
        const a = t * 11;
        // bursts of typing, then a look at what came of it
        const on = Math.sin(t * 0.8 + q.k) > -0.55 ? 1 : 0;
        p[LEAN] = 0.12;
        p[NOD] = 0.05 + Math.sin(t * 0.9) * 0.03;
        p[LOOK] = Math.sin(t * 0.5) * 0.12;
        put(p, LH, 0.12 + Math.sin(a * 0.31) * 0.03, 0.835 + Math.max(0, Math.sin(a)) * 0.022 * on, 0.47);
        put(p, RH, -0.12 + Math.cos(a * 0.27) * 0.03, 0.835 + Math.max(0, Math.cos(a * 1.1)) * 0.022 * on, 0.47);
      }
    }
    if (q.wave > 0 && q.mood !== "sleeping") {
      put(p, RH, -0.36 + Math.sin(q.wave * 11) * 0.08, 1.42, 0.14);
      p[ROLL] += 0.05;
      p[LOOK] = see();
    } else if (q.wave > 0) p[TILT] += Math.sin(q.wave * 8) * 0.08;
  };

  /* ── walking ── */
  const rand = (() => {
    let n = 7;
    return () => ((n = (n * 16807) % 2147483647) - 1) / 2147483646;
  })();
  const walkers = people.filter((p) => p.kind === "founder" || p.mood === "walking");
  const near = (x: number, z: number, but: Person, r: number) => walkers.some((w) => w !== but && Math.hypot(w.x - x, w.z - z) < r);
  /** how near a way comes to the visitor, after its first steps */
  const gap = (q: P, path: readonly P[], viewer: Vector3) => {
    let least = Infinity;
    let a: P = q;
    for (const b of path) {
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      for (let d = 0.5; d <= l; d += 0.5) least = Math.min(least, Math.hypot(a.x + ((b.x - a.x) * d) / l - viewer.x, a.z + ((b.z - a.z) * d) / l - viewer.z));
      a = b;
    }
    return least;
  };
  /** where the visitor is about to stand, and which way they'll look from there */
  let guest: P & { yaw: number } = { x: 0, z: 99, yaw: 0 };
  /** right in front of the visitor's eyes, between them and what they came to see */
  const inTheWay = (x: number, z: number) => {
    const dx = x - guest.x;
    const dz = z - guest.z;
    const d = Math.hypot(dx, dz);
    return d < ROOM || (d < 4.4 && (-dx * Math.sin(guest.yaw) - dz * Math.cos(guest.yaw)) / d > 0.93);
  };
  const setOff = (q: Person, viewer: Vector3) => {
    const here = Math.hypot(q.x - viewer.x, q.z - viewer.z);
    for (let i = 0; i < 14; i++) {
      const h = HAUNTS[Math.floor(rand() * HAUNTS.length)];
      if (q.kind === "crew" && h.x > -11.5) continue;
      if (inTheWay(h.x, h.z) || Math.hypot(h.x - q.x, h.z - q.z) < 1.5 || near(h.x, h.z, q, 1.2)) continue;
      const path = route(q, h, 0.3);
      // not across the visitor's own toes: up close a medal is the whole picture
      if (!path || gap(q, path, viewer) < Math.min(ROOM, here)) continue;
      q.path = path;
      q.face = Math.atan2(h.look[0] - h.x, h.look[1] - h.z);
      return;
    }
    q.wait = 1.5;
  };
  const walk = (q: Person, dt: number, viewer: Vector3) => {
    if (!q.path.length) {
      q.v = 0;
      q.yaw += turn(q.yaw, q.face) * (1 - Math.exp(-dt * 3));
      q.wait -= dt;
      // the visitor came to stand right here: make room for them
      if (q.kind === "founder" && inTheWay(q.x, q.z)) q.wait = Math.min(q.wait, 0.5);
      if (q.wait <= 0 && q.wave <= 0) setOff(q, viewer);
      return;
    }
    const to = q.path[0];
    const dx = to.x - q.x;
    const dz = to.z - q.z;
    const d = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const off = Math.abs(turn(q.yaw, yaw));
    q.yaw += turn(q.yaw, yaw) * (1 - Math.exp(-dt * 5));
    // manners: nobody walks into the visitor, and of two walkers one lets the other by
    const fx = Math.sin(q.yaw);
    const fz = Math.cos(q.yaw);
    const ahead = (x: number, z: number, r: number) => {
      const ax = x - q.x;
      const az = z - q.z;
      const l = Math.hypot(ax, az);
      return l < r && (ax * fx + az * fz) / (l || 1) > 0.35;
    };
    const blocked = q.wave > 0 || ahead(viewer.x, viewer.z, 1.7) || (q.held < 2.5 && walkers.some((w) => w !== q && w.k < q.k && ahead(w.x, w.z, 0.95)));
    if (blocked) {
      q.held += dt;
      q.v += (0 - q.v) * (1 - Math.exp(-dt * 8));
      if (q.held > (ahead(viewer.x, viewer.z, 1.7) ? 1 : 4)) {
        q.path = [];
        q.face = q.yaw;
        q.wait = 0.2;
        q.held = 0;
      }
    } else {
      q.held = Math.max(0, q.held - dt * 0.5);
      const want = off > 0.9 ? 0.25 : Math.min(0.86, 0.25 + d * 1.6);
      q.v += (want - q.v) * (1 - Math.exp(-dt * 5));
    }
    const go = Math.min(d, q.v * dt);
    if (d > 1e-4) {
      q.x += (dx / d) * go;
      q.z += (dz / d) * go;
    }
    q.phase += (go / 0.4) * Math.PI;
    if (d - go < 0.05) {
      q.path.shift();
      if (!q.path.length) q.wait = 3 + rand() * 5;
    }
  };

  /* ── from a pose to matrices ── */
  const W = new Matrix4();
  const T = new Matrix4();
  const m = new Matrix4();
  const h = new Matrix4();
  const quat = new Quaternion();
  const v = () => new Vector3();
  const [shoulder, elbow, hand, hip, knee, foot, pole, neck] = [v(), v(), v(), v(), v(), v(), v(), v()];
  const [w1, w2] = [v(), v()];
  const flat = new Vector3(1, 1, 1);
  const draw = (q: Person, i: number) => {
    const p = q.pose;
    W.compose(w1.set(q.x, 0, q.z), quat.setFromEuler(E.set(0, q.yaw, 0)), X);
    T.compose(w1.set(0, p[HIP], p[HIPZ]), quat.setFromEuler(E.set(p[LEAN], p[TWIST], p[ROLL], "YXZ")), X);
    torso.setMatrixAt(i, m.multiplyMatrices(W, T));
    for (let k = 0; k < 2; k++) {
      const sx = k ? -1 : 1;
      const hk = k ? RH : LH;
      const fk = k ? RF : LF;
      shoulder.set(sx * 0.178, 0.405, 0).applyMatrix4(T);
      hand.set(p[hk], p[hk + 1], p[hk + 2]);
      reach(shoulder, hand, UPPER, UPPER, pole.set(sx * 0.7, -0.6, -0.75), elbow);
      limbs.setMatrixAt(i * 9 + k * 2, m.multiplyMatrices(W, limb(h, shoulder, elbow, BONE, 1)));
      limbs.setMatrixAt(i * 9 + k * 2 + 1, m.multiplyMatrices(W, limb(h, elbow, hand, BONE, 0.86)));
      ends.setMatrixAt(i * 4 + k, m.multiplyMatrices(W, h.makeTranslation(hand.x, hand.y, hand.z)));
      hip.set(sx * 0.085, 0.0, 0).applyMatrix4(T);
      foot.set(p[fk], p[fk + 1] + 0.03, p[fk + 2]);
      reach(hip, foot, LEG, LEG, pole.set(sx * 0.12, 0.25, 1), knee);
      limbs.setMatrixAt(i * 9 + 4 + k * 2, m.multiplyMatrices(W, limb(h, hip, knee, BONE, 1.28)));
      limbs.setMatrixAt(i * 9 + 5 + k * 2, m.multiplyMatrices(W, limb(h, knee, foot, BONE, 1.04)));
      ends.setMatrixAt(i * 4 + 2 + k, m.multiplyMatrices(W, h.compose(w1.set(foot.x, foot.y - 0.015, foot.z + 0.035), quat.identity(), w2.set(1.12, 0.92, 1.85))));
    }
    // the mug, in the hand that sips
    if (q.mood === "coffee") limbs.setMatrixAt(i * 9 + 8, m.multiplyMatrices(W, h.compose(w1.set(hand.x + (p[RH] - hand.x), p[RH + 1] + 0.05, p[RH + 2] + 0.03), quat.identity(), w2.set(0.75, 0.34, 0.75))));
    else hide(limbs, i * 9 + 8);
    const f = q.kind === "founder";
    neck.set(0, f ? 0.74 : 0.69, 0.02).applyMatrix4(T);
    quat.setFromEuler(E.set(p[NOD] + p[LEAN] * 0.55, p[LOOK] + p[TWIST] * 0.5, p[TILT] + p[ROLL] * 0.4, "YXZ"));
    m.multiplyMatrices(W, h.compose(neck, quat, flat));
    if (f) coins.setMatrixAt(q.k, m);
    else crewHeads.mesh.setMatrixAt(heads.indexOf(q), m);
    w1.copy(neck).applyMatrix4(W);
    return w1;
  };

  const settle = (viewer: Vector3) => {
    for (const q of people) {
      pose(q, viewer);
      q.pose.set(q.want);
    }
  };

  let seen = 0;
  const update = (dt: number, viewer: Vector3, to?: P & { yaw: number }, office = true, first = false) => {
    if (to) guest = to;
    // with the office out of sight, only the founders and the two dealers are worth the triangles
    const n = office || first ? N : out;
    [n, n * 9, n * 4, nf, n - nf].forEach((c, k) => {
      meshes[k].count = c;
      if (twins[k]) twins[k].count = c;
    });
    // from the far side of the hall the office is a doorway: half the frames will do
    seen++;
    people.forEach((q, i) => {
      if (!first && q.kind === "crew" && viewer.x > 0 && seen % 2) return;
      const d = q.kind === "crew" && viewer.x > 0 ? dt * 2 : dt;
      q.t += d;
      if (q.wave > 0) q.wave -= d;
      if (q.emojiT > 0) q.emojiT -= d;
      if (!o.still && (q.kind === "founder" || q.mood === "walking")) walk(q, d, viewer);
      pose(q, viewer);
      const e = 1 - Math.exp(-d * (q.mood === "working" && q.wave <= 0 ? 16 : 10));
      for (let k = 0; k < POSE; k++) q.pose[k] += (q.want[k] - q.pose[k]) * e;
      const head = draw(q, i);
      const spot = spotOf[i];
      if (spot) moveSpot(spot, q.mood === "sleeping" ? head.x : q.x, q.mood === "sleeping" ? head.z : q.z, 0.36, head.y + 0.28);
      world.shadow(i, q.x, q.z, q.v > 0.05 ? 0.95 : 1.05);
      // the bubble: a reaction pops, a state just hangs there breathing
      let which: Emoji | null = null;
      let size = 0;
      if (q.emojiT > 0 && q.emoji) {
        which = q.emoji;
        const a = 2.8 - q.emojiT;
        size = 0.46 * Math.min(1, a * 5) * Math.min(1, q.emojiT * 5) * (o.still ? 1 : 1 + 0.12 * Math.sin(Math.min(a, 0.6) * 10) * Math.exp(-a * 4));
      } else if (q.kind === "crew" && q.mood in STATE_EMOJI) {
        which = STATE_EMOJI[q.mood as SeatState];
        size = 0.31 + (o.still ? 0 : Math.sin(q.t * 1.7) * 0.008);
      }
      bubbles.set(i, head.x, head.y + (q.kind === "founder" ? COIN_R : HEAD_R) + 0.07, head.z, size, which ? emojiCell(which) : 0);
    });
    for (const x of meshes) x.instanceMatrix.needsUpdate = true;
  };

  return {
    spots,
    update,
    start(viewer: Vector3) {
      settle(viewer);
      update(0, viewer, undefined, true, true);
    },
    /** the visitor's emoji: the crew and the dealers answer with it, the founders only ever wave */
    react(kind: Reaction) {
      people.forEach((q, i) => {
        if (q.kind === "founder") {
          if (kind === "wave") q.wave = 2.2;
          return;
        }
        q.emoji = kind;
        q.emojiT = 2.8 - (i % 4) * 0.12;
        if (kind === "wave" || kind === "heart") q.wave = 2.2;
      });
    },
    /** a tap on one of the crew */
    poke(k: number) {
      const q = people.find((p) => p.kind === "crew" && p.k === k);
      if (!q) return;
      q.emoji = q.mood === "sleeping" ? "sleep" : "wave";
      q.emojiT = 2.8;
      q.wave = 2.2;
    },
    dispose() {
      bubbles.dispose();
    },
    /** for the tests in the page: nobody may ever stand in a table */
    lost: () => people.filter((q) => (q.kind === "founder" || q.mood === "walking") && !free(q.x, q.z, 0.25)).length,
  };
}

/* ── the shapes ───────────────────────────────────────────────────────────────────────── */

/** hips to neck, hips at the origin: a jacket in its owner's colour, a shirt front, a tie, a pin */
function torsoGeometry(): BufferGeometry {
  const prof: [number, number][] = [[0.02, -0.075], [0.12, -0.07], [0.152, -0.02], [0.148, 0.08], [0.158, 0.2], [0.18, 0.33], [0.168, 0.41], [0.115, 0.455], [0.062, 0.475], [0.056, 0.52]];
  const flat = 0.76;
  const rAt = (y: number) => {
    for (let i = 1; i < prof.length; i++) {
      const [r1, y1] = prof[i];
      const [r0, y0] = prof[i - 1];
      if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0 || 1);
    }
    return 0.05;
  };
  const body = new LatheGeometry(prof.map(([r, y]) => new Vector2(r, y)), 18);
  body.scale(1, 1, flat);
  /** a strip of cloth laid on the chest: half its width at height t (0 bottom, 1 top), in radians */
  const strip = (y0: number, y1: number, half: (t: number) => number, off: number, nu = 6, nv = 7) => {
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const t = j / nv;
        const y = y0 + (y1 - y0) * t;
        const a = ((i / nu) * 2 - 1) * half(t);
        const r = rAt(y) + off;
        pos.push(Math.sin(a) * r, y, Math.cos(a) * r * flat + off * 0.4);
        nor.push(Math.sin(a), 0, Math.cos(a));
        uv.push(0, 0);
        if (j && i) {
          const b = j * (nu + 1) + i;
          idx.push(b - nu - 2, b - nu - 1, b, b - nu - 2, b, b - 1);
        }
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    return g;
  };
  const pin = new SphereGeometry(0.018, 8, 6);
  pin.translate(0.1, 0.335, 0.122);
  const belt = new TorusGeometry(0.15, 0.012, 5, 18);
  belt.rotateX(Math.PI / 2);
  belt.scale(1, 1, flat);
  belt.translate(0, 0.005, 0);
  return join([
    paint(body, null),
    paint(strip(0.14, 0.462, (t) => 0.02 + 0.56 * t, 0.004), "#fff4e4"),
    paint(strip(0.16, 0.445, (t) => (t > 0.86 ? 0.17 : 0.07 + 0.07 * (1 - t)), 0.011, 2), "#c4167f"),
    paint(pin, "#ffd27a"),
    paint(belt, "#1a0c30"),
  ]);
}

/** a founder's head: a thick gold-rimmed medal, the picture on both sides */
function coinMesh(world: World, tex: Textures, n: number): InstancedMesh {
  const SEG = 36;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rings: [number, number][] = [[0, 0.036], [0.35, 0.034], [0.7, 0.026], [0.885, 0.014]];
  const faces: BufferGeometry[] = [];
  for (const front of [1, -1]) {
    pos.length = uv.length = idx.length = 0;
    rings.forEach(([k, z], j) => {
      for (let i = 0; i <= SEG; i++) {
        const a = (i / SEG) * Math.PI * 2;
        const x = Math.cos(a) * k;
        const y = Math.sin(a) * k;
        pos.push(x * COIN_R * front, y * COIN_R, (z + 0.012) * front);
        // the picture's corners fall outside the ring
        uv.push(0.5 + x * 0.5, 0.5 + y * 0.5);
        if (j && i) {
          const b = j * (SEG + 1) + i;
          idx.push(b - SEG - 2, b - 1, b, b - SEG - 2, b, b - SEG - 1);
        }
      }
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex([...idx]);
    g.computeVertexNormals();
    faces.push(paint(g, "#ffffff", 0));
  }
  const rim = new TorusGeometry(COIN_R * 0.945, 0.03, 10, 44);
  rim.scale(1, 1, 1.25);
  const peg = new CapsuleGeometry(0.04, 0.05, 3, 10);
  peg.translate(0, -COIN_R - 0.02, 0);
  const g = join([...faces, paint(rim, "#f2c25c", 1), paint(peg, "#f2c25c", 1)]);
  const cell = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) cell.set(cellOf(FACE_CELL.founders + i), i * 2);
  g.setAttribute("aCell", new InstancedBufferAttribute(cell, 2));
  const m: MeshStandardMaterial = wornMaterial(world.env, 0.3, coinShader, tex.faces);
  m.envMapIntensity = 1;
  return instances(g, world.keep(m), n);
}
const cellOf = (c: number): [number, number] => [(c % FACE_COLS) / FACE_COLS, 1 - (Math.floor(c / FACE_COLS) + 1) / FACE_ROWS];
const CELL_UV = `vec2(${(1 / FACE_COLS).toFixed(5)}, ${(1 / FACE_ROWS).toFixed(5)})`;
type Sh = { vertexShader: string; fragmentShader: string };
function coinShader(s: Sh) {
  s.vertexShader = s.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 aCell;\nvarying float vRim;")
    .replace("#include <uv_vertex>", `#include <uv_vertex>\n  vMapUv = aCell + uv * ${CELL_UV};\n  vRim = aPart;`);
  s.fragmentShader = s.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying float vRim;")
    .replace("#include <map_fragment>", "diffuseColor.rgb *= mix(texture2D(map, vMapUv).rgb, vec3(1.0), step(0.5, vRim));")
    .replace("#include <metalnessmap_fragment>", "float metalnessFactor = step(0.5, vRim);")
    // the picture carries some light of its own: a face must read across the room
    .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * (1.0 - step(0.5, vRim)) * 0.42;");
}

/** crew and dealers: a round head with a drawn face, hair, and a bun or headphones for some */
function headMesh(world: World, tex: Textures, who: Person[], skin: (p: Person) => string) {
  const skull = new SphereGeometry(HEAD_R, 22, 16);
  skull.scale(1, 1.02, 0.97);
  const pos = skull.getAttribute("position");
  const uv = skull.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) {
    // the face is projected from the front; the back of the head takes the cell's blank corner
    if (pos.getZ(i) > 0.02) uv.setXY(i, 0.5 + pos.getX(i) / (HEAD_R * 2.3), 0.5 + pos.getY(i) / (HEAD_R * 2.3));
    else uv.setXY(i, pos.getX(i) < 0 ? 0.03 : 0.97, 0.5 + pos.getY(i) / (HEAD_R * 2.3));
  }
  const blank = (g: BufferGeometry) => {
    const u = g.getAttribute("uv");
    for (let i = 0; i < u.count; i++) u.setXY(i, 0.03, 0.03);
    return g;
  };
  const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
    const g = new SphereGeometry(r, 9, 6);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    return blank(g);
  };
  const cap = new SphereGeometry(HEAD_R * 1.075, 20, 7, 0, Math.PI * 2, 0, 1.62);
  cap.rotateX(-0.62);
  cap.translate(0, 0.012, -0.012);
  const fringe = ball(0.085, 0.07, 0.165, 0.13, 1.25, 0.55, 0.75);
  const band = new TorusGeometry(HEAD_R * 1.13, 0.017, 5, 18, Math.PI);
  const cups = [1, -1].map((k) => ball(0.066, k * HEAD_R * 1.08, -0.012, 0, 0.55, 1.15, 1.05));
  const g = join([
    paint(skull, null, 0),
    paint(ball(0.034, HEAD_R * 0.98, -0.01, 0, 0.6, 1.2, 1), null, 0),
    paint(ball(0.034, -HEAD_R * 0.98, -0.01, 0, 0.6, 1.2, 1), null, 0),
    paint(ball(0.021, 0, -0.012, HEAD_R * 0.965, 1.1, 0.85, 0.8), null, 0),
    paint(blank(cap), null, 1),
    paint(fringe, null, 1),
    paint(ball(0.085, 0, 0.17, -0.15), null, 2),
    paint(blank(band), "#ff5fb8", 3),
    ...cups.map((c) => paint(c, "#ff5fb8", 3)),
  ]);
  const n = who.length;
  const cell = new Float32Array(n * 2);
  const hair = new Float32Array(n * 3);
  const style = new Float32Array(n);
  who.forEach((p, i) => {
    const face = p.mood === "sleeping" ? FACE_CELL.asleep + (p.k % 2) : FACE_CELL.crew + ((p.k + (p.kind === "dealer" ? 2 : 0)) % 6);
    cell.set(cellOf(face), i * 2);
    c.set(HAIR[(p.k + (p.kind === "dealer" ? 4 : 0)) % 6]);
    hair.set([c.r, c.g, c.b], i * 3);
    style[i] = p.kind === "dealer" ? 1 + p.k * 2 : [2, 1, 0, 1, 2, 0][p.k % 6];
  });
  g.setAttribute("aCell", new InstancedBufferAttribute(cell, 2));
  g.setAttribute("aHair", new InstancedBufferAttribute(hair, 3));
  g.setAttribute("aStyle", new InstancedBufferAttribute(style, 1));
  const m = world.keep(wornMaterial(world.env, 0.6, headShader, tex.faces));
  return { mesh: instances(g, m, n, who.map(skin)) };
}
const c = new Color();
function headShader(s: Sh) {
  s.vertexShader = s.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 aCell;\nattribute vec3 aHair;\nattribute float aStyle;")
    .replace("#include <uv_vertex>", `#include <uv_vertex>\n  vMapUv = aCell + uv * ${CELL_UV};`)
    .replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      if (aPart > 0.5 && aPart < 2.5) vColor.rgb = aHair;
      if ((aPart > 1.5 && aPart < 2.5 && abs(aStyle - 1.0) > 0.5) || (aPart > 2.5 && abs(aStyle - 2.0) > 0.5)) transformed *= 0.0;`,
    );
}
