/**
 * Chog, Molandak and Moyaki on the rug with their ball. The game itself (who chases, who passes, who
 * sits down) is play.ts and the bodies are critters.ts; this file moves the one by the other: a trot
 * whose paws stay where they are put, a squash on landing and a stretch in the air, leaves and tails
 * that arrive a moment late, and eyes that follow the ball, or you.
 *
 * Each animal is one smooth skinned mesh and so is the ball: four draws, and four more in the floor.
 */
import { Euler, Group, Matrix4, Quaternion, Vector3 } from "three";
import type { Emoji, Reaction } from "../hours";
import { turn } from "../walk";
import { BODY, BUILDS, CRITTER, EYE, HEAD, LID, PAW, SOFT, TAIL, TIP, ball as ballShape, critter } from "./critters";
import { Form, clamp, ease, formMaterial, makeRig } from "./form";
import type { V3 } from "./kit";
import { makeBubbles } from "./parts";
import { BALL_R, type Beast, makePlay } from "./play";
import { type Spot, monSpot, moveSpot } from "./spots";
import { emojiCell, type Textures } from "./textures";
import type { World } from "./world";

export const MONS = ["Chog", "Molandak", "Moyaki"] as const;
/** blob shadows are shared with the people: ours come after theirs */
const FIRST_SHADOW = 18;
/** the body turns about a point this far ahead of its feet's middle in a sit: over the back paws */
const HAUNCH: V3 = [0, 0.06, -0.17];

/** something on a spring: where it is and how fast it moves */
type Spring = { x: number; v: number };
const spring = (x = 0): Spring => ({ x, v: 0 });
/** `k` pulls it home, `c` calms it; small steps, so a slow frame can't blow it up */
const ease2 = (s: Spring, to: number, k: number, c: number, dt: number) => {
  const n = Math.ceil(dt / 0.012);
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.v += ((to - s.x) * k - s.v * c) * h;
    s.x += s.v * h;
  }
};
/** 0 up to 1 and back, once, over the time given */
const bump = (t: number, long: number) => (t <= 0 || t >= long ? 0 : Math.sin((t / long) * Math.PI) ** 2);

type Self = {
  /** where in its stride */
  phase: number;
  went: number;
  tall: Spring;
  pitch: Spring;
  roll: Spring;
  /** the soft parts, behind the head: nod and lean */
  flopX: Spring;
  flopZ: Spring;
  wag: Spring;
  lift: Spring;
  look: Spring;
  nod: Spring;
  tilt: Spring;
  /** haunches down, 0 to 1 */
  sit: number;
  /** curled up, 0 to 1 */
  curl: number;
  /** feet off the floor, 0 to 1 */
  air: number;
  lid: Spring;
  gx: number;
  gy: number;
  /** until the next blink, and how far through this one */
  blink: number;
  shut: number;
  /** asleep: seconds left */
  nap: number;
  /** pleased with itself: seconds left */
  glad: number;
  speed: number;
  emoji: Emoji | null;
  emojiT: number;
};

