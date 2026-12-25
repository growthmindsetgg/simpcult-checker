/**
 * Chog Fight's officials and corners, as pure functions of the fight plan and the show clock (and,
 * for the referee, where the fighters' bodies are): the referee's spot, facing and gestures, the
 * corner teams and their stools between rounds, and the moment the winner's medal is hung.
 *
 * Nothing here decides anything about the fight: it reads the same FightFrame the fighters are
 * drawn from. Three-free (unit tested); chog/referee.ts and chog/corner.ts draw it.
 *
 * Tuning: REF (the referee's spacing and stations), CREW (corner positions and the break's beats),
 * AWARD (when the medal is hung).
 */
import { DOWN_COUNT, FIGHT, eventIndexAt, type FightFrame, type FightPlan } from "../../timeline";
import { stagingAt } from "../fight/director";
import { CORNER_SPOT, ENTRANCE, FLOOR_Y, WALK, type PreFrame } from "./entrance";
import { STANCE_X } from "./palette";
import { CREW_HOP, ROPE, crewLean, ropeHop } from "./ropes";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** the inverse of smoothstep on 0..1 (t for which t²(3 − 2t) = k) */
const unsmooth = (k: number) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp01(k)) / 3);

/* ── the award ────────────────────────────────────────────────────────────────────────────────── */

export const AWARD = {
  /** ms into the outro the result card ("WINNER") comes up: after the count and the replay */
  resultMs: FIGHT.countMs + FIGHT.replayMs,
  /** the medal is hung this long after the card appears (the card is fully in by then) */
  hangDelayMs: 750,
  /** it takes this long to come down over the head */
  dropMs: 450,
} as const;

/** ms into the outro the medal starts down over the winner's head */
export const MEDAL_AT = AWARD.resultMs + AWARD.hangDelayMs;

/**
 * The medal on fighter `side`: 0 not worn, 0..1 coming down over the head, 1 hung. Only ever the
 * winner, only in the outro after the result is announced (`real` is the frame at the real show
 * clock, never the replay's); it stays on while the round is shown.
 */
export function awardAt(side: number, winner: number, real: FightFrame | null): number {
  if (!real || real.phase !== "ko" || side !== winner) return 0;
  return clamp01((real.koMs - MEDAL_AT) / AWARD.dropMs);
}

/* ── the referee ──────────────────────────────────────────────────────────────────────────────── */

export const REF = {
  /** never closer than this (m) to any part of a fighter's body on the floor plane */
  gap: 0.55,
  /** where he can walk: inside the ropes */
  bound: 1.24,
  /** his home: behind the fight line, out of the camera's way (the camera is on +z) */
  homeZ: -1.02,
  /** between rounds he waits at the back of the ring */
  breakZ: -1.22,
  /** in a clinch he steps in this close to the fight line */
  clinchZ: -0.52,
  /** over a count he stands this far behind the body on the canvas */
  countBack: 0.62,
  /** raising the winner's hand: this far toward the ring's centre from the winner */
  raiseOff: 0.7,
} as const;

/** a fighter's footprint on the floor: the torso and the head (a body on the canvas lies along it) */
export type Body = { x: number; z: number; hx: number; hz: number };

export type RefPose = {
  x: number;
  z: number;
  /** facing (rad, atan2(x, z): 0 faces the camera) */
  yaw: number;
  /** 0..1 walking, and the stride's phase */
  gait: number;
  step: number;
  /** gestures, 0..1 each */
  point: number;
  /** which way the pointing arm goes: -1 toward -x (the red corner), +1 toward +x */
  pointSide: number;
  /** both arms out between the fighters (the instructions, breaking a clinch) */
  part: number;
  /** "fight!": both hands up and chopped down between them at the opening bell (`chopP` its progress, `chop` its weight) */
  chop: number;
  chopP: number;
  /** counting over a fighter on the canvas: the arm is up; `beat` chops it down on each number */
  count: number;
  beat: number;
  /** waving it off: arms crossing overhead */
  wave: number;
  /** raising the winner's hand (the arm toward `raiseSide`) */
  raise: number;
  raiseSide: number;
  /** both hands up, hanging the medal */
  medal: number;
  /** bent over the count */
  crouch: number;
};

export const blank = (): RefPose => ({ x: 0, z: REF.homeZ, yaw: 0, gait: 0, step: 0, point: 0, pointSide: 1, part: 0, chop: 0, chopP: 0, count: 0, beat: 0, wave: 0, raise: 0, raiseSide: 1, medal: 0, crouch: 0 });

