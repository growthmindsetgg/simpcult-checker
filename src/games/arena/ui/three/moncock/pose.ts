/**
 * Poses for one fighter, as pure functions of the show clock (and, for idle life only, the
 * wall clock). Each frame starts from the guard, then layers idle, attack, hit reaction and KO.
 *
 * Hit-stop is a remap of blowT, never a paused clock: the contact pose holds from 0.45 to
 * HOLD_END, then the rest of the blow plays a little faster, so the show still ends exactly
 * when the shell expects.
 */
import type { BlowKind } from "../../../engine";
type Blow = { kind: BlowKind };
import { NO_QUIRK, type Quirk } from "../looks";
import { ARM_REST, HIP_Y, type Rooster } from "./rooster";
import { clamp01, easeIn, easeInOut, easeOut, easeOutBack, easeOutBounce, lerp, pulse, seg, smooth, spring } from "./util";

export const HIT_T = 0.45;
export const HOLD_END = 0.53;

/** blowT → animation time with the impact frame held (hit-stop) */
export function hitStop(t: number) {
  if (t < HIT_T) return t;
  if (t < HOLD_END) return HIT_T;
  return HIT_T + ((t - HOLD_END) * (1 - HIT_T)) / (1 - HOLD_END);
}

export type ArmPose = { yaw: number; pitch: number; len: number };
export type Pose = {
  /** step toward the opponent (m, along the line between them) */
  x: number;
  /** toward the back of the pit (m): the corners between rounds */
  back: number;
  /** whole-body hop */
  y: number;
  /** extra turn toward the camera (rad) */
  turn: number;
  /** backward fall (rad) */
  fall: number;
  /** 0..1: how far the bird has been brought forward again while it lies (LIE_X, LIE_BACK) */
  lie: number;
  /** hips drop (m, ≤ 0 crouches) */
  crouch: number;
  lean: number;
  twist: number;
  roll: number;
  /** squash and stretch: y scale (x/z compensate) */
  squash: number;
  /** puffed chest */
  puff: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  headFwd: number;
  beak: number;
  /** [s=+1 arm, s=−1 arm] */
  arm: [ArmPose, ArmPose];
  /** 0 folded → 1 open, and the flap angle */
  wing: [number, number];
  flap: [number, number];
  leg: [number, number];
  tailFan: number;
  tailLift: number;
  wattle: number;
  /** eyes narrowed (0 open, 1 slits, < 0 wide), brows lowered into a glare (0..1) */
  squint: number;
  brow: number;
};

export function newPose(): Pose {
  return {
    x: 0, back: 0, y: 0, turn: 0, fall: 0, lie: 0, crouch: 0, lean: 0, twist: 0, roll: 0, squash: 1, puff: 0,
    headPitch: 0, headYaw: 0, headRoll: 0, headFwd: 0, beak: 0,
    arm: [{ yaw: 0, pitch: 0, len: ARM_REST }, { yaw: 0, pitch: 0, len: ARM_REST }],
    wing: [0, 0], flap: [0, 0], leg: [0, 0], tailFan: 0, tailLift: 0, wattle: 0, squint: 0, brow: 0,
  };
}

/**
 * The guard. `lead` is the arm on the camera side (index into pose.arm): it jabs and sits a
 * little further out; the rear hand guards the chin and throws the hook.
 */
export function guard(p: Pose, lead: number) {
  p.x = p.back = p.y = p.turn = p.fall = p.lie = p.crouch = p.twist = p.roll = p.puff = 0;
  p.lean = 0.06;
  p.squash = 1;
  p.headPitch = 0.05;
  p.headYaw = p.headRoll = p.headFwd = p.beak = 0;
  for (let a = 0; a < 2; a++) {
    const s = a === 0 ? 1 : -1;
    const isLead = a === lead;
    p.arm[a].yaw = -s * (isLead ? 0.18 : 0.42);
    p.arm[a].pitch = isLead ? -0.28 : -0.5;
    p.arm[a].len = isLead ? 0.36 : 0.26;
  }
  p.wing[0] = p.wing[1] = 0.06;
  p.flap[0] = p.flap[1] = 0;
  p.leg[0] = p.leg[1] = 0;
  p.tailFan = p.tailLift = p.wattle = 0;
  p.squint = p.brow = 0;
}

/**
 * Bouncing on the toes, head bobbing, shoulders rolling, a feather ruffle now and then. `q` is
 * the fighter's stance quirk (bob, tempo, lean, hand height, head cock), eased out with `calm`
 * so it never fights a knockdown or the KO.
 */
