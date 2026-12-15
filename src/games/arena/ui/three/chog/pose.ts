/**
 * Chog Fight choreography: every pose is a pure function of the fight script and the show clock
 * (plus a free-running idle clock), so a slow device that skips frames still lands every hit on
 * time and the show ends exactly when the shell's timeline does. No events, no state.
 *
 * Blow anatomy (blowT 0..1 of one 700 ms exchange): wind-up (ease-in anticipation) to 0.30, the
 * strike snaps out to the hit at 0.45, a short hit-stop holds the contact frame (a local warp of
 * blowT, never a pause of the clock), then both recover to guard by 0.95.
 */
import type { Blow, FightScript } from "../../../engine";
import { FIGHT, fightFrame } from "../../timeline";
import { EXPR, type Expression } from "./textures";

export type Arm = { pitch: number; inward: number; spread: number; reach: number };

const KEYS = ["fwd", "lift", "turn", "lean", "tilt", "sq", "hp", "hy", "hr", "look", "lN", "lF", "lNs", "lFs", "legSpread", "fall", "fallYaw", "fallLift", "eyes", "hit"] as const;
const ARM_KEYS = ["pitch", "inward", "spread", "reach"] as const;

export class Pose {
  /** along the fight line, toward the opponent */
  fwd = 0;
  lift = 0;
  /** body yaw toward the camera (rad, unsigned) */
  turn = 0;
  /** torso pitch forward */
  lean = 0;
  tilt = 0;
  /** y scale about the feet (volume kept) */
  sq = 1;
  /** head pitch (+ nods down), extra yaw (+ toward camera), roll */
  hp = 0;
  hy = 0;
  hr = 0;
  /** 1: the head and fists aim at the opponent; 0: they follow the body toward the camera */
  look = 1;
  /** arms nearer / farther from the camera */
  aN: Arm = { pitch: 0, inward: 0, spread: 0, reach: 1 };
  aF: Arm = { pitch: 0, inward: 0, spread: 0, reach: 1 };
  /** leg pitch (- kicks forward) and stretch */
  lN = 0;
  lF = 0;
  lNs = 1;
  lFs = 1;
  legSpread = 0;
  /** KO fall (rad back), its heading (rad, toward the camera) and the lift that keeps the back on the canvas */
  fall = 0;
  fallYaw = 0;
  fallLift = 0;
  eyes = 1;
  /** hit flash 0..1 */
  hit = 0;
  face: Expression = EXPR.happy;

  copy(o: Pose) {
    for (const k of KEYS) this[k] = o[k];
    for (const k of ARM_KEYS) {
      this.aN[k] = o.aN[k];
      this.aF[k] = o.aF[k];
    }
    this.face = o.face;
    return this;
  }
  lerp(o: Pose, t: number) {
    for (const k of KEYS) this[k] += (o[k] - this[k]) * t;
    for (const k of ARM_KEYS) {
      this.aN[k] += (o.aN[k] - this.aN[k]) * t;
      this.aF[k] += (o.aF[k] - this.aF[k]) * t;
    }
    if (t > 0.5) this.face = o.face;
    return this;
  }
}

/* ── easing ───────────────────────────────────────────────────────────────────────────────── */
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/* ── idle stances ─────────────────────────────────────────────────────────────────────────── */

function blink(t: number, seed: number) {
  const period = 3.3 + seed * 0.9;
  const x = ((t + seed * 1.7) % period) / period;
  return 1 - Math.max(0, 1 - Math.abs(x - 0.5) / 0.022);
}

/** betting: loose on their toes, breathing, glancing between the camera and the other chog */
export function relax(o: Pose, t: number, side: number, picked: boolean) {
  const ph = t * Math.PI * 1.55 + side * 1.9;
  const bounce = Math.abs(Math.sin(ph));
  o.fwd = -0.2;
  o.lift = 0.02 * bounce;
  o.sq = 1 + 0.025 * (bounce - 0.6);
  o.turn = 0.78;
  o.lean = 0.04 * Math.sin(t * 1.6 + side);
  o.tilt = 0.035 * Math.sin(t * 0.9 + side * 2);
  const glance = smooth(-0.35, 0.35, Math.sin(t * 0.37 + side * 2.4));
  o.look = 0.1 + 0.45 * glance;
  o.hp = -0.05 + 0.04 * Math.sin(t * 1.1 + side);
  o.hy = 0.1 * Math.sin(t * 0.5 + side * 3);
  o.hr = 0.06 * Math.sin(t * 0.7 + side);
  const up = picked ? 1 : 0;
  o.aN.pitch = -0.45 - 1.25 * up + 0.07 * Math.sin(ph * 0.5);
  o.aN.inward = 0.15 + 0.35 * up;
  o.aN.spread = 0.28 - 0.18 * up;
  o.aN.reach = 1;
  o.aF.pitch = -0.4 - 1.45 * up + 0.07 * Math.sin(ph * 0.5 + 1);
  o.aF.inward = 0.15 + 0.45 * up;
  o.aF.spread = 0.3 - 0.2 * up;
  o.aF.reach = 1;
  o.lN = 0.05 * Math.sin(ph);
  o.lF = -0.05 * Math.sin(ph);
  o.lNs = o.lFs = 1;
  o.legSpread = 0.1;
  o.fall = o.fallLift = o.fallYaw = 0;
  o.eyes = blink(t, side);
  o.hit = 0;
  o.face = picked ? EXPR.grin : EXPR.happy;
}

