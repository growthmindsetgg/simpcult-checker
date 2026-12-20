/**
 * Chog Fight v3 (script v5, Chog only): the fighters' poses for the new moves and the new endings,
 * laid over chog/pose.ts's (which still does the intro, the guard, the strikes, the clinches, the
 * knockdowns, the breaks and a KO exactly as v2). A pure function of the plan and the show clock,
 * like the rest: `showPosesV3` is `showPoses` for a v5 script.
 *
 * Each beat is staged on its own progress u (0..1, FrameV3 move.t) around its moment (the contact,
 * the slam, the damage, the kick-out or the third slap: ui/timeline.ts):
 *   takedown  double-leg: level change 0.05–0.25, the shoot to the slam, on top after it
 *             suplex: the grab 0–0.2, a full backward throw 0.22 → the slam, the thrower's bridge
 *             body slam: the scoop 0–0.25, up 0.2–0.42, held, down onto the canvas at the slam
 *             clothesline: the charge 0–0.42, the arm out, the turn inside out at the contact
 *             spear: the crouch 0–0.22, the charge, both go down at the slam
 *             stuffed: the shoot meets a sprawl (or a duck under the arm); both back to guard by the end
 *   ground    on top, n punches (v3.groundPunches), the one underneath covering up
 *   pin       the cover in the first 350 ms; a kick-out at its moment throws the one on top off;
 *             the third slap: up and celebrating
 *   flying    back to the ropes 0–0.14, up them 0.12–0.26, playing to the crowd, the dive to the
 *             contact at HIT_AT; on top (elbow, crossbody) or on the feet (knee) after; a dodge or a
 *             miss is a crash on the canvas, a block a bounce off
 *             `top` (v6): to its own corner, up onto the top rope, round to face the ring, a pose,
 *             the leap (TOP_ROPE, as fractions of the time to the contact); the same contact and
 *             everything after it. Without `top` a dive is exactly as before (chog-top-rope.test.ts)
 * A beat after a move blends in from where the move left both (CHAIN_MS into the next move, RISE_MS
 * back up off the canvas). The world adds `place` (moving a body along the fight line, putting one on
 * top of the other, letting them overlap) after the rig has the poses.
 *
 * The endings: a pin win (the winner up and celebrating, the other down) and a decision (both to
 * the centre, a wrist each in the referee's hands, still through the cards and the suspense; at the
 * raise the winner's arm goes up and the loser's head drops). Before a decision's raise neither pose
 * reads the winner (v3.shown).
 */
import { NO_QUIRK, type Quirk } from "../looks";
import { lerpAngle } from "./entrance";
import { STANCE_X } from "./palette";
import { ROPE } from "./ropes";
import { FIGHT_V3, TOP_ROPE as ROPE_CLOCK, type FightFrame, type FightPlan, type TimedEvent } from "../../timeline";
import { Pose, clamp01, floored, inOut, koFall, react, showPoses, smooth, type ShowSample } from "./pose";
import { EXPR } from "./textures";
import { DECISION, PIN_END, decisionStage, groundPunches } from "./v3";

export const CHAIN_MS = 380;
export const RISE_MS = 800;

/** where the world puts the bodies on top of the poses (v3 only) */
export type Place = {
  /** per fighter: along the fight line toward the other (m), and up (m) */
  shift: [number, number];
  lift: [number, number];
  /** fighter `by` on top of the other: its hips over the other's, `dx` further on toward the other's head, `y` up; by `k` */
  mount: { by: number; k: number; dx: number; y: number } | null;
  /** they may overlap (wrestling, a dive, a cover): no push-apart */
  overlap: boolean;
  /** per fighter, a spot in the ring the body is taken to (the top-rope climb), or null */
  spot: [Spot | null, Spot | null];
};

/**
 * A fighter's root taken to a spot in the ring (v0.6: the top-rope climb), by `k`: world (x, z) plus
 * `fwd` (pose units: × the fighter's scale) along its fight line, turned to `yaw` (atan2(x, z)). The
 * move zeroes the pose's own fwd / back / turn as k goes to 1 (they are the spot's then), so at k = 1
 * the body stands exactly on the spot whatever the fighter's size. Lift stays `Place.lift`.
 */
export type Spot = { x: number; z: number; yaw: number; fwd: number; k: number };

export type ShowSampleV3 = ShowSample & { place: Place };

const newPlace = (): Place => ({ shift: [0, 0], lift: [0, 0], mount: null, overlap: false, spot: [null, null] });
const isMove = (e: TimedEvent | undefined): e is TimedEvent => !!e && (e.k === "takedown" || e.k === "ground" || e.k === "pin" || e.k === "flying");

const to = (o: Pose, key: "fwd" | "back" | "lift" | "turn" | "lean" | "tilt" | "sq" | "hp" | "hy" | "hr" | "look" | "lN" | "lF" | "lNs" | "lFs" | "legSpread" | "fall" | "fallYaw" | "fallLift" | "eyes" | "hit", v: number, k: number) => {
  if (k > 0) o[key] += (v - o[key]) * k;
};
const arm = (a: Pose["aN"], pitch: number, inward: number, spread: number, reach: number, k: number) => {
  if (k <= 0) return;
  a.pitch += (pitch - a.pitch) * k;
  a.inward += (inward - a.inward) * k;
  a.spread += (spread - a.spread) * k;
  a.reach += (reach - a.reach) * k;
};
/** 0 → 1 → 0 over [a, b] */
const bump = (a: number, b: number, x: number) => (x <= a || x >= b ? 0 : Math.sin(((x - a) / (b - a)) * Math.PI));

/** on top of the one on the canvas: on the knees astride, leaning over, hands posted */
function top(o: Pose, k: number) {
  to(o, "lift", -0.16, k);
  to(o, "lN", 1.25, k);
  to(o, "lF", 1.15, k);
  to(o, "legSpread", 0.32, k);
  to(o, "lean", 0.42, k);
  to(o, "turn", 0.95, k);
  to(o, "look", 0.3, k);
  to(o, "hp", 0.35, k);
  to(o, "sq", 0.97, k);
  arm(o.aN, -1.0, 0.3, 0.3, 1, k);
  arm(o.aF, -0.85, 0.3, 0.25, 1, k);
}

