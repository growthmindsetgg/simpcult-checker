/**
 * The spectators: one InstancedMesh of people (one draw call, no shadows), shared by the three
 * venues. Each figure is a believable silhouette, standing about 1 unit at scale 1: legs, a torso
 * in a printed fan tee (v0.6, tees.ts: MONAD, CHOG, SIMP CULT, CRASHMARKET or NAD.FUN, from one
 * small shared print atlas sampled on the chest), two arms, a neck and a head with the venue's
 * species hints (a chog's spikes, a rooster's comb and beak, a molandak's ears), plus an optional
 * flag or phone in the right hand.
 *
 * Every pose is computed in the vertex shader from a handful of uniforms (the crowd's mood, see
 * mood.ts) and per-seat thresholds baked on the CPU from a seeded PRNG, so the reactions are a
 * pure function of the show clock and the plan: every viewer sees the same people stand, throw
 * their arms up, clap, wave and hold up their phones at the same moments. Nothing uses
 * Math.random.
 *
 * Lighting is faked and cheap (no scene lights, untouched by the env-map binding): a warm spill
 * from the ring/pit/track that falls off row by row, a little ambient, and a coloured rim from
 * the neon behind, the way a crowd reads outside the ring lights on fight night.
 */
import {
  BoxGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { RaceScript } from "../../../engine";
import type { FightPlan } from "../../timeline";
import { installCrowdLab } from "./lab";
import { bettingMood, fightMood, newMood, raceMood, type CrowdMood } from "./mood";
import { TEE_ATLAS, TEE_BOX, TEE_CELLS, TEE_SHARE, paintTeeAtlas, teeSeats } from "./tees";

/** a place for one spectator: feet position, facing (yaw, rad, 0 = +z) and size */
export type Seat = { x: number; y: number; z: number; yaw: number; scale: number; /** stands (no seat behind them) */ standing?: boolean };

export type CrowdOpts = {
  seats: Seat[];
  seed: number;
  /** share of heads per species: chog, rooster, molandak */
  mix: [number, number, number];
  /** a standing room (no seats): "stand" means pushing up and jumping */
  standing?: boolean;
  /** where the light spills from (mesh space), its colour, strength and how far it reaches (m) */
  spill: { pos: [number, number, number]; color: string; intensity: number; reach: number };
  /** the dark room's ambient and the coloured rim from the neon behind: [colour, strength] */
  ambient: [string, number];
  rim: [string, number];
  /** flag colours (two sides), and the share of seats with a flag / a phone */
  teams?: [string, string];
  flags?: number;
  phones?: number;
  /** the share of the crowd in a printed tee (tees.ts: MONAD, CHOG, SIMP CULT, CRASHMARKET, NAD.FUN); default TEE_SHARE */
  tees?: number;
};

/** mulberry32 */
export function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seats in tiers on an arc round a centre: each row `{ r, y }` (radius, floor height), facing the
 * centre, from angle `from` to `to` (rad, measured like atan2(x, z): 0 is +z, π is −z), people
 * about `spacing` apart with a little seeded jitter. `keep` 0..1 thins the rows from the back
 * (a smaller crowd on a weaker device leaves the back rows patchy, the ringside full).
 */
export function arcSeats(o: { cx?: number; cz?: number; rows: { r: number; y: number }[]; from: number; to: number; spacing: number; scale: number; seed: number; keep?: number; jitter?: number }): Seat[] {
  const rnd = prng(o.seed);
  const out: Seat[] = [];
  const keep = o.keep ?? 1;
  const n = o.rows.length;
  o.rows.forEach((row, k) => {
    const len = row.r * (o.to - o.from);
    const count = Math.max(1, Math.floor(len / o.spacing));
    // back rows thin first; the front row always full
    const p = n <= 1 ? 1 : Math.min(1, keep * (1.35 - (0.7 * k) / (n - 1)));
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5 + (rnd() - 0.5) * (o.jitter ?? 0.35)) / count;
      const a = o.from + (o.to - o.from) * u;
      const r = row.r + (rnd() - 0.5) * 0.12;
      const skip = rnd() > p;
      const s = o.scale * (0.9 + rnd() * 0.18);
      const turn = (rnd() - 0.5) * 0.35;
      if (skip) continue;
      const x = (o.cx ?? 0) + Math.sin(a) * r;
      const z = (o.cz ?? 0) + Math.cos(a) * r;
      out.push({ x, y: row.y, z, yaw: Math.atan2((o.cx ?? 0) - x, (o.cz ?? 0) - z) + turn, scale: s });
    }
  });
  return out;
}

