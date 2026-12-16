/**
 * One snapshot of the show per rendered frame, computed once (before every other frame callback)
 * from `arenaShow` and read by the racers, the camera, the lights, the effects and the HUD.
 */
import type { RaceScript } from "../../../engine";
import { arenaShow } from "../../showStore";
import { LANES, S_START, bendAt, distancesAt, gateD, gateOf, laneD, makePoint, orderOf, pathAt, planOf, speedsAt, yawOf } from "./layout";
import { storyOf, type Story } from "./story";

export type ShowFrame = {
  /** frame clock (s) for idle motion, and its clamped delta */
  t: number;
  dt: number;
  /** a race round is on stage */
  round: boolean;
  /** ms into the show (-1 while betting) */
  ms: number;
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
  /** seconds since the winner crossed, -1 before */
  celebrate: number;
  phase: "betting" | "intro" | "run" | "finish";
  pick: number;
  /** the lineup's names (lane order), for the HUD */
  names: string[];
  colors: { body: string; accent: string }[];
};

const pt = makePoint();

export function makeFrame(): ShowFrame {
  const f: ShowFrame = {
    t: 0,
    dt: 0,
    round: false,
    ms: -1,
    script: null,
    story: null,
    s: new Array(LANES).fill(S_START),
    d: new Array(LANES).fill(0),
    px: new Array(LANES).fill(0),
    pz: new Array(LANES).fill(0),
    yaw: new Array(LANES).fill(0),
    bend: new Array(LANES).fill(0),
    v: new Array(LANES).fill(0),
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
    f.yaw[i] = yawOf(pt);
    f.bend[i] = bendAt(f.s[i]);
  }
}

export function updateFrame(f: ShowFrame, t: number, dt: number) {
  f.t = t;
  f.dt = Math.min(dt, 0.1);
  const st = arenaShow.get();
  f.pick = st.pick;
  const r = st.round;
  const s = r && r.script.kind === "race" && r.script.splits.length === LANES ? r.script : null;
  if (!r || !s) {
    f.round = false;
    f.ms = -1;
    f.script = null;
    f.story = null;
    f.gate = 0;
    f.gateSink = 0;
    f.started = false;
    f.winner = -1;
    f.won = false;
    f.celebrate = -1;
    f.phase = "betting";
    f.place.fill(-1);
    f.cross.fill(Infinity);
    f.v.fill(0);
    f.s.fill(S_START);
    for (let i = 0; i < LANES; i++) {
      f.d[i] = gateD(i);
      f.order[i] = i;
    }
    placeAll(f);
    return;
  }
  const ms = arenaShow.elapsed();
  const plan = planOf(s);
  f.round = true;
  f.ms = ms;
  f.script = s;
  f.story = storyOf(s, r.winner, r.speed > 1);
  f.runStart = plan.runStart;
  f.winner = r.winner;
  f.won = r.won;
  const fr = distancesAt(s, ms, f.s);
  speedsAt(s, ms, f.v);
  f.phase = fr.phase;
  f.started = ms >= plan.runStart;
  f.place.fill(-1);
  fr.finished.forEach((lane, k) => (f.place[lane] = k));
  for (let i = 0; i < LANES; i++) {
    f.cross[i] = plan.cross[i];
    f.d[i] = laneD(i, f.s[i]);
  }
  orderOf(f.s, fr.finished, f.order);
  placeAll(f);
  const g = gateOf(s, ms);
  f.gate = g.open;
  f.gateSink = g.sink;
  const wc = f.cross[r.winner];
  f.celebrate = ms >= wc ? (ms - wc) / 1000 : -1;
}
