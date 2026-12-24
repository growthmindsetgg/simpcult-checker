/**
 * Chog Fight's ring walks: the pre-show before the bell, as a pure function of the time left to it.
 *
 * The lineup is public while bets are open (the outcome is not), so the last `ENTRANCE.windowMs` of
 * betting stage a pay-per-view entrance: the house lights go down (the fighters slip backstage in
 * the dark), the big screen and the beams come up, then each fighter in turn (red corner first)
 * appears in the tunnel under the screen, poses, walks the aisle, climbs the steps at its corner,
 * hops over the top rope, plays to the crowd in the ring and goes to its corner, where its corner
 * team takes the robe (or the towel, or the title belt it carried). Lights up, the face-off, the
 * bell. Every position, light level, camera shot and crowd reaction is computed from the clock, so
 * a viewer who arrives mid-walk sees exactly where everyone is.
 *
 * World coordinates are the ring's (metres): canvas at y = 0, the hall's floor at y = -0.5, the
 * camera's side +z; the tunnel and the screen are at the back (-z), down an aisle cut through the
 * stands. Three-free (unit tested).
 *
 * Tuning: ENTRANCE (the window and its beats), WALK (one fighter's beats), AISLE / STEPS (the
 * venue's layout, shared with chog/venue.ts and chog/set.ts).
 */
import { newMood, type CrowdMood } from "../crowd/mood";
import { STANCE_X } from "./palette";
import { CHOG_HOP, ROPE, ropeHop, type Hop } from "./ropes";

/* ── the venue's layout (shared with the set that builds it) ──────────────────────────────────── */

export const FLOOR_Y = -0.5;

export const AISLE = {
  /** the cut through the stands: half-angle (rad) round the back of the ring */
  halfAngle: 0.21,
  /** the walkway: half-width, where it starts (the tunnel mouth) and ends (behind the ring) */
  halfWidth: 0.5,
  mouthZ: -4.85,
  endZ: -2.05,
  /** the tunnel: its mouth, depth, half-width and height (above the floor) */
  tunnelZ: -4.95,
  tunnelDepth: 0.5,
  tunnelHalfWidth: 0.62,
  tunnelHeight: 1.6,
  /** the big screen over the tunnel: centre and size */
  screen: { y: 2.05, z: -4.62, w: 2.5, h: 1.25 },
} as const;

/**
 * The ring steps at each back corner: centre line x (× corner side), bottom and top z, treads, and the
 * top tread's height (v0.6: a step under the canvas, deep enough to stand on behind the top rope: the
 * fighter springs from it over the rope, chog/ropes.ts CHOG_HOP).
 */
export const STEPS = { x: 1.08, z0: -2.24, z1: -1.58, n: 3, halfWidth: 0.26, top: -0.06 } as const;

/** where each fighter stands in its corner at the bell (the intro's first frame: chog/pose.ts corner()) */
export const CORNER_SPOT = { x: STANCE_X + 0.8, z: -0.78 } as const;
/** the corner pose's body yaw away from the fight line, toward the camera (pose.ts corner(): turn 1.3) */
export const CORNER_TURN = 1.3;

/* ── the clock ────────────────────────────────────────────────────────────────────────────────── */

export const ENTRANCE = {
  /** the walk-outs fill the last 25 s of betting */
  windowMs: 25_000,
  /** a stale bell (no show arrived this long after it) counts as unknown */
  staleMs: 15_000,
  /** house lights down; the fighters are hidden once it is dark */
  darkMs: [0, 1100],
  hideAt: 900,
  /** the screen, the beams and the first pyro come up: "it's fight night" */
  stingAt: 1200,
  pyroAt: 1900,
  /** each fighter's walk starts here (red corner first) and lasts walkMs */
  walkAt: [2600, 11_400],
  walkMs: 9800,
  /** after its walk, the fighter settles into the corner pose (the bell's first frame) */
  settleMs: 600,
  /** the corner takes the walk-out robe/towel/belt this long after the fighter is in its corner */
  robeOffMs: [1100, 1700],
  /** the ring lights back up, the face-off card */
  lightsUp: [21_200, 22_600],
  tapeAt: [21_600, 24_700],
  /** the ring lights while the fighters walk (fraction of full) */
  dimLevel: 0.18,
} as const;

/**
 * One fighter's walk, as timed beats from its walk start (ms): out of the tunnel, a pose under the
 * screen, down the aisle, along to its corner's steps, up them, over the top rope (v0.6: a hop from
 * the top step, chog/ropes.ts ropeHop; it was a duck through the ropes, 700 ms), a pose in the ring,
 * over to its corner. commentary/walkout.ts cues on posTop, aisle and climb's starts: keep them.
 */
