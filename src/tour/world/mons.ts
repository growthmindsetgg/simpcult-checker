/**
 * Chog, Molandak and Moyaki on the rug with a ball: whoever is closest goes for it and kicks it to
 * one of the others, who come round to meet it. Every so often one wanders off across the casino
 * and comes back. Built here from a few turned shapes each (the arena's own fighters are far too
 * heavy to have three of them in a corner of a room).
 *
 * Each animal is one mesh: its legs are swung in the vertex shader, so three animals and a ball are
 * four draw calls.
 */
import {
  BufferAttribute,
  type BufferGeometry,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { AT } from "../plan";
import type { Emoji, Reaction } from "../hours";
import { type P, route, turn } from "../walk";
import { Builder, type V3, lin } from "./kit";
import { instances, join, makeBubbles, wornMaterial } from "./parts";
import { type Spot, monSpot, moveSpot } from "./spots";
import { emojiCell, type Textures } from "./textures";
import type { World } from "./world";

export const MONS = ["Chog", "Molandak", "Moyaki"] as const;
/** blob shadows are shared with the people: ours come after theirs */
const FIRST_SHADOW = 18;
const RUG = AT.rug;
const BALL_R = 0.17;
const TOP = [0.8, 0.62, 0.68];

type Mon = { x: number; z: number; yaw: number; v: number; phase: number; y: number; vy: number; cool: number; path: P[]; out: boolean; emoji: Emoji | null; emojiT: number };

export function makeMons(world: World, tex: Textures, o: { still: boolean; twin: boolean }) {
  const root = new Group();
  root.name = "mons";
  const skin = world.keep(wornMaterial(world.env, 0.48, legShader));
  const swing = MONS.map(() => new InstancedBufferAttribute(new Float32Array(4), 4));
  const meshes = [chog(), molandak(), moyaki()].map((g, i) => {
    g.setAttribute("aSwing", swing[i]);
    world.keep(g);
    return instances(g, skin, 1);
  });
  const ballGeo = ballGeometry();
  world.keep(ballGeo);
  const ball = instances(ballGeo, skin, 1);
  const bubbles = makeBubbles(tex.emoji, MONS.length);
  root.add(...meshes, ball, bubbles.mesh);
  world.root.add(root);
  if (o.twin) {
    const under = new Group();
    under.scale.y = -1;
    for (const m of [...meshes, ball]) {
      const t = new InstancedMesh(m.geometry, m.material, 1);
      t.instanceMatrix = m.instanceMatrix;
      t.frustumCulled = false;
      under.add(t);
    }
    world.root.add(under);
  }

  const mons: Mon[] = [
    [0.2, 1, 2.4],
    [-1.15, -0.5, 0.9],
    [1.1, -0.75, -0.9],
  ].map(([x, z, yaw], i) => ({ x: RUG.x + x, z: RUG.z + z, yaw, v: 0, phase: i * 2, y: 0, vy: 0, cool: i * 0.4, path: [], out: false, emoji: null, emojiT: 0 }));
  const b = { x: RUG.x + 0.15, z: RUG.z + 0.1, y: BALL_R, vx: 0, vz: 0, vy: 0, q: new Quaternion() };
  const spots: Spot[] = MONS.map((n, i) => monSpot(i, n));

  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let next = 16;

  const strolls: readonly P[] = [{ x: 0.3, z: -0.4 }, { x: 6.4, z: 5.4 }, { x: -7.2, z: 5.6 }, { x: -7.4, z: -0.4 }, { x: 0.4, z: 5 }];
  const roll = new Quaternion();
  const axis = new Vector3();

  const think = (dt: number, viewer: Vector3) => {
    // the ball
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    b.vy -= 9 * dt;
    b.y += b.vy * dt;
    if (b.y < BALL_R) {
      b.y = BALL_R;
      b.vy = b.vy < -0.7 ? -b.vy * 0.55 : 0;
    }
    const drag = Math.exp(-dt * (b.y > BALL_R + 0.01 ? 0.25 : 0.85));
    b.vx *= drag;
    b.vz *= drag;
    const bx = b.x - RUG.x;
    const bz = b.z - RUG.z;
    const bd = Math.hypot(bx, bz);
    if (bd > RUG.r - 0.12) {
      // the rug's thick edge sends it back
      const nx = bx / bd;
      const nz = bz / bd;
      const out = b.vx * nx + b.vz * nz;
      if (out > 0) {
        b.vx -= 1.7 * out * nx;
        b.vz -= 1.7 * out * nz;
      }
      b.x = RUG.x + nx * (RUG.r - 0.12);
      b.z = RUG.z + nz * (RUG.r - 0.12);
    }
    const speed = Math.hypot(b.vx, b.vz);
    if (speed > 0.01) b.q.premultiply(roll.setFromAxisAngle(axis.set(b.vz / speed, 0, -b.vx / speed), (speed * dt) / BALL_R));

    next -= dt;
    if (next < 0) {
      next = 22 + rand() * 12;
      const i = Math.floor(rand() * 3);
      const to = strolls[Math.floor(rand() * strolls.length)];
      if (!mons.some((m) => m.out) && Math.hypot(to.x - viewer.x, to.z - viewer.z) > 1.6) {
        const there = route(mons[i], to, 0.32);
        const home = route(to, { x: RUG.x, z: RUG.z + 1.2 }, 0.32);
        if (there && home) {
          mons[i].path = [...there, ...home];
          mons[i].out = true;
        }
      }
    }

    let near = -1;
    let nd = Infinity;
    mons.forEach((m, i) => {
      const d = Math.hypot(m.x - b.x, m.z - b.z);
      if (!m.out && m.cool <= 0 && d < nd) {
        nd = d;
        near = i;
      }
    });
    mons.forEach((m, i) => {
      m.cool -= dt;
      m.vy -= 9 * dt;
      m.y = Math.max(0, m.y + m.vy * dt);
      if (!m.y) m.vy = Math.max(0, m.vy);
      let tx = m.x;
      let tz = m.z;
      let want = 0;
      if (m.path.length) {
        const to = m.path[0];
        tx = to.x;
        tz = to.z;
        want = 0.95;
        // the visitor is in the way: wait, then go round behind them soon enough
        const vx = viewer.x - m.x;
        const vz = viewer.z - m.z;
        const l = Math.hypot(vx, vz);
        if (l < 0.95 && (vx * Math.sin(m.yaw) + vz * Math.cos(m.yaw)) / (l || 1) > 0.5) want = 0;
        if (Math.hypot(tx - m.x, tz - m.z) < 0.12) {
          m.path.shift();
          if (!m.path.length) m.out = false;
        }
      } else if (i === near) {
        tx = b.x;
        tz = b.z;
        want = 1.75;
        if (nd < 0.44 && b.y < 0.5) {
          // to a friend, a little ahead of them
          const mates = mons.filter((q) => q !== m && !q.out);
          const mate = mates[Math.floor(rand() * mates.length)];
          const ax = (mate ? mate.x : RUG.x) + (rand() - 0.5) * 0.8 - b.x;
          const az = (mate ? mate.z : RUG.z) + (rand() - 0.5) * 0.8 - b.z;
          const l = Math.hypot(ax, az) || 1;
          const p = 1.5 + rand() * 0.9;
          b.vx = (ax / l) * p;
          b.vz = (az / l) * p;
          b.vy = 1.1 + rand() * 1.3;
          m.cool = 1.1 + rand() * 0.7;
          m.vy = 1.5;
        }
      } else {
        // round the other side, ready for it
        const a = Math.atan2(b.x - RUG.x, b.z - RUG.z) + (i % 2 ? 2.2 : -2.2);
        tx = RUG.x + Math.sin(a) * 1.15;
        tz = RUG.z + Math.cos(a) * 1.15;
        want = Math.hypot(tx - m.x, tz - m.z) > 0.35 ? 0.75 : 0;
      }
      // room for each other
      for (const q of mons) {
        if (q === m) continue;
        const dx = m.x - q.x;
        const dz = m.z - q.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.86 && d > 1e-3) {
          m.x += (dx / d) * (0.86 - d) * Math.min(1, dt * 6);
          m.z += (dz / d) * (0.86 - d) * Math.min(1, dt * 6);
        }
      }
      const face = want ? Math.atan2(tx - m.x, tz - m.z) : Math.atan2(b.x - m.x, b.z - m.z);
      m.yaw += turn(m.yaw, face) * (1 - Math.exp(-dt * 6));
      m.v += (want - m.v) * (1 - Math.exp(-dt * 5));
      const left = Math.hypot(tx - m.x, tz - m.z);
      const go = Math.min(m.v * dt, left);
      if (left > 1e-3) {
        m.x += ((tx - m.x) / left) * go;
        m.z += ((tz - m.z) / left) * go;
      }
      m.phase += m.v * dt * 13;
    });
  };

  const E = new Euler();
  const Q = new Quaternion();
  const M = new Matrix4();
  const at = new Vector3();
  const sz = new Vector3();
  let t = 0;
  const update = (dt: number, viewer: Vector3) => {
    t += dt;
    if (!o.still && dt > 0) think(dt, viewer);
    mons.forEach((m, i) => {
      if (m.emojiT > 0) m.emojiT -= dt;
      const run = Math.min(1, m.v / 0.9);
      const bob = Math.abs(Math.sin(m.phase * 0.5)) * 0.035 * run + (o.still ? 0 : Math.sin(t * 2.2 + i) * 0.004);
      // squash on landing, stretch in the air
      const s = 1 + Math.min(0.09, m.y * 0.35) - (m.y ? 0 : bob * 0.4);
      Q.setFromEuler(E.set(-m.y * 0.7 + 0.05 * run, m.yaw, Math.sin(m.phase * 0.5) * 0.055 * run, "YXZ"));
      meshes[i].setMatrixAt(0, M.compose(at.set(m.x, m.y + bob, m.z), Q, sz.set(2 - s, s, 2 - s)));
      meshes[i].instanceMatrix.needsUpdate = true;
      const a = Math.sin(m.phase) * 0.62 * run;
      const air = m.y > 0.02 ? 0.5 : 0;
      swing[i].setXYZW(0, a - air, -a - air, -a + air, a + air);
      swing[i].needsUpdate = true;
      world.shadow(FIRST_SHADOW + i, m.x, m.z, 0.95, m.y);
      moveSpot(spots[i], m.x, m.z, 0.34, TOP[i], m.y);
      let size = 0;
      if (m.emojiT > 0 && m.emoji) size = 0.36 * Math.min(1, (2.6 - m.emojiT) * 6) * Math.min(1, m.emojiT * 5);
      bubbles.set(i, m.x, m.y + TOP[i] + 0.04, m.z, size, m.emoji ? emojiCell(m.emoji) : 0);
    });
    ball.setMatrixAt(0, M.compose(at.set(b.x, b.y, b.z), b.q, sz.set(1, 1, 1)));
    ball.instanceMatrix.needsUpdate = true;
    world.shadow(FIRST_SHADOW + 3, b.x, b.z, 0.5, (b.y - BALL_R) * 1.5);
  };

  return {
    spots,
    update,
    react(kind: Reaction) {
      mons.forEach((m, i) => {
        m.emoji = kind;
        m.emojiT = 2.6 - i * 0.15;
        if (!o.still && kind !== "sleep" && !m.y) m.vy = 1.9;
      });
    },
    poke(i: number) {
      const m = mons[i];
      if (!m) return;
      m.emoji = "heart";
      m.emojiT = 2.6;
      if (!o.still && !m.y) m.vy = 2.1;
    },
    dispose() {
      bubbles.dispose();
    },
  };
}