export function idle(p: Pose, now: number, phase: number, lead: number, calm = 1, q: Quirk = NO_QUIRK, tired = 0) {
  const t = now + phase;
  // worn down: the bounce slows and flattens, the breathing gets heavy (chest heaving, beak open)
  const bounce = Math.abs(Math.sin(t * 4.4 * q.tempo * (1 - 0.3 * tired)));
  const spring = 1 - 0.45 * tired;
  p.crouch -= 0.022 * bounce * calm * q.bob * spring + 0.02 * tired * calm;
  p.squash *= 1 - 0.018 * bounce * calm * q.bob * spring;
  const breath = Math.sin(t * (2.1 + 2.3 * tired));
  p.puff += (0.012 + 0.05 * tired) * breath * calm;
  p.beak += 0.16 * tired * (0.5 + 0.5 * breath) * calm;
  p.headPitch += 0.035 * tired * breath * calm;
  p.arm[0].pitch += 0.04 * tired * breath * calm;
  p.arm[1].pitch += 0.04 * tired * breath * calm;
  // a blink every few seconds
  p.squint += Math.pow(Math.max(0, Math.sin(t * 0.7 + phase * 3)), 60) * calm;
  p.lean += q.lean * calm;
  p.headRoll += q.tilt * calm;
  p.arm[0].pitch -= q.guard * calm;
  p.arm[1].pitch -= q.guard * calm;
  p.headFwd += 0.03 * Math.sin(t * 2.9) * calm;
  p.headYaw += 0.08 * Math.sin(t * 0.9) * calm;
  p.headPitch += 0.04 * Math.sin(t * 2.9 + 0.6) * calm;
  p.twist += 0.05 * Math.sin(t * 1.3) * calm;
  for (let a = 0; a < 2; a++) {
    const off = a === lead ? 0 : Math.PI;
    p.arm[a].pitch += 0.07 * Math.sin(t * 2.2 + off) * calm;
    p.arm[a].len += 0.02 * Math.sin(t * 2.2 + off + 0.8) * calm;
  }
  p.wattle += 0.25 * Math.sin(t * 2.9 - 0.8) * calm;
  // a ruffle every few seconds: wings flick, tail fans, the body shivers
  const ruffle = Math.pow(Math.max(0, Math.sin(t * 0.85)), 30) * calm;
  const shiver = Math.sin(t * 52);
  p.wing[0] += 0.3 * ruffle;
  p.wing[1] += 0.3 * ruffle;
  p.flap[0] += 0.25 * ruffle * shiver;
  p.flap[1] += 0.25 * ruffle * shiver;
  p.tailFan += 0.35 * ruffle + 0.04 * Math.sin(t * 1.7);
  p.tailLift += 0.05 * Math.sin(t * 1.1);
  p.puff += 0.05 * ruffle;
  p.squash *= 1 + 0.02 * ruffle * shiver;
}

/**
 * the attacker's blow; u is blowT after hitStop(). `aim` turns the striking glove toward the
 * opponent (the birds stand turned a little to the camera), `travel` scales the lunge (short
 * combination beats step in less)
 */