export const WALK = {
  out: [0, 700],
  posTop: [700, 1700],
  aisle: [1700, 5000],
  along: [5000, 5900],
  climb: [5900, 6600],
  ropes: [6600, 7750],
  toPose: [7750, 8400],
  posRing: [8400, 9000],
  toCorner: [9000, 9800],
} as const;

export type Vec3 = { x: number; y: number; z: number };

/** the route for corner side `s` (0 red, left; 1 blue, right), as the beats' end points */
export function route(s: 0 | 1) {
  const sx = s === 0 ? -1 : 1;
  const F = FLOOR_Y;
  return {
    hidden: { x: 0, y: F, z: AISLE.tunnelZ - AISLE.tunnelDepth + 0.1 },
    top: { x: 0, y: F, z: AISLE.mouthZ + 0.1 },
    end: { x: 0, y: F, z: AISLE.endZ },
    foot: { x: sx * STEPS.x, y: F, z: STEPS.z0 - 0.08 },
    /** on the top step, set behind the back rope for the hop; landed inside */
    apron: { x: sx * STEPS.x, y: STEPS.top, z: -ROPE.line - CHOG_HOP.from },
    inside: { x: sx * STEPS.x, y: 0, z: -ROPE.line + CHOG_HOP.to },
    pose: { x: sx * 0.52, y: 0, z: -0.32 },
    corner: { x: sx * CORNER_SPOT.x, y: 0, z: CORNER_SPOT.z },
  };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** ease in and out of a walk (a step to get going, a step to stop) */
const walkEase = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u) * 0.35 + u * 0.65;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpV = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
const dist = (a: Vec3, b: Vec3) => Math.hypot(b.x - a.x, b.z - a.z);
const yawTo = (a: Vec3, b: Vec3) => Math.atan2(b.x - a.x, b.z - a.z);
/** shortest-way angle lerp */
export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export type Walker = {
  /** false: backstage (not drawn) */
  shown: boolean;
  /** where the body is (feet), and the way it faces (rad, atan2(x, z): 0 faces the camera) */
  at: Vec3;
  yaw: number;
  /** 0..1 how much it is walking (legs and arms swing), and the distance walked (the stride's phase) */
  gait: number;
  stride: number;
  /** 0..1: climbing the steps (high knees), arms up for the crowd */
  climb: number;
  pose: number;
  /**
   * over the top rope (WALK.ropes; else null): `at` is then the ground under the body (the top step
   * to the canvas) and the feet are `vault.h` above it; the rest drives the body (ropes.ts vaultPose)
   */
  vault: Hop | null;
  /** 0..1 handing off to the in-ring corner pose (1: exactly the bell's first frame) */
  ring: number;
  /** 0..1 still wearing / carrying the walk-out item */
  robe: number;
};

const NOT_YET: Walker = { shown: false, at: { x: 0, y: FLOOR_Y, z: -5.5 }, yaw: 0, gait: 0, stride: 0, climb: 0, pose: 0, vault: null, ring: 0, robe: 1 };

/** the body yaw a fighter ends its walk with: its corner pose's (turned toward the camera) */
export const cornerYaw = (s: 0 | 1) => (s === 0 ? Math.PI / 2 - CORNER_TURN : -Math.PI / 2 + CORNER_TURN);

/**
 * One fighter at `t` ms since its walk started (negative: still backstage). Pure: the distance
 * walked is a closed form of the beats, so the stride never drifts.
 */