/** distance from (x, z) to the segment a→b, and the closest point */
function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const L = dx * dx + dz * dz;
  const t = L > 1e-9 ? clamp01(((x - ax) * dx + (z - az) * dz) / L) : 0;
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return { d: Math.hypot(x - cx, z - cz), cx, cz };
}

/** the clearance to a body: the torso→head segment (standing it is a point) */
export const refClearance = (x: number, z: number, b: Body) => toSegment(x, z, b.x, b.z, b.hx, b.hz).d;

/** keep the spot inside the ropes and at least REF.gap from both bodies */
function clear(p: { x: number; z: number }, bodies: readonly [Body, Body]) {
  return clearOf(p, bodies, REF.gap);
}

/** keep the spot inside the ropes and at least `gap` from both bodies (v3: kneeling over a pin he comes closer) */
export function clearOf(p: { x: number; z: number }, bodies: readonly [Body, Body], gap: number) {
  const B = REF.bound;
  for (let it = 0; it < 4; it++) {
    p.x = Math.max(-B, Math.min(B, p.x));
    p.z = Math.max(-B, Math.min(B, p.z));
    let moved = false;
    for (const b of bodies) {
      const s = toSegment(p.x, p.z, b.x, b.z, b.hx, b.hz);
      if (s.d >= gap) continue;
      moved = true;
      let nx = p.x - s.cx;
      let nz = p.z - s.cz;
      const n = Math.hypot(nx, nz);
      if (n < 1e-6) {
        // dead on: step back, away from the camera
        nx = 0;
        nz = -1;
      } else {
        nx /= n;
        nz /= n;
      }
      // against the ropes, slide along them instead of through them
      const tx = s.cx + nx * (gap + 0.01);
      const tz = s.cz + nz * (gap + 0.01);
      if (Math.abs(tz) > B) {
        p.z = Math.sign(tz) * B;
        const dz = p.z - s.cz;
        const need = Math.sqrt(Math.max(0, (gap + 0.01) ** 2 - dz * dz));
        p.x = s.cx + (Math.sign(p.x - s.cx) || (s.cx > 0 ? -1 : 1)) * need;
      } else if (Math.abs(tx) > B) {
        p.x = Math.sign(tx) * B;
        const dx = p.x - s.cx;
        const need = Math.sqrt(Math.max(0, (gap + 0.01) ** 2 - dx * dx));
        p.z = s.cz - need;
      } else {
        p.x = tx;
        p.z = tz;
      }
    }
    if (!moved) break;
  }
  return p;
}

/** the chop of a count: the arm drops on each number (`n` numbers from `first`, `step` apart) */
export function countBeat(into: number, first: number, step: number, n: number) {
  const k = Math.floor((into - first) / step);
  if (k < 0 || k >= n) return 0;
  const ph = (into - first - k * step) / step;
  return Math.exp(-ph * 7);
}

/** the knockdown in play at `ms` (its drop's contact, the count beat, the get-up), up to a second after it */
function knockdownAt(plan: FightPlan, ms: number) {
  const i0 = eventIndexAt(plan, ms);
  for (let j = i0; j >= 0 && j >= i0 - 6; j--) {
    const e = plan.events[j];
    if (e.k === "down") {
      if (ms >= e.end + 1000) return null;
      const drop = plan.events[j - 1];
      return { who: e.by as 0 | 1, hit: drop && drop.k === "strike" ? drop.hit : e.start, start: e.start, riseFrom: e.end - DOWN_COUNT.riseMs, end: e.end, count: e.count };
    }
    if (e.k === "strike" && e.down && ms >= e.hit) {
      const d = plan.events[j + 1];
      if (!d || d.k !== "down") return null;
      return { who: d.by as 0 | 1, hit: e.hit, start: d.start, riseFrom: d.end - DOWN_COUNT.riseMs, end: d.end, count: d.count };
    }
  }
  return null;
}

/**
 * Where he counts over fighter `s` on the canvas: behind where it lands (a chog goes down backward,
 * turned toward the camera, so the body lies on the camera's side of this spot). A fixed spot, not
 * one that follows the body: a fighter getting up moves fast, and he should not.
 */
function behind(s: 0 | 1) {
  return { x: (s === 0 ? -1 : 1) * (STANCE_X + 0.16), z: -REF.countBack };
}

/**
 * The referee during a round at show `ms` (the clock the fighters are drawn at: during the replay
 * that is the earlier moment, so he is where he was then). `f` is the frame at `ms`; `bodies` where
 * the fighters are now.
 */