/* ── the figure ─────────────────────────────────────────────────────────────────────────── */

/** per-vertex: part (0 body, 1 head, 2 left arm, 3 right arm, 4 flag, 5 phone, 6 legs), species gate (−1 all), colour slot */
const PART = { body: 0, head: 1, armL: 2, armR: 3, flag: 4, phone: 5, legs: 6 } as const;
const TINT = { cloth: 0, skin: 1, accent: 2, dark: 3, flag: 4, phone: 5, hand: 6, beak: 7 } as const;

const SHOULDER_Y = 0.745;
const SHOULDER_X = 0.14;
const HAND_Y = 0.41;

function tag(g: BufferGeometry, part: number, kind: number, tint: number): BufferGeometry {
  // every part is an indexed primitive: keep the index, so shared vertices run the shader once
  const ng = g;
  ng.deleteAttribute("uv");
  const n = ng.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = part;
    a[i * 3 + 1] = kind;
    a[i * 3 + 2] = tint;
  }
  ng.setAttribute("aPart", new BufferAttribute(a, 3));
  return ng;
}

function figureGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, part: number, tint: number, kind = -1) => parts.push(tag(g, part, kind, tint));
  // legs and shoes
  for (const sx of [-1, 1]) {
    add(new CylinderGeometry(0.044, 0.036, 0.47, 6, 1, true).translate(sx * 0.056, 0.235, 0), PART.legs, TINT.dark);
    add(new BoxGeometry(0.07, 0.04, 0.12).translate(sx * 0.058, 0.02, 0.025), PART.legs, TINT.dark);
  }
  // hips and torso: a jacket/hoodie shape, flatter front to back
  add(new CylinderGeometry(0.122, 0.1, 0.32, 10, 1).scale(1, 1, 0.66).translate(0, 0.6, 0), PART.body, TINT.cloth);
  add(new SphereGeometry(1, 8, 4).scale(0.135, 0.05, 0.09).translate(0, 0.748, 0), PART.body, TINT.cloth);
  add(new CylinderGeometry(0.032, 0.038, 0.08, 6, 1, true).translate(0, 0.79, 0), PART.head, TINT.skin);
  // the head
  add(new SphereGeometry(0.074, 10, 7).scale(0.95, 1.06, 1.0).translate(0, 0.875, 0), PART.head, TINT.skin);
  // arms (sleeves) and hands, hanging from the shoulders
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
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("crowd: figure merge failed");
  return g;
}

/* ── the shader ─────────────────────────────────────────────────────────────────────────── */

const vertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec3 aPart;
attribute vec4 aSeat;   // species, flags (1 flag, 2 phone), team, standing room
attribute vec4 aRand;   // per-seat thresholds and tempo, baked from a seeded PRNG
attribute vec3 aCloth;
attribute vec2 aTee;    // the tee's atlas cell (−1: own clothes) and the shirt's shade
uniform float uT;
uniform float uMotion;
uniform vec4 uA;        // stand, arms, clap, hands (now)
uniform vec4 uB;        // the same a beat earlier (the slow ones react late)
uniform vec4 uC;        // wave, beat, phones, flash
uniform vec2 uD;        // energy, lean
uniform vec3 uFocus;
uniform vec3 uHead[3];
uniform vec3 uAccent[3];
uniform vec3 uTeam[2];
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
varying float vEmit;
varying vec4 vTee;      // chest u, v (the print box), cell, on-the-chest-front mask
varying float vTeeShade;

mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
float th(float x, float v) { return smoothstep(x * 0.88, x * 0.88 + 0.12, v); }