export function walkerAt(s: 0 | 1, t: number): Walker {
  if (t < 0) return { ...NOT_YET, at: { ...NOT_YET.at } };
  const R = route(s);
  const w: Walker = { shown: true, at: { ...R.hidden }, yaw: 0, gait: 0, stride: 0, climb: 0, pose: 0, vault: null, ring: 0, robe: 1 };
  const legs: [readonly [number, number], Vec3, Vec3][] = [
    [WALK.out, R.hidden, R.top],
    [WALK.aisle, R.top, R.end],
    [WALK.along, R.end, R.foot],
    [WALK.climb, R.foot, R.apron],
    [WALK.ropes, R.apron, R.inside],
    [WALK.toPose, R.inside, R.pose],
    [WALK.toCorner, R.pose, R.corner],
  ];
  // the legs walked so far, in order: a closed form for the stride's phase
  let walked = 0;
  for (const [span, a, b] of legs) {
    const len = dist(a, b) + Math.abs(b.y - a.y) * 0.6;
    if (t >= span[1]) {
      walked += len;
      continue;
    }
    if (t < span[0]) break;
    const u = (t - span[0]) / (span[1] - span[0]);
    const e = walkEase(u);
    w.at = lerpV(a, b, e);
    w.stride = walked + len * e;
    w.gait = smooth(0, 0.12, u) * (1 - smooth(0.88, 1, u));
    w.yaw = yawTo(a, b);
    if (span === WALK.climb) {
      // up the steps: the height follows the horizontal progress, high knees on the way
      w.at.y = lerp(FLOOR_Y, STEPS.top, smooth(0.05, 0.95, e));
      w.climb = Math.sin(u * Math.PI);
    }
    if (span === WALK.ropes) {
      // over the top rope: set, spring, over, land (ropes.ts); the ground under it goes from the top step to the canvas
      const h = ropeHop(u, CHOG_HOP);
      w.at = { x: a.x, y: lerp(a.y, b.y, h.k), z: -ROPE.line + h.d };
      w.stride = walked + len * h.k;
      w.gait = 0;
      w.vault = h;
    }
    return finishWalk(s, t, w);
  }
  // the standing beats: the poses and the end
  w.stride = walked;
  if (t < WALK.aisle[0]) {
    // under the screen: arms up to the crowd, facing the ring
    w.at = { ...R.top };
    w.yaw = 0;
    w.pose = smooth(WALK.posTop[0], WALK.posTop[0] + 260, t) * (1 - smooth(WALK.posTop[1] - 260, WALK.posTop[1], t));
  } else if (t >= WALK.posRing[0] && t < WALK.posRing[1]) {
    w.at = { ...R.pose };
    w.yaw = 0;
  } else {
    w.at = { ...R.corner };
    w.yaw = cornerYaw(s);
  }
  return finishWalk(s, t, w);
}

function finishWalk(s: 0 | 1, t: number, w: Walker): Walker {
  // ease the heading round each turn of the route instead of snapping to the next leg's
  const R = route(s);
  if (t >= WALK.toCorner[0] && t < WALK.toCorner[1]) {
    // the last steps into the corner turn to face out
    const u = (t - WALK.toCorner[0]) / (WALK.toCorner[1] - WALK.toCorner[0]);
    w.yaw = lerpAngle(lerpAngle(0, yawTo(R.pose, R.corner), smooth(0, 0.3, u)), cornerYaw(s), smooth(0.55, 1, u));
  } else if (t >= WALK.toPose[0] && t < WALK.toPose[1]) {
    const u = (t - WALK.toPose[0]) / (WALK.toPose[1] - WALK.toPose[0]);
    w.yaw = lerpAngle(yawTo(R.inside, R.pose), 0, smooth(0.6, 1, u));
  } else if (t >= WALK.along[0] && t < WALK.along[0] + 350) {
    w.yaw = lerpAngle(0, yawTo(R.end, R.foot), smooth(0, 350, t - WALK.along[0]));
  } else if (t >= WALK.climb[0] && t < WALK.climb[0] + 300) {
    w.yaw = lerpAngle(yawTo(R.end, R.foot), 0, smooth(0, 300, t - WALK.climb[0]));
  }
  // in the ring, arms up to the crowd: up over the last steps to the spot, down before the walk to the corner
  if (t >= WALK.posRing[0] - 150 && t < WALK.posRing[1]) w.pose = smooth(WALK.posRing[0] - 150, WALK.posRing[0] + 150, t) * (1 - smooth(WALK.posRing[1] - 280, WALK.posRing[1], t));
  const done = t - WALK.toCorner[1];
  w.ring = smooth(0, ENTRANCE.settleMs, done);
  w.robe = 1 - smooth(ENTRANCE.robeOffMs[0], ENTRANCE.robeOffMs[1], done);
  return w;
}

/* ── the whole pre-show ───────────────────────────────────────────────────────────────────────── */

export type PreShot =
  /** the normal betting camera */
  | "betting"
  /** the hall from high at the front: the ring, the aisle, the screen */
  | "venue"
  /** on the tunnel mouth under the screen */
  | "tunnel"
  /** a crane over the ring, tracking a fighter down the aisle */
  | "aisle"
  /** the steps at the corner and the ropes */
  | "steps"
  /** the fighter playing to the crowd in the ring */
  | "ringPose"
  /** both in their corners: the bell's opening frame */
  | "faceoff";