export function attack(p: Pose, kind: Blow["kind"], u: number, lead: number, aim = 0, travel = 1) {
  const rear = 1 - lead;
  const wind = smooth(seg(u, 0, 0.26)) * (1 - smooth(seg(u, 0.3, HIT_T)));
  const strike = easeOut(seg(u, 0.3, HIT_T)) * (1 - easeInOut(seg(u, 0.56, 1)));
  const sl = lead === 0 ? 1 : -1;
  const sr = -sl;
  // the feet and the weight: a step in behind a punch, sitting on the back leg to load it, then
  // driving off it onto the front one
  if (kind === "jab" || kind === "hook") {
    const step = Math.sin(Math.PI * seg(u, 0.2, HIT_T)) * travel;
    const big = kind === "hook" ? 1 : 0.6;
    p.leg[lead] += 0.22 * wind - 0.55 * step - 0.34 * strike;
    p.leg[rear] += -0.18 * wind + 0.42 * strike;
    p.crouch -= (0.05 * wind + 0.045 * strike) * big;
    p.y += 0.035 * step;
    p.lean += -0.1 * wind * big + 0.1 * strike;
    p.roll += (kind === "hook" ? sr : sl) * (-0.09 * wind + 0.07 * strike) * big;
  }
  if (kind === "jab") {
    p.lean += -0.08 * wind + 0.24 * strike;
    p.twist += -0.16 * wind + 0.22 * strike;
    p.x += (-0.04 * wind + 0.42 * strike) * travel;
    const A = p.arm[lead];
    A.len = lerp(A.len, 0.24, wind);
    A.len = lerp(A.len, 0.68, strike);
    A.pitch = lerp(A.pitch, -0.28, strike);
    A.yaw = lerp(A.yaw, -sl * 0.05, strike) + aim * strike;
    p.headPitch += 0.08 * strike;
  } else if (kind === "hook") {
    p.twist += -0.42 * wind + 0.55 * strike;
    p.lean += 0.12 * strike;
    p.x += 0.38 * strike * travel;
    p.crouch -= 0.03 * wind;
    const A = p.arm[rear];
    A.yaw = lerp(A.yaw, sr * 0.95, wind);
    A.yaw = lerp(A.yaw, -sr * 0.75, strike) + aim * strike;
    A.pitch = lerp(A.pitch, -0.55, Math.max(wind, strike));
    A.len = lerp(A.len, 0.5, strike);
    p.headYaw += 0.15 * strike * -sr;
  } else if (kind === "kick") {
    // a hop with the spur leg swung through, wings out for balance
    p.lean += -0.12 * wind - 0.32 * strike;
    p.crouch -= 0.06 * wind;
    p.y += 0.2 * strike;
    p.x += 0.64 * strike * travel;
    p.leg[lead] = -1.45 * strike + 0.3 * wind;
    p.leg[rear] = 0.18 * strike;
    p.wing[0] += 0.7 * strike;
    p.wing[1] += 0.7 * strike;
    p.flap[0] += 0.35 * strike;
    p.flap[1] += 0.35 * strike;
    for (let a = 0; a < 2; a++) {
      const s = a === 0 ? 1 : -1;
      p.arm[a].yaw = lerp(p.arm[a].yaw, s * 0.7, strike);
      p.arm[a].pitch = lerp(p.arm[a].pitch, -0.2, strike);
    }
    p.tailLift += 0.2 * strike;
  } else {
    // slam: crouch, a wing-flapping leap, and down onto the opponent at the hit
    const crouch = smooth(seg(u, 0, 0.16)) * (1 - smooth(seg(u, 0.16, 0.24)));
    const air = seg(u, 0.16, HIT_T);
    const land = 1 - easeInOut(seg(u, 0.5, 0.95));
    p.crouch -= 0.1 * crouch;
    p.squash *= 1 - 0.14 * crouch + 0.1 * Math.sin(Math.PI * air);
    p.y += Math.sin(Math.PI * air) * 0.62;
    p.x += 0.62 * easeInOut(air) * land * travel;
    const flapping = air > 0 && air < 1 ? 1 : 0;
    const beat = Math.sin(u * 62) * flapping;
    for (let a = 0; a < 2; a++) {
      p.wing[a] += 1.0 * (Math.sin(Math.PI * air) + crouch * 0.5);
      p.flap[a] += 0.2 + 0.75 * beat;
      // both gloves come up overhead, then hammer down at the hit
      const up = smooth(seg(u, 0.18, 0.38)) * (1 - easeIn(seg(u, 0.38, HIT_T)));
      const down = strike;
      p.arm[a].pitch = lerp(p.arm[a].pitch, -2.3, up);
      p.arm[a].pitch = lerp(p.arm[a].pitch, -0.15, down);
      p.arm[a].len = lerp(p.arm[a].len, 0.42, Math.max(up, down));
      p.arm[a].yaw = p.arm[a].yaw * (1 - 0.6 * down) + aim * down;
    }
    p.lean += 0.36 * strike - 0.1 * smooth(air) * (1 - strike);
    p.tailLift += 0.3 * Math.sin(Math.PI * air);
    p.tailFan += 0.4 * Math.sin(Math.PI * air);
  }
}

const KIND_FORCE: Record<Blow["kind"], number> = { jab: 0.65, hook: 0.85, kick: 1.0, slam: 1.25 };

/**
 * The hit reaction, `dt` ms after the hold ends (0 during the hold, so the squash and flash
 * show on the frozen frame). It is laid on from every recent landed blow (the scene looks back a
 * few events), so a stagger plays out past the end of its beat. By blow: a jab snaps the head
 * back, a hook whips it round, a kick folds the body over, a slam crushes it down; the heavy ones
 * stagger the bird back a step or two and buckle its knees, and the guard comes back up slowly.
 * `tired` (0..1) drags the recovery out late in the fight. Returns the flash level.
 */
