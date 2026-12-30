/**
 * Everyone on two legs: the four of the team, masked, walking the casino and the office, the office
 * crew keeping the visitor's hours, and a dealer at each table.
 *
 * They share one skeleton and one material, eighteen bones each (figure.ts makes the bodies, form.ts
 * the mesh); everyone on the floor is a mesh of their own, so whoever is out of sight costs nothing,
 * and the office's crew are one together. A pose is where the hips, hands and feet are; elbows and knees follow (two-bone reach). Each
 * state writes the pose it wants and the body eases toward it, so any state can follow any other
 * without a cut. Whoever walks has their feet placed by gait.ts, which never lets one slide.
 *
 * The team are real people, so they only walk, look about and wave back. One of them wears no mask:
 * his head is modelled from his picture (figure.ts). The crew and the dealers
 * are nobody in particular, and they get the jokes.
 */
import { Euler, Group, Matrix4, Quaternion, Vector3 } from "three";
import { HALL, AT, DESKS } from "../plan";
import { FOUNDERS } from "../data";
import { type Emoji, type OfficeMode, type Reaction, STATE_EMOJI, type SeatState, seatState } from "../hours";
import { type P, free, route, turn } from "../walk";
import { ROULETTE_TURN } from "./build";
import { BODY, BONES, CHEST, HEAD, HIPS, type Outfit, PROP, REST, armBone, figure, legBone } from "./figure";
import { Form, formMaterial, makeRig } from "./form";
import { type Gait, STAND, makeGait, stepGait } from "./gait";
import { makeBubbles, reach } from "./parts";
import { skirt } from "./play";
import { type Spot, crewSpot, founderSpot, moveSpot } from "./spots";
import { FACE_CELL, FACE_COLS, FACE_ROWS, type Textures, emojiCell, modelled, skinOf } from "./textures";
import { crewDress, dealerDress, dressOf } from "./wardrobe";
import type { World } from "./world";

/** walkers keep about this far from the visitor */
const ROOM = 2.7;
/** shoulder to elbow, and elbow to the middle of the palm */
const ARM = BODY.upper;
const PALM = BODY.fore + BODY.palm;

/**
 * hips up, ahead · lean roll twist · head pitch yaw roll · palms (left, right), in the body's own
 * frame: x to its left, z ahead · how far the hands turn over · how free the arms are to swing ·
 * ankles (left, right), for whoever is not walking
 */