/** legs swing about their own hips; everything else stays */
function legShader(s: { vertexShader: string; fragmentShader: string }) {
  s.vertexShader = s.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec4 aSwing;\nattribute vec2 aPivot;")
    .replace(
      "#include <begin_vertex>",
      /* glsl */ `#include <begin_vertex>
      if (aPart > 0.5) {
        float a = aPart < 1.5 ? aSwing.x : aPart < 2.5 ? aSwing.y : aPart < 3.5 ? aSwing.z : aSwing.w;
        vec2 d = transformed.yz - aPivot;
        transformed.yz = aPivot + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
      }`,
    );
}

/* ── the animals: facing +z, standing on y 0 ──────────────────────────────────────────── */

/** no lamps: these are lit live */
const bench = () => new Builder({ lamps: [], up: "#ffffff", under: "#ffffff", ambient: 1 });
type Paint = string | V3;

function tag(b: Builder, part: number, py = 0, pz = 0): BufferGeometry {
  const g = b.geometry("gloss")!;
  const n = g.getAttribute("position").count;
  const pivot = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) pivot.set([py, pz], i * 2);
  g.setAttribute("aOwn", new BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute("aPart", new BufferAttribute(new Float32Array(n).fill(part), 1));
  g.setAttribute("aPivot", new BufferAttribute(pivot, 2));
  // join() wants one kind of index
  g.setIndex([...(g.index!.array as Uint16Array)]);
  return g;
}
/** four legs at ±x, front and back: front left, front right, back left, back right */
function legs(x: number, zf: number, zb: number, top: number, r: number, leg: Paint, paw: Paint): BufferGeometry[] {
  return [[x, zf], [-x, zf], [x, zb], [-x, zb]].map(([lx, lz], i) => {
    const b = bench();
    b.capsule(r, top - r, leg, { bucket: "gloss", at: [lx, top / 2 + 0.02, lz] }, 10);
    b.ball(r * 1.18, paw, { bucket: "gloss", at: [lx, r * 0.72, lz + r * 0.35], scale: [1, 0.72, 1.25] }, 10);
    return tag(b, i + 1, top, lz);
  });
}
/** half-lidded, unimpressed: a white ball, a dark pupil, a lid in the fur's colour */
function sleepyEye(b: Builder, x: number, y: number, z: number, r: number, lid: Paint, out: number) {
  b.within({ at: [x, y, z], rot: [0, out, 0] }, () => {
    b.ball(r, "#fff8f0", { bucket: "gloss", scale: [1, 1, 0.62] }, 16);
    b.ball(r * 0.42, "#180b26", { bucket: "gloss", at: [0, -r * 0.18, r * 0.42], scale: [1, 1, 0.6] }, 12);
    b.ball(r * 0.13, "#ffffff", { bucket: "gloss", at: [r * 0.14, -r * 0.04, r * 0.68] }, 6);
    b.within({ rot: [0.16, 0, 0] }, () => b.lathe([[r * 1.1, 0], [r * 1.02, r * 0.42], [r * 0.72, r * 0.84], [0, r * 1.1]], lid, { bucket: "gloss", scale: [1, 1, 0.7], at: [0, r * 0.05, 0] }, 16));
  });
}
function lips(b: Builder, y: number, z: number, w: number, color: Paint) {
  b.capsule(0.03, w, color, { bucket: "gloss", at: [0, y, z], rot: [0, 0, Math.PI / 2], scale: [1, 1, 0.8] }, 10);
  b.capsule(0.033, w * 0.82, color, { bucket: "gloss", at: [0, y - 0.045, z - 0.006], rot: [0, 0, Math.PI / 2], scale: [1, 1, 0.8] }, 10);
}