export function react(p: Pose, kind: Blow["kind"], power: number, dt: number, attackerSide: number, tired = 0): number {
  const A = (power / 20) * KIND_FORCE[kind];
  const big = clamp01((A - 0.3) / 0.55);
  const slow = 1 + 0.8 * tired;
  const t = dt / slow;
  const k = pulse(dt, 80);
  const sq = spring(dt, 110, 38);
  const on = dt > 0 ? 1 : 0;
  p.squash *= 1 - 0.15 * A * sq;
  p.puff -= 0.05 * A * sq;
  p.beak += 0.35 * A * k;
  p.wattle += 1.2 * A * spring(dt, 160, 45);
  p.wing[0] += 0.45 * A * k;
  p.wing[1] += 0.45 * A * k;
  p.flap[0] += 0.3 * A * k;
  p.flap[1] += 0.3 * A * k;
  p.tailFan += 0.3 * A * k;
  p.squint += 0.9 * Math.min(1, A * 1.6) * pulse(dt, 60);
  // the stagger: driven back, the feet scrambling, then a slow walk back to the spot
  const stepT = 240 + 260 * big;
  const driven = easeOut(clamp01(dt / stepT)) * Math.exp(-Math.max(0, t - stepT) / 1100) * on;
  p.x -= (0.12 + 0.26 * big) * Math.min(1, A) * driven + 0.06 * A * k;
  p.leg[0] -= 0.5 * A * Math.sin(Math.PI * seg(dt, 0, stepT * 0.55));
  p.leg[1] -= 0.5 * A * big * Math.sin(Math.PI * seg(dt, stepT * 0.45, stepT));
  p.roll += 0.06 * A * Math.sin(Math.PI * seg(dt, 0, stepT)) * attackerSide;
  // the knees go on the big ones
  const buckle = big * pulse(t, 200 + 120 * big);
  p.crouch -= 0.16 * A * buckle;
  p.squash *= 1 - 0.07 * buckle;
  // dazed: the guard sags and comes back up slowly; the head wobbles
  const daze = big * Math.exp(-t / 650) * on;
  p.headRoll += 0.14 * daze * Math.sin(dt / 85) * attackerSide;
  if (kind === "kick") {
    // to the body: folds over it, gloves drop to the midsection
    const fold = pulse(t, 170);
    p.lean += 0.5 * A * fold;
    p.headPitch += 0.3 * A * fold;
    p.crouch -= 0.07 * A * fold;
    p.roll += 0.08 * A * k * attackerSide;
    for (let a = 0; a < 2; a++) {
      p.arm[a].pitch += 0.55 * A * fold;
      p.arm[a].len *= 1 - 0.25 * Math.min(1, A * fold);
    }
  } else {
    p.lean -= 0.34 * A * k;
    p.headPitch -= (kind === "jab" ? 0.6 : 0.45) * A * k;
    p.headFwd -= 0.06 * A * k;
    if (kind === "hook") {
      p.headYaw += 0.75 * A * k * attackerSide;
      p.headRoll += 0.3 * A * k * attackerSide;
      p.twist += 0.35 * A * k * attackerSide;
    }
    if (kind === "slam") {
      // crushed down from above
      p.crouch -= 0.12 * A * sq * on;
      p.headPitch += 0.5 * A * pulse(dt, 120);
    }
    for (let a = 0; a < 2; a++) {
      p.arm[a].pitch -= 0.35 * A * k;
      p.arm[a].yaw *= 1 - 0.4 * k;
    }
  }
  for (let a = 0; a < 2; a++) p.arm[a].pitch += 0.4 * daze;
  return 0.2 * Math.exp(-Math.max(0, dt) / 70) * Math.min(1, 0.5 + A * 0.5);
}

/**
 * Intent: the attacker loading up before a blow (load 0..1, power ~0.3..1.3). The eyes narrow
 * and lock on (the idle head wander stops), the brows come down, the weight sits back and the
 * body coils for the blow it is about to throw; the heavier the blow, the bigger the load.
 */
export function telegraph(p: Pose, kind: Blow["kind"], load: number, power: number, lead: number) {
  if (load <= 0) return;
  const L = load;
  const P = 0.45 + 0.55 * power;
  p.squint += 0.6 * L;
  p.brow += L;
  p.headYaw *= 1 - L;
  p.headRoll *= 1 - 0.7 * L;
  p.headPitch += 0.13 * L;
  p.x -= 0.08 * L * P;
  p.crouch -= 0.05 * L * P;
  p.lean -= 0.05 * L * P;
  p.puff += 0.07 * L * power;
  p.squash *= 1 - 0.04 * L * P;
  p.tailFan += 0.25 * L * P;
  const rear = 1 - lead;
  if (kind === "jab") {
    p.twist -= 0.08 * L * P;
    p.arm[lead].len *= 1 - 0.15 * L;
  } else if (kind === "hook") {
    // the shoulder turns away, the rear glove cocked
    p.twist -= 0.24 * L * P;
    p.arm[rear].pitch -= 0.15 * L;
    p.arm[rear].len *= 1 - 0.2 * L;
  } else if (kind === "kick") {
    p.leg[lead] += 0.3 * L * P;
    p.wing[0] += 0.25 * L;
    p.wing[1] += 0.25 * L;
    p.lean -= 0.06 * L;
  } else {
    p.crouch -= 0.06 * L * P;
    p.wing[0] += 0.4 * L;
    p.wing[1] += 0.4 * L;
    p.flap[0] += 0.15 * L;
    p.flap[1] += 0.15 * L;
  }
}

