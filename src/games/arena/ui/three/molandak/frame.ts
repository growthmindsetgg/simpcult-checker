/**
 * One snapshot of the show per rendered frame, computed once (before every other frame callback)
 * from `arenaShow` and read by the racers, the camera, the lights and the effects.
 */
import type { RaceScript } from "../../../engine";
import { arenaShow } from "../../showStore";
import { LANES, crossMs, gateOpenT, lanesAt, speedsAt, START_X } from "./layout";

export type ShowFrame = {
  /** frame clock (s) for idle motion, and its clamped delta */
  t: number;
  dt: number;
  /** a race round is on stage */
  round: boolean;
  /** ms into the show (-1 while betting) */
  ms: number;
  script: RaceScript | null;
  /** identity of the round (its start time), to tell rounds apart */
  roundId: number;
  x: number[];
  v: number[];
  /** finishing place per lane once crossed, else -1 */
  place: number[];
  /** ms each lane crosses the line */
  cross: number[];
  /** 0..1 how open the gate is */
  gate: number;
  winner: number;
  won: boolean;
  /** seconds since the winner crossed, -1 before */
  celebrate: number;
  phase: "betting" | "intro" | "run" | "finish";
  pick: number;
};

export function makeFrame(): ShowFrame {
  return {
    t: 0,
    dt: 0,
    round: false,
    ms: -1,
    script: null,
    roundId: 0,
    x: new Array(LANES).fill(START_X),
    v: new Array(LANES).fill(0),
    place: new Array(LANES).fill(-1),
    cross: new Array(LANES).fill(Infinity),
    gate: 0,
    winner: -1,
    won: false,
    celebrate: -1,
    phase: "betting",
    pick: -1,
  };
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
    f.gate = 0;
    f.winner = -1;
    f.won = false;
    f.celebrate = -1;
    f.phase = "betting";
    f.place.fill(-1);
    f.cross.fill(Infinity);
    f.v.fill(0);
    f.x.fill(START_X);
    return;
  }
  const ms = arenaShow.elapsed();
  f.round = true;
  f.ms = ms;
  f.script = s;
  f.roundId = r.startedAt;
  f.winner = r.winner;
  f.won = r.won;
  const fr = lanesAt(s, ms, f.x);
  speedsAt(s, ms, f.v);
  f.phase = fr.phase;
  f.place.fill(-1);
  fr.finished.forEach((lane, k) => (f.place[lane] = k));
  for (let i = 0; i < LANES; i++) f.cross[i] = crossMs(s, i);
  f.gate = gateOpenT(ms);
  const wc = f.cross[r.winner];
  f.celebrate = ms >= wc ? (ms - wc) / 1000 : -1;
}