/** lying on top across the other's chest (a cover) */
function cover(o: Pose, k: number, t: number) {
  to(o, "fall", -1.32, k);
  to(o, "fallYaw", -0.25, k);
  o.fallLift += (0.2 * Math.sin(1.32) - o.fallLift) * k;
  to(o, "lift", 0, k);
  to(o, "turn", 0.6, k);
  to(o, "lean", 0.05, k);
  to(o, "look", 0, k);
  to(o, "hp", -0.3, k);
  to(o, "lN", 0.3 + 0.05 * Math.sin(t * 5), k);
  to(o, "lF", 0.55, k);
  to(o, "legSpread", 0.42, k);
  arm(o.aN, -0.45, 0.2, 0.95, 1, k);
  arm(o.aF, -0.3, 0.2, 1.05, 1, k);
  // v0.6: a proper cover: the near arm hooks a leg (down its body), the far one across its head,
  // the legs wide behind for base, the chest down on it
  arm(o.aN, 0.25, 0.9, 0.3, 1.15, k);
  arm(o.aF, -1.35, 0.8, 0.35, 1.05, k);
  to(o, "legSpread", 0.7, k);
  to(o, "lF", 0.85, k);
  to(o, "hp", -0.1, k);
}

/** standing up from the canvas to celebrate: both gloves up, a bounce */
function celebrate(o: Pose, k: number, t: number, hopsMs: number) {
  if (k <= 0) return;
  to(o, "turn", 1.45, k);
  to(o, "look", 0, k);
  to(o, "lean", -0.06, k);
  to(o, "hp", -0.2, k);
  const hop = Math.abs(Math.sin((Math.max(0, hopsMs) / 430) * Math.PI)) * k;
  o.lift = Math.max(o.lift, 0.12 * hop);
  arm(o.aN, -3.0, 0.1, 0.2, 1.1, k);
  arm(o.aF, -2.6, -0.15, 0.7 + 0.25 * Math.sin(t * 9), 1, k);
  to(o, "legSpread", 0.22, k);
  if (k > 0.3) o.face = EXPR.grin;
}

/** the one on the canvas after a slam: flat out, a bounce on landing */
function slammed(o: Pose, k: number, sinceMs: number, t: number) {
  floored(o, k, t);
  if (sinceMs >= 0 && sinceMs < 300) o.fallLift += 0.06 * Math.sin((sinceMs / 300) * Math.PI);
  if (k > 0.5) {
    o.face = EXPR.hurt;
    o.eyes = Math.min(o.eyes, 0.35);
  }
}

/* ── the moves ────────────────────────────────────────────────────────────────────────────────── */