function chog(): BufferGeometry {
  const b = bench();
  const fur = "#3a2377";
  const furHi = "#5a3bb0";
  const leaf = (a: number, len: number, z: number, back: number, color: Paint, w = 1) =>
    b.within({ at: [0, 0.42, z], rot: [back, 0, 0] }, () =>
      b.within({ rot: [0, 0, -a] }, () => b.lathe([[0.02, 0.06], [0.082 * w, 0.17], [0.07 * w, 0.25], [0.034 * w, 0.25 + len * 0.5], [0, 0.24 + len]], color, { bucket: "gloss", scale: [1, 1, 0.42] }, 8)),
    );
  // the mane: a star of leaves round the face, and a shorter one behind it
  for (let i = 0; i < 11; i++) leaf((i / 11) * Math.PI * 2, 0.12 + (i % 2 ? 0 : 0.045), 0.02, -0.18, fur);
  for (let i = 0; i < 9; i++) leaf(((i + 0.5) / 9) * Math.PI * 2, 0.06, -0.07, -0.42, furHi, 1.1);
  b.ball(0.24, fur, { bucket: "gloss", at: [0, 0.41, -0.05], scale: [1, 1, 0.8] }, 18);
  b.ball(0.17, fur, { bucket: "gloss", at: [0, 0.27, -0.17], scale: [0.95, 0.85, 1.25] }, 16);
  // the face
  b.ball(0.205, "#fbe9cf", { bucket: "gloss", at: [0, 0.4, 0.075], scale: [1.04, 0.94, 0.62] }, 22);
  for (const k of [-1, 0, 1]) b.lathe([[0.03, 0], [0.024, 0.04], [0, 0.085]], "#fff6e2", { bucket: "gloss", at: [k * 0.035, 0.575, 0.12], rot: [0.25, 0, -k * 0.45], scale: [1, 1, 0.6] }, 8);
  for (const s of [-1, 1]) {
    b.ball(0.056, "#150a22", { bucket: "gloss", at: [s * 0.084, 0.425, 0.185], scale: [0.86, 1.18, 0.5], rot: [0, s * 0.35, 0] }, 14);
    b.ball(0.015, "#ffffff", { bucket: "gloss", at: [s * 0.084 + 0.016, 0.452, 0.213] }, 6);
    b.ball(0.036, "#ff8fc0", { bucket: "gloss", at: [s * 0.142, 0.345, 0.158], scale: [1.15, 0.72, 0.35], rot: [0, s * 0.62, 0] }, 10);
  }
  b.ball(0.02, "#ff7ab0", { bucket: "gloss", at: [0, 0.373, 0.205], scale: [1.2, 0.8, 0.6] }, 8);
  b.ring(0.03, 0.0065, "#4a1c3a", { bucket: "gloss", at: [0, 0.306, 0.196], rot: [-0.15, 0, 0.5] }, 10, 5, 2.14);
  return join([tag(b, 0), ...legs(0.1, 0.02, -0.26, 0.17, 0.052, fur, "#ff9cc8")]);
}