export function refereeAt(plan: FightPlan, f: FightFrame, ms: number, winner: number, bodies: readonly [Body, Body]): RefPose {
  const o = refTarget(plan, f, ms, winner, bodies);
  // walking: from how far the spot moves in a beat (the same bodies: they move slowly next to him)
  const prev = refTarget(plan, f, ms - 90, winner, bodies, true);
  const speed = Math.hypot(o.x - prev.x, o.z - prev.z) / 0.09;
  o.gait = clamp01((speed - 0.08) / 0.5);
  o.step = ms * 0.0115;
  return o;
}

function refTarget(plan: FightPlan, f: FightFrame, ms: number, winner: number, bodies: readonly [Body, Body], posOnly = false): RefPose {
  const o = blank();
  const st = stagingAt(plan, f, ms);
  // circling at the back, drifting with the action
  const p = { x: 0.32 * Math.sin(ms / 2600) + 0.1 * Math.sin(ms / 5300 + 2), z: REF.homeZ + 0.07 * Math.sin(ms / 1900 + 1) };
  let look = { x: 0.5 * (bodies[0].x + bodies[1].x), z: 0.5 * (bodies[0].z + bodies[1].z) };
  let faceCam = 0;

  if (f.phase === "intro") {
    // centre ring: the instructions to each in turn, hands over the touch of gloves, then back and "fight!"
    // (stepping back onto his circling path, so the round picks him up where he is)
    const back = smooth(2650, 3200, ms);
    p.x = lerp(0, p.x, back);
    p.z = lerp(-0.42, p.z, back);
    if (!posOnly) {
      o.point = smooth(800, 1000, ms) * (1 - smooth(1950, 2100, ms));
      o.pointSide = ms < 1450 ? -1 : 1;
      o.part = smooth(1950, 2150, ms) * (1 - smooth(2650, 2850, ms));
      o.chopP = smooth(2900, 3150, ms);
      o.chop = o.chopP > 0 ? 1 : 0;
    }
    // to the camera for the instructions; turning to the fighters as he steps back
    faceCam = 1 - back;
  } else if (f.phase === "break") {
    const c = st.corner;
    p.x = lerp(p.x, 0, c);
    p.z = lerp(p.z, REF.breakZ, c);
    faceCam = c;
  } else if (f.phase === "fight") {
    // the bell's chop carries into the first moments of round 1
    if (!posOnly && f.round === 1) {
      o.chopP = 1;
      o.chop = 1 - smooth(plan.roundStart[0] + 100, plan.roundStart[0] + 450, ms);
    }
    // a clinch: in close, arms between them
    if (st.close > 0) {
      p.x = lerp(p.x, 0.5 * (bodies[0].x + bodies[1].x), st.close);
      p.z = lerp(p.z, REF.clinchZ, st.close);
      if (!posOnly) o.part = st.close;
    }
    // a knockdown: walking in from the moment it lands, over the one on the canvas for the count,
    // back to his spot once it is up
    const kd = knockdownAt(plan, ms);
    if (kd) {
      const w = smooth(kd.hit + 250, kd.hit + 1400, ms) * (1 - smooth(kd.riseFrom - 100, kd.end + 900, ms));
      const b = behind(kd.who);
      p.x = lerp(p.x, b.x, w);
      p.z = lerp(p.z, b.z, w);
      if (w > 0.2) look = { x: 0.5 * (bodies[kd.who].x + bodies[kd.who].hx), z: 0.5 * (bodies[kd.who].z + bodies[kd.who].hz) };
      if (!posOnly && f.down && ms >= kd.start && ms < kd.end) {
        const into = ms - kd.start;
        const rise = st.rise[kd.who];
        o.count = smooth(DOWN_COUNT.firstMs - 350, DOWN_COUNT.firstMs - 100, into) * (1 - rise);
        o.beat = countBeat(into, DOWN_COUNT.firstMs, DOWN_COUNT.stepMs, kd.count) * o.count;
        o.crouch = 0.7 * o.count;
      }
    }
    // the KO blow has landed (the round runs on a moment before the outro): on his way to the count
    if (ms >= plan.koHit) {
      const loser = (1 - winner) as 0 | 1;
      const w = smooth(plan.koHit + 250, plan.koHit + 1400, ms);
      const b = behind(loser);
      p.x = lerp(p.x, b.x, w);
      p.z = lerp(p.z, b.z, w);
      if (w > 0.2) look = { x: 0.5 * (bodies[loser].x + bodies[loser].hx), z: 0.5 * (bodies[loser].z + bodies[loser].hz) };
    }
  } else {
    // the KO: over the loser for the count, waving it off; then the winner's hand
    const loser = (1 - winner) as 0 | 1;
    const koMs = ms - plan.koStart;
    const w = smooth(plan.koHit + 250, plan.koHit + 1400, ms);
    const b = behind(loser);
    p.x = lerp(p.x, b.x, w);
    p.z = lerp(p.z, b.z, w);
    look = { x: 0.5 * (bodies[loser].x + bodies[loser].hx), z: 0.5 * (bodies[loser].z + bodies[loser].hz) };
    if (!posOnly && koMs >= 0) {
      o.count = smooth(0, 250, koMs) * (1 - smooth(3150, 3350, koMs));
      o.beat = countBeat(koMs, 300, 330, 10) * o.count;
      o.crouch = 0.7 * o.count;
      o.wave = smooth(3250, 3420, koMs) * (1 - smooth(3900, 4200, koMs));
    }
    // the result: beside the winner, the winner's hand up, then the medal
    const r = smooth(AWARD.resultMs, AWARD.resultMs + 700, koMs);
    if (r > 0) {
      const wb = bodies[winner];
      const side = wb.x > 0 ? -1 : 1;
      p.x = lerp(p.x, wb.x + side * REF.raiseOff, r);
      p.z = lerp(p.z, wb.z - 0.22, r);
      // facing the camera with the winner's hand up; turned to the winner to hang the medal
      const medal = smooth(MEDAL_AT - 450, MEDAL_AT - 120, koMs) * (1 - smooth(MEDAL_AT + AWARD.dropMs, MEDAL_AT + AWARD.dropMs + 350, koMs));
      faceCam = Math.max(faceCam, 0.75 * r * (1 - medal));
      look = { x: wb.x, z: wb.z + 2 * (1 - medal) };
      if (!posOnly) {
        o.raiseSide = -side;
        o.medal = medal;
        o.raise = smooth(AWARD.resultMs + 350, AWARD.resultMs + 700, koMs) * (1 - medal);
      }
    }
  }
  clear(p, bodies);
  o.x = p.x;
  o.z = p.z;
  const toLook = Math.atan2(look.x - p.x, look.z - p.z);
  o.yaw = faceCam > 0 ? lerpYaw(toLook, 0, faceCam) : toLook;
  return o;
}

