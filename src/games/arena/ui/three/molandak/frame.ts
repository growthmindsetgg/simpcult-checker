/**
 * One snapshot of the show per rendered frame, computed once (before every other frame callback)
 * from `arenaShow` and read by the racers, the camera, the lights, the effects and the HUD.
 */
import type { RaceScript } from "../../../engine";
import { arenaShow } from "../../showStore";
import { LANES, S_START, bendAt, distancesAt, gateD, gateOf, makePoint, orderOf, pathAt, planOf, speedsAt, yawOf } from "./layout";
import { lateralAt, makeLatFrame } from "./lateral";
import { shotAt, storyOf, type Story } from "./story";

export type ShowFrame = {
  /** frame clock (s) for idle motion, and its clamped delta */
  t: number;
  dt: number;
  /** a race round is on stage */
  round: boolean;
  /** ms into the show (-1 while betting) */
  ms: number;
  /**
   * the moment the pictures show: the show clock, except that a close finish freezes on the line
   * (then creeps on in slow motion) through the photo shot, snapping back on the cut to the winner
   */
  vms: number;
  /** 1 while the photo-finish frame is frozen */
  freeze: number;
  /** animation clock for fidgets, blinks and quills: the frame clock, held while frozen */
  at: number;
  script: RaceScript | null;
  story: Story | null;
  /** distance round the rail from the post (m), lateral offset from the rail, world position, heading */
  s: number[];
  d: number[];
  px: number[];
  pz: number[];
  yaw: number[];
  /** 0..1 how hard each lane is leaning into a bend */
  bend: number[];
  v: number[];
  /** lateral speed (m/s, + outward), 0..1 being shoved by a neighbour, effort -1 tiring … +1 driving */
  vd: number[];
  push: number[];
  effort: number[];
  /** finishing place per lane once crossed, else -1 */
  place: number[];
  /** ms each lane crosses the line */
  cross: number[];
  /** running order, lane indices first to last */
  order: number[];
  /** 0..1 gate doors open, 0..1 the gate sunk into the track */
  gate: number;
  gateSink: number;
  /** the run has begun, and when it does (show ms) */
  started: boolean;
  runStart: number;
  winner: number;
  won: boolean;
  /** seconds since the winner crossed, -1 before (show clock; `vcelebrate` on the pictures' clock) */
  celebrate: number;
  vcelebrate: number;
  phase: "betting" | "intro" | "run" | "finish";
  pick: number;
  /** the lineup's names (lane order), for the HUD */
  names: string[];
  colors: { body: string; accent: string }[];
};

const pt = makePoint();
const lat = makeLatFrame();

/**
 * the finish: the picture freezes as the winner's nose hits the line (longer for a close one),
 * then creeps on in slow motion until the cut to the winner
 */
const FREEZE_MS = 420;
const FREEZE_CLOSE_MS = 700;
const CLOSE_MARGIN = 1;
const SLOWMO = 0.25;

export function makeFrame(): ShowFrame {
  const f: ShowFrame = {
    t: 0,
    dt: 0,
    round: false,
    ms: -1,
    vms: -1,
    freeze: 0,
    at: 0,
    script: null,
    story: null,
    s: new Array(LANES).fill(S_START),
    d: new Array(LANES).fill(0),
    px: new Array(LANES).fill(0),
    pz: new Array(LANES).fill(0),
    yaw: new Array(LANES).fill(0),
    bend: new Array(LANES).fill(0),
    v: new Array(LANES).fill(0),
    vd: new Array(LANES).fill(0),
    push: new Array(LANES).fill(0),
    effort: new Array(LANES).fill(0),
    place: new Array(LANES).fill(-1),
    cross: new Array(LANES).fill(Infinity),
    order: Array.from({ length: LANES }, (_, i) => i),
    gate: 0,
    gateSink: 0,
    started: false,
    runStart: 1000,
    winner: -1,
    won: false,
    celebrate: -1,
    vcelebrate: -1,
    phase: "betting",
    pick: -1,
    names: [],
    colors: [],
  };
  placeAll(f);
  return f;
}