function molandak(): BufferGeometry {
  const b = bench();
  const fur = "#8f6fd0";
  const dark = "#3b2560";
  b.ball(0.27, fur, { bucket: "gloss", at: [0, 0.31, -0.03], scale: [1, 0.86, 1.18] }, 22);
  // quills over the back, in rings, longer toward the tail
  const n = 116;
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 1.02;
    const a = i * 2.39996;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const d: V3 = [Math.cos(a) * r, y, Math.sin(a) * r];
    if (d[2] > 0.5 - y * 0.42) continue; // not on the face
    const len = 0.085 + Math.max(0, -d[2]) * 0.05;
    b.within({ at: [d[0] * 0.262, 0.31 + d[1] * 0.225, -0.03 + d[2] * 0.31], rot: [0, Math.atan2(d[0], d[2]), 0] }, () =>
      b.within({ rot: [Math.acos(Math.max(-1, Math.min(1, d[1]))) + 0.22, 0, 0] }, () => b.cyl(0, 0.024, len, i % 3 ? dark : "#54378a", { bucket: "gloss", at: [0, len / 2 - 0.012, 0] }, 5, true)),
    );
  }
  for (const s of [-1, 1]) {
    sleepyEye(b, s * 0.092, 0.385, 0.262, 0.068, "#a98be6", s * 0.28);
    b.ball(0.05, fur, { bucket: "gloss", at: [s * 0.2, 0.5, 0.06], scale: [1, 1, 0.6] }, 10);
    b.ball(0.03, "#d8a4e8", { bucket: "gloss", at: [s * 0.202, 0.502, 0.082], scale: [1, 1, 0.5] }, 8);
  }
  b.ball(0.026, "#2a1538", { bucket: "gloss", at: [0, 0.325, 0.305], scale: [1.25, 0.8, 0.7] }, 10);
  lips(b, 0.262, 0.29, 0.13, "#c9713a");
  return join([tag(b, 0), ...legs(0.13, 0.13, -0.2, 0.17, 0.056, "#7d5cc0", dark)]);
}