/** a takedown or throw, `u` through its beat, the slam at `at` */
function takedown(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "takedown" }, u: number, at: number, ms: number, t: number) {
  const A = out[e.by];
  const D = out[1 - e.by];
  const by = e.by;
  const since = ms - e.hit;
  place.overlap = true;
  if (e.out === "stuffed") {
    // the shoot, the sprawl (or a duck under the arm), both back to guard by the end
    const back = 1 - smooth(0.72, 1, u);
    if (e.kind === "clothesline") {
      const run = smooth(0.02, 0.4, u) * back;
      to(A, "fwd", 0.42, run);
      A.lN += 0.6 * Math.sin(u * 30) * run;
      A.lF -= 0.6 * Math.sin(u * 30) * run;
      arm(A.aN, -1.45, 0, 1.35, 1.15, smooth(0.2, 0.36, u) * back);
      const duck = bump(0.28, 0.75, u);
      to(D, "lean", 0.85, duck);
      to(D, "sq", 0.86, duck);
      to(D, "lift", -0.1, duck);
      to(D, "look", 1, duck);
      if (u > 0.5 && u < 0.85) A.face = EXPR.hurt;
      return;
    }
    const shoot = smooth(0.08, at, u) * back;
    to(A, "lean", 0.95, shoot);
    to(A, "fwd", 0.5, shoot);
    to(A, "sq", 0.92, shoot);
    to(A, "hp", -0.3, shoot);
    arm(A.aN, -1.05, 0.75, 0.15, 1.05, shoot);
    arm(A.aF, -1.0, 0.8, 0.1, 1.05, shoot);
    const sprawl = smooth(0.32, at, u) * back;
    to(D, "lN", 1.35, sprawl);
    to(D, "lF", 1.3, sprawl);
    to(D, "lean", 1.1, sprawl);
    to(D, "lift", -0.12, sprawl);
    to(D, "fwd", 0.12, sprawl);
    arm(D.aN, -0.65, 0.5, 0.2, 1, sprawl);
    arm(D.aF, -0.6, 0.5, 0.2, 1, sprawl);
    const flat = smooth(0.4, at + 0.05, u) * back;
    to(A, "fall", -0.7, flat);
    to(A, "lift", -0.08, flat);
    if (flat > 0.4) A.face = EXPR.hurt;
    return;
  }

  const land = smooth(at, at + 0.08, u);
  const onTop = smooth(at + 0.05, at + 0.32, u);
  switch (e.kind) {
    case "double-leg": {
      // v0.6: the level change (a deep crouch on a wide base), the penetration step (the near knee
      // drives in and down, the far leg pushes off), the head on its hip and both arms round its
      // thighs; up through the hips lifting it off its feet, folded over the shoulder, then the
      // drive across and the dump onto its back
      const drop = smooth(0.05, 0.25, u);
      const shoot = smooth(0.2, at, u);
      const hoist = bump(0.3, at, u);
      const drive = smooth(0.34, at, u);
      to(A, "lean", 0.35, drop * (1 - shoot));
      to(A, "sq", 0.86, drop * (1 - 0.6 * hoist));
      to(A, "lift", -0.14, drop * (1 - 0.7 * hoist));
      to(A, "legSpread", 0.34, drop);
      A.lN += 0.75 * bump(0.14, 0.42, u);
      A.lF -= 0.55 * bump(0.18, at + 0.04, u);
      to(A, "lean", 0.95 - 0.3 * hoist, shoot);
      to(A, "fwd", 0.55 + 0.2 * drive, shoot);
      to(A, "hp", -0.25, shoot);
      arm(A.aN, -0.75, 0.95, 0.05, 1.0, shoot);
      arm(A.aF, -0.7, 1.0, 0.0, 1.0, shoot);
      // the legs taken: up and out from under, the body folded over the shoulder, the arms flung
      to(D, "lN", -0.7, shoot);
      to(D, "lF", -0.55, shoot);
      to(D, "lean", 0.55, hoist * (1 - drive));
      arm(D.aN, -1.7, 0.2, 0.9, 1, hoist);
      arm(D.aF, -1.6, 0.2, 1.0, 1, hoist);
      slammed(D, Math.pow(smooth(0.36, at, u), 1.4), since, t);
      D.fallLift += 0.2 * hoist;
      break;
    }
    case "suplex": {
      const grab = smooth(0, 0.2, u);
      to(A, "fwd", 0.3, grab);
      to(D, "fwd", 0.2, grab);
      arm(A.aN, -1.55, 0.95, 0.05, 0.8, grab);
      arm(A.aF, -1.5, 0.95, 0.05, 0.8, grab);
      // v0.6: the weight drops under it (a dip on a wide base), then the hips drive up through it
      const dip = bump(0.08, 0.3, u);
      to(A, "sq", 0.86, dip);
      to(A, "lift", -0.12, dip);
      to(A, "legSpread", 0.3, smooth(0.05, 0.2, u) * (1 - smooth(at, at + 0.2, u)));
      // the throw: up, over backwards a full turn (up over its head and back), onto the back where it stood
      const fl = clamp01((u - 0.22) / (at - 0.22));
      const sp = inOut(fl);
      if (u >= 0.22 && u < at) {
        D.fall = sp * (1.38 + 2 * Math.PI);
        D.fallYaw = 0.75 * sp;
        D.fallLift = 0.62 * Math.sin(Math.PI * fl);
        place.shift[1 - by] = 0.3 * Math.sin(Math.PI * fl);
        // the arms go up with it, the grip held over the head
        arm(A.aN, -2.5, 0.7, 0.1, 0.9, bump(0, 1, fl));
        arm(A.aF, -2.45, 0.7, 0.1, 0.9, bump(0, 1, fl));
      } else if (u >= at) slammed(D, 1, since, t);
      // over the top the arms and legs fly up, and come down with it onto the canvas
      const flail = smooth(0.22, 0.34, u) * (1 - smooth(at, at + 0.07, u));
      arm(D.aN, -2.6, 0, 0.9, 1, flail);
      arm(D.aF, -2.6, 0, 0.9, 1, flail);
      to(D, "lN", -0.4, flail);
      to(D, "lF", -0.6, flail);
      // the thrower's bridge, then over onto the knees
      const bridge = bump(0.2, at + 0.2, u);
      to(A, "fall", 0.62, bridge);
      to(A, "hp", -0.5, bridge);
      to(A, "lean", -0.2, bridge);
      break;
    }
    case "slam": {
      const scoop = smooth(0, 0.25, u) * (1 - land);
      to(A, "fwd", 0.3, scoop);
      to(A, "lean", 0.5, scoop * (1 - smooth(0.2, 0.42, u)));
      to(A, "sq", 0.92, scoop * (1 - smooth(0.2, 0.42, u)));
      arm(A.aN, -1.2, 0.8, 0.1, 0.9, scoop);
      arm(A.aF, -1.2, 0.8, 0.1, 0.9, scoop);
      // up across the chest, held, then down hard
      const up = smooth(0.2, 0.42, u);
      const down = Math.pow(smooth(0.48, at, u), 2);
      const air = up * (1 - down);
      to(A, "lean", -0.1, air);
      arm(A.aN, -2.65, 0.5, 0.2, 1, air);
      arm(A.aF, -2.6, 0.5, 0.2, 1, air);
      to(A, "lean", 0.6, down * (1 - onTop));
      // v0.6: the weight under it on the pick-up (a crouch, a wide base), up through the legs, a step
      // in and down to a knee as it drives it into the canvas
      const load = bump(0.02, 0.3, u);
      to(A, "sq", 0.86, load);
      to(A, "lift", -0.12, load);
      to(A, "legSpread", 0.3, smooth(0, 0.2, u) * (1 - onTop));
      const kneel = smooth(0.5, at, u) * (1 - onTop);
      to(A, "lift", -0.13, kneel);
      A.lN += 1.0 * kneel;
      A.lF -= 0.35 * kneel;
      if (u < at) {
        D.fall = 1.38 * up;
        D.fallYaw = 0.75 * up;
        D.fallLift = 0.7 * air;
        D.lN = -0.3 * up;
        D.lF = -0.2 * up;
        arm(D.aN, -1.8, 0, 1.0, 1, up);
        arm(D.aF, -1.8, 0, 1.0, 1, up);
        place.shift[1 - by] = 0.35 * air;
      } else {
        // down onto the canvas, the arms coming down with it
        slammed(D, 1, since, t);
        const arms = 1 - smooth(at, at + 0.07, u);
        arm(D.aN, -1.8, 0, 1.0, 1, arms);
        arm(D.aF, -1.8, 0, 1.0, 1, arms);
      }
      break;
    }
    case "clothesline": {
      const run = smooth(0.0, 0.42, u);
      to(A, "fwd", 0.5, run);
      const stride = Math.sin(u * 32) * run * (1 - land);
      A.lN += 0.6 * stride;
      A.lF -= 0.6 * stride;
      arm(A.aN, -1.45, 0, 1.35, 1.15, smooth(0.22, 0.38, u));
      // inside out: the legs fly up and over
      const flip = smooth(0.45, at + 0.03, u);
      slammed(D, flip, since, t);
      D.fallLift += 0.3 * bump(0.45, at + 0.06, u);
      to(D, "lN", -1.4, bump(0.44, at + 0.12, u));
      to(D, "lF", -1.2, bump(0.44, at + 0.12, u));
      // v0.6: the head snapped back by the arm, the arms flung; the runner's weight through it
      to(D, "hp", -0.6, bump(0.42, at + 0.1, u));
      arm(D.aN, -2.2, 0, 1.1, 1, bump(0.44, at + 0.1, u));
      arm(D.aF, -2.1, 0, 1.2, 1, bump(0.44, at + 0.1, u));
      to(A, "lean", 0.3, bump(0.38, at + 0.12, u));
      place.shift[1 - by] = -0.1 * flip;
      // the follow-through, then to the crowd
      const pose = smooth(at + 0.1, 0.9, u);
      to(A, "fwd", 0.62, land);
      to(A, "turn", 1.25, pose);
      arm(A.aN, -2.7, 0.1, 0.4, 1, pose);
      arm(A.aF, -2.6, 0.1, 0.5, 1, pose);
      if (pose > 0.3) A.face = EXPR.grin;
      break;
    }
    case "spear": {
      const crouch = smooth(0, 0.22, u);
      const charge = smooth(0.22, 0.46, u);
      to(A, "lean", 0.5, crouch * (1 - charge));
      to(A, "sq", 0.9, crouch);
      to(A, "lift", -0.06, crouch);
      to(A, "lean", 1.25, charge);
      to(A, "fwd", 0.75, charge);
      to(A, "hp", -0.4, charge);
      arm(A.aN, -1.2, 0.8, 0.1, 1.05, charge);
      arm(A.aF, -1.15, 0.85, 0.05, 1.05, charge);
      A.lN += -0.6 * charge * (1 - land);
      A.lF += 0.6 * charge * (1 - land);
      // folded in half, then driven down
      const fold = bump(0.4, at + 0.05, u);
      to(D, "lean", 0.7, fold);
      to(D, "hp", 0.4, fold);
      if (u >= 0.44) slammed(D, smooth(0.44, at, u), since, t);
      // v0.6: lifted off its feet by the shoulder in its middle, the legs and arms thrown forward,
      // carried back and driven down
      const lifted = bump(0.42, at, u);
      D.fallLift += 0.2 * lifted;
      to(D, "lN", -1.0, lifted);
      to(D, "lF", -0.85, lifted);
      arm(D.aN, -1.4, 0.1, 1.1, 1, lifted);
      arm(D.aF, -1.3, 0.1, 1.2, 1, lifted);
      place.shift[1 - by] = -0.22 * smooth(0.42, at, u);
      // down with it
      to(A, "fall", -0.85, bump(0.45, at + 0.3, u));
      break;
    }
  }
  if (e.kind !== "clothesline") {
    // on top of it after the slam
    top(A, onTop);
    place.mount = { by, k: onTop, dx: 0.12, y: 0.04 };
  } else place.mount = null;
}