export function makeMons(world: World, tex: Textures, o: { still: boolean; twin: boolean }) {
  const root = new Group();
  root.name = "mons";
  const play = makePlay();
  const n = MONS.length;
  const BALL = n * CRITTER;
  const rig = makeRig([...BUILDS.flatMap((b) => b.rest), [0, 0, 0]]);
  world.keep(rig.skeleton);
  const coat = world.keep(formMaterial(world.env, tex.faces));
  const bubbles = makeBubbles(tex.emoji, n);
  root.add(bubbles.mesh);
  const under = new Group();
  under.scale.y = -1;
  world.root.add(root);
  if (o.twin) world.root.add(under);
  /** the animals, then the ball */
  const poured = (i: number, q: number) => {
    const f = new Form(q);
    f.base = i * CRITTER;
    if (i < n) critter(f, i);
    else ballShape(f);
    return rig.mesh(world.keep(f.geometry()), coat);
  };
  const meshes = [0, 1, 2, 3].map((i) => {
    const mesh = poured(i, o.twin ? 1 : 0.7);
    root.add(mesh);
    const twin = o.twin ? poured(i, 0.42) : null;
    if (twin) under.add(twin);
    return { mesh, twin };
  });
  const bound = (i: number, x: number, y: number, z: number, r: number) => {
    const { mesh, twin } = meshes[i];
    mesh.boundingSphere!.center.set(x, y, z);
    mesh.boundingSphere!.radius = r;
    if (!twin) return;
    twin.boundingSphere!.copy(mesh.boundingSphere!);
    // only the hall's floor is a mirror
    twin.visible = Math.abs(x) < 11.3;
  };

  let seed = 29;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const selves: Self[] = MONS.map((_, i) => ({
    phase: i * 0.37,
    went: play.beasts[i].went,
    tall: spring(1),
    pitch: spring(),
    roll: spring(),
    flopX: spring(),
    flopZ: spring(),
    wag: spring(),
    lift: spring(),
    look: spring(),
    nod: spring(),
    tilt: spring(),
    sit: 0,
    curl: 0,
    air: 0,
    lid: spring(BUILDS[i].lids),
    gx: 0,
    gy: 0,
    blink: 1 + i * 1.3,
    shut: 0,
    nap: 0,
    glad: 0,
    speed: 0,
    emoji: null,
    emojiT: 0,
  }));
  const spots: Spot[] = MONS.map((name, i) => monSpot(i, name));

  const E = new Euler();
  const Q = new Quaternion();
  const QT = new Quaternion();
  const Q2 = new Quaternion();
  const M = new Matrix4();
  const N = new Matrix4();
  const body = new Matrix4();
  const at = new Vector3();
  const to = new Vector3();
  const sz = new Vector3();
  const ONE = new Vector3(1, 1, 1);
  const turned = (x: number, y: number, z: number) => N.makeRotationFromEuler(E.set(x, y, z, "YXZ"));
  /** a bone hung on another: at its own place there, turned a little, perhaps grown a little */
  const hang = (m: Matrix4, on: Matrix4, from: V3, p: V3, x: number, y: number, z: number, k = 1) => {
    m.copy(on).multiply(M.makeTranslation(p[0] - from[0], p[1] - from[1], p[2] - from[2])).multiply(turned(x, y, z));
    if (k !== 1) m.scale(sz.set(k, k, k));
    return m;
  };

  let t = 0;
  const move = (m: Beast, i: number, dt: number, viewer: Vector3) => {
    const s = selves[i];
    const b = BUILDS[i];
    const B = play.ball;
    const bone = (k: number) => rig.at(i * CRITTER + k);
    const flying = m.y > 0.012;
    const toward = 1 - Math.exp(-dt * 14);
    const napping = s.nap > 0;
    if (dt > 0) {
      s.nap -= dt;
      s.glad -= dt;
    }

    /* ── the state it is in, eased ── */
    const acc = dt > 0 ? clamp((m.v - s.speed) / dt, -9, 9) : 0;
    s.speed += (m.v - s.speed) * toward;
    s.sit += ((m.act === "sit" ? 1 : 0) - s.sit) * (1 - Math.exp(-dt * 8));
    s.air += ((flying ? 1 : 0) - s.air) * (1 - Math.exp(-dt * (flying ? 22 : 30)));
    const curl = m.act === "roll" ? ease(0, 0.2, m.t) * ease(1.66, 1.46, m.t) : 0;
    s.curl += (curl - s.curl) * (dt > 0 ? 1 - Math.exp(-dt * 26) : 1);
    const go = ease(0.04, 0.32, m.v + Math.abs(m.turn) * 0.06) * (1 - s.sit) * (1 - s.curl);
    const breath = Math.sin(t * 2.1 + i * 1.9);

    // squash and stretch: down before a jump, long in the air, flat for a moment after it
    if (m.thud) {
      s.tall.v -= Math.min(2.6, m.thud * 0.95);
      s.flopX.v += m.thud * 1.6;
      s.lift.v -= m.thud * 1.4;
      m.thud = 0;
    }
    const long = m.crouch > 0 ? 0.8 : flying ? 1 + clamp(Math.abs(m.vy) * 0.036, 0, 0.11) : 1;
    ease2(s.tall, long, m.crouch > 0 ? 420 : 300, 15, dt);
    const tall = clamp(s.tall.x + breath * 0.009 * (1 - go), 0.66, 1.2);

    /* ── the stride: the paws cover the ground the body does ── */
    const stride = b.stride * (0.78 + 0.42 * Math.min(1.8, m.v));
    s.phase = (s.phase + Math.max(0, m.went - s.went) / stride) % 1;
    s.went = m.went;
    const beat = s.phase * Math.PI * 2;

    /* ── the body ── */
    const hit = bump(m.kick, 0.34);
    const spin = m.act === "flip" || m.act === "roll" ? m.spin : 0;
    ease2(s.pitch, clamp(acc * -0.018, -0.1, 0.1) + (flying && !spin ? clamp(-m.vy * 0.085, -0.26, 0.24) : 0) + hit * 0.2 + 0.03 * go, 190, 20, dt);
    ease2(s.roll, clamp(-m.turn * m.v * 0.045, -0.16, 0.16) + Math.sin(beat) * 0.05 * go, 240, 22, dt);
    const bounce = Math.abs(Math.sin(beat)) * (0.012 + 0.012 * Math.min(1, m.v)) * go;
    // curled into a ball it goes round on its back; sitting, it rocks down onto its haunches
    const y = m.y + bounce - 0.02 * s.curl;
    const wide = 1 / Math.sqrt(tall);
    const [cx, cy, cz] = [1 + 0.06 * s.curl, 1 + 0.12 * s.curl, 1 - 0.13 * s.curl];
    const lean = s.sit * (i === 0 ? -0.5 : i === 1 ? -0.34 : -0.4);
    const mid = b.mid * (1 - 0.06 * s.curl);
    body
      .makeTranslation(m.x, y, m.z)
      .multiply(turned(0, m.yaw, 0))
      .multiply(M.makeTranslation(0, HAUNCH[1] - 0.012 * s.sit, HAUNCH[2]))
      .multiply(turned(lean, 0, 0))
      .multiply(M.makeTranslation(0, mid - HAUNCH[1], -HAUNCH[2]))
      .multiply(turned(s.pitch.x + spin, 0, s.roll.x))
      .multiply(M.makeScale(wide * cx, tall * cy, wide * cz))
      .multiply(M.makeTranslation(0, -mid, 0));
    // feet on the floor: a flatter body is a lower one
    if (!flying) body.elements[13] -= mid * (1 - tall) * (1 - s.curl);
    bone(BODY).copy(body);

    /* ── the head, and where it looks ── */
    const you = napping ? false : m.act === "sit" || m.eyes > 0 || s.glad > 0;
    const tx = you ? viewer.x : B.x;
    const ty = you ? viewer.y : B.y;
    const tz = you ? viewer.z : B.z;
    const dx = tx - m.x;
    const dz = tz - m.z;
    const far = Math.hypot(dx, dz) || 1;
    const side = turn(m.yaw, Math.atan2(dx, dz));
    const seen = Math.abs(side) < 2.3 ? 1 : 0;
    const up = clamp(Math.atan2(ty - (y + b.rest[HEAD][1] + 0.08), Math.max(0.35, far)), -0.75, 0.75);
    const most = i === 0 ? 0.72 : 0.4;
    const calm = 1 - s.curl;
    const wantLook = clamp(side * 0.72, -most, most) * seen * calm * (napping ? 0 : 1);
    const wantNod = napping ? 0.34 + breath * 0.03 : (-clamp(up * 0.6, i === 0 ? -0.4 : -0.24, i === 0 ? 0.42 : 0.3) * seen - (lean + s.pitch.x) * 0.75) * calm + 0.45 * s.curl - hit * 0.12;
    ease2(s.look, wantLook, 95, 17, dt);
    ease2(s.nod, wantNod, 120, 18, dt);
    ease2(s.tilt, (m.act === "sit" && !napping ? Math.sin(t * 0.8 + i) * 0.13 : 0) + (s.glad > 0 ? Math.sin(t * 9) * 0.1 : 0) - s.roll.x * 0.6, 80, 14, dt);
    const head = hang(bone(HEAD), body, b.rest[BODY], b.rest[HEAD], s.nod.x, s.look.x, s.tilt.x);

    // what is soft comes after: blown back by a run, thrown up by a fall
    ease2(s.flopX, clamp(-m.v * 0.09 - acc * 0.012 + (flying ? m.vy * 0.05 : 0), -0.34, 0.3), 130, 9, dt);
    ease2(s.flopZ, clamp(-m.turn * 0.05 - s.look.v * 0.03, -0.24, 0.24) + Math.sin(t * 1.3 + i * 2) * 0.018, 110, 8, dt);
    hang(bone(SOFT), b.soft === HEAD ? head : body, b.rest[b.soft], b.rest[SOFT], s.flopX.x, 0, s.flopZ.x, 1 + (tall - 1) * -0.35 + breath * 0.008);
    const merry = (i === play.lead ? 1 : 0.45) * (napping ? 0 : 1);
    ease2(s.wag, clamp(-m.turn * 0.1, -0.5, 0.5) + Math.sin(i === 2 ? beat + t * 2.2 : t * 8.5 + i) * (0.12 + 0.2 * merry), 170, 13, dt);
    ease2(s.lift, clamp(flying ? m.vy * 0.12 : 0, -0.5, 0.4) - 0.1 * go + 0.3 * s.sit * (i === 2 ? 1 : 0.6), 120, 9, dt);
    const tail = hang(bone(TAIL), body, b.rest[BODY], b.rest[TAIL], s.lift.x + 0.9 * s.curl * (i === 1 ? 1 : 0), s.wag.x, 0);
    hang(bone(TIP), tail, b.rest[TAIL], b.rest[TIP], s.lift.x * 0.7, s.wag.x * 0.9 - s.wag.v * 0.035, 0);

    /* ── the eyes ── */
    if (dt > 0) {
      s.blink -= dt;
      if (s.blink < 0) {
        // now and then twice in a row
        s.blink = rand() < 0.22 ? 0.26 : 1.8 + rand() * 3.4;
        s.shut = 0.17;
      }
      s.shut = Math.max(0, s.shut - dt);
    }
    const mood = napping ? 1 : s.glad > 0 ? 0.62 : m.act === "roll" ? 0.95 : b.lids + (m.act === "sit" ? (i ? -0.2 : 0.1) : m.crouch > 0 || flying ? -0.3 : hit * 0.35) - 0.1 * Math.min(1, m.v);
    ease2(s.lid, clamp(mood, -0.95, 1), 260, 28, dt);
    const lid = Math.max(s.lid.x, s.shut > 0 ? s.lid.x + (1 - s.lid.x) * Math.sin((s.shut / 0.17) * Math.PI) : -1);
    const gx = clamp((side - s.look.x) * seen, -0.42, 0.42);
    const gy = clamp(-(up + s.nod.x + s.pitch.x + lean) * 0.8, -0.3, 0.34);
    s.gx += (gx - s.gx) * toward;
    s.gy += (gy - s.gy) * toward;
    for (const k of [0, 1]) {
      const out = b.out * (k ? -1 : 1);
      const eye = hang(bone(EYE + k), head, b.rest[HEAD], b.rest[EYE + k], 0, 0, 0);
      bone(LID + k).copy(eye).multiply(turned(0, out, 0)).multiply(turned(lid * 1.12, 0, 0)).multiply(turned(0, -out, 0));
      eye.multiply(turned(s.gy, s.gx - out * 0.35, 0));
    }

    /* ── the paws ── */
    const cos = Math.cos(m.yaw);
    const sin = Math.sin(m.yaw);
    for (let k = 0; k < 4; k++) {
      const [px, , pz] = b.rest[PAW + k];
      // a trot: opposite corners together, on the ground for a little over half of it
      const u = (s.phase + (k === 0 || k === 3 ? 0 : 0.5)) % 1;
      const reachOut = stride * 0.27;
      const step = u < 0.54 ? 1 - (2 * u) / 0.54 : -1 + 2 * ease(0, 1, (u - 0.54) / 0.46);
      const raise = u < 0.54 ? 0 : Math.sin(((u - 0.54) / 0.46) * Math.PI);
      const front = pz > 0;
      const pat = k === 0 ? hit : 0;
      const fz = pz + step * reachOut * go + (front ? -0.035 : 0.05) * s.sit + pat * 0.13;
      const fx = px * (1 + (front ? -0.12 : 0.24) * s.sit);
      const fy = raise * (0.03 + 0.03 * Math.min(1, m.v)) * go + pat * 0.075;
      at.set(m.x + cos * fx + sin * fz, m.y + fy, m.z - sin * fx + cos * fz);
      Q.setFromEuler(E.set(raise * 0.5 * go - pat * 0.5, m.yaw + (front ? 0 : (px > 0 ? 0.3 : -0.3) * s.sit), 0, "YXZ"));
      const free = Math.max(s.air, s.curl);
      if (free > 0.001) {
        // off the floor they go with the body: reaching on the way up, gathered on the way down
        const gather = flying ? clamp(0.5 - m.vy * 0.2, 0, 1) : 1;
        const curled = s.curl;
        to.set(px * (1 - 0.25 * curled), 0.035 + 0.03 * gather + 0.09 * curled, pz * (1 - 0.45 * curled) + (front ? 0.06 : -0.07) * (1 - gather) * (1 - curled)).applyMatrix4(body);
        Q2.setFromRotationMatrix(N.extractRotation(body)).multiply(QT.setFromEuler(E.set(front ? -0.35 : 0.7 - gather * 0.4, 0, 0, "YXZ")));
        at.lerp(to, free);
        Q.slerp(Q2, free);
      }
      bone(PAW + k).compose(at, Q, ONE);
    }

    bound(i, m.x, y + b.mid, m.z, 0.82);
    world.shadow(FIRST_SHADOW + i, m.x, m.z, 0.95, m.y);
    moveSpot(spots[i], m.x, m.z, 0.34, b.top, m.y);
    if (s.emojiT > 0) s.emojiT -= dt;
    let size = 0;
    if (s.emojiT > 0 && s.emoji) size = 0.36 * Math.min(1, (2.6 - s.emojiT) * 6) * Math.min(1, s.emojiT * 5);
    bubbles.set(i, m.x, m.y + b.top + 0.02, m.z, size, s.emoji ? emojiCell(s.emoji) : 0);
  };

  const update = (dt: number, viewer: Vector3) => {
    const d = o.still ? 0 : Math.min(dt, 0.1);
    t += d;
    if (d > 0) play.step(d, viewer, world.about);
    play.beasts.forEach((m, i) => {
      if (o.still && selves[i].emojiT > 0) selves[i].emojiT -= dt;
      move(m, i, d, viewer);
    });
    const b = play.ball;
    rig.at(BALL).compose(at.set(b.x, b.y, b.z), Q.set(...b.q), ONE);
    bound(3, b.x, b.y, b.z, BALL_R * 1.1);
    world.shadow(FIRST_SHADOW + 3, b.x, b.z, 0.5, (b.y - BALL_R) * 1.5);
  };

  return {
    spots,
    update,
    react(kind: Reaction) {
      selves.forEach((s, i) => {
        s.emoji = kind;
        s.emojiT = 2.6 - i * 0.15;
        if (o.still) return;
        if (kind === "sleep") {
          s.nap = 2.8;
          play.rest(i, 2.8);
        } else play.hop(i, 1.9);
      });
    },
    poke(i: number) {
      const s = selves[i];
      if (!s) return;
      s.emoji = "heart";
      s.emojiT = 2.6;
      s.nap = 0;
      if (o.still) return;
      s.glad = 1.6;
      play.hop(i, 2.1);
    },
    dispose() {
      bubbles.dispose();
    },
    /** for the checks: the game underneath */
    play,
  };
}
