/**
 * The spectators: one InstancedMesh of people (one draw call, no shadows), shared by the three
 * venues. Each figure (figure.ts) stands about 1 unit at scale 1 and wears a printed tee from its
 * venue's set (tees.ts: a whole-torso print from one small shared atlas, with the design's own
 * sleeve and trim colours). The Chog arena and the Moncock pit seat people with a chog's spikes, a
 * rooster's comb or a molandak's ears; the Derby (`fans`) seats Molandaks only, with their runner's
 * colour on their caps, wigs, scarves, flags and foam fingers.
 *
 * Every pose is computed in the vertex shader from a handful of uniforms (the crowd's mood, see
 * mood.ts) and per-seat thresholds baked on the CPU from a seeded PRNG, so the reactions are a
 * pure function of the show clock and the plan: every viewer sees the same people stand, throw
 * their arms up, clap, wave and hold up their phones at the same moments. Nothing uses
 * Math.random.
 *
 * The Derby's fans do more (`cheer`): a wave that rolls round the course with the pack, the leader's
 * backers lifting when the lead changes, and on the result the winner's backers going wild while
 * many of the others slump. Two things are this viewer's alone and never touch the mood: the fans
 * near a tap jump, wave and turn to you (taps.ts), and your runner's backers stir when you pick it
 * or it leads.
 *
 * Lighting is faked and cheap (no scene lights, untouched by the env-map binding): a warm spill
 * from the ring/pit/track that falls off row by row, a little ambient, and a coloured rim from
 * the neon behind, the way a crowd reads outside the ring lights on fight night.
 */
import {
  Box3,
  CanvasTexture,
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Frustum,
} from "three";
import type { RaceScript } from "../../../engine";
import type { FightPlan } from "../../timeline";
import { FLAG, HAND_Y, PROP, SHOULDER_X, SHOULDER_Y, SIGN, WEAR, fanGeometry, figureGeometry, type FanLod } from "./figure";
import { repaintOnFaces } from "./faces";
import { installCrowdLab } from "./lab";
import { bettingMood, fightMood, newMood, raceMood, type CrowdMood } from "./mood";
import { TAPS, type Taps } from "./taps";
import { DERBY_PROPS, DERBY_TEES, HOUSE_TEES, TEE_BOX, TEE_SHARE, paintTeeAtlas, teeSeats, type TeeSet } from "./tees";

/** a place for one spectator: feet position, facing (yaw, rad, 0 = +z) and size */
export type Seat = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  /** stands (no seat behind them) */
  standing?: boolean;
  /** Derby: where the seat is round the course (laps, 0..1 from the post) and in its section (0..1: which runner it backs) */
  track?: number;
  section?: number;
};

export type CrowdOpts = {
  seats: Seat[];
  seed: number;
  /** share of heads per species: chog, rooster, molandak */
  mix: [number, number, number];
  /** a standing room (no seats): "stand" means pushing up and jumping */
  standing?: boolean;
  /** where the light spills from (mesh space), its colour, strength and how far it reaches (m) */
  spill: { pos: [number, number, number]; color: string; intensity: number; reach: number; /** 0..1 how far it wraps round to the backs (default 0) */ wrap?: number };
  /** the dark room's ambient and the coloured rim from the neon behind: [colour, strength] */
  ambient: [string, number];
  rim: [string, number];
  /** flag colours (two sides), and the share of seats with a flag / a phone */
  teams?: [string, string];
  flags?: number;
  phones?: number;
  /** what the crowd wears (tees.ts); default the house set. Ignored with `fans` */
  wardrobe?: TeeSet;
  /** the share of the crowd in a printed tee (tees.ts); default TEE_SHARE */
  tees?: number;
  /**
   * The Derby's crowd: Molandaks only (`mix`, `flags`, `phones` and `teams` are ignored), in the
   * Derby tees, at this level of detail (figure.ts). Driven by `cheer` and `listen` as well.
   */
  fans?: FanLod;
};

/** the Derby fans' own reactions this frame, on top of the mood (all pure in the show clock, bar `pick`) */
export type FanCheer = {
  /** runners in the race: a seat's section picks one of them */
  field: number;
  /** where the wave is (the front of the pack, laps 0..1 from the post) and how high it runs, 0..1 */
  pack: number;
  wave: number;
  /** the leader's lane and how far its backers are lifted, 0..1 */
  lead: number;
  lift: number;
  /** the result once it is out: the winner's lane (−1 before) and how far the reaction has come, 0..1 */
  winner: number;
  result: number;
  /** this viewer's runner (−1: none) and how much its backers stir, 0..1 */
  pick: number;
  stir: number;
};