/** ground-and-pound: on top, `n` punches down, the one underneath covering up */
function ground(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "ground" }, ms: number, t: number) {
  const A = out[e.by];
  const D = out[1 - e.by];
  place.overlap = true;
  place.mount = { by: e.by, k: 1, dx: 0.12, y: 0.04 };
  top(A, 1);
  slammed(D, 1, -1, t);
  // covering up
  arm(D.aN, -2.45, 0.6, 0.2, 0.85, 1);
  arm(D.aF, -2.5, 0.65, 0.15, 0.85, 1);
  // v0.6: underneath, the hips working to get out (a shrimp side to side, the knees up)
  const work = smooth(e.start, e.start + 300, ms);
  D.fallYaw += 0.1 * Math.sin(t * 3.1) * work;
  D.lN += (0.45 + 0.2 * Math.sin(t * 2.3)) * work;
  D.lF += (0.35 + 0.2 * Math.sin(t * 2.3 + 1.7)) * work;
  const hits = groundPunches(e);
  hits.forEach((at, k) => {
    const a = k % 2 ? A.aF : A.aN;
    const post = k % 2 ? A.aN : A.aF;
    // v0.6: postured up for each: tall on the knees to load it, then the hips and the weight
    // driving down behind the fist, the other hand posted on its chest
    const tall = smooth(at - 300, at - 110, ms) * (1 - smooth(at - 110, at - 20, ms));
    to(A, "lean", 0.02, tall);
    to(A, "lift", -0.06, tall);
    to(A, "hp", 0.12, tall);
    // cock it up, drive it down, back
    const cock = smooth(at - 260, at - 90, ms) * (1 - smooth(at - 90, at, ms));
    const drive = smooth(at - 90, at, ms) * (1 - smooth(at + 80, at + 260, ms));
    arm(a, -2.5, 0.25, 0.2, 1, cock);
    arm(a, -0.8, 0.45, 0.05, 1.12, drive);
    to(A, "lean", 0.68, drive);
    to(A, "lift", -0.2, drive);
    arm(post, -0.75, 0.55, 0.15, 1.05, Math.max(tall, drive));
    const age = ms - at;
    if (age >= 0 && age < 260) {
      const f = Math.exp(-age / 90);
      D.hr += (k % 2 ? 0.16 : -0.16) * f;
      D.hp -= 0.14 * f;
      D.hit = Math.max(D.hit, f);
      D.eyes = Math.min(D.eyes, 0.2);
    }
  });
  if (ms > e.start + 150) A.face = EXPR.grin;
}

/** the cover and the count; a kick-out throws the one on top off; the third slap: up and away */
function pin(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "pin" }, ms: number, t: number) {
  const A = out[e.by];
  const D = out[1 - e.by];
  const into = ms - e.start;
  place.overlap = true;
  const inK = smooth(0, 350, into);
  slammed(D, 1, -1, t);
  // fighting it under the count: the legs, a shoulder
  const fight = 0.5 + 0.5 * Math.sin(t * 7.3);
  D.lN += -0.18 * fight;
  D.lF += -0.12 * (1 - fight);
  D.hp += 0.12 * Math.max(0, Math.sin(t * 4.1));
  D.face = EXPR.hurt;
  cover(A, inK, t);
  let mk = inK;
  if (e.count < 3) {
    // the kick-out: the shoulder up, the legs up, the one on top thrown off
    const burst = smooth(e.hit - e.start - 60, e.hit - e.start + 90, into);
    const off = burst * (1 - smooth(e.hit - e.start + 200, e.d, into) * 0.4);
    to(D, "fall", 1.0, bump(e.hit - e.start - 60, e.hit - e.start + 360, into));
    to(D, "lN", -1.25, bump(e.hit - e.start - 80, e.hit - e.start + 320, into));
    to(D, "lF", -1.05, bump(e.hit - e.start - 60, e.hit - e.start + 340, into));
    arm(D.aN, -2.0, 0.2, 0.6, 1, bump(e.hit - e.start - 60, e.hit - e.start + 300, into));
    place.lift[e.by] = 0.22 * bump(e.hit - e.start - 40, e.hit - e.start + 300, into);
    to(A, "fall", -0.55, off);
    place.shift[e.by] = -0.32 * off;
    mk = inK * (1 - 0.45 * off);
    if (burst > 0.3) A.face = EXPR.hurt;
  } else {
    // the three: rolled off, up, celebrating
    const since = ms - e.hit;
    pinWin(A, D, place, e.by, since, t);
    mk = inK * (1 - smooth(PIN_END.upMs * 0.2, PIN_END.upMs + 700, since));
  }
  place.mount = { by: e.by, k: mk, dx: 0, y: 0.16 * mk };
}

/** after a pin's third slap (`since` ms): the winner rolls off and gets up to celebrate, the other stays down */
function pinWin(W: Pose, L: Pose, place: Place, by: number, since: number, t: number) {
  if (since < 0) return;
  const up = smooth(PIN_END.upMs * 0.2, PIN_END.upMs + 700, since);
  // off the cover back to the feet
  W.fall *= 1 - up;
  W.fallYaw *= 1 - up;
  W.fallLift *= 1 - up;
  celebrate(W, smooth(PIN_END.upMs + 300, PIN_END.upMs + 1100, since), t, since - PIN_END.upMs);
  place.shift[by] = -0.2 * up;
  L.face = EXPR.hurt;
  L.eyes = Math.min(L.eyes, 0.45);
}