function moyaki(): BufferGeometry {
  const b = bench();
  const fur = "#7a4fd6";
  const hi = "#9b74ee";
  b.ball(0.24, fur, { bucket: "gloss", at: [0, 0.34, 0], scale: [0.9, 0.94, 1.36] }, 24);
  b.ball(0.19, hi, { bucket: "gloss", at: [0, 0.27, 0.06], scale: [0.86, 0.8, 1.3] }, 18);
  // three slanting stripes a side, laid on the skin
  for (const s of [-1, 1])
    for (let i = 0; i < 3; i++)
      b.within({ at: [0, 0.34, -0.02 - i * 0.1], rot: [0.42, 0, 0] }, () => b.ring([0.222, 0.204, 0.172][i], 0.017, i % 2 ? "#ff8ee4" : "#e0329c", { bucket: "gloss", scale: [0.92, 0.97, 1], rot: [0, 0, s > 0 ? -0.75 : Math.PI - 0.75] }, 16, 6, 1.5));
  // cat ears
  for (const s of [-1, 1]) {
    b.within({ at: [s * 0.125, 0.53, 0.06], rot: [0.05, 0, -s * 0.3] }, () => {
      b.lathe([[0.075, 0], [0.056, 0.07], [0.02, 0.15], [0, 0.17]], fur, { bucket: "gloss", scale: [1, 1, 0.55] }, 12);
      b.lathe([[0.046, 0], [0.034, 0.055], [0, 0.12]], "#ff8ec6", { bucket: "gloss", at: [0, 0.012, 0.022], scale: [1, 1, 0.5] }, 10);
    });
    sleepyEye(b, s * 0.092, 0.41, 0.258, 0.066, "#9b74ee", s * 0.3);
    // side fins
    b.within({ at: [s * 0.21, 0.29, 0.03], rot: [0.5, 0, s * 2.1] }, () => b.lathe([[0.012, 0], [0.05, 0.06], [0.04, 0.12], [0, 0.17]], "#ff5fb8", { bucket: "gloss", scale: [1, 1, 0.24] }, 8));
  }
  lips(b, 0.292, 0.31, 0.12, "#c9713a");
  // the tail, two lobes, and the ridge on top
  for (const s of [-1, 1]) b.within({ at: [0, 0.34, -0.29], rot: [-Math.PI / 2 + s * 0.62, 0, 0] }, () => b.lathe([[0.03, 0], [0.085, 0.09], [0.075, 0.17], [0, 0.27]], s > 0 ? "#ff5fb8" : fur, { bucket: "gloss", scale: [0.3, 1, 1] }, 10));
  b.within({ at: [0, 0.54, -0.06], rot: [-0.7, 0, 0] }, () => b.lathe([[0.02, 0], [0.07, 0.05], [0.045, 0.12], [0, 0.17]], "#ff5fb8", { bucket: "gloss", scale: [0.26, 1, 1] }, 8));
  return join([tag(b, 0), ...legs(0.105, 0.14, -0.15, 0.17, 0.05, fur, "#5f38b8")]);
}

/** pink and cream, in eight panels */
function ballGeometry(): BufferGeometry {
  const g = new SphereGeometry(BALL_R, 24, 16);
  const pos = g.getAttribute("position");
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const pink = lin("#ff4fb0");
  const cream = lin("#fff1dc");
  for (let i = 0; i < n; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i)) / (Math.PI / 4) + 8.01;
    col.set(Math.abs(pos.getY(i)) > BALL_R * 0.9 || Math.floor(a) % 2 ? cream : pink, i * 3);
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setAttribute("aOwn", new BufferAttribute(new Float32Array(n).fill(1), 1));
  g.setAttribute("aPart", new BufferAttribute(new Float32Array(n), 1));
  g.setAttribute("aPivot", new BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute("aSwing", new InstancedBufferAttribute(new Float32Array(4), 4));
  g.deleteAttribute("uv");
  return g;
}