export const lerpYaw = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/**
 * Where the referee waits out the walk-outs: a neutral corner at the front, clear of both walks and
 * the camera's way to the aisle. That is the right one for the first walk and the left one (−x) for
 * the second, whose camera comes over the right corner; he crosses between them (REF_CROSS).
 */
export const REF_NEUTRAL = { x: 1.12, z: 1.1 } as const;
export const REF_CROSS = [11_300, 13_200] as const;

/**
 * The referee before the bell: at the back of the ring through the betting; when the house goes
 * dark he crosses to a neutral corner (REF_NEUTRAL, changing sides between the walks) and watches each fighter in; for the face-off
 * he comes to the centre and calls them in. Ends exactly on the intro's first spot and facing
 * (centre, slightly back, to the camera). A pure function of the pre-show clock (`t` only sways
 * him while he waits).
 */
export function refereePre(pre: PreFrame, t: number): RefPose {
  const o = blank();
  const u = pre.u;
  const E = ENTRANCE;
  const goA = 300;
  const goB = 2400;
  const comeA = E.lightsUp[0] + 100;
  const comeB = E.lightsUp[0] + 1700;
  const go = smooth(goA, goB, u);
  const come = smooth(comeA, comeB, u);
  const bx = 0.05 * Math.sin(t * 0.4);
  const [crossA, crossB] = REF_CROSS;
  const waitX = REF_NEUTRAL.x * (1 - 2 * smooth(crossA, crossB, u));
  const x0 = lerp(bx, waitX, go);
  const z0 = lerp(-1.16, REF_NEUTRAL.z, go);
  o.x = lerp(x0, 0, come);
  o.z = lerp(z0, -0.42, come);
  const walkGo = u >= goA && u < goB ? Math.sin(((u - goA) / (goB - goA)) * Math.PI) : 0;
  const walkCome = u >= comeA && u < comeB ? Math.sin(((u - comeA) / (comeB - comeA)) * Math.PI) : 0;
  const walkCross = u >= crossA && u < crossB ? Math.sin(((u - crossA) / (crossB - crossA)) * Math.PI) : 0;
  o.gait = Math.max(walkGo, walkCross, walkCome);
  o.step = u >= 0 ? u * 0.0115 : t * 7;
  // facing: where he walks; watching whoever is walking in; to the camera for the call to the centre
  const w = pre.focus >= 0 ? pre.walkers[pre.focus as 0 | 1] : null;
  let yaw = 0;
  if (walkGo > 0) yaw = Math.atan2(REF_NEUTRAL.x - bx, REF_NEUTRAL.z + 1.16);
  else if (walkCome > 0) yaw = Math.atan2(-waitX, -0.42 - REF_NEUTRAL.z);
  else if (go >= 1 && come <= 0) yaw = w && w.shown ? Math.atan2(w.at.x - o.x, w.at.z - o.z) : Math.atan2(-o.x, -0.6 - o.z);
  // the crossing: he turns to his left hand's corner, walks, and turns back to the fighters
  if (walkCross > 0) yaw = lerpYaw(yaw, -Math.PI / 2, smooth(crossA, crossA + 300, u) * (1 - smooth(crossB - 300, crossB, u)));
  o.yaw = lerpYaw(yaw, 0, smooth(comeB - 500, comeB, u));
  // calling them to the centre
  o.point = smooth(comeB, comeB + 300, u) * (1 - smooth(E.windowMs - 900, E.windowMs - 600, u));
  o.pointSide = Math.floor(u / 900) % 2 ? 1 : -1;
  return o;
}