/** how much shorter than people the Derby's Molandaks stand (their legs lose it) */
const DROP = 0.17;
/** the biggest field the fans can back (layout.ts MAX_FIELD) */
const LANES = 10;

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

/* ── the shader ─────────────────────────────────────────────────────────────────────────── */

const vertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec3 aPart;
attribute vec4 aSeat;   // species (Derby: headwear), flags (1 flag, 2 phone), team, standing room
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
uniform vec3 uSleeve[TEE_N];
uniform vec3 uTrim[TEE_N];
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
varying float vEmit;
varying vec4 vArt;      // print u, v, atlas cell, and what this is: 1 the shirt, 2 a sleeve, 3 a prop
varying vec3 vAux;      // the shirt's front (+) or back (−), height on the figure, shade
varying vec3 vTrim;
varying vec3 vSkin;
#ifdef FANS
varying vec3 vLit;      // toward the light on this fan: the floodlit track in front of it
attribute vec4 aFan;    // seat round the course (laps), its section (0..1), prop, the prop's atlas cell
uniform vec4 uPack;     // the wave: where (laps), how high; the field; −
uniform vec4 uBack;     // the leader's lane, its backers' lift; the winner's lane (−1), the reaction
uniform vec2 uMine;     // your runner's lane, how much its backers stir
uniform vec3 uLane[${LANES}];
uniform vec3 uFur[5];
uniform vec4 uTap[${TAPS}];   // where someone tapped the crowd (mesh space), seconds ago (< 0: never)
uniform float uTapR[${TAPS}];
uniform vec3 uDuck;     // fans standing between these two x keep their heads down, this far below the ground
#endif

mat3 rx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
float th(float x, float v) { return smoothstep(x * 0.88, x * 0.88 + 0.12, v); }

