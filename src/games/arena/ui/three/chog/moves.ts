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
import { FIGHT_V3, type FightFrame, type FightPlan, type TimedEvent } from "../../timeline";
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
};

export type ShowSampleV3 = ShowSample & { place: Place };

const newPlace = (): Place => ({ shift: [0, 0], lift: [0, 0], mount: null, overlap: false });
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
      const drop = smooth(0.05, 0.25, u);
      const shoot = smooth(0.2, at, u);
      to(A, "lean", 0.35, drop * (1 - shoot));
      to(A, "sq", 0.9, drop);
      to(A, "lift", -0.1, drop);
      to(A, "lean", 0.95, shoot);
      to(A, "fwd", 0.55, shoot);
      to(A, "hp", -0.25, shoot);
      arm(A.aN, -1.05, 0.75, 0.1, 1.05, shoot);
      arm(A.aF, -1.0, 0.8, 0.05, 1.05, shoot);
      // the legs taken: up and out from under
      to(D, "lN", -0.5, shoot);
      to(D, "lF", -0.4, shoot);
      slammed(D, Math.pow(smooth(0.36, at, u), 1.4), since, t);
      break;
    }
    case "suplex": {
      const grab = smooth(0, 0.2, u);
      to(A, "fwd", 0.3, grab);
      to(D, "fwd", 0.2, grab);
      arm(A.aN, -1.55, 0.95, 0.05, 0.8, grab);
      arm(A.aF, -1.5, 0.95, 0.05, 0.8, grab);
      // the throw: up, over backwards a full turn, onto the back where it stood
      const fl = clamp01((u - 0.22) / (at - 0.22));
      const sp = inOut(fl);
      if (u >= 0.22 && u < at) {
        D.fall = sp * (1.38 + 2 * Math.PI);
        D.fallYaw = 0.75 * sp;
        D.fallLift = 0.55 * Math.sin(Math.PI * fl);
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
      if (u < at) {
        D.fall = 1.38 * up;
        D.fallYaw = 0.75 * up;
        D.fallLift = 0.62 * air;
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
      D.fallLift += 0.22 * bump(0.45, at + 0.06, u);
      to(D, "lN", -1.1, bump(0.44, at + 0.12, u));
      to(D, "lF", -0.9, bump(0.44, at + 0.12, u));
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
      place.shift[1 - by] = -0.15 * smooth(0.42, at, u);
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
  const hits = groundPunches(e);
  hits.forEach((at, k) => {
    const a = k % 2 ? A.aF : A.aN;
    // cock it up, drive it down, back
    const cock = smooth(at - 260, at - 90, ms) * (1 - smooth(at - 90, at, ms));
    const drive = smooth(at - 90, at, ms) * (1 - smooth(at + 80, at + 260, ms));
    arm(a, -2.5, 0.25, 0.2, 1, cock);
    arm(a, -0.8, 0.45, 0.05, 1.12, drive);
    A.lean += 0.12 * drive;
    const age = ms - at;
    if (age >= 0 && age < 260) {
      const f = Math.exp(-age / 90);
      D.hr += (k % 2 ? 0.16 : -0.16) * f;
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

/** a dive off the ropes: the run back, the climb, the leap to the contact at `at`, the landing */
function flying(out: [Pose, Pose], place: Place, e: TimedEvent & { k: "flying" }, u: number, at: number, ms: number, t: number) {
  const A = out[e.by];
  const D = out[1 - e.by];
  const by = e.by;
  place.overlap = true;
  const since = ms - e.hit;
  // back to the ropes and up them (near its own corner)
  const run = smooth(0, 0.14, u);
  const climb = smooth(0.12, 0.26, u);
  const leap = clamp01((u - 0.3) / (at - 0.3));
  const lp = inOut(leap);
  // up on the top rope: the arms go up for the crowd, and out of it into the dive's shape
  const perch = smooth(0.2, 0.29, u) * (1 - lp);
  // the other one, a little dazed, turns to see it coming, and back to it for the contact
  to(D, "look", 1, climb * (1 - smooth(0.3, at, u)));
  const air = u >= 0.3 && u < at ? 1 : 0;
  // where the body goes: from the ropes (fwd, back) to the target on the other's chest
  const ropeF = -0.72;
  const ropeB = 0.55;
  const target = e.kind === "knee" ? 0.62 : 0.32;
  const contactY = e.kind === "knee" ? 0.32 : 0.5;
  // the body in the air: upright with a knee up, or flat out (the crossbody turned to the camera)
  const diveFall = e.kind === "knee" ? -0.25 : e.kind === "elbow" ? -1.2 : -1.42;
  const diveYaw = e.kind === "crossbody" ? 0.5 : 0;
  const before = u < 0.3;
  if (before) {
    A.fwd = ropeF * run;
    A.back = ropeB * run;
    A.turn = A.turn + (0.5 - A.turn) * run;
    // stepping up the ropes, the gloves on the top rope behind
    const step = Math.sin(clamp01((u - 0.12) / 0.14) * Math.PI * 3);
    A.lN += 0.8 * step * climb * (1 - climb);
    A.lF -= 0.8 * step * climb * (1 - climb);
    place.lift[by] = 0.6 * climb;
    arm(A.aN, 0.5, 0, 0.5, 1, climb * (1 - perch));
    arm(A.aF, 0.45, 0, 0.5, 1, climb * (1 - perch));
    arm(A.aN, -2.8, 0, 0.5, 1, perch);
    arm(A.aF, -2.75, 0, 0.55, 1, perch);
    if (perch > 0.3) A.face = EXPR.grin;
  } else if (air) {
    A.fwd = ropeF + (target - ropeF) * lp;
    A.back = ropeB * (1 - lp);
    A.turn = A.turn + (0.5 - A.turn) * (1 - lp);
    arm(A.aN, -2.8, 0, 0.5, 1, perch);
    arm(A.aF, -2.75, 0, 0.55, 1, perch);
    place.lift[by] = 0.6 + (contactY - 0.6) * lp + 0.32 * Math.sin(Math.PI * leap);
    to(A, "fall", diveFall, lp);
    to(A, "fallYaw", diveYaw, lp);
    diveLimbs(A, e.kind, lp);
    A.face = EXPR.grin;
  }
  if (u < at) {
    // the dodge starts before the contact
    if (e.out === "dodge") {
      const slip = smooth(0.3, at, u);
      to(D, "back", -0.48, slip);
      to(D, "lean", -0.2, slip);
    } else if (e.out === "block") brace(D, smooth(0.32, at, u));
    return;
  }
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
});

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