/* ── the corner teams ─────────────────────────────────────────────────────────────────────────── */

export const CREW = {
  /** on the floor at ringside, by their fighter's corner (× corner side for x) */
  outside: [
    { x: 1.9, z: -1.12 },
    { x: 1.9, z: -0.4 },
  ],
  /** between rounds: one in over the top rope (chog/ropes.ts CREW_HOP) behind the stool, one on the apron leaning in */
  inside: [
    { x: 1.06, z: -1.2, y: 0 },
    { x: 1.6, z: -0.44, y: 0 },
  ],
  /** taking the robe after the walk-out: up on the apron behind the corner */
  robe: { x: 1.6, z: -1.0 },
  /** the break, as fractions of it: the stool and the crew come in, the fighter sits, it all clears before the bell */
  stool: [0.08, 0.2, 0.78, 0.88],
  crew: [0.06, 0.2, 0.74, 0.88],
  sit: [0.22, 0.32, 0.68, 0.77],
  /** the work: water, the towel, the ice pack on the neck */
  bottle: [0.3, 0.36, 0.48, 0.54],
  towel: [0.5, 0.56, 0.68, 0.74],
  ice: [0.32, 0.38, 0.62, 0.7],
} as const;

const window4 = (w: readonly [number, number, number, number], x: number) => smooth(w[0], w[1], x) * (1 - smooth(w[2], w[3], x));

export type Corner = {
  /** 0..1: the stool in, the fighter sitting, the crew in the ring */
  stool: number;
  sit: number;
  crew: number;
  bottle: number;
  towel: number;
  ice: number;
  /** 0..1 a cornerman up on the apron for the walk-out robe */
  robe: number;
};

/** the corner (both sides alike) at a fight frame; `pre` for the walk-outs (null in a round) */
export function cornerAt(f: FightFrame | null, pre: PreFrame | null, side: 0 | 1): Corner {
  const c: Corner = { stool: 0, sit: 0, crew: 0, bottle: 0, towel: 0, ice: 0, robe: 0 };
  if (f && f.phase === "break") {
    const b = f.breakT;
    c.stool = window4(CREW.stool, b);
    c.sit = window4(CREW.sit, b);
    c.crew = window4(CREW.crew, b);
    c.bottle = window4(CREW.bottle, b);
    c.towel = window4(CREW.towel, b);
    c.ice = window4(CREW.ice, b);
  }
  if (!f && pre && pre.on) {
    const t = pre.u - ENTRANCE.walkAt[side] - WALK.toCorner[1];
    const [a, b] = ENTRANCE.robeOffMs;
    c.robe = smooth(a - 700, a - 250, t) * (1 - smooth(b + 250, b + 850, t));
  }
  return c;
}

/** a cornerman's spot (its feet), heading, lean (rad, + forward: the whole figure pitches about its feet) and reach for the fighter */
/** the cornerman who comes in: the step up onto the apron (or down from it), as a fraction of its way in (or out) */
export const CREW_STEP = 0.25;
/** its hop out: CREW_HOP the other way (set inside behind the stool, landed on the apron's edge) */
const CREW_OUT = { ...CREW_HOP, from: CREW_HOP.to, to: CREW_HOP.from };