void main() {
  float part = aPart.x;
  float kind = aSeat.x;
  // the tee print: a planar chest UV from the REST pose (before any posing below), so the print
  // rides the torso through every lean, bounce and sit; only the shirt's front (the torso and the
  // shoulder yoke, cloth-tinted, z > 0) carries it
  float onChest = (part == 0.0 && aPart.z == 0.0 && aTee.x >= 0.0 && position.z > 0.0) ? 1.0 : 0.0;
  vTee = vec4((position.x - TEE_X0) / TEE_W, (position.y - TEE_Y0) / TEE_H, aTee.x, onChest);
  vTeeShade = aTee.y;
  float flags = aSeat.y;
  bool hasFlag = mod(flags, 2.0) > 0.5;
  bool hasPhone = mod(floor(flags / 2.0), 2.0) > 0.5;
  bool standingRoom = aSeat.w > 0.5;
  vec4 S = mix(uA, uB, aRand.w);
  float phase = aRand.x * 40.0;
  float tempo = 0.85 + 0.3 * aRand.w;

  float standW = th(aRand.x, S.x);
  float armsW = th(aRand.y, S.y);
  float clapW = th(aRand.z, S.z) * (1.0 - armsW);
  float handsW = th(fract(aRand.z * 7.31), S.w) * (1.0 - armsW);
  float waveW = th(fract(aRand.y * 5.13), uC.x);
  float phoneW = hasPhone ? th(fract(aRand.x * 3.71) * 0.85, uC.z) : 0.0;
  float flagW = hasFlag ? max(waveW, armsW) : 0.0;
  float seatedW = standingRoom ? 0.0 : 1.0 - standW;

  // arms: (pitch forward, roll outward) per arm, blended from rest to the reactions
  vec2 L = vec2(mix(0.12, 0.5, seatedW), 0.1);
  vec2 R = L;
  float clapA = 0.13 * sin(uT * 13.0 * tempo + phase) * uMotion;
  L = mix(L, vec2(1.25, -0.38 + clapA), clapW);
  R = mix(R, vec2(1.25, -0.38 + clapA), clapW);
  L = mix(L, vec2(2.45, 0.8), handsW);
  R = mix(R, vec2(2.45, 0.8), handsW);
  bool straightUp = aRand.y > 0.55;
  float pump = uC.y * (0.45 + 0.2 * aRand.z) * uMotion;
  vec2 upP = straightUp ? vec2(2.85 - pump, 0.22) : vec2(0.35, 2.5 - 0.6 * pump);
  float shake = 0.12 * sin(uT * 9.0 * tempo + phase) * uMotion * uD.x;
  L = mix(L, upP + vec2(0.0, shake), armsW);
  R = mix(R, upP - vec2(0.0, shake), armsW);
  R = mix(R, vec2(1.55, -0.12), phoneW * (1.0 - armsW));
  float waveA = 0.42 * sin(uT * 6.5 * tempo + phase) * uMotion;
  R = mix(R, vec2(0.28, 2.2 + waveA), max(waveW * (1.0 - phoneW), flagW));

  vec3 p = position;
  vec3 n = normal;
  vec3 sh = vec3(SHOULDER_X, ${SHOULDER_Y}, 0.0);
  mat3 armL = rz(-L.y) * rx(-L.x);
  mat3 armR = rz(R.y) * rx(-R.x);
  vec3 handRest = vec3(SHOULDER_X, ${HAND_Y}, 0.0);
  vec3 hand = armR * (handRest - sh) + sh;
  if (part == 2.0) {
    vec3 s = vec3(-SHOULDER_X, sh.y, 0.0);
    p = armL * (p - s) + s;
    n = armL * n;
  } else if (part == 3.0) {
    p = armR * (p - sh) + sh;
    n = armR * n;
  } else if (part == 4.0) {
    // the flag rides the hand, upright, swung side to side; the cloth ripples
    vec3 l = p - handRest;
    float sway = 0.35 * sin(uT * 6.5 * tempo + phase) * uMotion;
    if (aPart.z == 4.0) l.z += 0.02 * sin(l.x * 30.0 - uT * 11.0) * (l.x / 0.22) * uMotion;
    p = hand + rz(-sway) * (l * flagW);
    n = rz(-sway) * n;
  } else if (part == 5.0) {
    p = hand + (p - handRest) * phoneW;
  }
  // species details only on their own heads
  if (aPart.y >= 0.0 && abs(aPart.y - kind) > 0.5) p = vec3(0.0, 0.875, 0.0);

  // everyone watches the action: the head turns most, the shoulders follow a little
  vec3 at = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 look = transpose(mat3(instanceMatrix)) * (uFocus - at);
  float yaw = clamp(atan(look.x, look.z), -1.0, 1.0);
  yaw += 0.18 * sin(uT * 0.31 + phase) * (1.0 - min(1.0, uD.x));
  if (part == 1.0) {
    vec3 nk = vec3(0.0, 0.8, 0.0);
    mat3 hr = ry(yaw * 0.75) * rx(-0.12 * handsW + 0.08 * armsW);
    p = hr * (p - nk) + nk;
    n = hr * n;
  }
  if (part != 6.0) {
    // the upper body: leaning in, sitting back, swaying, turned toward the action
    float lean = uD.y * (0.18 + 0.12 * aRand.w) + 0.1 * handsW - 0.06 * seatedW;
    float sway = 0.035 * sin(uT * 0.7 * tempo + phase) * uMotion;
    mat3 b = ry(yaw * 0.3) * rx(lean) * rz(sway);
    vec3 hip = vec3(0.0, 0.47, 0.0);
    p = b * (p - hip) + hip;
    n = b * n;
  }
  // sitting: sunk into the seat (the row in front hides the legs); excited people bounce
  float e = uD.x;
  float bounce = abs(sin(uT * (7.0 + 4.0 * aRand.w) + phase)) * (0.008 + 0.04 * max(0.0, e - 0.45)) * (standingRoom ? 0.6 + standW : 0.3 + standW) * uMotion;
  p.y += -0.27 * seatedW + bounce + (standingRoom ? 0.05 * standW * uMotion * abs(sin(uT * 8.0 + phase)) : 0.0);

  // colour
  float t = aPart.z;
  float v = 0.75 + 0.5 * aRand.w;
  vec3 c = aCloth;
  if (t == 1.0 || t == 6.0) c = uHead[int(kind)] * v;
  else if (t == 2.0) c = uAccent[int(kind)] * (0.8 + 0.3 * aRand.z);
  else if (t == 3.0) c = vec3(0.03, 0.03, 0.04) * (0.7 + 0.8 * aRand.x);
  else if (t == 4.0) c = uTeam[int(aSeat.z)];
  else if (t == 5.0) c = vec3(0.02);
  else if (t == 7.0) c = vec3(0.55, 0.34, 0.08);
  vCol = c;
  // a phone's torch; a camera flash somewhere in the stands
  vEmit = t == 5.0 ? 3.2 * phoneW : 0.0;
  float slot = floor(uT * 5.0);
  float h = fract(aRand.x * 91.73 + slot * 0.6180339 + aRand.z * 17.1);
  float pop = (uMotion > 0.5 && h > 1.0 - 0.05 * uC.w) ? 1.0 - fract(uT * 5.0) : 0.0;
  // a flash: the phone in a raised hand pops white, or a face catches it
  if (t == 5.0) vEmit += 6.0 * pop * phoneW;
  else if (t == 1.0 && !hasPhone) vEmit += 0.35 * pop;

  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uSpillPos;
uniform vec3 uSpillCol;
uniform float uReach;
uniform vec3 uAmb;
uniform vec3 uRim;
uniform sampler2D uTeeMap;
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
varying float vEmit;
varying vec4 vTee;
varying float vTeeShade;
void main() {
  // the tee's chest: its atlas cell (the cell's background is the shirt colour, so the box has no seam)
  vec2 tu = clamp(vTee.xy, 0.012, 0.988);
  // round the cell first: an interpolated 4.0 arrives as 3.99999 or 4.00001, and flipping between
  // cells (and rows) pixel to pixel would also blow up the derivatives to the coarsest mip (speckle)
  float tcell = floor(vTee.z + 0.5);
  float trow = floor((tcell + 0.5) / TEE_COLS);
  float tcol = tcell - trow * TEE_COLS;
  vec4 tx = texture2D(uTeeMap, vec2((tcol + tu.x) / TEE_COLS, (TEE_ROWS - 1.0 - trow + tu.y) / TEE_ROWS));
  float inBox = step(0.999, vTee.w) * step(0.0, vTee.x) * step(vTee.x, 1.0) * step(0.0, vTee.y) * step(vTee.y, 1.0);
  vec3 base = mix(vCol, tx.rgb * vTeeShade, inBox);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 toL = uSpillPos - vW;
  float d = length(toL);
  float spill = max(dot(N, toL / d), 0.0) / (1.0 + (d / uReach) * (d / uReach));
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float top = 0.5 + 0.5 * N.y;
  vec3 col = base * (uAmb * top + uSpillCol * spill) + uRim * rim * (0.35 + 0.65 * top);
  col += vEmit * vec3(0.9, 0.93, 1.0);
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
  #include <colorspace_fragment>
}
`;

/** heads per species: a chog's violet, a rooster's cream, a molandak's dusky brown-lilac */
const HEAD = ["#3d2c6b", "#9d927f", "#5e4858"];
const ACCENT = ["#251847", "#7a1a18", "#5e4858"];
/** everyday clothes under arena lights: mostly dark, some colour, a few white shirts */
const CLOTH = ["#16161c", "#1d2230", "#232a3d", "#2c1f22", "#1f2a22", "#3a3530", "#14243f", "#3b1d2a", "#4a4a52", "#5d1f24", "#26364f", "#6b6255", "#8a877f", "#2a2a2a", "#40311f"];

const lin = (hex: string) => new Color(hex);

export class Crowd {
  mesh: InstancedMesh;
  private mat: ShaderMaterial;
  private geo: BufferGeometry;
  private u: Record<string, { value: unknown }>;

  constructor(o: CrowdOpts) {
    installCrowdLab();
    this.geo = figureGeometry();
    const n = o.seats.length;
    const rnd = prng(o.seed);
    const seat = new Float32Array(n * 4);
    const rand = new Float32Array(n * 4);
    const cloth = new Float32Array(n * 3);
    const c = new Color();
    const total = o.mix[0] + o.mix[1] + o.mix[2];
    for (let i = 0; i < n; i++) {
      const k = rnd() * total;
      const kind = k < o.mix[0] ? 0 : k < o.mix[0] + o.mix[1] ? 1 : 2;
      const flag = rnd() < (o.flags ?? 0) ? 1 : 0;
      const phone = !flag && rnd() < (o.phones ?? 0.2) ? 2 : 0;
      seat.set([kind, flag + phone, rnd() < 0.5 ? 0 : 1, (o.seats[i].standing ?? o.standing) ? 1 : 0], i * 4);
      rand.set([rnd(), rnd(), rnd(), rnd()], i * 4);
      c.set(CLOTH[Math.floor(rnd() * CLOTH.length)]).multiplyScalar(0.75 + rnd() * 0.4);
      cloth.set([c.r, c.g, c.b], i * 3);
    }
    // the tees (v0.6): drawn from their own stream (tees.ts), so every seat above is unchanged;
    // a printed tee's shirt (sleeves included) is its cell's colour times the seat's shade
    const tees = teeSeats(o.seed, n, o.tees ?? TEE_SHARE);
    const tee = new Float32Array(n * 2);
    const teeCol = TEE_CELLS.map((t) => new Color(t.tee));
    for (let i = 0; i < n; i++) {
      const k = tees.cell[i];
      tee.set([k, tees.shade[i]], i * 2);
      if (k < 0) continue;
      c.copy(teeCol[k]).multiplyScalar(tees.shade[i]);
      cloth.set([c.r, c.g, c.b], i * 3);
    }
    this.geo.setAttribute("aSeat", new InstancedBufferAttribute(seat, 4));
    this.geo.setAttribute("aRand", new InstancedBufferAttribute(rand, 4));
    this.geo.setAttribute("aCloth", new InstancedBufferAttribute(cloth, 3));
    this.geo.setAttribute("aTee", new InstancedBufferAttribute(tee, 2));
    const teams = o.teams ?? ["#c8a24a", "#7a3fb0"];
    this.mat = new ShaderMaterial({
      uniforms: UniformsUtils.merge([
        UniformsLib.fog,
        {
          uT: { value: 0 },
          uMotion: { value: 1 },
          uA: { value: new Vector4() },
          uB: { value: new Vector4() },
          uC: { value: new Vector4() },
          uD: { value: new Vector2() },
          uFocus: { value: new Vector3() },
          uHead: { value: HEAD.map(lin) },
          uAccent: { value: ACCENT.map(lin) },
          uTeam: { value: teams.map(lin) },
          uSpillPos: { value: new Vector3(...o.spill.pos) },
          uSpillCol: { value: lin(o.spill.color).multiplyScalar(o.spill.intensity) },
          uReach: { value: o.spill.reach },
          uAmb: { value: lin(o.ambient[0]).multiplyScalar(o.ambient[1]) },
          uRim: { value: lin(o.rim[0]).multiplyScalar(o.rim[1]) },
        },
      ]),
      vertexShader: vertex
        .replaceAll("SHOULDER_X", SHOULDER_X.toFixed(3))
        .replaceAll("TEE_X0", TEE_BOX.x0.toFixed(4))
        .replaceAll("TEE_W", TEE_BOX.w.toFixed(4))
        .replaceAll("TEE_Y0", TEE_BOX.y0.toFixed(4))
        .replaceAll("TEE_H", TEE_BOX.h.toFixed(4)),
      fragmentShader: fragment.replaceAll("TEE_COLS", TEE_ATLAS.cols.toFixed(1)).replaceAll("TEE_ROWS", TEE_ATLAS.rows.toFixed(1)),
      fog: true,
      side: DoubleSide,
    });
    this.u = this.mat.uniforms as Record<string, { value: unknown }>;
    // set after the merge (UniformsUtils.merge clones textures): every crowd shares one atlas
    this.u.uTeeMap = { value: acquireTeeAtlas() };
    this.mesh = new InstancedMesh(this.geo, this.mat, n);
    this.mesh.name = "crowd";
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    const m = new Matrix4();
    const q = new Quaternion();
    const yAxis = new Vector3(0, 1, 0);
    const p = new Vector3();
    const s = new Vector3();
    o.seats.forEach((st, i) => {
      q.setFromAxisAngle(yAxis, st.yaw);
      this.mesh.setMatrixAt(i, m.compose(p.set(st.x, st.y, st.z), q, s.setScalar(st.scale)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  }

  /** set the flag colours (the two corners' / the favourites' colours) */
  setTeams(a: string, b: string) {
    const t = this.u.uTeam.value as Color[];
    t[0].set(a);
    t[1].set(b);
  }

  /**
   * One frame: the mood now and a beat earlier, the clock the crowd moves on (show seconds in a
   * round, so everyone's crowd moves alike), and the point everyone watches (mesh space).
   */
  update(now: CrowdMood, earlier: CrowdMood, t: number, focus: { x: number; y: number; z: number }, reduced: boolean) {
    const u = this.u;
    u.uT.value = t;
    // reduced motion: poses still change with the show, but nothing bobs, sways, claps or waves
    u.uMotion.value = reduced ? 0 : 1;
    (u.uA.value as Vector4).set(now.stand, now.arms, now.clap, now.hands);
    (u.uB.value as Vector4).set(earlier.stand, earlier.arms, earlier.clap, earlier.hands);
    (u.uC.value as Vector4).set(now.wave, now.beat, now.phones, reduced ? 0 : now.flash);
    (u.uD.value as Vector2).set(now.energy, now.lean);
    (u.uFocus.value as Vector3).set(focus.x, focus.y, focus.z);
  }

  private now = newMood();
  private earlier = newMood();
  /** the reaction lag: the slowest people react this much later (ms) */
  private static LAG = 320;

  /** a fight on (plan and show ms), or the room between rounds (plan null): the crowd moves on the show clock */
  fight(plan: FightPlan | null, ms: number, t: number, focus: { x: number; y: number; z: number }, reduced: boolean) {
    if (!plan || ms < 0) {
      bettingMood(this.now);
      bettingMood(this.earlier);
      this.update(this.now, this.earlier, t, focus, reduced);
      return this.now;
    }
    fightMood(plan, ms, this.now);
    fightMood(plan, ms - Crowd.LAG, this.earlier);
    this.update(this.now, this.earlier, ms / 1000, focus, reduced);
    return this.now;
  }

  /** a race on (script and the pictures' show ms), or the betting room (script null) */
  race(script: RaceScript | null, ms: number, t: number, focus: { x: number; y: number; z: number }, reduced: boolean) {
    if (!script || ms < 0) {
      bettingMood(this.now);
      bettingMood(this.earlier);
      this.update(this.now, this.earlier, t, focus, reduced);
      return this.now;
    }
    raceMood(script, ms, this.now);
    raceMood(script, ms - Crowd.LAG, this.earlier);
    this.update(this.now, this.earlier, ms / 1000, focus, reduced);
    return this.now;
  }

  dispose() {
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
    releaseTeeAtlas();
  }
}

/* ── the shared tee atlas (one upload for every crowd; refcounted) ─────────────────────── */

let teeAtlas: CanvasTexture | null = null;
let teeUsers = 0;

function acquireTeeAtlas(): CanvasTexture {
  if (!teeAtlas) {
    const t = new CanvasTexture(paintTeeAtlas());
    t.colorSpace = SRGBColorSpace;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.anisotropy = 4;
    teeAtlas = t;
  }
  teeUsers++;
  return teeAtlas;
}

function releaseTeeAtlas() {
  teeUsers = Math.max(0, teeUsers - 1);
  if (teeUsers === 0 && teeAtlas) {
    teeAtlas.dispose();
    teeAtlas = null;
  }
}