/** fight guard: gloves up, chin down, bouncing */
export function guard(o: Pose, t: number, side: number) {
  const ph = t * Math.PI * 2.3 + side * 1.1;
  const bounce = Math.abs(Math.sin(ph));
  o.fwd = 0;
  o.lift = 0.035 * bounce;
  o.sq = 1 + 0.045 * (bounce - 0.55);
  o.turn = 0.74;
  o.lean = 0.12 + 0.02 * Math.sin(ph);
  o.tilt = 0.03 * Math.sin(t * 2.1 + side);
  o.look = 0.42;
  o.hp = 0.06;
  o.hy = 0;
  o.hr = 0.03 * Math.sin(t * 1.3 + side);
  o.aN.pitch = -1.95 + 0.06 * Math.sin(ph + 0.4);
  o.aN.inward = 0.42;
  o.aN.spread = 0.06;
  o.aN.reach = 0.92;
  o.aF.pitch = -2.15 + 0.06 * Math.sin(ph + 1.2);
  o.aF.inward = 0.62;
  o.aF.spread = 0.02;
  o.aF.reach = 0.85;
  o.lN = -0.12 + 0.05 * Math.sin(ph);
  o.lF = 0.12 - 0.05 * Math.sin(ph);
  o.lNs = o.lFs = 1;
  o.legSpread = 0.14;
  o.fall = o.fallLift = o.fallYaw = 0;
  o.eyes = blink(t, side + 2);
  o.hit = 0;
  o.face = EXPR.happy;
}

/* ── blows ────────────────────────────────────────────────────────────────────────────────── */

export const HIT_AT = 0.45;
const HOLD: Record<Blow["kind"], number> = { jab: 0.06, hook: 0.08, kick: 0.08, slam: 0.11 };

/** hit-stop: hold the contact frame for HOLD[kind] of the blow, then catch up by 1 */
export function warp(u: number, kind: Blow["kind"]) {
  const h = HOLD[kind];
  if (u < HIT_AT) return u;
  if (u < HIT_AT + h) return HIT_AT;
  return HIT_AT + ((u - HIT_AT - h) * (1 - HIT_AT)) / (1 - HIT_AT - h);
}

/** 0.4 (a soft jab) .. 1.3 (a heavy slam) */
export const powerOf = (b: Blow) => Math.min(1.3, b.power / 20);