export type PreFrame = {
  /** ms into the window (negative: before it, the calm fight-night room) */
  u: number;
  /** the walk-outs are on (or holding at the bell) */
  on: boolean;
  /** the room's lights: the ring's key/rims (1 full), the house (crowd spill), the beams and the screen */
  ring: number;
  house: number;
  beams: number;
  screen: number;
  /** which fighter the follow spot and the camera are on (-1: none) */
  focus: -1 | 0 | 1;
  /** the follow spot's strength 0..1 */
  follow: number;
  walkers: [Walker, Walker];
  shot: { kind: PreShot; focus: -1 | 0 | 1; since: number; key: number };
  /** what the big screen shows */
  board: { mode: "idle" | "sting" | "fighter" | "vs"; who: -1 | 0 | 1 };
  /** the broadcast plates: a lower third for a walker (who, 0..1), the tale of the tape (0..1) */
  third: { who: -1 | 0 | 1; a: number };
  tape: number;
  /** pyro: the age (ms) of the latest burst at the tunnel and from the ring posts (-1: none on) */
  pyroTunnel: number;
  pyroRing: number;
  /** the fighters have left the ring in the dark (between the calm room and the walks) */
  gone: boolean;
};

/** time to the bell → ms into the window, or null when there's nothing to stage (no bell, stale) */
export function windowMs(toBell: number | null): number | null {
  if (toBell === null || !Number.isFinite(toBell)) return null;
  if (toBell < -ENTRANCE.staleMs) return null;
  return ENTRANCE.windowMs - Math.max(0, toBell);
}

/**
 * The pre-show at `toBell` ms before the bell (null: unknown, e.g. solo play: the calm room).
 * Past the bell with no show yet it holds the bell's first frame.
 */
export function preShowAt(toBell: number | null): PreFrame {
  const w = windowMs(toBell);
  const u = w ?? -1;
  const f: PreFrame = {
    u,
    on: u >= 0,
    ring: 1,
    house: 1,
    beams: 0,
    screen: 0,
    focus: -1,
    follow: 0,
    walkers: [walkerAt(0, -1), walkerAt(1, -1)],
    shot: { kind: "betting", focus: -1, since: 0, key: -1 },
    board: { mode: "idle", who: -1 },
    third: { who: -1, a: 0 },
    tape: 0,
    pyroTunnel: -1,
    pyroRing: -1,
    gone: false,
  };
  if (u < 0) return f;
  const E = ENTRANCE;
  const dark = smooth(E.darkMs[0], E.darkMs[1], u);
  const up = smooth(E.lightsUp[0], E.lightsUp[1], u);
  // the ring: down for the walk-outs, back up for the face-off
  f.ring = u < E.stingAt ? 1 - (1 - 0.08) * dark : lerp(lerp(0.08, E.dimLevel, smooth(E.stingAt, E.stingAt + 600, u)), 1, up);
  f.house = u < E.stingAt ? 1 - 0.75 * dark : lerp(0.45, 1, up);
  f.beams = smooth(E.stingAt, E.stingAt + 500, u) * (1 - smooth(E.lightsUp[0], E.lightsUp[1] + 400, u));
  f.screen = smooth(E.stingAt - 200, E.stingAt + 200, u);
  f.gone = u >= E.hideAt;
  const t0 = u - E.walkAt[0];
  const t1 = u - E.walkAt[1];
  f.walkers = [walkerAt(0, t0), walkerAt(1, t1)];
  // who the show is on: the one walking (the blue corner from its start)
  f.focus = t1 >= 0 ? 1 : t0 >= 0 ? 0 : -1;
  const ft = f.focus === 1 ? t1 : t0;
  f.follow = f.focus >= 0 ? smooth(0, 250, ft) * (1 - smooth(WALK.toCorner[0], WALK.toCorner[1] + 400, ft)) * (1 - up) : 0;
  // the screen: the sting, each fighter's card while it walks, then the match-up
  if (u >= E.lightsUp[0] - 800) f.board = { mode: "vs", who: -1 };
  else if (f.focus >= 0) f.board = { mode: "fighter", who: f.focus };
  else if (u >= E.stingAt - 200) f.board = { mode: "sting", who: -1 };
  // the lower third: name and corner while each one comes out and walks the aisle
  if (f.focus >= 0) f.third = { who: f.focus, a: smooth(WALK.posTop[0], WALK.posTop[0] + 300, ft) * (1 - smooth(WALK.along[0], WALK.along[0] + 300, ft)) };
  f.tape = smooth(E.tapeAt[0], E.tapeAt[0] + 350, u) * (1 - smooth(E.tapeAt[1] - 350, E.tapeAt[1], u));
  // pyro: a burst at the sting, at each appearance in the tunnel, and from the ring posts at each pose in the ring
  if (f.focus >= 0 && ft < 4000) f.pyroTunnel = ft;
  else if (u >= E.pyroAt && f.focus < 0) f.pyroTunnel = u - E.pyroAt;
  for (const t of [t0, t1]) if (t >= WALK.posRing[0] && t < WALK.posRing[0] + 4000) f.pyroRing = t - WALK.posRing[0];
  f.shot = shotOf(u, t0, t1);
  return f;
}

