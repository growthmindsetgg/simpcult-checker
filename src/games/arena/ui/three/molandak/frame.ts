/**
 * One snapshot of the show per rendered frame, computed once (before every other frame callback)
 * from `arenaShow` and read by the racers, the camera, the lights, the effects and the HUD.
 *
 * The field is the race's (2–MAX_FIELD runners): while betting, the lineup on stage; during a
 * round, the script's. Every per-lane array is MAX_FIELD long; only the first `n` are live.
 */
import type { Lineup, RaceScript } from "../../../engine";
import { arenaShow } from "../../showStore";
import { LANES, MAX_FIELD, S_START, bendAt, distancesAt, fieldOf, gateD, gateOf, makePoint, orderOf, pathAt, planOf, speedsAt, yawOf } from "./layout";
import { lateralAt, makeLatFrame } from "./lateral";
import { feteAt, photoAt, photoPlanOf, resultOut, type PhotoPlan, type PhotoState } from "./photo";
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
  /** runners in the race (the lineup's field while betting); per-lane arrays are live up to here */
  n: number;
  /** a photo finish (v4 `photo`): its plan, and where it is now (null outside a photo race) */
  photo: PhotoPlan | null;
  photoNow: PhotoState | null;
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
  /** the result is out: always, bar a photo before the judge's call (until then nothing may single the winner out) */
  called: boolean;
  /** seconds since the result came out (the winner's crossing; a photo: the judge's call), -1 before: the celebrations run on it */
  fete: number;
  phase: "betting" | "intro" | "run" | "finish";
  /** the lead pick (-1: none), and every runner the player backs (the lead first; up to 3) */
  pick: number;
  picks: number[];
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
    n: LANES,
    photo: null,
    photoNow: null,
    s: new Array(MAX_FIELD).fill(S_START),
    d: new Array(MAX_FIELD).fill(0),
    px: new Array(MAX_FIELD).fill(0),
    pz: new Array(MAX_FIELD).fill(0),
    yaw: new Array(MAX_FIELD).fill(0),
    bend: new Array(MAX_FIELD).fill(0),
    v: new Array(MAX_FIELD).fill(0),
    vd: new Array(MAX_FIELD).fill(0),
    push: new Array(MAX_FIELD).fill(0),
    effort: new Array(MAX_FIELD).fill(0),
    place: new Array(MAX_FIELD).fill(-1),
    cross: new Array(MAX_FIELD).fill(Infinity),
    order: Array.from({ length: LANES }, (_, i) => i),
    gate: 0,
    gateSink: 0,
    started: false,
    runStart: 1000,
    winner: -1,
    won: false,
    celebrate: -1,
    vcelebrate: -1,
    called: false,
    fete: -1,
    phase: "betting",
    pick: -1,
    picks: [],
    names: [],
    colors: [],
  };
  placeAll(f);
  return f;
}

function placeAll(f: ShowFrame) {
  for (let i = 0; i < f.n; i++) {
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

/** the lineup's names and silks, rebuilt only when the lineup changes */
let castOf: { lineup: Lineup | null; names: string[]; colors: { body: string; accent: string }[] } = { lineup: null, names: [], colors: [] };

/**
 * The runners the player backs (up to 3, only real lanes): `picks`, the lead `pick` first when it's
 * one of them. A `pick` that isn't in `picks` is a card being looked at, not a runner you have
 * points on, so it never gets the YOUR PICK marks. No `picks` at all (a staged show): the `pick`.
 */
export function picksOf(pick: number, picks: readonly number[] | undefined, n: number, out: number[]) {
  out.length = 0;
  const lane = (p: number) => Number.isInteger(p) && p >= 0 && p < n;
  if (lane(pick) && (!picks || picks.includes(pick))) out.push(pick);
  if (picks) for (const p of picks) if (lane(p) && !out.includes(p) && out.length < 3) out.push(p);
  return out;
}

export function updateFrame(f: ShowFrame, t: number, dt: number) {
  f.t = t;
  f.dt = Math.min(dt, 0.1);
  if (f.freeze < 1) f.at += f.dt;
  const st = arenaShow.get();
  const r = st.round;
  const s = r && r.script.kind === "race" && fieldOf(r.script) >= 1 && fieldOf(r.script) <= MAX_FIELD ? r.script : null;
  // the cast: the lineup on stage (the scene's stand-in names until one arrives)
  const lineup = st.lineup && st.lineup.game === "molandak-race" && st.lineup.entrants.length <= MAX_FIELD ? st.lineup : null;
  if (lineup && castOf.lineup !== lineup) castOf = { lineup, names: lineup.entrants.map((e) => e.name), colors: lineup.entrants.map((e) => e.colors) };
  if (lineup) {
    f.names = castOf.names;
    f.colors = castOf.colors;
  }
  const n = s ? fieldOf(s) : lineup ? lineup.entrants.length : Math.min(MAX_FIELD, f.names.length || LANES);
  if (n !== f.n) {
    f.n = n;
    f.order.length = n;
    for (let i = 0; i < n; i++) f.order[i] = i;
  }
  f.pick = st.pick >= 0 && st.pick < n ? st.pick : -1;
  picksOf(st.pick, st.picks, n, f.picks);
  if (!r || !s) {
    f.round = false;
    f.ms = -1;
    f.vms = -1;
    f.freeze = 0;
    f.script = null;
    f.story = null;
    f.photo = null;
    f.photoNow = null;
    f.gate = 0;
    f.gateSink = 0;
    f.started = false;
    f.winner = -1;
    f.won = false;
    f.celebrate = -1;
    f.vcelebrate = -1;
    f.called = false;
    f.fete = -1;
    f.phase = "betting";
    f.place.fill(-1);
    f.cross.fill(Infinity);
    f.v.fill(0);
    f.vd.fill(0);
    f.push.fill(0);
    f.effort.fill(0);
    f.s.fill(S_START);
    for (let i = 0; i < n; i++) {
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
  // the finish (a pure function of the show clock: the show is no longer, the result the same).
  // A photo (v4 `photo`) is staged by photo.ts: a longer freeze on the line, the print, the call.
  // Any other finish freezes briefly on the line through the story's finish shot.
  let vms = ms;
  f.freeze = 0;
  f.photo = photoPlanOf(s, r.winner);
  f.photoNow = f.photo ? photoAt(f.photo, ms, r.speed <= 1) : null;
  if (f.photoNow) {
    vms = f.photoNow.vms;
    f.freeze = f.photoNow.frozen ? 1 : 0;
  } else if (r.speed <= 1 && ms >= wc0 && shotAt(f.story, ms).kind === "photo") {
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
  for (let i = 0; i < n; i++) {
    f.cross[i] = plan.cross[i];
    f.d[i] = lat.d[i];
    f.vd[i] = lat.vd[i];
    f.push[i] = lat.push[i];
    f.effort[i] = lat.effort[i];
  }
  orderOf(f.s, fr.finished, f.order, n);
  placeAll(f);
  const g = gateOf(s, vms);
  f.gate = g.open;
  f.gateSink = g.sink;
  const wc = f.cross[r.winner];
  f.celebrate = ms >= wc ? (ms - wc) / 1000 : -1;
  f.vcelebrate = vms >= wc ? (vms - wc) / 1000 : -1;
  f.called = resultOut(f.photo, ms);
  f.fete = feteAt(f.photo, wc, ms);
  if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    const w = window as unknown as { __molandak?: { frame?: ShowFrame; show?: typeof arenaShow } };
    w.__molandak = w.__molandak ?? {};
    w.__molandak.frame = f;
    w.__molandak.show = arenaShow;
  }
}