function attack(o: Pose, b: Blow, w: number, p: number) {
  const ant = inOut(clamp01(w / 0.3));
  const s = Math.pow(clamp01((w - 0.3) / (HIT_AT - 0.3)), 1.6);
  const rec = inOut(clamp01((w - HIT_AT) / 0.5));
  const ext = s * (1 - rec);
  const wind = ant * (1 - s);
  switch (b.kind) {
    case "jab": {
      o.aN.pitch += wind * 0.25 + ext * (-2.0 - o.aN.pitch);
      o.aN.inward += ext * (0.02 - o.aN.inward);
      o.aN.reach += wind * -0.1 + ext * (1.5 - o.aN.reach);
      o.aF.pitch += ext * 0.15;
      o.fwd += wind * -0.06 + ext * 0.32;
      o.lean += wind * -0.06 + ext * 0.08;
      o.turn += ext * -0.22;
      o.look += ext * 0.3;
      o.hp += ext * 0.08;
      break;
    }
    case "hook": {
      // coil away, then sweep the far fist round in an arc
      const arc = clamp01((w - 0.3) / (HIT_AT - 0.3));
      o.aF.pitch += wind * 0.4 + ext * (-1.95 - o.aF.pitch);
      const g0 = o.aF.inward;
      const windIn = -1.05;
      o.aF.inward = w > 0.3 ? (windIn + arc * 1.25) * (1 - rec) + g0 * rec : g0 + (windIn - g0) * ant;
      o.aF.spread += ext * 0.25;
      o.aF.reach += ext * (1.45 - o.aF.reach);
      o.turn += wind * 0.3 - ext * 0.4;
      o.look += ext * 0.3;
      o.tilt += wind * 0.08 - ext * 0.12;
      o.fwd += wind * -0.04 + ext * 0.3;
      o.lean += ext * 0.04;
      break;
    }
    case "kick": {
      o.lN += wind * 0.35 + ext * (-1.5 - o.lN);
      o.lNs += ext * 1.0;
      o.lean += wind * 0.08 + ext * -0.42;
      o.lift += wind * 0.05 + ext * 0.06;
      o.fwd += wind * -0.08 + ext * 0.32;
      o.aN.spread += ext * 0.7;
      o.aF.spread += ext * 0.6;
      o.aN.pitch += ext * 1.0;
      o.aF.pitch += ext * 0.9;
      o.hp += ext * -0.15;
      break;
    }
    case "slam": {
      // both fists overhead, a hop, and down like a hammer
      o.aN.pitch += wind * (-3.05 - o.aN.pitch) + ext * (-1.1 - o.aN.pitch);
      o.aF.pitch += wind * (-3.0 - o.aF.pitch) + ext * (-1.15 - o.aF.pitch);
      o.aN.inward += (wind + ext) * (0.35 - o.aN.inward);
      o.aF.inward += (wind + ext) * (0.35 - o.aF.inward);
      o.aN.reach += ext * 0.38;
      o.aF.reach += ext * 0.38;
      o.lift += wind * 0.22 * p + ext * 0.1;
      o.sq += wind * 0.12 - ext * 0.06;
      o.lean += wind * -0.2 + ext * 0.08;
      o.fwd += wind * 0.05 + ext * 0.2;
      o.hp += wind * -0.25 + ext * 0.2;
      break;
    }
  }
}

/**
 * The defender's reaction from the contact frame on: head snap, fold or squash by blow kind,
 * knockback, eyes shut, the hurt face. `final`: the last blow, which never recovers (the KO
 * fall picks up from here).
 */
function react(o: Pose, b: Blow, w: number, p: number, final: boolean) {
  if (w < HIT_AT) return;
  const k = clamp01((w - HIT_AT) / (1 - HIT_AT));
  let r = Math.pow(1 - k, 2.2);
  if (final) r = Math.max(r, 0.8);
  const kbRise = 1 - Math.exp(-k * 22);
  const kb = final ? 0.13 * p * kbRise + 0.03 * outCubic(k) : 0.3 * p * kbRise * (1 - smooth(0.3, 0.95, k));
  o.fwd -= kb;
  const amp = (b.kind === "slam" ? 0.26 : 0.15) * p;
  o.sq -= amp * Math.exp(-k * 7) * Math.cos(k * 20);
  o.hit = Math.max(o.hit, Math.exp(-k * 9));
  if (b.kind === "kick") {
    o.fwd -= 0.1 * p * kbRise * r;
    o.lean += 0.24 * p * r;
    o.hp += 0.3 * r;
    o.aN.pitch += 1.1 * r;
    o.aF.pitch += 1.1 * r;
    o.aN.inward += 0.3 * r;
  } else if (b.kind === "slam") {
    o.hp += 0.35 * r;
    o.lean += 0.15 * r;
    o.aN.pitch += 1.0 * r;
    o.aF.pitch += 1.0 * r;
    o.aN.spread += 0.5 * r;
    o.aF.spread += 0.5 * r;
  } else {
    o.hp -= 0.55 * p * r;
    o.lean -= 0.26 * p * r;
    if (b.kind === "hook") {
      o.hr += 0.5 * p * r;
      o.hy += 0.35 * r;
      o.tilt += 0.18 * r;
    }
    o.aN.pitch += 0.95 * r;
    o.aF.pitch += 0.8 * r;
    o.aN.spread += 0.45 * r;
    o.aF.spread += 0.4 * r;
  }
  if (r > 0.28) {
    o.eyes = 0.1;
    o.face = EXPR.hurt;
  }
}

/* ── the whole show ───────────────────────────────────────────────────────────────────────── */

export type ShowSample = {
  phase: "intro" | "fight" | "ko";
  blow: number;
  /** the current blow's warped progress */
  w: number;
  hp: [number, number];
  koT: number;
};

const tmp = new Pose();

/**
 * Both fighters' poses at show time `ms` (idle clock `t` for the bouncing). Returns the timeline
 * sample so the world can drive the camera, flashes and HP from the same numbers.
 */