/** the defender reading it: eyes wide and on the attacker, chin tucked, the guard comes up */
export function read(p: Pose, k: number) {
  if (k <= 0) return;
  p.squint -= 0.3 * k;
  p.headYaw *= 1 - k;
  p.headPitch += 0.12 * k;
  p.crouch -= 0.025 * k;
  p.x -= 0.03 * k;
  for (let a = 0; a < 2; a++) {
    const s = a === 0 ? 1 : -1;
    p.arm[a].pitch -= 0.2 * k;
    p.arm[a].len = lerp(p.arm[a].len, p.arm[a].len * 0.8, k);
    p.arm[a].yaw = lerp(p.arm[a].yaw, -s * 0.5, 0.4 * k);
  }
}

/** a flinch at a feint: a blink, a duck, the gloves snap up */
export function flinch(p: Pose, f: number) {
  if (f <= 0) return;
  p.squint += 0.85 * f;
  p.crouch -= 0.05 * f;
  p.headPitch += 0.16 * f;
  p.x -= 0.07 * f;
  p.squash *= 1 - 0.04 * f;
  p.wing[0] += 0.25 * f;
  p.wing[1] += 0.25 * f;
  p.tailFan += 0.2 * f;
  for (let a = 0; a < 2; a++) {
    p.arm[a].pitch -= 0.3 * f;
    p.arm[a].len *= 1 - 0.2 * f;
  }
}

/** a floored bird: almost side-on to the camera, so it reads as lying on its back */
const LIE_TURN = -0.3;
/**
 * The whole bird tips over its feet. This brings it forward again by as much, so its body lies on its
 * ring instead of behind it (m, along its own side and away from the camera; without it the head
 * reaches through the pit's wall). The ring itself takes this out again (world.ts).
 */
export const LIE_X = 0.7;
export const LIE_BACK = -0.05;

/** the loser goes over backwards and bounces; legs up */
export function koLose(p: Pose, koT: number, now: number) {
  // a dizzy half-turn, then over backwards
  const spinT = easeInOut(seg(koT, 0, 0.22));
  const f = seg(koT, 0.14, 0.46);
  p.turn += LIE_TURN * spinT;
  p.x += LIE_X * f - 0.12 * spinT;
  p.back += LIE_BACK * f;
  p.lie = f;
  p.headRoll += 0.3 * Math.sin(koT * 40) * (1 - f) * spinT;
  p.fall = 1.42 * easeOutBounce(f);
  p.headPitch = lerp(p.headPitch, 0.5, f);
  p.headRoll += 0.35 * f;
  p.beak = lerp(p.beak, 0.45, f);
  for (let a = 0; a < 2; a++) {
    p.arm[a].pitch = lerp(p.arm[a].pitch, -1.5 - a * 0.3, f);
    p.arm[a].yaw = lerp(p.arm[a].yaw, (a === 0 ? 1 : -1) * 0.9, f);
    p.arm[a].len = lerp(p.arm[a].len, 0.32, f);
    p.wing[a] = lerp(p.wing[a], 0.75, f);
    p.flap[a] = lerp(p.flap[a], -0.2, f);
  }
  const kick = (1 - seg(koT, 0.5, 1)) * f;
  p.leg[0] = -0.2 * f + 0.25 * Math.sin(now * 19) * kick;
  p.leg[1] = 0.05 * f + 0.25 * Math.sin(now * 19 + 1.7) * kick;
  p.squash *= 1 - 0.1 * spring(Math.max(0, koT - 0.3) * 1600, 120, 40) * (koT > 0.3 ? 1 : 0);
  p.tailFan += 0.25 * f;
}