void main() {
  float part = aPart.x;
  float tint = aPart.z;
  float kind = aSeat.x;
  vec3 at = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  // the shirt: a planar print from the REST pose (before any posing below), so it rides the torso
  // through every lean, bounce and sit
  bool tee = aTee.x >= 0.0 && tint == 0.0;
  vArt = vec4((position.x - TEE_X0) / TEE_W, (position.y - TEE_Y0) / TEE_H, aTee.x, tee ? (part == 0.0 ? 1.0 : (part == 2.0 || part == 3.0) ? 2.0 : 0.0) : 0.0);
  vAux = vec3(position.z, position.y, aTee.y);
  int cell = int(max(aTee.x, 0.0) + 0.5);
  vTrim = uTrim[cell] * aTee.y;
  float flags = aSeat.y;
  bool hasFlag = mod(flags, 2.0) > 0.5;
  bool hasPhone = mod(floor(flags / 2.0), 2.0) > 0.5;
  bool standingRoom = aSeat.w > 0.5;
  vec4 S = mix(uA, uB, aRand.w);
  float phase = aRand.x * 40.0;
  float tempo = 0.85 + 0.3 * aRand.w;

  float standW = th(aRand.x, S.x);
  float armsW = th(aRand.y, S.y);
  float slump = 0.0;
  float hop = 0.0;
  float heed = 0.0;
#ifdef FANS
  float prop = aFan.z;
  bool hasFinger = prop == 3.0;
  bool hasSign = prop == 4.0;
  float lane = min(floor(aFan.y * uPack.z), uPack.z - 1.0);
  // the wave: up as the pack comes, down behind it, one seat after the next round the course
  float ds = fract(aFan.x - uPack.x + 0.5) - 0.5;
  float roll = uPack.y * (ds > 0.0 ? 1.0 - smoothstep(0.004, 0.034, ds) : 1.0 - smoothstep(0.012, 0.075, -ds));
  float lift = lane == uBack.x ? uBack.y : 0.0;
  float stir = lane == uMine.x ? uMine.y : 0.0;
  // the result: the winner's backers go wild; many of the others slump, unless the winner is right there
  float won = lane == uBack.z ? uBack.w : 0.0;
  slump = uBack.z >= 0.0 && lane != uBack.z ? uBack.w * step(aRand.z, 0.62) * smoothstep(0.03, 0.07, abs(ds)) : 0.0;
  // a tap: the fans round it jump, wave and look at you, the nearest first
  for (int i = 0; i < ${TAPS}; i++) {
    float age = uTap[i].w;
    float d = distance(at, uTap[i].xyz);
    if (age < 0.0 || d > uTapR[i]) continue;
    float a = age - d * 0.055 * uMotion - 0.1 * aRand.w;
    float w = (1.0 - smoothstep(0.6, 1.0, d / uTapR[i])) * smoothstep(0.0, mix(0.45, 0.14, uMotion), a) * (1.0 - smoothstep(1.35, 2.1, a));
    heed = max(heed, w);
    hop = max(hop, w * 0.24 * abs(sin(a * 7.2)) * exp(-max(a, 0.0) * 0.75));
  }
  float hype = max(max(roll, lift), max(max(won, stir), heed));
  standW = max(standW, th(aRand.x * 0.6, hype));
  armsW = max(armsW, th(0.06 + aRand.y * 0.8, hype));
  standW *= 1.0 - 0.9 * slump;
  armsW *= 1.0 - slump;
  hop = max(hop, (0.12 * won + 0.035 * roll * step(aRand.w, 0.6)) * abs(sin(uT * (6.2 + 1.6 * aRand.w) + phase)) * standW);
  hop *= uMotion;
#else
  float hype = 0.0;
#endif
  float clapW = th(aRand.z, S.z) * (1.0 - armsW);
  float handsW = max(th(fract(aRand.z * 7.31), S.w), slump * step(0.5, aRand.w)) * (1.0 - armsW);
  float waveW = th(fract(aRand.y * 5.13), max(uC.x, hype * 0.7)) * (1.0 - slump);
  float phoneW = hasPhone ? th(fract(aRand.x * 3.71) * 0.85, uC.z) : 0.0;
  float flagW = hasFlag ? max(waveW, armsW) : 0.0;
  float seatedW = standingRoom ? 0.0 : 1.0 - standW;

  // arms: (pitch forward, roll outward) per arm, blended from rest to the reactions
  vec2 L = vec2(mix(0.12, 0.5, seatedW), 0.1);
  vec2 R = L;
#ifdef FANS
  // props at rest: a flag held out in front, a foam finger already half up, a sign at the chest
  if (hasFlag) R = vec2(1.35, 0.3);
  if (hasFinger) R = mix(vec2(0.9, 0.45), vec2(2.75, 0.32), step(0.45, aRand.y) * (1.0 - slump));
#endif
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
#ifdef FANS
  float signUp = max(armsW, waveW);
  if (hasSign) {
    L = mix(vec2(1.2, -0.05), vec2(2.95, -0.02), signUp);
    R = L;
  }
#endif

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
#ifdef FANS
    float amt = 1.0;
    float sway = (0.06 + 0.3 * flagW) * sin(uT * mix(1.6, 6.5, flagW) * tempo + phase) * uMotion;
#else
    float amt = flagW;
    float sway = 0.35 * sin(uT * 6.5 * tempo + phase) * uMotion;
#endif
    if (tint == 4.0) l.z += 0.022 * sin(l.x * 30.0 - uT * 11.0) * (l.x / 0.22) * uMotion;
    p = hand + rz(-sway) * (l * amt);
    n = rz(-sway) * n;
  } else if (part == 5.0) {
    p = hand + (p - handRest) * phoneW;
  }
#ifdef FANS
  else if (part == 7.0) {
    // the sign: at the chest, then up over the head in both hands
    float rock = 0.09 * sin(uT * 4.2 * tempo + phase) * signUp * uMotion;
    p = rz(rock) * p + mix(vec3(0.0, 0.63, 0.3), vec3(0.0, 1.36, 0.07), signUp);
  }
  // only what this fan wears and holds
  if (aPart.y >= 10.0 ? abs(aPart.y - 10.0 - prop) > 0.5 : (aPart.y >= 0.0 && abs(aPart.y - kind) > 0.5)) p = vec3(0.0, 0.875, 0.0);
#else
  // species details only on their own heads
  if (aPart.y >= 0.0 && abs(aPart.y - kind) > 0.5) p = vec3(0.0, 0.875, 0.0);