export function showPoses(out: [Pose, Pose], script: FightScript, winner: number, ms: number, t: number, pick: number, settle = false): ShowSample {
  const f = fightFrame(script, Math.max(0, ms));
  const sample: ShowSample = { phase: f.phase, blow: f.blow, w: 0, hp: f.hp, koT: f.koT };
  if (f.phase === "intro") {
    const a = inOut(clamp01(ms / 750));
    for (const s of [0, 1]) {
      relax(out[s], t, s, pick === s);
      guard(tmp, t, s);
      out[s].lerp(tmp, a);
      out[s].fwd = -0.2 * (1 - a);
      if (ms > 750 && ms < 1150) {
        // touch gloves at range: a quick nod
        const n = Math.sin(((ms - 750) / 400) * Math.PI);
        out[s].hp += 0.18 * n;
      }
    }
    return sample;
  }
  if (f.phase === "fight") {
    const b = script.blows[f.blow];
    const w = warp(f.blowT, b.kind);
    sample.w = w;
    const p = powerOf(b);
    const final = f.blow === script.blows.length - 1;
    guard(out[0], t, 0);
    guard(out[1], t, 1);
    attack(out[b.by], b, w, p);
    react(out[1 - b.by], b, w, p, final);
    return sample;
  }
  // KO: the loser drops from the last stagger; the winner turns to the crowd and celebrates
  const last = script.blows[script.blows.length - 1];
  const loser = 1 - winner;
  const L = out[loser];
  guard(L, t, loser);
  react(L, last, 1, powerOf(last), true);
  const fallT = clamp01(f.koT / 0.3);
  const land = f.koT > 0.3 ? Math.sin(clamp01((f.koT - 0.3) / 0.22) * Math.PI) * 0.16 * (1 - clamp01((f.koT - 0.3) / 0.22)) : 0;
  L.fall = 1.38 * fallT * fallT - land;
  // spin as it drops, so it lands across the canvas toward the camera instead of through the ropes
  L.fallYaw = 0.8 * outCubic(clamp01(f.koT / 0.34));
  L.turn += (0.15 - L.turn) * fallT;
  L.fallLift = 0.2 * Math.sin(Math.min(L.fall, 1.38));
  L.aN.pitch += (-0.6 - L.aN.pitch) * fallT;
  L.aF.pitch += (-0.4 - L.aF.pitch) * fallT;
  L.aN.spread += (1.25 - L.aN.spread) * fallT;
  L.aF.spread += (1.1 - L.aF.spread) * fallT;
  L.lN += (-0.55 - L.lN) * fallT;
  L.lF += (-0.3 - L.lF) * fallT;
  L.lift = 0;
  L.hy += 0.55 * fallT;
  L.hp += (-0.25 - L.hp) * fallT;
  L.hr += 0.25 * fallT;
  L.look *= 1 - fallT;
  L.hit = 0;
  if (f.koT > 0.14) {
    L.face = EXPR.ko;
    L.eyes = 1;
  }

  const W = out[winner];
  guard(W, t, winner);
  const c = smooth(0.06, 0.26, f.koT);
  W.turn += (1.45 - W.turn) * c;
  W.look *= 1 - c;
  W.lean += (-0.05 - W.lean) * c;
  W.hp += (-0.2 - W.hp) * c;
  // hops run on the unclamped clock, so the winner keeps bouncing after the show ends; with
  // reduced motion (`settle`) they wind down and the winner stands still once the show is over
  const koStart = FIGHT.introMs + script.blows.length * FIGHT.blowMs;
  const hops = Math.max(0, ((settle ? Math.min(ms, koStart + FIGHT.outroMs) : ms) - koStart - 380) / 430);
  const hop = Math.abs(Math.sin(hops * Math.PI)) * c * (settle ? 1 - smooth(0.7, 1, f.koT) : 1);
  W.lift = 0.15 * hop;
  W.sq = 1 + 0.07 * hop - 0.09 * Math.pow(1 - hop, 8) * c;
  W.aN.pitch += (-3.05 - W.aN.pitch) * c;
  W.aN.inward += (0.1 - W.aN.inward) * c;
  W.aN.spread += (0.18 - W.aN.spread) * c;
  W.aN.reach += (1.12 - W.aN.reach) * c;
  W.aF.pitch += (-2.55 - W.aF.pitch) * c;
  W.aF.inward += (-0.15 - W.aF.inward) * c;
  W.aF.spread += (0.75 + 0.3 * Math.sin(t * 9) - W.aF.spread) * c;
  W.legSpread += 0.08 * c;
  if (c > 0.3) W.face = EXPR.grin;
  return sample;
}

/** ms at which blow i lands (its contact frame starts) */
export const impactMs = (i: number) => FIGHT.introMs + (i + HIT_AT) * FIGHT.blowMs;