/** the winner turns to the crowd, throws both gloves up and crows */
export function koWin(p: Pose, koT: number, now: number) {
  const turn = easeInOut(seg(koT, 0.08, 0.4));
  const crow = easeOutBack(seg(koT, 0.2, 0.5));
  const hold = seg(koT, 0.2, 1);
  p.turn += 0.55 * turn;
  p.headPitch = lerp(p.headPitch, -0.72, clamp01(crow));
  p.headFwd += 0.04 * crow;
  p.beak = lerp(p.beak, 0.62, clamp01(crow)) + 0.05 * Math.sin(now * 34) * hold * (1 - seg(koT, 0.75, 1));
  p.puff += 0.07 * crow;
  p.lean -= 0.2 * crow;
  for (let a = 0; a < 2; a++) {
    p.arm[a].pitch = lerp(p.arm[a].pitch, -1.4, clamp01(crow));
    p.arm[a].yaw = lerp(p.arm[a].yaw, (a === 0 ? 1 : -1) * 0.85, clamp01(crow));
    p.arm[a].len = lerp(p.arm[a].len, 0.36, clamp01(crow));
    p.wing[a] += 1.05 * crow;
    p.flap[a] += (0.35 + 0.45 * Math.sin(now * 15 + a * 0.4)) * crow;
  }
  // two victory hops
  const hops = seg(koT, 0.5, 0.95);
  p.y += Math.abs(Math.sin(hops * Math.PI * 2)) * 0.13 * (hops > 0 && hops < 1 ? 1 : 0);
  p.tailFan += 0.5 * crow;
  p.tailLift += 0.25 * crow;
  p.wattle += 0.6 * Math.sin(now * 9) * hold;
}

/** write a pose into the rig */
export function applyPose(r: Rooster, p: Pose, baseX: number, dir: number, baseYaw: number) {
  r.root.position.set(baseX + dir * p.x, Math.max(0, p.y), -p.back);
  r.root.rotation.y = baseYaw - dir * p.turn;
  r.fall.rotation.x = -p.fall;
  const hy = HIP_Y + p.crouch;
  r.hips.position.y = hy;
  r.legs[0].scale.y = r.legs[1].scale.y = hy / HIP_Y;
  r.legs[0].rotation.x = p.leg[0];
  r.legs[1].rotation.x = p.leg[1];
  const sq = p.squash;
  const w = 1 / Math.sqrt(Math.max(0.5, sq));
  r.bulk.scale.set(w * (1 + p.puff * 0.5), sq, w * (1 + p.puff));
  r.torso.rotation.set(p.lean, p.twist, p.roll);
  r.head.position.z = 0.07 + p.headFwd;
  r.head.rotation.set(p.headPitch, p.headYaw, p.headRoll);
  r.beakLower.rotation.x = Math.max(0, p.beak);
  r.eyes.scale.y = Math.min(1.2, Math.max(0.28, 1 - 0.62 * p.squint));
  r.brows.position.y = 0.205 - 0.035 * clamp01(p.brow);
  r.brows.rotation.x = 0.18 * clamp01(p.brow);
  r.wattle.rotation.x = 0.15 * p.wattle;
  r.wattle.rotation.z = 0.12 * Math.sin(p.wattle * 2);
  for (let a = 0; a < 2; a++) {
    const A = r.arms[a];
    const s = A.side;
    A.shoulder.rotation.y = p.arm[a].yaw;
    A.shoulder.rotation.x = p.arm[a].pitch;
    A.mesh.scale.z = p.arm[a].len / ARM_REST;
    A.glove.position.z = p.arm[a].len;
    // the glove turns its knuckles forward as the arm extends
    A.glove.rotation.z = s * 0.2;
    const open = Math.min(1.3, p.wing[a]);
    r.wings[a].rotation.y = lerp(s * 0.3, -s * 1.25, open);
    r.wings[a].rotation.z = s * p.flap[a];
  }
  r.tail.rotation.x = -0.05 - p.tailLift;
  r.tail.scale.x = 1 + p.tailFan * 0.9;
}

/* ── the other beats (u: 0..1 through the beat; HIT_T the contact) ─────────────────────────── */

/** a cover-up: both gloves in front of the face, chin tucked, shoved back on contact */
export function block(p: Pose, u: number, power: number) {
  const up = smooth(seg(u, 0.1, 0.36)) * (1 - smooth(seg(u, 0.72, 0.98)));
  for (let a = 0; a < 2; a++) {
    const s = a === 0 ? 1 : -1;
    p.arm[a].yaw = lerp(p.arm[a].yaw, -s * 0.62, up);
    p.arm[a].pitch = lerp(p.arm[a].pitch, -0.85, up);
    p.arm[a].len = lerp(p.arm[a].len, 0.2, up);
  }
  p.headPitch += 0.25 * up;
  p.crouch -= 0.03 * up;
  p.wing[0] += 0.12 * up;
  p.wing[1] += 0.12 * up;
  if (u >= HIT_T) {
    const k = seg(u, HIT_T, 1);
    const push = (1 - Math.exp(-k * 18)) * (1 - smooth(seg(k, 0.25, 0.9)));
    p.x -= 0.1 * (power / 1.0) * push;
    p.squash *= 1 - 0.05 * Math.exp(-k * 8) * Math.cos(k * 18);
  }
}