export type CrewMan = { x: number; y: number; z: number; yaw: number; lean: number; reach: number };

/**
 * Cornerman `i` (0: the one who comes through the ropes, 1: the one on the apron) of corner
 * `side`, from the corner state: ringside on the floor, up and in for the break, out by the bell.
 */
export function crewAt(side: 0 | 1, i: 0 | 1, c: Corner, t: number): CrewMan {
  const sx = side === 0 ? -1 : 1;
  const out = CREW.outside[i];
  const inn = i === 0 ? CREW.inside[0] : CREW.inside[1];
  const k = c.crew;
  const r = i === 0 ? c.robe : 0;
  const ox: number = sx * out.x;
  const oz: number = out.z;
  // facing the ring from ringside; facing the fighter in the corner
  const fx = sx * CORNER_SPOT.x;
  const fz = CORNER_SPOT.z;
  const yawOut = Math.atan2(-ox, -oz * 0.4);
  let x = ox;
  let z = oz;
  let y = FLOOR_Y;
  let yaw = yawOut;
  let lean = 0;
  let reach = 0;
  if (k > 0 && i === 0) {
    // up onto the apron's edge by its side rope, then over the top rope (chog/ropes.ts) to behind the
    // stool; out the same way, facing out. The way in and out, linear in time: k is a smoothstep of the
    // break's clock (cornerAt), the crew comes in ahead of the stool and leaves ahead of it too.
    const leaving = k < c.stool;
    const tau = unsmooth(k);
    const v = leaving ? 1 - tau : tau;
    const ax = sx * (ROPE.line + CREW_HOP.from);
    const az = lerp(oz, inn.z, 0.3);
    const ix = sx * inn.x;
    // the step up onto the apron (outside it, the first or last CREW_STEP of the way)
    const up = leaving ? smooth(1 - CREW_STEP, 1, v) : 1 - smooth(0, CREW_STEP, v);
    const hopU = leaving ? clamp01(v / (1 - CREW_STEP)) : clamp01((v - CREW_STEP) / (1 - CREW_STEP));
    const h = ropeHop(hopU, leaving ? CREW_OUT : CREW_HOP);
    // the hop's distance past the rope line, inward (entering) or outward (leaving)
    const across = leaving ? -h.d : h.d;
    const hx = sx * (ROPE.line - across);
    x = up > 0 ? lerp(ax, ox, up) : hx;
    z = up > 0 ? lerp(az, oz, up) : leaving ? lerp(inn.z, az, h.k) : lerp(az, inn.z, h.k);
    y = up > 0 ? lerp(0, FLOOR_Y, up) : h.h;
    const faceIn = Math.atan2(-sx, 0);
    const faceOut = Math.atan2(sx, 0);
    const settle = leaving ? 0 : smooth(0.88, 1, v);
    yaw = up > 0 ? (leaving ? faceOut : lerpYaw(yawOut, faceIn, 1 - up)) : lerpYaw(leaving ? faceOut : faceIn, Math.atan2(fx - ix, fz - inn.z), settle);
    lean = up > 0 ? 0 : crewLean(h);
    reach = Math.max(c.bottle, c.towel);
  } else if (k > 0) {
    // up onto the apron, leaning in over the ropes
    const up = smooth(0, 0.45, k);
    const across = smooth(0.3, 1, k);
    x = lerp(ox, sx * inn.x, across);
    z = lerp(oz, inn.z, across);
    y = lerp(FLOOR_Y, inn.y, up);
    yaw = lerpYaw(yawOut, Math.atan2(fx - sx * inn.x, fz - inn.z), across);
    reach = c.ice;
  } else if (r > 0) {
    const up = smooth(0, 0.5, r);
    x = lerp(ox, sx * CREW.robe.x, smooth(0.2, 1, r));
    z = lerp(oz, CREW.robe.z, smooth(0.2, 1, r));
    y = lerp(FLOOR_Y, 0, up);
    yaw = lerpYaw(yawOut, Math.atan2(fx - x, fz - z), r);
    reach = smooth(0.6, 1, r);
  }
  // a little life: weight shifting from foot to foot
  y += 0.012 * Math.abs(Math.sin(t * 2.2 + side * 1.3 + i * 2.1)) * (k > 0 ? 0.3 : 1);
  return { x, y, z, yaw, lean, reach };
}