function placeAll(f: ShowFrame) {
  for (let i = 0; i < LANES; i++) {
    pathAt(f.s[i], f.d[i], pt);
    f.px[i] = pt.x;
    f.pz[i] = pt.z;
    // heading: along the track, turned a touch (at most ~15°) into a lane change
    const turn = Math.max(-0.27, Math.min(0.27, Math.atan2(f.vd[i], Math.max(2.5, f.v[i]))));
    f.yaw[i] = yawOf(pt) - turn;
    f.bend[i] = bendAt(f.s[i]);
  }
}

/** dev only: `window.__molandak = { pin: ms }` holds the show clock there (and exposes the frame) */
function devPin(): number | undefined {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return undefined;
  const d = (window as unknown as { __molandak?: { pin?: number } }).__molandak;
  return typeof d?.pin === "number" ? d.pin : undefined;
}

export function updateFrame(f: ShowFrame, t: number, dt: number) {
  f.t = t;
  f.dt = Math.min(dt, 0.1);
  if (f.freeze < 1) f.at += f.dt;
  const st = arenaShow.get();
  f.pick = st.pick;
  const r = st.round;
  const s = r && r.script.kind === "race" && r.script.splits.length === LANES ? r.script : null;
  if (!r || !s) {
    f.round = false;
    f.ms = -1;
    f.vms = -1;
    f.freeze = 0;
    f.script = null;
    f.story = null;
    f.gate = 0;
    f.gateSink = 0;
    f.started = false;
    f.winner = -1;
    f.won = false;
    f.celebrate = -1;
    f.vcelebrate = -1;
    f.phase = "betting";
    f.place.fill(-1);
    f.cross.fill(Infinity);
    f.v.fill(0);
    f.vd.fill(0);
    f.push.fill(0);
    f.effort.fill(0);
    f.s.fill(S_START);
    for (let i = 0; i < LANES; i++) {
      f.d[i] = gateD(i);
      f.order[i] = i;
    }
    placeAll(f);
    if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
      const w = window as unknown as { __molandak?: { frame?: ShowFrame; show?: typeof arenaShow } };
      w.__molandak = { ...w.__molandak, frame: f, show: arenaShow };
    }
    return;
  }
  const ms = devPin() ?? arenaShow.elapsed();
  const plan = planOf(s);
  f.round = true;
  f.ms = ms;
  f.script = s;
  f.story = storyOf(s, r.winner, r.speed > 1);
  f.runStart = plan.runStart;
  f.winner = r.winner;
  f.won = r.won;
  const wc0 = plan.cross[r.winner] ?? Infinity;
  // the photo finish (a pure function of the show clock: the show is no longer, the result the same)
  let vms = ms;
  f.freeze = 0;
  if (r.speed <= 1 && ms >= wc0 && shotAt(f.story, ms).kind === "photo") {
    const hold = f.story.margin < CLOSE_MARGIN ? FREEZE_CLOSE_MS : FREEZE_MS;
    const x = ms - wc0;
    vms = wc0 + (x < hold ? 0 : (x - hold) * SLOWMO);
    f.freeze = x < hold ? 1 : 0;
  }
  f.vms = vms;
  const fr = distancesAt(s, vms, f.s);
  speedsAt(s, vms, f.v);
  lateralAt(s, vms, lat);
  f.phase = fr.phase;
  f.started = ms >= plan.runStart;
  f.place.fill(-1);
  fr.finished.forEach((lane, k) => (f.place[lane] = k));
  for (let i = 0; i < LANES; i++) {
    f.cross[i] = plan.cross[i];
    f.d[i] = lat.d[i];
    f.vd[i] = lat.vd[i];
    f.push[i] = lat.push[i];
    f.effort[i] = lat.effort[i];
  }
  orderOf(f.s, fr.finished, f.order);
  placeAll(f);
  const g = gateOf(s, vms);
  f.gate = g.open;
  f.gateSink = g.sink;
  const wc = f.cross[r.winner];
  f.celebrate = ms >= wc ? (ms - wc) / 1000 : -1;
  f.vcelebrate = vms >= wc ? (vms - wc) / 1000 : -1;
  if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    const w = window as unknown as { __molandak?: { frame?: ShowFrame; show?: typeof arenaShow } };
    w.__molandak = w.__molandak ?? {};
    w.__molandak.frame = f;
    w.__molandak.show = arenaShow;
  }
}