const SHOT_KEY: Record<PreShot, number> = { betting: -1, venue: 5000, tunnel: 5010, aisle: 5020, steps: 5030, ringPose: 5040, faceoff: 0 };

/** the pre-show's cut list (pure in the window clock); "faceoff" shares the intro's key, so the bell doesn't cut */
function shotOf(u: number, t0: number, t1: number): PreFrame["shot"] {
  const E = ENTRANCE;
  const mk = (kind: PreShot, focus: -1 | 0 | 1, since: number) => ({ kind, focus, since, key: kind === "faceoff" || kind === "betting" ? SHOT_KEY[kind] : SHOT_KEY[kind] + focus + 1 });
  if (u < E.stingAt) return mk("betting", -1, u);
  if (t0 < 0) return mk("venue", -1, u - E.stingAt);
  const blueOn = t1 >= 0;
  const t = blueOn ? t1 : t0;
  const who: 0 | 1 = blueOn ? 1 : 0;
  // the blue corner heading to its corner ends the walks: from there it's the face-off framing
  if (blueOn && t >= WALK.toCorner[0]) return mk("faceoff", -1, t - WALK.toCorner[0]);
  if (t < WALK.aisle[0]) return mk("tunnel", who, t);
  if (t < WALK.along[0]) return mk("aisle", who, t - WALK.aisle[0]);
  if (t < WALK.toPose[0]) return mk("steps", who, t - WALK.along[0]);
  return mk("ringPose", who, t - WALK.toPose[0]);
}

/* ── the crowd during the walk-outs ───────────────────────────────────────────────────────────── */

/**
 * The crowd for the pre-show (Chog only; before the window, the betting murmur): the lights go
 * down and the room buzzes, phones come up and stay up, everyone on their feet as each fighter
 * appears and again as it plays to them from the ring, camera flashes all the way.
 */
export function entranceMood(f: PreFrame, o: CrowdMood = newMood()): CrowdMood {
  const m = newMood();
  m.energy = 0.2;
  m.stand = 0.04;
  if (f.u < 0) return Object.assign(o, m);
  const u = f.u;
  const dark = smooth(0, ENTRANCE.darkMs[1], u);
  m.energy = 0.2 + 0.3 * dark;
  m.stand = 0.04 + 0.2 * dark;
  m.phones = 0.5 * dark;
  m.lean = 0.25 * dark;
  m.clap = 0.2 * dark;
  if (u >= ENTRANCE.stingAt) {
    const s = smooth(ENTRANCE.stingAt, ENTRANCE.stingAt + 700, u);
    m.energy += 0.25 * s;
    m.phones = Math.max(m.phones, 0.85 * s);
    m.flash = 0.5 * s;
    m.stand += 0.2 * s;
  }
  for (const t of [u - ENTRANCE.walkAt[0], u - ENTRANCE.walkAt[1]]) {
    if (t < 0) continue;
    // a pop when the fighter appears, a roar for the pose in the ring
    const appear = smooth(0, 400, t) * (1 - smooth(WALK.aisle[0], WALK.along[1], t));
    const ring = smooth(WALK.posRing[0] - 200, WALK.posRing[0] + 300, t) * (1 - smooth(WALK.posRing[1], WALK.posRing[1] + 1500, t));
    m.energy += 0.35 * appear + 0.45 * ring;
    m.stand += 0.4 * appear + 0.5 * ring;
    m.arms += 0.3 * appear + 0.55 * ring;
    m.flash += 0.35 * appear + 0.4 * ring;
    m.wave += 0.3 * appear + 0.25 * ring;
    m.clap += 0.25 * ring;
  }
  // the face-off: on their feet, the buzz before the bell
  const fo = smooth(ENTRANCE.lightsUp[0], ENTRANCE.lightsUp[1], u);
  m.stand = Math.max(m.stand, 0.55 * fo);
  m.lean = Math.max(m.lean, 0.45 * fo);
  m.energy = Math.max(m.energy, 0.6 * fo);
  m.energy = Math.min(1.3, m.energy);
  for (const k of ["stand", "arms", "clap", "hands", "wave", "beat", "phones", "flash", "lean", "boo"] as const) m[k] = clamp01(m[k]);
  return Object.assign(o, m);
}