/**
 * The moment a punch gets through: the guard is knocked open (so the glove is seen on the face,
 * not behind two other gloves) and the head goes with the blow. `open` 0..1 as it arrives, `snap`
 * 1 from the contact, gone by the time react() has taken over.
 */
export function struck(p: Pose, kind: BlowKind, open: number, snap: number, attackerSide: number) {
  if (kind === "kick") return; // a kick goes under the gloves (react() drops them after it)
  for (let a = 0; a < 2; a++) {
    const s = a === 0 ? 1 : -1;
    p.arm[a].yaw = lerp(p.arm[a].yaw, s * 0.55, 0.85 * open);
    p.arm[a].pitch = lerp(p.arm[a].pitch, 0.35, 0.85 * open);
    p.arm[a].len = lerp(p.arm[a].len, 0.26, open);
  }
  p.headPitch += (kind === "slam" ? 0.35 : -0.34) * snap;
  p.headFwd -= 0.07 * snap;
  p.lean -= 0.14 * snap;
  p.squint += 0.8 * snap;
  p.beak += 0.3 * snap;
  if (kind === "hook") {
    p.headYaw += 0.5 * snap * attackerSide;
    p.headRoll += 0.25 * snap * attackerSide;
  } else if (kind === "slam") p.squash *= 1 - 0.1 * snap;
}

/** a slip: duck a hook or a slam, sway off a jab or a kick */
export function dodge(p: Pose, kind: BlowKind, u: number, attackerSide: number) {
  const k = smooth(seg(u, HIT_T - 0.22, HIT_T - 0.02)) * (1 - smooth(seg(u, HIT_T + 0.14, 0.92)));
  if (kind === "hook" || kind === "slam") {
    p.crouch -= 0.13 * k;
    p.lean += 0.3 * k;
    p.headPitch += 0.2 * k;
    p.squash *= 1 - 0.06 * k;
  } else {
    p.lean -= 0.32 * k;
    p.x -= 0.12 * k;
    p.roll += 0.16 * k * attackerSide;
    p.headYaw += 0.3 * k * attackerSide;
  }
  p.wing[0] += 0.25 * k;
  p.wing[1] += 0.25 * k;
  p.tailFan += 0.2 * k;
}

/** a whiff: the blow sails through and carries the bird into a stumble */
export function whiff(p: Pose, u: number) {
  const s = smooth(seg(u, HIT_T, HIT_T + 0.2)) * (1 - smooth(seg(u, 0.68, 1)));
  p.x += 0.14 * s;
  p.lean += 0.28 * s;
  p.roll += 0.12 * s;
  p.headPitch += 0.2 * s;
  p.wing[0] += 0.5 * s;
  p.wing[1] += 0.5 * s;
  p.flap[0] += 0.4 * s * Math.sin(u * 50);
  p.flap[1] += 0.4 * s * Math.sin(u * 50 + 1);
}

/** tied up: wings and gloves wrapped round each other, heads down, swaying */
export function clinch(p: Pose, c: number, now: number, side: number, leader: boolean) {
  p.x += 0.4 * c;
  p.lean += 0.26 * c;
  p.headPitch += 0.3 * c;
  for (let a = 0; a < 2; a++) {
    const s = a === 0 ? 1 : -1;
    p.arm[a].yaw = lerp(p.arm[a].yaw, -s * 0.85, c);
    p.arm[a].pitch = lerp(p.arm[a].pitch, -0.55, c);
    p.arm[a].len = lerp(p.arm[a].len, 0.5, c);
    p.wing[a] += 0.55 * c;
  }
  const sway = Math.sin(now * 5.2) * c;
  p.twist += 0.12 * sway * (side ? -1 : 1);
  p.x += (leader ? 0.05 : -0.03) * Math.max(0, Math.sin(now * 2.6)) * c;
  p.tailFan += 0.2 * c;
}