type Pose = Float32Array;
const POSE = 24;
const [HIP, HIPZ, LEAN, ROLL, TWIST, NOD, LOOK, TILT, LH, RH, LT, RT, LS, RS, LF, RF] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 14, 15, 16, 17, 18, 21];
const put = (p: Pose, k: number, x: number, y: number, z: number) => {
  p[k] = x;
  p[k + 1] = y;
  p[k + 2] = z;
};
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** the same throw of the dice for the same number */
const dice = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};
/** a value that rests, then glides to the next one: how a head looks about */
const glance = (t: number, every: number, seed: number) => {
  const n = Math.floor(t / every);
  const at = (k: number) => dice(k * 3.7 + seed) * 2 - 1;
  return at(n - 1) + (at(n) - at(n - 1)) * ease(0, 0.22, t / every - n);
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
  gait: Gait | null;
  path: P[];
  v: number;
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
const CREW_LABEL: Record<SeatState, string> = {
  working: "Working on the site",
  thinking: "Thinking it over",
  coffee: "On a coffee break",
  walking: "Stretching their legs",
  dancing: "Dancing",
  sleeping: "Asleep at the desk",
};

const E = new Euler();
const cellOf = (c: number) => [(c % FACE_COLS) / FACE_COLS, 1 - (Math.floor(c / FACE_COLS) + 1) / FACE_ROWS] as const;
const CELL = [1 / FACE_COLS, 1 / FACE_ROWS] as const;

export function makePeople(world: World, tex: Textures, o: { mode: OfficeMode; still: boolean; twin: boolean }) {
  const root = new Group();
  root.name = "people";
  const people: Person[] = [];
  const add = (kind: Person["kind"], k: number, x: number, z: number, yaw: number, mood: Mood) => {
    const walks = kind === "founder" || mood === "walking";
    people.push({ kind, k, x, z, yaw, mood, want: new Float32Array(POSE), pose: new Float32Array(POSE), t: people.length * 1.37, gait: walks ? makeGait({ x, z, yaw, v: 0 }) : null, path: [], v: 0, wait: 0.4 + k * 1.6, held: 0, face: yaw, wave: 0, emoji: null, emojiT: 0 });
  };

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

  /* ── the bodies ── */
  const outfit = (p: Person): Outfit => {
    if (p.kind === "founder") {
      const d = dressOf(FOUNDERS[p.k].name, p.k);
      const at = cellOf(FACE_CELL.founders + p.k);
      if (modelled(FOUNDERS[p.k].handle)) return { ...d, cell: CELL, own: at };
      return { ...d, cell: CELL, mask: { at, strap: d.strap } };
    }
    const n = p.k + (p.kind === "dealer" ? 2 : 0);
    const face = cellOf(p.mood === "sleeping" ? FACE_CELL.asleep + (p.k % 2) : FACE_CELL.crew + (n % 6));
    return { ...(p.kind === "dealer" ? dealerDress(p.k, skinOf(n)) : crewDress(p.k, skinOf(n))), cell: CELL, face, mug: p.mood === "coffee" };
  };
  // who shares a mesh: each of those on the floor alone, the office together
  const parties = [...people.filter((p) => p.kind !== "crew").map((p) => [p]), people.filter((p) => p.kind === "crew")].filter((x) => x.length);
  const dressed = (party: Person[], q: number) => {
    const f = new Form(q);
    for (const p of party) {
      f.base = people.indexOf(p) * BONES;
      figure(f, outfit(p));
    }
    return world.keep(f.geometry());
  };
  const rig = makeRig(people.flatMap(() => REST));
  world.keep(rig.skeleton);
  const cloth = world.keep(formMaterial(world.env, tex.faces));
  const bubbles = makeBubbles(tex.emoji, N);
  root.add(bubbles.mesh);
  world.root.add(root);
  // the same people upside down under the marble: the same bones, plainer bodies
  const under = new Group();
  under.scale.y = -1;
  if (o.twin) world.root.add(under);
  const meshes = parties.map((who) => {
    const team = who[0].kind === "founder";
    const mesh = rig.mesh(dressed(who, o.twin ? (team ? 1 : 0.7) : team ? 0.74 : 0.56), cloth);
    root.add(mesh);
    const twin = o.twin ? rig.mesh(dressed(who, team ? 0.46 : 0.36), cloth) : null;
    if (twin) under.add(twin);
    return { who, mesh, twin };
  });
  /** where each mesh is now, so the ones out of view are left out */
  const bounds = (office: boolean) => {
    for (const { who, mesh, twin } of meshes) {
      const q = who[0];
      const ball = mesh.boundingSphere!;
      if (q.kind === "crew") {
        const xs = who.map((p) => p.x);
        const zs = who.map((p) => p.z);
        const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
        ball.center.set((x0 + x1) / 2, 0.9, (z0 + z1) / 2);
        ball.radius = Math.hypot(x1 - x0, z1 - z0) / 2 + 1.3;
        mesh.visible = office;
      } else {
        ball.center.set(q.x, 0.92, q.z);
        ball.radius = 1.12;
      }
      if (!twin) continue;
      twin.boundingSphere!.copy(ball);
      // only the hall's floor is a mirror
      twin.visible = mesh.visible && (q.kind === "crew" || Math.abs(q.x) < 11.3);
    }
  };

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
    p[HIP] = STAND;
    put(p, LH, 0.236, 0.612, 0.045);
    put(p, RH, -0.236, 0.612, 0.045);
    p[LT] = p[RT] = 0.25;
    p[LS] = p[RS] = 1;
    put(p, LF, 0.092, BODY.ankle, 0);
    put(p, RF, -0.092, BODY.ankle, 0);
  };
  /** what the team do with their hands when they stop: each has a habit */
  const habit = (p: Pose, k: number, t: number) => {
    const which = dice(Math.floor(t / 6.5) * 1.9 + k * 5.3);
    const on = which > 0.38;
    if (!on) return;
    const y = p[HIP];
    if (k % 4 === 0) {
      // both hands in the hoodie's pocket
      put(p, LH, 0.074, y + 0.095, 0.036);
      put(p, RH, -0.074, y + 0.095, 0.036);
      p[LT] = p[RT] = 0.5;
      p[LS] = p[RS] = 0;
    } else if (k % 4 === 1) {
      // one on the hip
      put(p, LH, 0.196, y + 0.052, 0.03);
      p[LT] = 0.9;
      p[LS] = 0;
      p[ROLL] += 0.035;
    } else if (k % 4 === 2) {
      // behind the back
      put(p, LH, 0.052, y + 0.0, -0.165);
      put(p, RH, -0.052, y + 0.03, -0.178);
      p[LS] = p[RS] = 0;
    } else {
      // a look at the wrist
      const up = ease(0.1, 0.25, (t / 6.5) % 1) * ease(0.62, 0.45, (t / 6.5) % 1);
      put(p, LH, 0.236 - 0.2 * up, 0.612 + 0.4 * up, 0.045 + 0.235 * up);
      p[LT] = 0.25 - 1.15 * up;
      p[LS] = 1 - up;
      p[NOD] += 0.2 * up;
      p[LOOK] += 0.12 * up;
    }
  };
  const pose = (q: Person, viewer: Vector3) => {
    const p = q.want;
    const t = o.still ? q.k * 2.1 + 1 : q.t;
    stand(p);
    // the nod toward the visitor, for anyone awake and standing about
    const see = () => {
      const dx = viewer.x - q.x;
      const dz = viewer.z - q.z;
      const d = Math.hypot(dx, dz);
      if (d > 5.5) return 0;
      const a = turn(q.yaw, Math.atan2(dx, dz));
      return Math.abs(a) < 1.9 ? clamp(a, -1.05, 1.05) : 0;
    };
    if (q.mood === "standing" || q.mood === "walking") {
      const go = ease(0.05, 0.4, q.v);
      const idle = 1 - go;
      p[LEAN] = 0.055 * go;
      p[ROLL] = Math.sin(t * 0.55) * 0.03 * idle;
      p[LOOK] = see() * (0.55 + 0.45 * idle) || glance(t, 2.6, q.k) * (0.62 * idle + 0.2);
      p[NOD] = glance(t, 3.4, q.k + 9) * 0.07 + Math.sin(t * 1.7) * 0.012;
      p[TILT] = glance(t, 4.3, q.k + 4) * 0.07 * idle;
      if (q.kind === "founder" && q.v < 0.05) habit(p, q.k, t);
    } else if (q.mood === "dealing") {
      // hands on the felt, and now and then along it
      const go = Math.max(0, Math.sin(t * 0.7)) ** 6;
      p[LEAN] = 0.13 + go * 0.12;
      p[ROLL] = Math.sin(t * 0.5) * 0.018;
      put(p, LH, 0.2, 0.965, 0.36);
      put(p, RH, -0.2 + go * 0.34, 0.965 + go * 0.03, 0.38 + go * 0.1);
      p[LT] = p[RT] = 0.85;
      p[LS] = p[RS] = 0;
      p[LOOK] = (see() || glance(t, 2.9, q.k) * 0.4) * (1 - go);
      p[NOD] = 0.05 + 0.16 * go;
    } else if (q.mood === "dancing") {
      const a = t * 5.4;
      const b = Math.sin(a);
      const up = Math.sin(t * 1.35) > 0;
      p[HIP] = 0.61 + Math.abs(Math.sin(a)) * 0.034;
      p[ROLL] = b * 0.12;
      p[TWIST] = Math.sin(a * 0.5) * 0.4;
      p[TILT] = -b * 0.15;
      p[NOD] = Math.abs(b) * 0.12;
      p[LS] = p[RS] = 0;
      put(p, LF, 0.13, BODY.ankle + Math.max(0, b) * 0.06, 0.02);
      put(p, RF, -0.13, BODY.ankle + Math.max(0, -b) * 0.06, 0.02);
      if (up) {
        put(p, LH, 0.32 + b * 0.07, 1.4 + b * 0.06, 0.1);
        put(p, RH, -0.32 + b * 0.07, 1.4 - b * 0.06, 0.1);
      } else {
        put(p, LH, 0.28, 0.96 + b * 0.1, 0.25);
        put(p, RH, -0.28, 0.96 - b * 0.1, 0.25);
      }
    } else {
      // at the desk: the chair, the keyboard half a metre ahead
      p[HIP] = 0.5;
      p[LS] = p[RS] = 0;
      put(p, LF, 0.115, BODY.ankle, 0.27);
      put(p, RF, -0.115, BODY.ankle, 0.22);
      if (q.mood === "sleeping") {
        const breath = Math.sin(t * 1.1) * 0.014;
        p[LEAN] = 0.72 + breath;
        p[NOD] = 0.12;
        p[TILT] = 0.42;
        p[LOOK] = 0.4;
        put(p, LH, -0.1, 0.815, 0.5);
        put(p, RH, 0.13, 0.815, 0.42);
        p[LT] = p[RT] = 0.9;
      } else if (q.mood === "coffee") {
        const sip = Math.max(0, Math.sin(t * 0.6)) ** 3;
        p[LEAN] = -0.06;
        p[NOD] = -0.14 * sip;
        p[LOOK] = glance(t, 3.1, q.k) * 0.4 * (1 - sip);
        put(p, LH, 0.2, 0.66, 0.22);
        put(p, RH, -0.15 + 0.05 * sip, 0.88 + 0.17 * sip, 0.32 - 0.03 * sip);
        p[LT] = 0.8;
      } else if (q.mood === "thinking") {
        p[LEAN] = 0.03;
        p[TWIST] = 0.1;
        p[NOD] = -0.12 + Math.sin(t * 0.7) * 0.04;
        p[TILT] = 0.12;
        p[LOOK] = 0.2 + glance(t, 3.3, q.k) * 0.25;
        put(p, LH, 0.1, 0.815, 0.36);
        put(p, RH, -0.04, 0.985, 0.215);
        p[LT] = 0.9;
      } else {
        const a = t * 11;
        // bursts of typing, then a look at what came of it
        const on = Math.sin(t * 0.8 + q.k) > -0.55 ? 1 : 0;
        p[LEAN] = 0.1;
        p[NOD] = 0.04 + Math.sin(t * 0.9) * 0.03;
        p[LOOK] = Math.sin(t * 0.5) * 0.12;
        put(p, LH, 0.12 + Math.sin(a * 0.31) * 0.03, 0.825 + Math.max(0, Math.sin(a)) * 0.022 * on, 0.44);
        put(p, RH, -0.12 + Math.cos(a * 0.27) * 0.03, 0.825 + Math.max(0, Math.cos(a * 1.1)) * 0.022 * on, 0.44);
        p[LT] = p[RT] = 0.85;
      }
    }
    if (q.wave > 0 && q.mood !== "sleeping") {
      put(p, RH, -0.355 + Math.sin(q.wave * 10) * 0.075, p[HIP] + 0.735, 0.15);
      p[RS] = p[RT] = 0;
      p[ROLL] += 0.05;
      p[LOOK] = see();
      p[TILT] += 0.06;
    } else if (q.wave > 0) p[TILT] += Math.sin(q.wave * 8) * 0.08;
  };

  /* ── walking ── */
  const rand = (() => {
    let n = 7;
    return () => ((n = (n * 16807) % 2147483647) - 1) / 2147483646;
  })();
  const walkers = people.filter((p) => p.kind === "founder" || p.mood === "walking");
  world.about.push(...walkers);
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
      // the office's gate is shut: whoever is in stays in, whoever is out stays out
      if (h.x < HALL.x0 !== q.x < HALL.x0) continue;
      if (inTheWay(h.x, h.z) || Math.hypot(h.x - q.x, h.z - q.z) < 1.5 || near(h.x, h.z, q, 1.2)) continue;
      // round the animals' rug, not through their game
      const path = skirt(q, route(q, h, 0.3) ?? []);
      // not across the visitor's own toes: up close a medal is the whole picture
      if (!path?.length || gap(q, path, viewer) < Math.min(ROOM, here)) continue;
      q.path = path;
      q.face = Math.atan2(h.look[0] - h.x, h.look[1] - h.z);
      return;
    }
    q.wait = 1.5;
  };
  const walk = (q: Person, dt: number, viewer: Vector3) => {
    const swing = (to: number, most: number) => {
      const off = turn(q.yaw, to);
      q.yaw += clamp(off * (1 - Math.exp(-dt * 7)), -most * dt, most * dt);
      return off;
    };
    if (!q.path.length) {
      q.v += (0 - q.v) * (1 - Math.exp(-dt * 9));
      if (q.v < 0.02) q.v = 0;
      swing(q.face, 2.4);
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
    const off = swing(Math.atan2(dx, dz), 3.2);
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
      // round a corner one slows, turns, and is off again
      const want = Math.min(0.84, 0.2 + d * 1.5) * Math.max(0.03, Math.cos(off)) ** 2;
      q.v += clamp((want - q.v) * (1 - Math.exp(-dt * 6)), -2.6 * dt, 1.8 * dt);
    }
    const go = Math.min(d, q.v * dt);
    if (d > 1e-4) {
      q.x += (dx / d) * go;
      q.z += (dz / d) * go;
    }
    if (d - go < 0.05) {
      q.path.shift();
      if (!q.path.length) q.wait = 3.5 + rand() * 6;
    }
  };

  /* ── from a pose to bones ── */
  const W = new Matrix4();
  const m = new Matrix4();
  const quat = new Quaternion();
  const ONE = new Vector3(1, 1, 1);
  const v = () => new Vector3();
  const [w1, w2, joint, bend, end, pole, bx, by, bz] = [v(), v(), v(), v(), v(), v(), v(), v(), v()];
  const [hips, chest, head, foot] = [new Matrix4(), new Matrix4(), new Matrix4(), new Matrix4()];
  /** sets bone b, given in the body's own frame */
  const bone = (i: number, b: number, local: Matrix4) => rig.at(i * BONES + b).multiplyMatrices(W, local);
  const along = (from: Matrix4, y: number) => w1.set(0, y, 0).applyMatrix4(from);
  /** a limb's bone: it hangs from `a` toward `b`, `front` is its hinge's side, `spin` turns it on its own axis */
  const hang = (a: Vector3, b: Vector3, front: Vector3, spin = 0) => {
    by.subVectors(a, b).normalize();
    bx.crossVectors(by, front).normalize();
    bz.crossVectors(bx, by);
    m.makeBasis(bx, by, bz);
    if (spin) m.multiply(foot.makeRotationY(spin));
    return m.setPosition(a);
  };
  const draw = (q: Person, i: number) => {
    const p = q.pose;
    const g = q.gait;
    const t = o.still ? 0 : q.t;
    const split = g?.split ?? 0;
    const load = g?.load ?? 0;
    const go = g ? ease(0.05, 0.5, q.v) : 0;
    W.compose(w1.set(q.x, 0, q.z), quat.setFromEuler(E.set(0, q.yaw, 0)), ONE);

    // at ease the weight goes from one leg to the other and back
    const shift = g ? 0.013 * Math.sin(t * 0.55) * (1 - go) : 0;
    const drop = g ? g.hip - STAND : 0;
    const breath = Math.sin(t * 1.65) * (o.still ? 0 : 1);
    hips.compose(w1.set((g?.sway ?? 0) + shift, p[HIP] + drop - Math.abs(shift) * 0.25, p[HIPZ]), quat.setFromEuler(E.set(p[LEAN] * 0.62, -0.15 * split * go + p[TWIST] * 0.35, p[ROLL] * 0.5 + 0.055 * load * go, "YXZ")), ONE);
    bone(i, HIPS, hips);
    // the chest turns against the hips, so the shoulders stay with the walk
    quat.setFromEuler(E.set(p[LEAN] * 1.14 + 0.012 * breath, 0.17 * split * go + p[TWIST], p[ROLL] - 0.03 * load * go, "YXZ"));
    chest.compose(along(hips, BODY.spine), quat, w2.set(1 + 0.006 * breath, 1 + 0.004 * breath, 1 + 0.012 * breath));
    bone(i, CHEST, chest);
    const neck = along(chest, BODY.neck - BODY.spine);
    head.compose(neck, quat.setFromEuler(E.set(p[NOD] + p[LEAN] * 0.6 - 0.02 * Math.abs(split) * go, p[LOOK] + p[TWIST] * 0.5 + 0.05 * split * go, p[TILT] + p[ROLL] * 0.35, "YXZ")), ONE);
    bone(i, HEAD, head);

    for (let k = 0; k < 2; k++) {
      const s = k ? -1 : 1;
      // the arm: where the hand should be, and swung against the leg
      const h = k ? RH : LH;
      joint.set(s * BODY.shoulder[0], BODY.shoulder[1] - BODY.spine, 0).applyMatrix4(chest);
      end.set(p[h], p[h + 1] + drop, p[h + 2]);
      const free = p[k ? RS : LS] * go;
      if (free > 0.001) {
        const a = split * s * 0.52 * free;
        const [dy, dz] = [end.y - joint.y, end.z - joint.z];
        const [c1, s1] = [Math.cos(a), Math.sin(a)];
        // the elbow gives a little as the hand comes forward
        const short = 1 - 0.07 * free * Math.max(0, -a) * 2 - 0.02 * free;
        end.y = joint.y + (dy * c1 - dz * s1) * short;
        end.z = joint.z + (dy * s1 + dz * c1) * short;
      }
      const raised = ease(0.05, 0.3, end.y - joint.y);
      pole.set(s * (0.45 + 0.6 * raised), -0.25 - 0.4 * raised, -0.9 + 0.55 * raised);
      reach(joint, end, ARM, PALM, pole, bend);
      // the hinge's own side, square to the arm
      w2.subVectors(end, joint).normalize();
      pole.addScaledVector(w2, -pole.dot(w2)).negate();
      bone(i, armBone(k, 0), hang(joint, bend, pole));
      const spin = p[k ? RT : LT] * s;
      bone(i, armBone(k, 1), hang(bend, end, pole, spin * 0.5));
      hang(bend, end, pole, spin);
      m.setPosition(w1.copy(by).multiplyScalar(-BODY.fore).add(bend));
      bone(i, armBone(k, 2), m);
      if (k && q.mood === "coffee") {
        const sip = ease(0.9, 1.05, p[RH + 1]);
        bone(i, PROP, m.compose(w1.set(end.x + 0.014, end.y - 0.028, end.z + 0.04), quat.setFromEuler(E.set(-0.5 * sip, 0.4, 0)), ONE));
      }

      // the leg
      joint.set(s * BODY.leg[0], BODY.leg[1], 0).applyMatrix4(hips);
      const f = g?.feet[k];
      let dir = 0.13 * s;
      let pitch = 0;
      let toe = 0;
      if (f) {
        const [dx, dz] = [f.ax - q.x, f.az - q.z];
        const [sy, cy] = [Math.sin(q.yaw), Math.cos(q.yaw)];
        end.set(dx * cy - dz * sy, f.ay, dx * sy + dz * cy);
        dir = turn(q.yaw, f.dir);
        pitch = f.pitch;
        toe = f.toe;
      } else end.set(p[k ? RF : LF], p[(k ? RF : LF) + 1], p[(k ? RF : LF) + 2]);
      pole.set(Math.sin(dir) + s * 0.05, 0.12, Math.cos(dir));
      reach(joint, end, BODY.bone, BODY.bone, pole, bend);
      w2.subVectors(end, joint).normalize();
      pole.addScaledVector(w2, -pole.dot(w2));
      bone(i, legBone(k, 0), hang(joint, bend, pole));
      bone(i, legBone(k, 1), hang(bend, end, pole));
      foot.compose(end, quat.setFromEuler(E.set(pitch, dir, 0, "YXZ")), ONE);
      bone(i, legBone(k, 2), foot);
      w1.set(0, BODY.sole - BODY.ankle, BODY.ball).applyMatrix4(foot);
      m.compose(w1, quat.setFromEuler(E.set(pitch + toe, dir, 0, "YXZ")), ONE);
      bone(i, legBone(k, 3), m);
    }
    return w1.set(0, BODY.head - BODY.neck, 0).applyMatrix4(head).applyMatrix4(W);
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
    // from the far side of the hall the office is a doorway: half the frames will do
    seen++;
    people.forEach((q, i) => {
      if (!first && q.kind === "crew" && viewer.x > 0 && seen % 2) return;
      const d = q.kind === "crew" && viewer.x > 0 ? dt * 2 : dt;
      q.t += d;
      if (q.wave > 0) q.wave -= d;
      if (q.emojiT > 0) q.emojiT -= d;
      if (q.gait) {
        if (!o.still) walk(q, d, viewer);
        // a slow frame is walked in small steps: a foot in the air must not skip its landing
        for (let left = d; left > 0; left -= 1 / 60) stepGait(q.gait, q, Math.min(left, 1 / 60));
      }
      pose(q, viewer);
      const e = 1 - Math.exp(-d * (q.mood === "working" && q.wave <= 0 ? 16 : q.gait && q.wave <= 0 ? 6 : 10));
      for (let k = 0; k < POSE; k++) q.pose[k] += (q.want[k] - q.pose[k]) * e;
      const at = draw(q, i);
      const spot = spotOf[i];
      if (spot) moveSpot(spot, q.mood === "sleeping" ? at.x : q.x, q.mood === "sleeping" ? at.z : q.z, 0.36, at.y + 0.28);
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
      bubbles.set(i, at.x, at.y + 0.31, at.z, size, which ? emojiCell(which) : 0);
    });
    bounds(office || first);
  };

  return {
    spots,
    update,
    start(viewer: Vector3) {
      settle(viewer);
      update(0, viewer, undefined, true, true);
    },
    /** the visitor's emoji: the crew and the dealers answer with it, the team only ever wave */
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
    lost: () => people.filter((q) => q.gait && !free(q.x, q.z, 0.25)).length,
    /** for the tests in the page: who is where */
    people: people as readonly Readonly<Pick<Person, "kind" | "k" | "x" | "z" | "yaw" | "v">>[],
  };
}