#endif

  // everyone watches the action: the head turns most, the shoulders follow a little (tap one: it looks at you)
  vec3 eyes = mix(uFocus, cameraPosition, heed);
  vec3 look = transpose(mat3(instanceMatrix)) * (eyes - at);
  float yaw = clamp(atan(look.x, look.z), -1.0, 1.0);
  yaw += 0.18 * sin(uT * 0.31 + phase) * (1.0 - min(1.0, uD.x));
  if (part == 1.0) {
    vec3 nk = vec3(0.0, 0.8, 0.0);
    mat3 hr = ry(yaw * 0.75) * rx(-0.12 * handsW + 0.08 * armsW + 0.34 * slump - 0.1 * heed);
    p = hr * (p - nk) + nk;
    n = hr * n;
  }
  if (part != 6.0) {
    // the upper body: leaning in, sitting back, swaying, turned toward the action
    float lean = uD.y * (0.18 + 0.12 * aRand.w) + 0.1 * handsW - 0.06 * seatedW + 0.2 * slump;
    float sway = 0.035 * sin(uT * 0.7 * tempo + phase) * uMotion;
    mat3 b = ry(yaw * 0.3) * rx(lean) * rz(sway);
    vec3 hip = vec3(0.0, 0.47, 0.0);
    p = b * (p - hip) + hip;
    n = b * n;
  }
  // sitting: sunk into the seat (the row in front hides the legs); excited people bounce
  float e = uD.x;
  float bounce = abs(sin(uT * (7.0 + 4.0 * aRand.w) + phase)) * (0.008 + 0.04 * max(0.0, e - 0.45)) * (standingRoom ? 0.6 + standW : 0.3 + standW) * uMotion * (1.0 - slump);
#ifdef FANS
  // short in the leg, like the hedgehogs they are
  if (part == 6.0) p.y *= ${(1 - DROP / 0.47).toFixed(3)};
  else p.y -= ${DROP.toFixed(3)};
  float sink = 0.15;
  if (at.x > uDuck.x && at.x < uDuck.y) p.y -= (at.y + uDuck.z) / length(instanceMatrix[1].xyz);
  vLit = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(0.12, 0.75, 1.0));
#else
  float sink = 0.27;
#endif
  p.y += -sink * seatedW + bounce + hop + (standingRoom ? 0.05 * standW * uMotion * abs(sin(uT * 8.0 + phase)) : 0.0);

  // colour
  float v = 0.75 + 0.5 * aRand.w;
  vec3 c = aCloth;
  vEmit = 0.0;
#ifdef FANS
  vec3 fur = uFur[int(floor(fract(aRand.x * 7.77 + aRand.z) * 5.0))] * (0.82 + 0.3 * aRand.w);
  vSkin = fur;
  vec3 team = uLane[int(lane)];
  if (tint == 0.0 && vArt.w == 2.0) c = uSleeve[cell] * aTee.y;
  else if (tint == 1.0 || tint == 6.0) c = fur;
  else if (tint == 3.0) c = vec3(0.045, 0.024, 0.07) * (0.7 + 0.8 * aRand.x);
  else if (tint == 5.0) c = vec3(0.004);
  else if (tint == 8.0) c = vec3(0.92, 0.9, 0.86);
  else if (tint == 9.0) c = fur * 0.34;
  else if (tint == 10.0) c = min(fur * 1.75 + 0.03, vec3(1.0));
  else if (tint == 11.0) c = vec3(0.56, 0.2, 0.08);
  else if (tint == 12.0) c = team * (0.78 + 0.3 * aRand.z);
  else if (tint == 13.0) c = fur * 0.62;
  else if (tint == 14.0) c = fur * 0.45;
  if (tint == 4.0 || tint == 15.0) {
    // a print: the flag's or the sign's cell (a flag's clear ground shows its runner's colour)
    vArt = tint == 4.0
      ? vec4((position.x - SHOULDER_X) / FLAG_W, (position.y - FLAG_Y) / FLAG_H, aFan.w, 3.0)
      : vec4(position.x / SIGN_W + 0.5, position.y / SIGN_H + 0.5, aFan.w, 3.0);
    c = team;
  }
  // an excited fan's flag, wig and finger catch the light a little
  if (tint == 4.0 || tint == 12.0) c *= 1.0 + 0.35 * max(won, heed);