/** a dive off the ropes: the run to its corner, the climb, the leap to the contact at `at`, the landing */
function flying(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "flying" }, u: number, at: number, ms: number, t: number) {
  const A = out[e.by];
  const D = out[1 - e.by];
  const by = e.by;
  place.overlap = true;
  // up to the contact: to its own corner and up the ropes there, then the leap (v6 `top`: up on the
  // top rope; a plain dive: the second rope), the same contact and landing for both after it
  if (u < at) return ropeDive(out, place, e, u, at, ms, e.top ? TOP_ROPE : SECOND_ROPE);
  const since = ms - e.hit;
  const target = e.kind === "knee" ? 0.62 : 0.32;
  const contactY = e.kind === "knee" ? 0.32 : 0.5;
  // the body in the air: upright with a knee up, or flat out (the crossbody turned to the camera)
  const diveFall = e.kind === "knee" ? -0.25 : e.kind === "elbow" ? -1.2 : -1.42;
  const diveYaw = e.kind === "crossbody" ? 0.5 : 0;
  // the landing: out of the dive's shape over `settle`, into what the contact made of it
  const settle = smooth(at, at + 0.1, u);
  place.lift[by] = contactY * (1 - settle);
  diveLimbs(A, e.kind, 1 - smooth(at, at + 0.25, u));
  if (e.out === "hit") {
    if (e.ko) koFall(D, since, t);
    else {
      react(D, { kind: "slam" }, clamp01(0.45 + since / 700), 1.2, false);
      slammed(D, smooth(0, 380, since), since - 380, t);
    }
    if (e.kind === "knee" || e.down || e.ko) {
      // on the feet over it, then away (a knockdown: to the neutral corner, a KO: the outro)
      A.fwd = target * (1 - smooth(at, 1, u));
      A.fall = diveFall * (1 - settle);
      A.fallYaw = diveYaw * (1 - settle);
      celebrate(A, smooth(at + 0.15, 0.85, u) * (e.down ? 0.6 : 1), t, since);
    } else {
      // onto it, then up onto the knees on top
      const off = smooth(at + 0.1, at + 0.4, u);
      A.fwd = target;
      A.fall = diveFall * (1 - off);
      A.fallYaw = diveYaw * (1 - off);
      A.fallLift = 0.2 * Math.sin(-A.fall);
      const k = smooth(at + 0.15, at + 0.45, u);
      top(A, k);
      place.mount = { by, k: Math.max(settle * 0.7, k), dx: 0.12, y: 0.04 + 0.12 * (1 - k) };
      A.fwd *= 1 - k;
    }
  } else if (e.out === "block") {
    // caught and bounced off onto the back; back up by the end
    const off = smooth(at, at + 0.12, u) * (1 - smooth(0.78, 1, u));
    A.fwd = target - 0.35 * off;
    A.fall = diveFall * (1 - settle) + 1.1 * off;
    A.fallYaw = diveYaw * (1 - settle);
    A.fallLift = 0.2 * Math.sin(Math.max(0, Math.min(1.1, A.fall)));
    if (off > 0.4) A.face = EXPR.hurt;
    brace(D, 1 - smooth(at + 0.1, 0.8, u));
  } else {
    // a dodge or a miss: face first into the canvas (a miss lands on its feet, stumbling); back up
    const crash = e.out === "dodge";
    const down = smooth(at, at + 0.06, u) * (1 - smooth(0.8, 1, u));
    A.fwd = target * (1 - smooth(0.75, 1, u) * 0.5);
    A.fall = diveFall * (1 - settle) + (crash ? -1.38 : -0.45) * down * settle;
    A.fallYaw = diveYaw * (1 - settle);
    A.fallLift = crash ? 0.2 * Math.sin(1.38) * down : 0;
    if (down > 0.3) A.face = EXPR.hurt;
    if (crash) {
      const slip = 1 - smooth(at + 0.1, 1, u);
      to(D, "back", -0.48, slip);
      to(D, "lean", -0.2, slip);
      if (u > at + 0.08) D.face = EXPR.grin;
    }
  }
}

/**
 * v6 top-rope dives (`top`): the beats, as fractions of the time to the contact (the event's d ×
 * timeline hitAt: 1.5–1.9 s for a 3.4–4.2 s beat): the run to its own corner, the set (the gloves on
 * the top rope), the spring up onto it (facing the post), the turn round on it to face the ring, the
 * pose for the crowd (and the crouch to load), the leap to the same contact as any dive. The spring
 * starts on timeline.TOP_ROPE's `corner` and the leap on its `perch`, the moments the sound
 * (ui/conductor.ts: rope-climb, top-leap) and the flat show use, so all three agree.
 */
export type RopeDive = {
  run: readonly [number, number];
  set: readonly [number, number];
  spring: readonly [number, number];
  turn: readonly [number, number];
  pose: readonly [number, number];
  leap: readonly [number, number];
  approach: number;
  perch: number;
  perchY: number;
  springY: number;
  arc: number;
  straddle: number;
  /** turn round to face the ring in the air during the spring (the second rope) rather than on the perch (the top rope) */
  springTurn: boolean;
  /** how deep the crouch and the arms' swing back load the leap (1 the top rope; the second rope's pose is short) */
  load: number;
  /**
   * v0.6: the foothold on the way up (m, the root's height with a foot on the second rope), 0: none.
   * With one, the spring is a climb in two steps (a foot onto the second rope, then up onto the top);
   * without, a single step up. Either way no faster than about 6.5 m/s at the shortest beat.
   */
  step: number;
};

export const TOP_ROPE: RopeDive = {
  run: [0, ROPE_CLOCK.corner - 0.07],
  set: [ROPE_CLOCK.corner - 0.07, ROPE_CLOCK.corner],
  // v0.6: the climb takes until 0.50 (it was a 1.1 m hop in 0.13 of the time to the contact, up to
  // 15 m/s at the shortest beat), on the top rope and round to face the ring by timeline.TOP_ROPE.climb
  spring: [ROPE_CLOCK.corner, 0.5],
  turn: [0.5, ROPE_CLOCK.climb],
  pose: [ROPE_CLOCK.climb, ROPE_CLOCK.perch],
  leap: [ROPE_CLOCK.perch, 1],
  /** the run ends this far in from each rope line at the corner (m), facing the post: the body clear of the ropes */
  approach: 0.44,
  /** perched: the root this far in from each rope line (m), the feet out to the sides on the two top ropes, the post behind */
  perch: 0.225,
  /** the root's height perched (the feet on the top rope: chog/ropes.ts RING.ropes[2] + its radius, less the straddle's rise) */
  perchY: 0.92,
  /** the spring's top (the feet over the rope tops before the body moves out over them) */
  springY: 1.1,
  /** the leap's rise over the straight line from the perch to the contact (m) */
  arc: 0.42,
  /** the straddle on the ropes (legSpread) */
  straddle: 1.76,
  springTurn: false,
  load: 1,
  step: 0.57,
};

