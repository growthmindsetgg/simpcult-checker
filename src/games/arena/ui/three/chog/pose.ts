/**
 * Chog Fight choreography: every pose is a pure function of the fight script and the show clock
 * (plus a free-running idle clock), so a slow device that skips frames still lands every hit on
 * time and the show ends exactly when the shell's timeline does. No events, no state.
 *
 * Blow anatomy (u 0..1 of one strike beat, 440–1320 ms): wind-up (ease-in anticipation) to 0.30,
 * the strike snaps out to the contact at 0.45, a short hit-stop holds the contact frame (a local
 * warp of u, never a pause of the clock), then both recover to guard by 0.95. A block meets the
 * guard, a slip ducks or sways under, a whiff overreaches and stumbles; clinches, footwork,
 * taunts, knockdowns (fall, the count, back up), the corners between rounds and the KO outro
 * are all poses of the same clock.
 */
import { NO_QUIRK, type Quirk } from "../looks";
import type { BlowKind } from "../../../engine";
import { FIGHT, fightFrame, type FightFrame, type FightPlan, type TimedEvent } from "../../timeline";
import { stagingAt, type Staging } from "../fight/director";
import { staminaAt } from "../fight/stamina";
import { staminaV3 } from "./v3";
import { EXPR, type Expression } from "./textures";

export type Arm = { pitch: number; inward: number; spread: number; reach: number };

type Blow = { kind: BlowKind };

const KEYS = ["fwd", "back", "lift", "turn", "lean", "tilt", "sq", "hp", "hy", "hr", "look", "lN", "lF", "lNs", "lFs", "legSpread", "fall", "fallYaw", "fallLift", "eyes", "hit"] as const;
const ARM_KEYS = ["pitch", "inward", "spread", "reach"] as const;