#else
  vSkin = uHead[int(kind)] * v;
  if (tint == 0.0 && vArt.w == 2.0) c = uSleeve[cell] * aTee.y;
  else if (tint == 1.0 || tint == 6.0) c = vSkin;
  else if (tint == 2.0) c = uAccent[int(kind)] * (0.8 + 0.3 * aRand.z);
  else if (tint == 3.0) c = vec3(0.03, 0.03, 0.04) * (0.7 + 0.8 * aRand.x);
  else if (tint == 4.0) c = uTeam[int(aSeat.z)];
  else if (tint == 5.0) c = vec3(0.02);
  else if (tint == 7.0) c = vec3(0.55, 0.34, 0.08);
#endif
  vCol = c;
  // a phone's torch; a camera flash somewhere in the stands
  float slot = floor(uT * 5.0);
  float h = fract(aRand.x * 91.73 + slot * 0.6180339 + aRand.z * 17.1);
  float pop = (uMotion > 0.5 && h > 1.0 - 0.05 * uC.w) ? 1.0 - fract(uT * 5.0) : 0.0;
  // a flash: the phone in a raised hand pops white, or a face catches it
  if (part == 5.0) vEmit = 3.2 * phoneW + 6.0 * pop * phoneW;
  else if (tint == 1.0 && !hasPhone) vEmit = 0.35 * pop;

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
uniform float uWrap;
uniform vec3 uAmb;
uniform vec3 uRim;
uniform sampler2D uTeeMap;
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
varying float vEmit;
varying vec4 vArt;
varying vec3 vAux;
varying vec3 vTrim;
varying vec3 vSkin;
#ifdef FANS
varying vec3 vLit;
#endif

const vec2 CELLS = vec2(TEE_COLS, TEE_ROWS);
vec4 print(vec2 uv, vec2 dx, vec2 dy) {
  // round the cell first: an interpolated 4.0 arrives as 3.99999 or 4.00001
  float k = floor(vArt.z + 0.5);
  float row = floor((k + 0.5) / TEE_COLS);
  vec2 tu = clamp(uv, 0.012, 0.988);
  return textureGrad(uTeeMap, (vec2(k - row * TEE_COLS, TEE_ROWS - 1.0 - row) + tu) / CELLS, dx, dy);
}