/**
 * v0.6: a plain dive (no `top`) climbs its corner too, onto the second rope: the run to its corner
 * (facing the post), a quick set, a spring up onto the two middle ropes turning round in the air to
 * face the ring, the pose, the leap from the same moment as the top rope's (timeline.TOP_ROPE.perch,
 * 0.3 of a plain dive's beat, where v5 always leapt). It stands on the ropes inside the top ones,
 * `perch` in from each rope line, the top ropes at its hips clear of it (until v0.6 it climbed the
 * side ropes and its body went through the top one).
 */
export const SECOND_ROPE: RopeDive = {
  run: [0, 0.24],
  set: [0.24, 0.27],
  spring: [0.27, 0.5],
  turn: [0.5, 0.5],
  pose: [0.5, ROPE_CLOCK.perch],
  leap: [ROPE_CLOCK.perch, 1],
  /** the run ends this far in from each rope line (m) */
  approach: 0.46,
  /** perched: the root this far in from each rope line (m): the torso clear of the top ropes beside its hips */
  perch: 0.27,
  /** the root's height perched (the feet on the middle ropes: RING.ropes[1], wider apart than on the top rope) */
  perchY: 0.57,
  springY: 0.64,
  arc: 0.32,
  straddle: 2.2,
  springTurn: true,
  load: 0.45,
  step: 0,
};

/** the corner climb (the top rope or the second: `T`) and the leap, up to the contact (u < at) */
function ropeDive(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "flying" }, u: number, at: number, ms: number, T: RopeDive) {
  const by = e.by;
  const A = out[by];
  const D = out[1 - by];
  const sg = by === 0 ? 1 : -1;
  const v = clamp01(u / Math.max(1e-6, at));
  const ph = (r: readonly [number, number]) => (r[1] <= r[0] ? (v >= r[1] ? 1 : 0) : clamp01((v - r[0]) / (r[1] - r[0])));
  // its corner (the back one on its side) and the spots by it
  const cx = -sg * ROPE.line;
  const cz = -ROPE.line;
  const s0x = cx + sg * T.approach;
  const s0z = cz + T.approach;
  const px = cx + sg * T.perch;
  const pz = cz + T.perch;
  const facePost = Math.atan2(-sg, -1);
  const faceRing = Math.atan2(sg, 1);
  const yaw0 = sg * (Math.PI / 2);
  const home = -sg * STANCE_X;
  const target = e.kind === "knee" ? 0.62 : 0.32;
  const contactY = e.kind === "knee" ? 0.32 : 0.5;
  const diveFall = e.kind === "knee" ? -0.25 : e.kind === "elbow" ? -1.2 : -1.42;
  const diveYaw = e.kind === "crossbody" ? 0.5 : 0;

  const run = ph(T.run);
  const set = ph(T.set);
  const spring = ph(T.spring);
  const turn = ph(T.turn);
  const pose = ph(T.pose);
  const leap = ph(T.leap);
  // the spot takes over from the stance over the run, and hands back at the very end of the leap
  const k = smooth(0, 0.75, run) * (1 - smooth(0.86, 1, leap));
  A.fwd *= 1 - k;
  A.back *= 1 - k;
  A.turn *= 1 - k;
  A.look *= 1 - k;
  let x = s0x;
  let z = s0z;
  let yaw = facePost;
  let fwd = 0;
  let lift = 0;
  if (v < T.set[0]) {
    // the run: legs and arms pumping, a lean into it
    const g = Math.sin(Math.PI * run);
    const sw = Math.sin((ms - e.start) * 0.024);
    A.lN = 0.75 * g * sw;
    A.lF = -0.75 * g * sw;
    A.lean += 0.12 * g;
    arm(A.aN, -0.9 - 0.6 * sw, 0.2, 0.25, 0.8, g);
    arm(A.aF, -0.9 + 0.6 * sw, 0.2, 0.25, 0.8, g);
    lift = 0.04 * g * Math.abs(sw);
  } else if (v < T.spring[1]) {
    // the set (a crouch, the gloves up on the top rope by the post) and the spring up onto the ropes
    const crouch = bump(0, 1.4, set) * (1 - spring);
    A.sq -= 0.14 * crouch;
    A.lean += -0.1 * crouch - 0.1 * spring;
    arm(A.aN, -2.15, -0.15, 0.35, 1, set * (1 - smooth(0.4, 1, spring)));
    arm(A.aF, -2.15, -0.15, 0.35, 1, set * (1 - smooth(0.4, 1, spring)));
    // up first, out over the rope tops once the feet are above them, down onto them: with a foothold
    // (the top rope) a foot onto the second rope, then up off it; without, one step up
    const two = T.step > 0;
    const down = smooth(two ? 0.82 : 0.75, 1, spring);
    lift = two
      ? T.step * smooth(0, 0.4, spring) + (T.springY - T.step) * smooth(0.42, 0.8, spring) + (T.perchY - T.springY) * down
      : T.springY * smooth(0, 0.7, spring) + (T.perchY - T.springY) * down;
    const over = two ? smooth(0.6, 0.92, spring) : smooth(0.45, 0.85, spring);
    x = s0x + (px - s0x) * over;
    z = s0z + (pz - s0z) * over;
    to(A, "legSpread", T.straddle, smooth(two ? 0.55 : 0.25, two ? 0.9 : 0.8, spring));
    if (two) {
      // the near foot up onto the second rope, then the far one past it onto the top
      A.lN = -0.85 * bump(0, 0.42, spring) - 0.35 * bump(0.45, 0.95, spring);
      A.lF = -0.3 * bump(0, 0.42, spring) - 0.85 * bump(0.4, 0.88, spring);
    } else A.lN = A.lF = -0.5 * bump(0.1, 0.8, spring);
    // the second rope: round in the air to land facing the ring
    if (T.springTurn) yaw = facePost + sg * Math.PI * inOut(smooth(0.15, 0.85, spring));
    arm(A.aN, -1.6, 0, 0.9, 1, smooth(0.4, 1, spring));
    arm(A.aF, -1.6, 0, 0.9, 1, smooth(0.4, 1, spring));
  } else {
    // perched on the top rope by the post: round to face the ring, the pose, the crouch, the leap
    x = px;
    z = pz;
    yaw = facePost + sg * Math.PI * inOut(turn);
    const lv = inOut(leap);
    const load = T.load * smooth(0.55, 1, pose) * (1 - smooth(0, 0.25, leap));
    lift = T.perchY - 0.08 * load + 0.025 * Math.sin(Math.PI * turn);
    to(A, "legSpread", T.straddle, 1 - smooth(0, 0.35, leap));
    A.sq -= 0.12 * load;
    A.lean += 0.25 * load;
    // balance arms through the turn, both up for the crowd, swept back to load
    arm(A.aN, -1.6, 0, 0.9, 1, 1 - pose);
    arm(A.aF, -1.6, 0, 0.9, 1, 1 - pose);
    const show = smooth(0, 0.35, pose) * (1 - load);
    arm(A.aN, -2.8, 0, 0.5, 1, show);
    arm(A.aF, -2.75, 0, 0.55, 1, show);
    arm(A.aN, 0.6, 0, 0.4, 1, load);
    arm(A.aF, 0.55, 0, 0.4, 1, load);
    if (show > 0.3) A.face = EXPR.grin;
    if (leap > 0) {
      // the leap: an arc from the perch to the contact, into the dive's shape, the stance's spot at the end
      x = px + (home - px) * lv;
      z = pz * (1 - lv);
      fwd = target * lv;
      yaw = lerpAngle(faceRing, yaw0, smooth(0, 0.6, leap));
      lift = (T.perchY - 0.08 * load) * (1 - lv) + contactY * lv + T.arc * Math.sin(Math.PI * leap);
      to(A, "fall", diveFall, lv);
      to(A, "fallYaw", diveYaw, lv);
      // into the contact's own lift off the canvas (flying: a hit that ends up on top of it)
      const onTop = e.out === "hit" && e.kind !== "knee" && !e.down && !e.ko;
      to(A, "fallLift", onTop ? 0.2 * Math.sin(-diveFall) : 0, lv);
      diveLimbs(A, e.kind, lv);
      A.fwd = target * (1 - k);
      A.face = EXPR.grin;
    }
  }
  place.spot[by] = { x, z, yaw, fwd, k };
  place.lift[by] = lift;
  // the other one: turns to see it up there, and back to it for the contact; a dodge, a brace
  to(D, "look", 1, smooth(T.spring[0], T.turn[1], v) * (1 - smooth(T.leap[0], 1, v)));
  if (e.out === "dodge") {
    const slip = smooth(T.leap[0], 1, v);
    to(D, "back", -0.48, slip);
    to(D, "lean", -0.2, slip);
  } else if (e.out === "block") brace(D, smooth(T.leap[0] + 0.05, 1, v));
}