export class Pose {
  /** along the fight line, toward the opponent */
  fwd = 0;
  /** toward the back of the ring (m): the corners between rounds */
  back = 0;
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
export const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/* ── idle stances ─────────────────────────────────────────────────────────────────────────── */

function blink(t: number, seed: number) {
  const period = 3.3 + seed * 0.9;
  const x = ((t + seed * 1.7) % period) / period;
  return 1 - Math.max(0, 1 - Math.abs(x - 0.5) / 0.022);
}

/** betting: loose on their toes, breathing, glancing between the camera and the other chog */
export function relax(o: Pose, t: number, side: number, picked: boolean, q: Quirk = NO_QUIRK) {
  const ph = t * Math.PI * 1.55 * q.tempo + side * 1.9;
  const bounce = Math.abs(Math.sin(ph));
  o.fwd = -0.2;
  o.back = 0;
  o.lift = 0.02 * bounce * q.bob;
  o.sq = 1 + 0.025 * (bounce - 0.6) * q.bob;
  o.turn = 0.78;
  o.lean = 0.04 * Math.sin(t * 1.6 + side) + q.lean;
  o.tilt = 0.035 * Math.sin(t * 0.9 + side * 2);
  const glance = smooth(-0.35, 0.35, Math.sin(t * 0.37 + side * 2.4));
  o.look = 0.1 + 0.45 * glance;
  o.hp = -0.05 + 0.04 * Math.sin(t * 1.1 + side);
  o.hy = 0.1 * Math.sin(t * 0.5 + side * 3);
  o.hr = 0.06 * Math.sin(t * 0.7 + side) + q.tilt;
  const up = picked ? 1 : 0;
  o.aN.pitch = -0.45 - 1.25 * up + 0.07 * Math.sin(ph * 0.5) - q.guard;
  o.aN.inward = 0.15 + 0.35 * up;
  o.aN.spread = 0.28 - 0.18 * up;
  o.aN.reach = 1;
  o.aF.pitch = -0.4 - 1.45 * up + 0.07 * Math.sin(ph * 0.5 + 1) - q.guard;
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
export function guard(o: Pose, t: number, side: number, q: Quirk = NO_QUIRK) {
  const ph = t * Math.PI * 2.3 * q.tempo + side * 1.1;
  const bounce = Math.abs(Math.sin(ph));
  o.fwd = 0;
  // every key the beats add to starts from zero here each frame: `back` was never reset, so the
  // neutral-corner step during a knockdown count added up frame after frame and walked the
  // standing fighter clean out of the ring (the "invisible fighter" after a knockdown)
  o.back = 0;
  o.lift = 0.035 * bounce * q.bob;
  o.sq = 1 + 0.045 * (bounce - 0.55) * q.bob;
  o.turn = 0.74;
  o.lean = 0.12 + 0.02 * Math.sin(ph) + q.lean;
  o.tilt = 0.03 * Math.sin(t * 2.1 + side);
  o.look = 0.42;
  o.hp = 0.06;
  o.hy = 0;
  o.hr = 0.03 * Math.sin(t * 1.3 + side) + q.tilt;
  o.aN.pitch = -1.95 + 0.06 * Math.sin(ph + 0.4) - q.guard;
  o.aN.inward = 0.42;
  o.aN.spread = 0.06;
  o.aN.reach = 0.92;
  o.aF.pitch = -2.15 + 0.06 * Math.sin(ph + 1.2) - q.guard;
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
/** hit-stop: how long (ms) the contact frame holds, by blow */
const HOLD_MS: Record<BlowKind, number> = { jab: 45, hook: 60, kick: 60, slam: 80 };

/** hit-stop: hold the contact frame for `holdMs` of a `d` ms beat, then catch up by 1 */
export function warp(u: number, holdMs: number, d: number) {
  const h = Math.min(0.2, holdMs / Math.max(1, d));
  if (u < HIT_AT) return u;
  if (u < HIT_AT + h) return HIT_AT;
  return HIT_AT + ((u - HIT_AT - h) * (1 - HIT_AT)) / (1 - HIT_AT - h);
}
/** the contact hold of a strike event */
export const holdOf = (e: TimedEvent) =>
  e.k !== "strike" ? 0 : e.out === "hit" ? HOLD_MS[e.kind] * (e.ko ? 2.2 : e.down ? 1.6 : 1) : e.out === "block" ? 30 : 0;

/** 0.4 (a soft jab) .. 1.3 (a heavy slam); blocked and missed blows still carry their weight */
export const powerOf = (e: { kind: BlowKind; dmg?: number; power?: number; down?: boolean; ko?: boolean }) => {
  const dmg = e.dmg ?? e.power ?? 8;
  const base = dmg > 0 ? dmg / 14 : e.kind === "slam" ? 0.9 : e.kind === "jab" ? 0.45 : 0.7;
  return Math.min(1.3, Math.max(0.4, base) + (e.down || e.ko ? 0.25 : 0));
};

export function attack(o: Pose, b: Blow, w: number, p: number) {
  const ant = inOut(clamp01(w / 0.3));
  const s = Math.pow(clamp01((w - 0.3) / (HIT_AT - 0.3)), 1.6);
  const rec = inOut(clamp01((w - HIT_AT) / 0.5));
  const ext = s * (1 - rec);
  const wind = ant * (1 - s);
  // intent, read from across the ring: eyes lock on and narrow, chin tucks, the weight drops into
  // the legs and the brows knit (the focus face) from the first frame of the wind-up to the contact
  const load = smooth(0, 0.22, w) * (1 - smooth(HIT_AT, HIT_AT + 0.18, w));
  o.look += load * (1 - o.look);
  o.hp += 0.1 * load;
  o.sq -= 0.03 * load * p;
  o.lift -= 0.012 * load;
  o.eyes = Math.min(o.eyes, 1 - 0.32 * load);
  if (load > 0.2 && w < HIT_AT + 0.08) o.face = EXPR.focus;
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
export function react(o: Pose, b: Blow, w: number, p: number, final: boolean, fatigue = 0) {
  if (w < HIT_AT) {
    // sees it coming too late: the eyes go wide and the gloves start up, not in time
    const read = smooth(0.18, HIT_AT, w);
    o.look += read * (1 - o.look);
    o.aN.pitch += 0.25 * read * (-2.35 - o.aN.pitch);
    o.aF.pitch += 0.25 * read * (-2.4 - o.aF.pitch);
    return;
  }
  const k = clamp01((w - HIT_AT) / (1 - HIT_AT));
  // a tired fighter shakes a blow off more slowly
  let r = Math.pow(1 - k, 2.2 - 1.1 * fatigue);
  // stagger: the feet step back under the knockback, a big shot buckles the knees
  if (!final) {
    const step = Math.sin(clamp01(k * 1.6) * Math.PI * 2) * 0.22 * p * (1 - k);
    o.lN += step;
    o.lF -= step;
    if (p > 0.85) {
      const buckle = Math.sin(clamp01(k * 1.4) * Math.PI) * (p - 0.75);
      o.sq -= 0.14 * buckle;
      o.lift -= 0.05 * buckle;
      o.legSpread += 0.12 * buckle;
    }
  }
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


/* ── the other beats ──────────────────────────────────────────────────────────────────────── */

/** the guard tightens: gloves together in front of the face, chin tucked; a shove on contact */
export function block(o: Pose, w: number, p: number) {
  const up = smooth(0.12, 0.38, w) * (1 - smooth(0.7, 0.98, w));
  o.aN.pitch += up * (-2.3 - o.aN.pitch);
  o.aF.pitch += up * (-2.4 - o.aF.pitch);
  o.aN.inward += up * (0.75 - o.aN.inward);
  o.aF.inward += up * (0.85 - o.aF.inward);
  o.aN.reach += up * (0.78 - o.aN.reach);
  o.aF.reach += up * (0.74 - o.aF.reach);
  o.hp += 0.22 * up;
  o.lean += 0.08 * up;
  if (w >= HIT_AT) {
    const k = clamp01((w - HIT_AT) / (1 - HIT_AT));
    const push = (1 - Math.exp(-k * 18)) * (1 - smooth(0.25, 0.9, k));
    o.fwd -= 0.1 * p * push;
    o.sq -= 0.05 * p * Math.exp(-k * 8) * Math.cos(k * 18);
    o.eyes = Math.min(o.eyes, 0.45);
  }
}

/** a slip: bob under a hook, sway off a jab or a kick; the smug look */
export function dodge(o: Pose, kind: BlowKind, w: number, side: number) {
  const k = smooth(HIT_AT - 0.22, HIT_AT - 0.02, w) * (1 - smooth(HIT_AT + 0.14, 0.92, w));
  if (kind === "hook" || kind === "slam") {
    o.sq -= 0.13 * k;
    o.lean += 0.32 * k;
    o.hp += 0.22 * k;
    o.tilt += (side ? -1 : 1) * 0.1 * k;
  } else {
    o.lean -= 0.3 * k;
    o.fwd -= 0.12 * k;
    o.tilt += (side ? 1 : -1) * 0.22 * k;
    o.hr += 0.18 * k;
  }
  if (k > 0.4) o.face = EXPR.grin;
}

/** a whiff: the blow sails through and the swing carries on into a stumble */
function whiff(o: Pose, w: number) {
  const s = smooth(HIT_AT, HIT_AT + 0.2, w) * (1 - smooth(0.68, 1, w));
  o.fwd += 0.12 * s;
  o.lean += 0.24 * s;
  o.tilt += 0.16 * s;
  o.hp += 0.15 * s;
  o.lift -= 0.02 * s;
  if (s > 0.4) o.face = EXPR.hurt;
}

/** tied up: arms wrapped over the other's shoulders, heads down, leaning on each other */
function clinch(o: Pose, close: number, t: number, side: number, leader: boolean) {
  const c = close;
  o.fwd += 0.17 * c;
  o.lean += 0.18 * c;
  o.aN.pitch += c * (-1.45 - o.aN.pitch);
  o.aF.pitch += c * (-1.6 - o.aF.pitch);
  o.aN.inward += c * (1.05 - o.aN.inward);
  o.aF.inward += c * (1.2 - o.aF.inward);
  o.aN.reach += c * (0.82 - o.aN.reach);
  o.aF.reach += c * (0.8 - o.aF.reach);
  o.hp += 0.3 * c;
  o.look += c * (1 - o.look);
  // the wrestle: they sway together, the one who tied up shoving
  const sway = Math.sin(t * 5.2) * c;
  o.tilt += 0.08 * sway * (side ? -1 : 1);
  o.fwd += (leader ? 0.05 : -0.03) * Math.max(0, Math.sin(t * 2.6)) * c;
  o.sq += 0.02 * Math.sin(t * 7 + side) * c;
  o.eyes = Math.min(o.eyes, 1 - 0.5 * c);
}

/** footwork: in and out on the toes, the odd feint */
function circle(o: Pose, u: number, d: number, side: number, feint: boolean) {
  const ph = (u * d) / 1000;
  o.fwd += 0.08 * Math.sin(ph * 4.2 + side * 2.1) - 0.04;
  o.turn += 0.08 * Math.sin(ph * 2.3 + side);
  o.tilt += 0.05 * Math.sin(ph * 3.1 + side * 1.3);
  if (feint) {
    const f = Math.sin(clamp01((u - 0.4) / 0.2) * Math.PI);
    o.aN.pitch += f * (-1.9 - o.aN.pitch) * 0.6;
    o.aN.reach += 0.25 * f;
    o.fwd += 0.08 * f;
    o.hp += 0.06 * f;
  }
}

/** showboating: turns to the crowd, arms wide, a shimmy */
function taunt(o: Pose, u: number, t: number) {
  const k = smooth(0, 0.18, u) * (1 - smooth(0.82, 1, u));
  o.turn += k * (1.35 - o.turn);
  o.look *= 1 - k;
  o.aN.pitch += k * (-2.6 - o.aN.pitch);
  o.aN.spread += k * (0.85 - o.aN.spread);
  o.aN.inward += k * (0.05 - o.aN.inward);
  o.aF.pitch += k * (-0.7 - o.aF.pitch);
  o.aF.spread += k * (1.15 - o.aF.spread);
  o.tilt += 0.13 * Math.sin(t * 11) * k;
  o.hr += 0.12 * Math.sin(t * 11 + 1) * k;
  o.lift += 0.05 * Math.abs(Math.sin(t * 8)) * k;
  o.lean += -0.1 * k;
  if (k > 0.3) o.face = EXPR.grin;
}

/** on the canvas (a knockdown or the KO): flat on the back, turned toward the camera */
export function floored(o: Pose, amount: number, t: number) {
  const a = amount;
  o.fall += (1.38 - o.fall) * a;
  o.fallYaw += (0.75 - o.fallYaw) * a;
  o.fallLift = 0.2 * Math.sin(Math.min(o.fall, 1.38));
  o.turn += (0.15 - o.turn) * a;
  o.aN.pitch += (-0.6 - o.aN.pitch) * a;
  o.aF.pitch += (-0.4 - o.aF.pitch) * a;
  o.aN.spread += (1.25 - o.aN.spread) * a;
  o.aF.spread += (1.1 - o.aF.spread) * a;
  o.lN += (-0.55 - o.lN) * a;
  o.lF += (-0.3 - o.lF) * a;
  o.lift *= 1 - a;
  o.hy += 0.55 * a;
  o.hp += (-0.25 - o.hp) * a;
  o.hr += 0.25 * a + 0.06 * Math.sin(t * 3) * a;
  o.look *= 1 - a;
}

/** the corner between rounds: back on the ropes, arms along the top rope, breathing hard (the ring walks end on it) */
export function corner(o: Pose, c: number, t: number, side: number, tired: number) {
  const breath = Math.sin(t * (3.2 + 1.6 * tired) + side);
  o.fwd += c * (-0.8 - o.fwd);
  o.back += c * (0.78 - o.back);
  o.turn += c * (1.3 - o.turn);
  o.look *= 1 - c;
  o.lean += c * (-0.16 - o.lean);
  o.lift *= 1 - c;
  o.sq += c * (0.03 + 0.025 * tired) * breath;
  o.aN.pitch += c * (-1.15 - o.aN.pitch);
  o.aF.pitch += c * (-1.1 - o.aF.pitch);
  o.aN.spread += c * (1.25 - o.aN.spread);
  o.aF.spread += c * (1.2 - o.aF.spread);
  o.aN.inward += c * (0 - o.aN.inward);
  o.aF.inward += c * (0 - o.aF.inward);
  o.hp += c * (-0.18 - 0.1 * breath * tired - o.hp);
  o.legSpread += 0.12 * c;
}

/* ── the whole show ───────────────────────────────────────────────────────────────────────── */

export type ShowSample = {
  /** the frame at the clock the poses were drawn for (the replay draws an earlier moment) */
  frame: FightFrame;
  stage: Staging;
  ev: TimedEvent | null;
  /** the current strike's warped progress (0 for other beats) */
  w: number;
  /** 0..1 gas left per fighter */
  stamina: [number, number];
};

const tmp = new Pose();
const flo = new Pose();

/**
 * Both fighters' poses at show time `ms` (idle clock `t` for the bouncing). `real` is the frame at
 * the actual show clock: during the KO replay `ms` is an earlier moment and `real` still says
 * where the outro is. Returns the sample so the world drives the camera, flashes and HP from the
 * same numbers.
 */
export function showPoses(out: [Pose, Pose], plan: FightPlan, winner: number, ms: number, t: number, pick: number, settle = false, quirks: readonly [Quirk, Quirk] = [NO_QUIRK, NO_QUIRK]): ShowSample {
  const f = fightFrame(plan.script, Math.max(0, ms));
  const st = stagingAt(plan, f, ms);
  // v3 (Chog Fight v3): the wrestling and the dives cost gas too (chog/v3.ts); v2 as it always was
  const sample: ShowSample = { frame: f, stage: st, ev: st.ev, w: 0, stamina: plan.v3 ? staminaV3(plan, ms) : staminaAt(plan, ms) };
  const fat: [number, number] = [0, 0];
  for (const s of [0, 1] as const) fat[s] = clamp01(Math.max(st.tired[s] * 0.7, (0.85 - sample.stamina[s]) / 0.75));

  if (f.phase === "intro") {
    // out of the corners, gloves up, touch gloves in the middle
    const a = inOut(clamp01((ms - 900) / 1100));
    for (const s of [0, 1] as const) {
      relax(out[s], t, s, pick === s, quirks[s]);
      guard(tmp, t, s, quirks[s]);
      out[s].lerp(tmp, a);
      out[s].fwd = -0.2 * (1 - a);
      corner(out[s], st.corner, t, s, 0);
      const touch = ms - 2050;
      if (touch > 0 && touch < 650) {
        const n = Math.sin((touch / 650) * Math.PI);
        out[s].fwd += 0.18 * n;
        out[s].aN.pitch += n * (-1.85 - out[s].aN.pitch);
        out[s].aN.reach += 0.3 * n;
        out[s].hp += 0.16 * n;
      }
    }
    return sample;
  }

  for (const s of [0, 1] as const) {
    guard(out[s], t, s, quirks[s]);
    // tired: a heavier bounce and the guard sagging
    const tr = st.tired[s];
    out[s].aN.pitch += 0.4 * tr;
    out[s].aF.pitch += 0.35 * tr;
    out[s].lean += 0.05 * tr;
    out[s].hp -= 0.06 * tr;
    // out of gas: flat-footed (less bounce), gloves drop, the chest heaves
    const fg = fat[s];
    const breath = Math.sin(t * (3.4 + 2.2 * fg) + s * 1.7);
    out[s].lift *= 1 - 0.65 * fg;
    out[s].sq += 0.028 * fg * breath;
    out[s].aN.pitch += 0.45 * fg;
    out[s].aF.pitch += 0.4 * fg;
    out[s].hp += 0.05 * fg * breath - 0.04 * fg;
    if (fg > 0.75) out[s].eyes = Math.min(out[s].eyes, 0.7);
  }

  if (f.phase === "break") {
    for (const s of [0, 1] as const) {
      corner(out[s], st.corner, t, s, Math.max(st.tired[s], fat[s]));
      if (st.corner > 0.5 && f.hp[s] < f.hp[1 - s] - 15) out[s].face = EXPR.hurt;
    }
    return sample;
  }

  if (f.phase === "ko") return koPoses(out, plan, f, winner, ms, t, settle, sample);

  const e = st.ev;
  if (e) {
    if (e.k === "strike") {
      const w = warp(st.u, holdOf(e), e.d);
      sample.w = w;
      const p = powerOf(e);
      const def = 1 - e.by;
      if (e.out === "miss") {
        attack(out[e.by], e, Math.min(w, HIT_AT + (w - HIT_AT) * 0.5), p * 1.1);
        whiff(out[e.by], w);
        dodge(out[def], "jab", w, def);
      } else {
        attack(out[e.by], e, w, p);
        if (e.out === "hit") react(out[def], e, w, p, !!(e.ko || e.down), fat[def]);
        else if (w < HIT_AT) {
          // reads it: the eyes track the wind-up
          out[def].look += smooth(0.1, 0.3, w) * (1 - out[def].look);
        }
        if (e.ko && ms >= e.hit) koFall(out[def], ms - e.hit, t);
        else if (e.out === "block") block(out[def], w, p);
        else dodge(out[def], e.kind, w, def);
      }
      // the striker's face: the effort of a big one
      if (e.out === "hit" && w > 0.3 && w < 0.7 && (e.down || e.ko || e.dmg >= 10)) out[e.by].face = EXPR.grin;
    } else if (e.k === "clinch") {
      for (const s of [0, 1] as const) clinch(out[s], st.close, t, s, s === e.by);
    } else if (e.k === "circle") {
      for (const s of [0, 1] as const) circle(out[s], st.u, e.d, s, e.d > 1100 && e.i % 2 === s);
    } else if (e.k === "taunt") {
      taunt(out[e.by], st.u, t);
      out[1 - e.by].lean -= 0.05;
    } else if (e.k === "down") {
      // the one still standing backs off to a neutral corner and plays to the crowd
      const up = 1 - e.by;
      const n = st.neutral[up];
      out[up].fwd -= 0.55 * n;
      out[up].back += 0.35 * n;
      out[up].turn += (1.2 - out[up].turn) * n;
      out[up].look *= 1 - n;
      out[up].aF.pitch += n * (-2.7 - out[up].aF.pitch);
      out[up].aF.spread += n * (0.5 - out[up].aF.spread);
      if (n > 0.3) out[up].face = EXPR.grin;
    }
  }
  // a knockdown: down from the blow's reaction, on the canvas through the count, back up
  for (const s of [0, 1] as const) {
    const dn = st.down[s];
    if (dn <= 0) continue;
    flo.copy(out[s]);
    floored(flo, 1, t);
    out[s].lerp(flo, dn < 1 ? inOut(dn) : 1);
    out[s].fall = flo.fall * (dn < 1 ? inOut(dn) : 1);
    // dazed, not out: the X eyes are kept for the KO
    if (dn > 0.5) {
      out[s].face = EXPR.hurt;
      out[s].eyes = st.rise[s] > 0 ? 0.6 : 0.12;
    }
  }
  return sample;
}

/** the KO: the loser drops from the last stagger and stays down; the winner celebrates */
function koPoses(out: [Pose, Pose], plan: FightPlan, f: FightFrame, winner: number, ms: number, t: number, settle: boolean, sample: ShowSample): ShowSample {
  const last = plan.events[plan.events.length - 1];
  const koMs = ms - plan.koStart;
  const loser = 1 - winner;
  const L = out[loser];
  const blow = last.k === "strike" ? last : { kind: "slam" as BlowKind, dmg: 15 };
  react(L, blow, 1, powerOf(blow), true);
  koFall(L, ms - plan.koHit, t);
  // a twitch of a glove during the count
  if (koMs > 1400 && koMs < 3200) L.aN.pitch += 0.25 * Math.max(0, Math.sin(koMs / 180)) * (1 - clamp01((koMs - 2600) / 600));

  const W = out[winner];
  const c = smooth(150, 800, koMs);
  W.turn += (1.45 - W.turn) * c;
  W.look *= 1 - c;
  W.lean += (-0.05 - W.lean) * c;
  W.hp += (-0.2 - W.hp) * c;
  // the hops run on the unclamped clock, so the winner keeps bouncing after the show ends; with
  // reduced motion (`settle`) they wind down and the winner stands still once the show is over
  const hops = Math.max(0, (koMs - 500) / 430);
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
  // the celebration: a lap toward the camera, both gloves up
  if (f.koPart === "celebrate" || (settle && koMs > FIGHT.countMs)) {
    const k = smooth(FIGHT.countMs + FIGHT.replayMs, FIGHT.countMs + FIGHT.replayMs + 700, koMs);
    W.aF.pitch += (-3.0 - W.aF.pitch) * k;
    W.aF.spread += (0.25 - W.aF.spread) * k;
    W.turn += (1.57 - W.turn) * k;
  }
  return sample;
}

/** the KO drop, from the contact on: over backwards, a bounce on landing, out cold */
export function koFall(L: Pose, fromHit: number, t: number) {
  const fallT = clamp01(fromHit / 900);
  floored(L, fallT * fallT, t);
  const landAt = 900;
  const land = fromHit > landAt ? Math.sin(clamp01((fromHit - landAt) / 350) * Math.PI) * 0.16 * (1 - clamp01((fromHit - landAt) / 350)) : 0;
  L.fall = 1.38 * fallT * fallT - land;
  L.hit = fromHit < 300 ? L.hit : 0;
  if (fromHit > 500) {
    L.face = EXPR.ko;
    L.eyes = 1;
  }
}