void main() {
  vec3 base = vCol;
  // the print's own gradients (a hair sharp): taken here, so neither the cell's edge nor the seam
  // from front to back can jump to the coarsest mip and speckle
  vec2 dx = dFdx(vArt.xy) * 0.8 / CELLS;
  vec2 dy = dFdy(vArt.xy) * 0.8 / CELLS;
  float what = floor(vArt.w + 0.5);
  if (what == 1.0) {
    // the shirt, front and back (the back reads the right way round), with the collar's trim
    vec2 uv = vec2(vAux.x < 0.0 ? 1.0 - vArt.x : vArt.x, vArt.y);
    base = mix(print(uv, dx, dy).rgb * vAux.z, vTrim, step(0.7815, vAux.y));
  } else if (what == 2.0) {
    // a short sleeve, its cuff, then the arm
    base = vAux.y > 0.632 ? vCol : vAux.y > 0.607 ? vTrim : vSkin;
  } else if (what == 3.0) {
    vec4 t = print(vec2(gl_FrontFacing ? vArt.x : 1.0 - vArt.x, vArt.y), dx, dy);
    base = vCol * (1.0 - t.a) + t.rgb;
  }
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 toL = uSpillPos - vW;
  float d = length(toL);
#ifdef FANS
  vec3 toward = vLit;
#else
  vec3 toward = toL / d;
#endif
  float spill = max((dot(N, toward) + uWrap) / (1.0 + uWrap), 0.0) / (1.0 + (d / uReach) * (d / uReach));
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

/** the Derby fans' fur: the art's dusty purple, and its family */
const FUR = ["#8a60a1", "#8357ba", "#9c70cd", "#70489c", "#ab86ca"];
/** a salt for what the Derby's fans wear and hold (its own stream, like the tees') */
const FAN_SALT = 0x51c0de;

const lin = (hex: string) => new Color(hex);

export class Crowd {
  mesh: InstancedMesh;
  private mat: ShaderMaterial;
  private geo: BufferGeometry;
  private u: Record<string, { value: unknown }>;
  private set: TeeSet;
  private box = new Box3();

  constructor(o: CrowdOpts) {
    installCrowdLab();
    this.set = o.fans ? DERBY_TEES : (o.wardrobe ?? HOUSE_TEES);
    this.geo = o.fans ? fanGeometry(o.fans) : figureGeometry();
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
    // the tees: drawn from their own stream (tees.ts), so every seat above is unchanged; a printed
    // tee's shirt is its cell's colour times the seat's shade (the shader paints the print over it)
    const cells = this.set.cells;
    const tees = teeSeats(o.seed, n, o.tees ?? TEE_SHARE, cells);
    const tee = new Float32Array(n * 2);
    const teeCol = cells.map((t) => new Color(t.tee));
    for (let i = 0; i < n; i++) {
      const k = tees.cell[i];
      tee.set([k, tees.shade[i]], i * 2);
      if (k < 0) continue;
      c.copy(teeCol[k]).multiplyScalar(tees.shade[i]);
      cloth.set([c.r, c.g, c.b], i * 3);
    }
    if (o.fans) {
      // what each fan wears and holds, and which runner's section it sits in (another stream)
      const own = prng((o.seed ^ FAN_SALT) >>> 0);
      const fan = new Float32Array(n * 4);
      const pick = (list: readonly number[]) => list[Math.floor(own() * list.length)];
      for (let i = 0; i < n; i++) {
        const w = own();
        const h = own();
        const wear = w < 0.27 ? WEAR.cap : w < 0.4 ? WEAR.wig : w < 0.56 ? WEAR.scarf : WEAR.none;
        const prop = h < 0.1 ? PROP.flag : h < 0.19 ? PROP.finger : h < 0.255 ? PROP.sign : h < 0.33 ? PROP.phone : PROP.none;
        const art = prop === PROP.flag ? pick(DERBY_PROPS.flags) : prop === PROP.sign ? pick(DERBY_PROPS.signs) : (own(), 0);
        seat[i * 4] = wear;
        seat[i * 4 + 1] = prop === PROP.flag ? 1 : prop === PROP.phone ? 2 : 0;
        // sections blur a little at their edges, as real ones do
        const sec = (o.seats[i].section ?? own()) + (own() < 0.12 ? own() - 0.5 : 0);
        fan.set([o.seats[i].track ?? 0, Math.min(0.9999, Math.max(0, sec)), prop, art], i * 4);
      }
      this.geo.setAttribute("aFan", new InstancedBufferAttribute(fan, 4));
    }
    this.geo.setAttribute("aSeat", new InstancedBufferAttribute(seat, 4));
    this.geo.setAttribute("aRand", new InstancedBufferAttribute(rand, 4));
    this.geo.setAttribute("aCloth", new InstancedBufferAttribute(cloth, 3));
    this.geo.setAttribute("aTee", new InstancedBufferAttribute(tee, 2));
    const teams = o.teams ?? ["#c8a24a", "#7a3fb0"];
    const f = (x: number) => x.toFixed(4);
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
          uSleeve: { value: cells.map((t) => lin(t.sleeve)) },
          uTrim: { value: cells.map((t) => lin(t.trim)) },
          uSpillPos: { value: new Vector3(...o.spill.pos) },
          uSpillCol: { value: lin(o.spill.color).multiplyScalar(o.spill.intensity) },
          uReach: { value: o.spill.reach },
          uWrap: { value: o.spill.wrap ?? 0 },
          uAmb: { value: lin(o.ambient[0]).multiplyScalar(o.ambient[1]) },
          uRim: { value: lin(o.rim[0]).multiplyScalar(o.rim[1]) },
        },
        o.fans
          ? {
              uPack: { value: new Vector4(0, 0, 6, 0) },
              uBack: { value: new Vector4(-1, 0, -1, 0) },
              uMine: { value: new Vector2(-1, 0) },
              uLane: { value: Array.from({ length: LANES }, () => new Color("#8a63d2")) },
              uFur: { value: FUR.map(lin) },
              uTap: { value: Array.from({ length: TAPS }, () => new Vector4(0, 0, 0, -1)) },
              uTapR: { value: new Array<number>(TAPS).fill(1) },
              uDuck: { value: new Vector3(0, 0, 0) },
            }
          : {},
      ]),
      defines: o.fans ? { FANS: 1 } : {},
      vertexShader: vertex
        .replaceAll("SHOULDER_X", SHOULDER_X.toFixed(3))
        .replaceAll("TEE_N", String(cells.length))
        .replaceAll("TEE_X0", f(TEE_BOX.x0))
        .replaceAll("TEE_W", f(TEE_BOX.w))
        .replaceAll("TEE_Y0", f(TEE_BOX.y0))
        .replaceAll("TEE_H", f(TEE_BOX.h))
        .replaceAll("FLAG_W", f(FLAG.w))
        .replaceAll("FLAG_H", f(FLAG.h))
        .replaceAll("FLAG_Y", f(HAND_Y + FLAG.y0))
        .replaceAll("SIGN_W", f(SIGN.w))
        .replaceAll("SIGN_H", f(SIGN.h)),
      fragmentShader: fragment.replaceAll("TEE_COLS", this.set.atlas.cols.toFixed(1)).replaceAll("TEE_ROWS", this.set.atlas.rows.toFixed(1)),
      fog: true,
      side: DoubleSide,
    });
    this.u = this.mat.uniforms as Record<string, { value: unknown }>;
    // set after the merge (UniformsUtils.merge clones textures): every crowd in a set shares its atlas
    this.u.uTeeMap = { value: acquireTeeAtlas(this.set) };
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
    for (const st of o.seats) this.box.expandByPoint(p.set(st.x, st.y, st.z));
    // room for raised arms, flags and jumps
    this.box.expandByVector(p.set(0.7, 0.2, 0.7));
    this.box.max.y += 1.7;
  }

  /**
   * Draw it only if some of it can be seen. A long, thin stand's bounding sphere reaches far behind
   * the camera that stands in front of it; its box doesn't.
   */
  cull(view: Frustum) {
    this.mesh.frustumCulled = false;
    this.mesh.visible = view.intersectsBox(this.box);
  }

  /** set the flag colours (the two corners' / the favourites' colours) */
  setTeams(a: string, b: string) {
    const t = this.u.uTeam.value as Color[];
    t[0].set(a);
    t[1].set(b);
  }

  /** Derby: the runners' colours, by lane (the caps, wigs, scarves, flags and foam fingers of their backers) */
  lanes(colors: readonly string[]) {
    const l = this.u.uLane?.value as Color[] | undefined;
    if (l) colors.forEach((c, i) => i < l.length && l[i].set(c));
  }

  /** Derby: the fans' own reactions this frame */
  cheer(c: FanCheer) {
    const u = this.u;
    if (!u.uPack) return;
    (u.uPack.value as Vector4).set(c.pack, c.wave, Math.max(1, Math.min(LANES, c.field)), 0);
    (u.uBack.value as Vector4).set(c.lead, c.lift, c.result > 0 ? c.winner : -1, c.result);
    (u.uMine.value as Vector2).set(c.pick, c.stir);
  }

  /** Derby: everyone between x0 and x1 (mesh space) ducks, their feet `by` metres below the ground (0: nobody does) */
  duck(x0: number, x1: number, by: number) {
    (this.u.uDuck?.value as Vector3 | undefined)?.set(x0, by > 0 ? x1 : x0, by);
  }

  /** Derby: the taps on the crowd at `t` (seconds on the frame clock, not the show's: it runs through a freeze) */
  listen(taps: Taps, t: number) {
    const at = this.u.uTap?.value as Vector4[] | undefined;
    const r = this.u.uTapR?.value as number[] | undefined;
    if (!at || !r) return;
    taps.slots.forEach((s, i) => {
      at[i].set(s.x, s.y, s.z, taps.age(i, t));
      r[i] = s.r;
    });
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
    releaseTeeAtlas(this.set);
  }
}

/* ── the shared tee atlases (one upload per set, for every crowd that wears it; refcounted) ── */

const atlases = new Map<TeeSet["id"], { map: CanvasTexture; users: number }>();

function acquireTeeAtlas(set: TeeSet): CanvasTexture {
  let a = atlases.get(set.id);
  if (!a) {
    const t = new CanvasTexture(paintTeeAtlas(set));
    t.colorSpace = SRGBColorSpace;
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.anisotropy = 4;
    // the flags' ground is clear: premultiplied, so their edges filter without a dark fringe
    t.premultiplyAlpha = true;
    a = { map: t, users: 0 };
    atlases.set(set.id, a);
    repaintOnFaces(t, () => {
      t.image = paintTeeAtlas(set);
    });
  }
  a.users++;
  return a.map;
}

function releaseTeeAtlas(set: TeeSet) {
  const a = atlases.get(set.id);
  if (!a || --a.users > 0) return;
  a.map.dispose();
  atlases.delete(set.id);
}