/** the dive's shape (`w` its weight): a knee up and the gloves high, or flat out (the crossbody's arms wide, the elbow's tucked) */
function diveLimbs(A: Pose, kind: "elbow" | "crossbody" | "knee", w: number) {
  if (w <= 0) return;
  if (kind === "knee") {
    to(A, "lN", -1.35, w);
    to(A, "lF", 0.4, w);
    arm(A.aN, -2.3, 0.2, 0.6, 1, w);
    arm(A.aF, -2.4, 0.2, 0.6, 1, w);
  } else {
    arm(A.aN, kind === "elbow" ? -0.55 : -2.2, 0.1, kind === "elbow" ? -0.2 : 1.1, kind === "elbow" ? 0.7 : 1.05, w);
    arm(A.aF, -2.2, 0.1, 1.0, 1.05, w);
    to(A, "lN", 0.2, w);
    to(A, "lF", 0.35, w);
  }
}

/** braced for it: both gloves up, leaning back */
function brace(D: Pose, k: number) {
  arm(D.aN, -2.3, 0.5, 0.1, 0.9, k);
  arm(D.aF, -2.35, 0.55, 0.1, 0.9, k);
  to(D, "lean", -0.15, k);
}

/** a move's poses at show ms (on top of the guard already in `out`) */
function movePose(out: [Pose, Pose], place: Place, e: TimedEvent, ms: number, t: number) {
  const u = clamp01((ms - e.start) / Math.max(1, e.d));
  const at = (e.hit - e.start) / Math.max(1, e.d);
  if (e.k === "takedown") takedown(out, place, e, u, at, ms, t);
  else if (e.k === "ground") ground(out, place, e, ms, t);
  else if (e.k === "pin") pin(out, place, e, ms, t);
  else if (e.k === "flying") flying(out, place, e, u, at, ms, t);
}

const base: [Pose, Pose] = [new Pose(), new Pose()];
const prevEnd: [Pose, Pose] = [new Pose(), new Pose()];

const lerpPlace = (a: Place, b: Place, k: number): Place => ({
  shift: [a.shift[0] + (b.shift[0] - a.shift[0]) * k, a.shift[1] + (b.shift[1] - a.shift[1]) * k],
  lift: [a.lift[0] + (b.lift[0] - a.lift[0]) * k, a.lift[1] + (b.lift[1] - a.lift[1]) * k],
  mount:
    a.mount || b.mount
      ? {
          by: (b.mount ?? a.mount)!.by,
          k: (a.mount?.k ?? 0) + ((b.mount?.k ?? 0) - (a.mount?.k ?? 0)) * k,
          dx: b.mount && a.mount ? a.mount.dx + (b.mount.dx - a.mount.dx) * k : (b.mount ?? a.mount)!.dx,
          y: (a.mount?.y ?? 0) + ((b.mount?.y ?? 0) - (a.mount?.y ?? 0)) * k,
        }
      : null,
  overlap: a.overlap || b.overlap,
  spot: [lerpSpot(a.spot[0], b.spot[0], k), lerpSpot(a.spot[1], b.spot[1], k)],
});
function lerpSpot(a: Spot | null, b: Spot | null, k: number): Spot | null {
  if (!a && !b) return null;
  if (!a) return { ...b!, k: b!.k * k };
  if (!b) return { ...a, k: a.k * (1 - k) };
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: lerpAngle(a.yaw, b.yaw, k), fwd: a.fwd + (b.fwd - a.fwd) * k, k: a.k + (b.k - a.k) * k };
}