/** footwork: in and out, head bobbing, the odd feint */
export function circle(p: Pose, ms: number, side: number, lead: number, feint: number, reset = 0) {
  const ph = ms / 1000;
  p.x += 0.08 * Math.sin(ph * 4.2 + side * 2.1) - 0.04 - 0.14 * reset;
  // circling: the pair turns round the middle of the pit (the scene keeps them facing)
  p.back += (side ? -1 : 1) * 0.13 * Math.sin(ph * 1.1);
  p.twist += 0.06 * Math.sin(ph * 2.3 + side);
  // on the toes: the weight goes from foot to foot with the shuffle, the free one lifting
  const step = Math.sin(ph * 4.2 + side * 2.1);
  p.leg[0] -= 0.34 * Math.max(0, step);
  p.leg[1] -= 0.34 * Math.max(0, -step);
  p.roll += 0.05 * step;
  p.y += 0.035 * Math.abs(Math.cos(ph * 4.2 + side * 2.1));
  p.headYaw += 0.1 * Math.sin(ph * 3.1 + side * 1.3);
  if (feint > 0) {
    // a feint: a sharp half-jab with the shoulder and the eyes, pulled back
    const A = p.arm[lead];
    A.len = lerp(A.len, 0.52, feint);
    p.x += 0.09 * feint;
    p.headPitch += 0.08 * feint;
    p.twist += 0.12 * feint;
    p.squint += 0.5 * feint;
    p.brow += feint;
  }
}

/** showboating: turns to the crowd, wings wide, puffs up and crows */
export function crow(p: Pose, u: number, now: number) {
  const k = smooth(seg(u, 0, 0.18)) * (1 - smooth(seg(u, 0.82, 1)));
  p.turn += 0.75 * k;
  p.puff += 0.12 * k;
  p.headPitch = lerp(p.headPitch, -0.7, k);
  p.beak = lerp(p.beak, 0.6, k) + 0.06 * Math.sin(now * 30) * k;
  p.lean -= 0.18 * k;
  for (let a = 0; a < 2; a++) {
    p.wing[a] += 1.1 * k;
    p.flap[a] += (0.3 + 0.4 * Math.sin(now * 14 + a)) * k;
    p.arm[a].pitch = lerp(p.arm[a].pitch, -1.1, k);
    p.arm[a].yaw = lerp(p.arm[a].yaw, (a === 0 ? 1 : -1) * 0.8, k);
  }
  p.tailFan += 0.6 * k;
  p.tailLift += 0.25 * k;
  p.wattle += 0.5 * Math.sin(now * 9) * k;
}

/** on the sand (a knockdown): over backwards, legs up, wings splayed; `a` 0..1 */
export function floored(p: Pose, a: number, now: number) {
  p.turn += LIE_TURN * a;
  p.fall = lerp(p.fall, 1.42, a);
  p.headPitch = lerp(p.headPitch, 0.5, a);
  p.headRoll += 0.3 * a + 0.05 * Math.sin(now * 3) * a;
  p.beak = lerp(p.beak, 0.35, a);
  for (let q = 0; q < 2; q++) {
    p.arm[q].pitch = lerp(p.arm[q].pitch, -1.5 - q * 0.3, a);
    p.arm[q].yaw = lerp(p.arm[q].yaw, (q === 0 ? 1 : -1) * 0.9, a);
    p.wing[q] = lerp(p.wing[q], 0.75, a);
  }
  p.leg[0] = lerp(p.leg[0], -0.2, a);
  p.leg[1] = lerp(p.leg[1], 0.05, a);
  p.y *= 1 - a;
  p.x += (LIE_X - 0.1) * a;
  p.back += LIE_BACK * a;
  p.lie = a;
}

/** the corner between rounds: back on the rail, wings resting on it, panting */
export function corner(p: Pose, c: number, now: number, side: number, tired: number) {
  const breath = Math.sin(now * (3.2 + 1.6 * tired) + side);
  p.x += c * -0.55;
  p.back += c * 0.85;
  p.turn += c * 1.05;
  p.lean += c * -0.16;
  p.puff += c * 0.07 * breath * (0.4 + tired);
  p.squash *= 1 + c * (0.02 + 0.03 * tired) * breath;
  p.beak = lerp(p.beak, 0.18 + 0.15 * Math.abs(breath) * tired, c);
  p.headPitch += c * (-0.15 + 0.08 * tired);
  for (let a = 0; a < 2; a++) {
    p.wing[a] += 0.55 * c;
    p.flap[a] += -0.15 * c;
    p.arm[a].pitch = lerp(p.arm[a].pitch, -0.15, c);
    p.arm[a].len = lerp(p.arm[a].len, 0.26, c);
    // the shoulders heave with the breathing
    p.arm[a].pitch += c * 0.06 * breath * tired;
  }
}