/** a round of a v3 fight: the moves, and the blends out of them */
function roundPoses(out: [Pose, Pose], plan: FightPlan, f: FightFrame, ms: number, t: number): Place {
  let place = newPlace();
  const i = f.event;
  if (i < 0) return place;
  const e = plan.events[i];
  const prev = plan.events[i - 1];
  const blendMs = isMove(e) ? CHAIN_MS : RISE_MS;
  const blending = isMove(prev) && ms < e.start + blendMs;
  if (blending) for (const s of [0, 1] as const) base[s].copy(out[s]);
  if (isMove(e)) movePose(out, place, e, ms, t);
  if (blending && prev) {
    const k = smooth(e.start, e.start + blendMs, ms);
    const pp = newPlace();
    for (const s of [0, 1] as const) prevEnd[s].copy(base[s]);
    movePose(prevEnd, pp, prev, prev.end, t);
    for (const s of [0, 1] as const) out[s].copy(prevEnd[s].lerp(out[s], k));
    place = lerpPlace(pp, place, k);
    // up off the canvas: the push-apart comes back once both are up
    if (!isMove(e)) place.overlap = k < 0.85;
  }
  return place;
}

/* ── the endings ──────────────────────────────────────────────────────────────────────────────── */

/** a pin win's outro: the winner up and celebrating, the other down (`real`: the outro frame) */
function pinOutro(out: [Pose, Pose], plan: FightPlan, f: FightFrame, ms: number, t: number, settle: boolean): Place {
  const place = newPlace();
  const last = plan.events[plan.events.length - 1];
  if (last.k !== "pin") return place;
  // the end of the pin beat, carried on
  pin(out, place, last, ms, t);
  const L = out[1 - last.by];
  const P = FIGHT_V3.pin;
  const om = f.koMs;
  // the celebration winds down with reduced motion
  if (settle && om > P.bellMs + P.replayMs + 1200) out[last.by].lift *= 1 - smooth(P.bellMs + P.replayMs + 1200, P.outroMs, om);
  // the one pinned rolls onto a side, then sits up by the celebration
  const sit = smooth(P.bellMs + P.replayMs, P.bellMs + P.replayMs + 900, om);
  to(L, "fall", 0.9, sit);
  to(L, "hp", 0.3, sit);
  return place;
}

/** a decision's outro: to the centre, held, still; at the raise the winner's arm up and the loser's head down */
function decisionOutro(out: [Pose, Pose], plan: FightPlan, f: FightFrame, winner: number, t: number, quirks: readonly [Quirk, Quirk], settle: boolean): Place {
  let place = newPlace();
  const st = decisionStage(f, winner);
  const om = st.om;
  // the final bell in the middle of a move: from where it left them, up
  const last = plan.events[plan.events.length - 1];
  if (isMove(last)) {
    const pp = newPlace();
    movePose(out, pp, last, last.end, t);
    place = lerpPlace(pp, place, smooth(0, 900, om));
    place.overlap = om < 800;
  }
  for (const s of [0, 1] as const) {
    const o = out[s];
    const q = quirks[s] ?? NO_QUIRK;
    // gloves down, standing tall, breathing
    const down = smooth(0, 900, om);
    to(o, "lean", 0.04 + q.lean, down);
    to(o, "lift", 0, down);
    to(o, "fall", 0, down);
    to(o, "fallLift", 0, down);
    to(o, "fallYaw", 0, down);
    arm(o.aN, -0.2, 0.1, 0.14, 1, down);
    arm(o.aF, -0.25, 0.1, 0.16, 1, down);
    const breath = Math.sin(t * 3.1 + s * 1.7);
    o.sq = 1 + 0.025 * breath * down + (o.sq - 1) * (1 - down);
    // to the centre either side of the referee, facing the camera
    const c = st.centre;
    to(o, "fwd", -0.08, c);
    to(o, "back", -DECISION.z, c);
    to(o, "turn", 1.45, c);
    to(o, "look", 0.12, c);
    to(o, "hp", 0.05 + 0.04 * Math.sin(t * 0.9 + s), c);
    to(o, "hy", 0, c);
    to(o, "legSpread", 0.12, c);
    to(o, "lN", 0, c);
    to(o, "lF", 0, c);
    // the wrist the referee holds (the arm toward the middle)
    arm(o.aF, -0.42, 0, 0.52, 1.05, st.hold);
    // the suspense: a glance down, a breath held
    const sus = st.dim;
    to(o, "hp", 0.16, sus * 0.5 * (1 + Math.sin(t * 0.7 + s * 2)) * 0.5);
    o.face = EXPR.happy;
  }
  if (st.winner >= 0) {
    const W = out[st.winner];
    const L = out[1 - st.winner];
    const r = st.raise;
    arm(W.aF, -3.0, 0, 0.25, 1.08, r);
    arm(W.aN, -2.6, 0.2, 0.3, 1, smooth(220, 520, st.since));
    if (r > 0.3) W.face = EXPR.grin;
    const hops = Math.max(0, st.since - 250);
    const hop = Math.abs(Math.sin((hops / 430) * Math.PI)) * r * (settle ? 1 - smooth(1500, 3000, st.since) : 1);
    W.lift = Math.max(W.lift, 0.1 * hop);
    celebrate(W, st.celebrate, t, hops);
    // the loser: the head drops, the shoulders go
    const sag = smooth(80, 520, st.since);
    to(L, "hp", 0.55, sag);
    to(L, "lean", 0.2, sag);
    to(L, "turn", 1.2, sag);
    arm(L.aN, -0.05, 0.2, 0.08, 1, sag);
    if (sag > 0.4) {
      L.face = EXPR.hurt;
      L.eyes = Math.min(L.eyes, 0.55);
    }
    // a step back in the celebration
    to(L, "fwd", -0.32, st.celebrate);
  }
  return place;
}

/**
 * Both fighters' poses at show `ms` for a v3 fight (`plan.v3`): chog/pose.ts showPoses, then the new
 * moves, the endings and where the world puts the bodies (`place`). Same arguments and clock rules.
 */
export function showPosesV3(out: [Pose, Pose], plan: FightPlan, winner: number, ms: number, t: number, pick: number, settle = false, quirks: readonly [Quirk, Quirk] = [NO_QUIRK, NO_QUIRK]): ShowSampleV3 {
  const sample = showPoses(out, plan, winner, ms, t, pick, settle, quirks) as ShowSampleV3;
  const f = sample.frame;
  sample.place = newPlace();
  if (f.phase === "fight") sample.place = roundPoses(out, plan, f, Math.max(0, ms), t);
  else if (f.phase === "outro" && f.outro) {
    sample.place = f.outro.kind === "decision" ? decisionOutro(out, plan, f, winner, t, quirks, settle) : pinOutro(out, plan, f, ms, t, settle);
  }
  return sample;
}
