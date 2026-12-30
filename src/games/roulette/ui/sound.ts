"use client";
/**
 * The table's sounds, all made in code with Web Audio (no files, nothing to license): ceramic chips,
 * the croupier's hand on the wheel and the wheel's own rumble, the ivory ball running the rim, its
 * drop, the brass it hits on the way, the pocket, and a cue for a win or a loss.
 *
 * The ball's flight is known the moment it's launched, so its whole sound is booked then, on the
 * audio clock, from the same numbers the picture runs on (`flightScore`):
 *  - the 3D wheel flies ballPlan.ts's closed-form plan: the roll's pitch and level are the plan's
 *    speed, and the fret clicks are its bounces. Only the brass deflector's place depends on the
 *    ball's path, so that one click is played live, when the wheel sees the hit (`tick(1)`);
 *  - the flat SVG wheel runs on Web Animations: the same curves are solved here for its speed, its
 *    drop and the moments the ball crosses its last frets.
 * A stage that drops frames, or is scrolled out of sight, keeps its sound in step either way.
 *
 * One AudioContext, made on the first tap (`unlock`), asleep while the tab is hidden or after the
 * page is left. Muted is remembered per browser.
 */
import { NORMAL, SHORT, type Timing } from "./ballPlan";
import { POCKETS } from "../config";
import { duck } from "../../../components/music/duck";
import { BELL, bezier, buffer, cutBus, heardAt, hiss, makeBus, motionStart, once, rng, struck, tone, type Bus } from "../../shared/fireworks";
import { quiet } from "../../blackjack/ui/quiet";

const MUTE_KEY = "simp-roulette-muted";
const LEVEL = 0.8;

let bus: Bus | null = null;
let muted = false;
let here = false;

// ── the flight, as numbers ──────────────────────────────────────────────────

export type Click = {
  /** seconds after the launch call */
  at: number;
  kind: "deflector" | "fret";
  /** 0..1 */
  force: number;
};
export type FlightScore = {
  /** the ball is rolling from `from` to `to` (s); `speed(t)` is 1 at a full-speed launch */
  from: number;
  to: number;
  speed(t: number): number;
  /** it leaves the rim */
  drop: number;
  clicks: Click[];
  /** it rests in the pocket */
  end: number;
};

/** the fastest launch (rad/s): speed 1 */
const TOP = NORMAL.w0;

const plans = new Map<Timing, FlightScore>();
/** the 3D wheel's flight. Its clock and its bounces are the same for every pocket. */
function planScore(T: Timing): FlightScore {
  const had = plans.get(T);
  if (had) return had;
  const drop = T.pickup + T.tau * Math.log(T.w0 / T.wDrop);
  const rattle = drop + T.drop;
  // where its hops touch down in the rattle (ballPlan's |sin(pi * hops * u^0.75)| at zero): the first
  // as it reaches the frets, the last is the pocket itself. Each falls from a lower hop than the one before
  const clicks: Click[] = [];
  for (let k = 0; k < T.hops; k++) {
    const u = (k / T.hops) ** (4 / 3);
    clicks.push({ at: rattle + T.rattle * u, kind: "fret", force: k === 0 ? 0.8 : 1 - 0.8 * u });
  }
  const score: FlightScore = {
    from: T.pickup,
    to: rattle,
    speed(t) {
      if (t < T.pickup || t > rattle) return 0;
      if (t <= drop) return (T.w0 * Math.exp(-(t - T.pickup) / T.tau)) / TOP;
      return (T.wDrop * (1 - (0.4 * (t - drop)) / T.drop)) / TOP;
    },
    drop,
    clicks,
    end: rattle + T.rattle,
  };
  plans.set(T, score);
  return score;
}

/** FlatWheel.tsx's animation: its lengths (s), turns (degrees) and easings */
export const FLAT = {
  long: { dur: 6.2, ball: 2520, rotor: 780 },
  short: { dur: 0.9, ball: 540, rotor: 240 },
  /** the drop starts at this share of an ease-in run */
  dropAt: 0.55,
} as const;

/** the ball's angle and the rotor's, degrees still to go, at `t` seconds into a flat flight */
export function flatAt(short: boolean, t: number) {
  const f = short ? FLAT.short : FLAT.long;
  const x = t / f.dur;
  return {
    ball: f.ball * (1 - bezier(0.2, 0.7, 0.3, 1, x)),
    rotor: f.rotor * (1 - bezier(0.15, 0.6, 0.25, 1, x)),
    /** 0 on the rim, 1 in the pocket */
    down: Math.max(0, (bezier(0.42, 0, 1, 1, x) - FLAT.dropAt) / (1 - FLAT.dropAt)),
  };
}

const flats = new Map<boolean, FlightScore>();
function flatScore(short: boolean): FlightScore {
  const had = flats.get(short);
  if (had) return had;
  const { dur } = short ? FLAT.short : FLAT.long;
  let drop = 0;
  const crossings: number[] = [];
  const seg = 360 / POCKETS;
  let before = Infinity;
  for (let t = 0; t <= dur; t += 0.001) {
    const p = flatAt(short, t);
    if (!drop && p.down > 0) drop = t;
    // the ball runs against the rotor: their gaps to the finish add up, and each fret sits half a pocket off
    const rel = Math.floor((p.ball + p.rotor) / seg + 0.5);
    // in among the frets once it's a sixth of the way down
    if (p.down > 0.16 && rel < before) crossings.push(t);
    before = rel;
  }
  // it skips over most of them; it clips the last few, a little apart
  const clicks: Click[] = [{ at: drop + (short ? 0.02 : 0.05), kind: "deflector", force: 0.9 }];
  const frets: Click[] = [];
  let next = Infinity;
  for (let i = crossings.length - 1; i >= 0 && frets.length < (short ? 1 : 4); i--) {
    if (crossings[i] > next) continue;
    frets.unshift({ at: crossings[i], kind: "fret", force: 0.45 + 0.13 * frets.length });
    next = crossings[i] - 0.09 - 0.05 * frets.length;
  }
  clicks.push(...frets.filter((c) => c.at > clicks[0].at + 0.06));
  const score: FlightScore = {
    from: 0,
    to: drop + (dur - drop) * 0.45,
    speed(t) {
      if (t < 0 || t > dur) return 0;
      const a = flatAt(short, Math.max(0, t - 0.01)).ball;
      const b = flatAt(short, Math.min(dur, t + 0.01)).ball;
      return Math.min(1.1, (((a - b) / 0.02) * Math.PI) / 180 / TOP);
    },
    drop,
    clicks,
    end: dur,
  };
  flats.set(short, score);
  return score;
}

/** everything the ball will do on this flight, from the moment it's launched. Pure. */
export const flightScore = (wheel: "3d" | "flat", short: boolean): FlightScore => (wheel === "3d" ? planScore(short ? SHORT : NORMAL) : flatScore(short));

// ── the context ─────────────────────────────────────────────────────────────

export function loadMuted(): boolean {
  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch {}
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {}
  if (!bus) return;
  // a mute turns the table down; what's booked plays on unheard, so unmuting mid-spin picks it up in place
  const t = bus.ac.currentTime;
  bus.master.gain.cancelScheduledValues(t);
  bus.master.gain.setTargetAtTime(m ? 0 : LEVEL, t, 0.02);
}

export function unlock() {
  if (typeof window === "undefined") return;
  here = true;
  try {
    // iOS: "playback" keeps game sounds audible with the ring/silent switch on
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
    if (!bus) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      bus = makeBus(new AC(), muted ? 0 : LEVEL, 0.9, 0.5);
      document.addEventListener("visibilitychange", () => {
        if (!bus) return;
        if (document.hidden) {
          silence();
          void (bus.ac as AudioContext).suspend();
        } else if (here) void (bus.ac as AudioContext).resume();
      });
    }
    // "suspended", or Safari's "interrupted" after a call or an app switch
    if (bus.ac.state !== "running") void (bus.ac as AudioContext).resume();
  } catch {}
}

/** the bus when it can be heard: after a tap, unmuted, on a visible page */
export function liveBus(): Bus | null {
  return bus && here && !muted && !document.hidden ? bus : null;
}

/** drop everything sounding or booked */
function silence() {
  if (!bus) return;
  for (const s of [flight, loose, rumble]) s?.src.stop();
  flight = null;
  loose = null;
  rumble = null;
  cutBus(bus);
}

/** the page is going: nothing plays on behind it, and the context sleeps until the next visit */
export function leave() {
  here = false;
  if (!bus) return;
  silence();
  const ac = bus.ac as AudioContext;
  window.setTimeout(() => {
    if (!here) void ac.suspend();
  }, 60);
}

// ── the voices ──────────────────────────────────────────────────────────────

/** an ivory ball on lacquered wood: a grainy hiss with a hollow note under it. 1.5 s, loops cleanly. */
const rollBuffer = (ac: BaseAudioContext) =>
  once(ac, "roll", () => {
    const r = rng(5);
    const len = 1.5;
    const n = Math.round(len * ac.sampleRate);
    const raw = Float32Array.from({ length: n }, () => r() * 2 - 1);
    const out = new Float32Array(n);
    let lp = 0;
    let hp = 0;
    let r1 = 0;
    let r2 = 0;
    // a two-pole ring near 1.5 kHz: the track's own note, excited by the grain
    const w = (2 * Math.PI * 1500) / ac.sampleRate;
    const q = 0.982;
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < n; i++) {
        lp += (raw[i] - lp) * 0.42;
        hp += (lp - hp) * 0.05;
        const x = lp - hp;
        const y = x * 0.11 + 2 * q * Math.cos(w) * r1 - q * q * r2;
        r2 = r1;
        r1 = y;
        out[i] = x * 0.5 + y;
      }
    return buffer(ac, len, (_, i) => out[i]);
  });

/** the wheelhead on its bearing: low, round, barely there */
const rumbleBuffer = (ac: BaseAudioContext) =>
  once(ac, "rumble", () => {
    const r = rng(9);
    const len = 2;
    const n = Math.round(len * ac.sampleRate);
    const raw = Float32Array.from({ length: n }, () => r() * 2 - 1);
    const out = new Float32Array(n);
    let a = 0;
    let b = 0;
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < n; i++) {
        a += (raw[i] - a) * 0.03;
        b += (a - b) * 0.03;
        out[i] = b;
      }
    return buffer(ac, len, (t, i) => out[i] * 7 + 0.1 * Math.sin(2 * Math.PI * 71 * t) + 0.05 * Math.sin(2 * Math.PI * 142 * t));
  });

type Rolling = { gain: GainNode; src: AudioBufferSourceNode; until: number };
/** the booked flight (`flight()`), and a roll fed frame by frame with none booked (the dev lab's throws) */
let flight: Rolling | null = null;
let loose: (Rolling & { band: BiquadFilterNode }) | null = null;
let rumble: { gain: GainNode; src: AudioBufferSourceNode } | null = null;

const rollLevel = (v: number) => (v <= 0.005 ? 0 : 0.008 + 0.038 * Math.pow(Math.min(1.1, v), 0.85));
const rollRate = (v: number) => 0.5 + 0.75 * Math.min(1.1, v);
const rollBand = (v: number) => 520 + 2500 * Math.min(1.1, v);

function bookRoll(b: Bus, score: FlightScore, t0: number): Rolling {
  const { ac } = b;
  const src = ac.createBufferSource();
  src.buffer = rollBuffer(ac);
  src.loop = true;
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 0.55;
  const gain = ac.createGain();
  gain.gain.value = 0;
  src.connect(band).connect(gain).connect(b.out);
  const send = ac.createGain();
  send.gain.value = 0.22;
  gain.connect(send).connect(b.wet);

  // sampled 60 times a second: level, pitch and brightness all follow the ball's planned speed
  const len = score.to - score.from;
  const n = Math.max(8, Math.round(len * 60));
  const level = new Float32Array(n + 1);
  const rate = new Float32Array(n + 1);
  const bright = new Float32Array(n + 1);
  let turned = 0;
  for (let i = 0; i <= n; i++) {
    const t = score.from + (len * i) / n;
    const v = score.speed(t);
    turned += (v * TOP * len) / n;
    // it comes past you once a turn
    const near = 0.8 + 0.2 * Math.cos(turned);
    // off the rim it's on bare wood and then in the air: duller, and gone by the frets
    const off = t <= score.drop ? 1 : Math.max(0, 1 - (t - score.drop) / Math.max(0.05, score.to - score.drop)) ** 1.4;
    const on = Math.min(1, (t - score.from) / 0.06);
    level[i] = rollLevel(v) * near * off * on;
    rate[i] = rollRate(v) * (t <= score.drop ? 1 : 0.86);
    bright[i] = rollBand(v) * (t <= score.drop ? 1 : 0.8);
  }
  level[n] = 0;
  const from = Math.max(ac.currentTime, t0 + score.from);
  gain.gain.setValueCurveAtTime(level, from, len);
  src.playbackRate.setValueCurveAtTime(rate, from, len);
  band.frequency.setValueCurveAtTime(bright, from, len);
  src.start(from, Math.random());
  src.stop(from + len + 0.05);
  return { gain, src, until: t0 + score.end };
}

/** the ball on brass: a deflector rings, a fret is short and dry */
function brass(b: Bus, t: number, kind: Click["kind"], force: number) {
  if (kind === "deflector") {
    struck(
      b,
      t,
      3150 + Math.random() * 260,
      [
        [1, 1, 0.19],
        [1.58, 0.6, 0.13],
        [2.41, 0.4, 0.07],
        [0.34, 0.5, 0.03],
      ],
      { peak: 0.26 * force, wet: 0.4, pan: Math.random() * 0.5 - 0.25 },
    );
  } else {
    struck(
      b,
      t,
      2300 + Math.random() * 500,
      [
        [1, 0.9, 0.06],
        [1.74, 0.7, 0.042],
        [2.9, 0.35, 0.026],
        [0.42, 0.5, 0.025],
      ],
      { peak: 0.27 * force, wet: 0.28, pan: Math.random() * 0.4 - 0.2 },
    );
  }
  hiss(b, t, { type: "highpass", f: 3600, dur: 0.012, peak: 0.16 * force, attack: 0.0008 });
}

/** down in the pocket: a knock on the floor of it and one small echo, then still */
function pocketed(b: Bus, end: number) {
  for (const [at, k] of [
    [0, 1],
    [0.048, 0.4],
  ]) {
    struck(
      b,
      end + at,
      905,
      [
        [1, 1, 0.05],
        [2.62, 0.4, 0.028],
        [4.1, 0.2, 0.016],
      ],
      { peak: 0.24 * k, wet: 0.25 },
    );
    tone(b, end + at, { f: 215, to: 120, dur: 0.07, peak: 0.24 * k, attack: 0.002 });
  }
}

/** one ceramic chip on another (or on the felt): a bright little clink over a dull knock */
function ceramic(b: Bus, t: number, peak: number, pitch = 1) {
  const f = 2750 * pitch * (0.97 + 0.06 * Math.random());
  struck(
    b,
    t,
    f,
    [
      [1, 1, 0.05],
      [1.63, 0.55, 0.036],
      [2.57, 0.3, 0.022],
      [0.37, 0.7, 0.02],
    ],
    { peak: peak * 0.5, wet: 0.12 },
  );
  hiss(b, t, { f: 5200, q: 0.9, dur: 0.009, peak: peak * 0.5, attack: 0.0006 });
}

const bell = (b: Bus, t: number, f: number, peak: number, pan = 0) => struck(b, t, f, BELL, { peak, pan, wet: 0.4 });

function launch(b: Bus, score: FlightScore, page: number) {
  const t0 = heardAt(b.ac, page);
  // the flick off her fingers
  hiss(b, Math.max(b.ac.currentTime, t0 + score.from - 0.02), { f: 1900, q: 0.8, dur: 0.05, peak: 0.13, attack: 0.012 });
  flight = bookRoll(b, score, t0);
  for (const c of score.clicks) brass(b, t0 + c.at, c.kind, c.force);
  pocketed(b, t0 + score.end);
  // and the wheel is left to itself
  if (rumble) rumble.gain.gain.setTargetAtTime(0, t0 + score.end + 0.4, 0.9);
}

export const sfx = {
  /** a chip set on the felt. `stack`: how many land together (a repeat bet, a doubled layout) */
  chip(stack = 1) {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    // the felt takes the weight, then the chip rocks flat
    tone(b, t, { f: 190, to: 95, dur: 0.05, peak: 0.15, attack: 0.002 });
    ceramic(b, t, 0.25);
    if (stack <= 1) ceramic(b, t + 0.045, 0.11, 1.06);
    else for (let i = 1; i < Math.min(6, stack); i++) ceramic(b, t + i * 0.042, 0.22 - i * 0.02, 1 + i * 0.045);
  },
  /** a chip taken back: a slide off the felt and a click into the hand */
  remove() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    hiss(b, t, { f: 1400, to: 3000, q: 0.8, dur: 0.085, peak: 0.1, attack: 0.03 });
    ceramic(b, t + 0.075, 0.19, 1.12);
  },
  /** the croupier spins the wheel: her hand drags the ring round (0.12 to 0.34 s) and it runs on */
  push() {
    const b = liveBus();
    if (!b) return;
    duck(2);
    const { ac } = b;
    const t = ac.currentTime;
    hiss(b, t + 0.1, { f: 420, to: 1150, q: 0.9, dur: 0.3, peak: 0.16, attack: 0.09, wet: 0.2 });
    tone(b, t + 0.12, { f: 96, to: 70, dur: 0.24, peak: 0.14, attack: 0.03 });
    if (rumble) {
      rumble.gain.gain.cancelScheduledValues(t);
      rumble.gain.gain.setTargetAtTime(0, t, 0.05);
      rumble.src.stop(t + 0.4);
    }
    // the wheel under it all, dying away with the push. Finite: it ends by itself whatever happens next
    const src = ac.createBufferSource();
    src.buffer = rumbleBuffer(ac);
    src.loop = true;
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.06, t + 0.5);
    gain.gain.setTargetAtTime(0, t + 0.6, 5);
    src.playbackRate.setValueAtTime(0.7, t);
    src.playbackRate.linearRampToValueAtTime(1.15, t + 0.45);
    src.playbackRate.setTargetAtTime(0.75, t + 0.6, 6);
    src.connect(gain).connect(b.out);
    src.start(t);
    src.stop(t + 24);
    rumble = { gain, src };
  },
  /** the ball is launched: call it with `land()`, saying which wheel flies it */
  flight(wheel: "3d" | "flat", short: boolean) {
    const b = liveBus();
    if (!b) return;
    duck(flightScore(wheel, short).end + 0.5); // the radio steps back until the ball is in its pocket
    // the 3D wheel flies from this very moment; the flat one when the browser starts its animation
    if (wheel === "3d") launch(b, flightScore(wheel, short), performance.now());
    else
      motionStart(
        (page) => {
          if (liveBus() === b) launch(b, flightScore(wheel, short), page);
        },
        (short ? FLAT.short : FLAT.long).dur,
      );
  },
  /**
   * The 3D wheel reports the ball's speed (0..1 of 14 rad/s) every frame. A booked flight already
   * has it; this only sounds for a ball thrown without one, and it dies away when the frames stop.
   */
  roll(level: number) {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    if (flight && t > flight.until + 0.2) flight = null;
    if (level <= 0.01 || flight) {
      if (loose) {
        loose.gain.gain.cancelScheduledValues(t);
        loose.gain.gain.setTargetAtTime(0, t, 0.04);
        loose.src.stop(t + 0.3);
        loose = null;
      }
      return;
    }
    const v = (level * 14) / TOP;
    if (!loose) {
      const src = b.ac.createBufferSource();
      src.buffer = rollBuffer(b.ac);
      src.loop = true;
      const band = b.ac.createBiquadFilter();
      band.type = "bandpass";
      band.Q.value = 0.55;
      const gain = b.ac.createGain();
      gain.gain.value = 0;
      src.connect(band).connect(gain).connect(b.out);
      src.start();
      loose = { gain, src, band, until: 0 };
    }
    loose.gain.gain.cancelScheduledValues(t);
    loose.gain.gain.setTargetAtTime(rollLevel(v), t, 0.04);
    loose.gain.gain.setTargetAtTime(0, t + 0.3, 0.06);
    loose.src.playbackRate.setTargetAtTime(rollRate(v), t, 0.05);
    loose.band.frequency.setTargetAtTime(rollBand(v), t, 0.05);
  },
  /** the 3D wheel saw a bounce: 1 is the brass deflector, less is a fret (already booked in a flight) */
  tick(level = 1) {
    const b = liveBus();
    if (!b) return;
    if (level >= 1) brass(b, b.ac.currentTime, "deflector", 1);
    else if (!flight) brass(b, b.ac.currentTime, "fret", 0.7 * level);
  },
  win(big: boolean) {
    const b = liveBus();
    if (!b) return;
    duck(big ? 5 : 1.6);
    const t = b.ac.currentTime + 0.02;
    const notes = big ? [523, 659, 784, 1047, 1319] : [659, 988];
    notes.forEach((f, i) => bell(b, t + i * 0.095, f, big ? 0.2 : 0.17, (i / notes.length - 0.4) * 0.4));
    if (big) for (const f of [784, 1047, 1568]) bell(b, t + 0.52, f, 0.12);
    // your chips, pushed across to you
    const from = t + (big ? 0.6 : 0.34);
    hiss(b, from, { f: 1500, to: 2600, q: 0.7, dur: 0.26, peak: 0.05, attack: 0.08 });
    for (let i = 0; i < (big ? 9 : 4); i++) ceramic(b, from + 0.1 + i * 0.05 + Math.random() * 0.015, 0.2 - i * 0.01, 1 + (i % 4) * 0.05);
  },
  /** a losing spin: a soft falling pair, and the rake drawing the chips in */
  lose() {
    const b = liveBus();
    if (!b) return;
    duck(1.2);
    const t = b.ac.currentTime + 0.02;
    tone(b, t, { f: 349, to: 330, dur: 0.26, peak: 0.1, type: "triangle", attack: 0.02, wet: 0.35 });
    tone(b, t + 0.19, { f: 262, to: 233, dur: 0.46, peak: 0.1, type: "triangle", attack: 0.02, wet: 0.35 });
    hiss(b, t + 0.42, { f: 2100, to: 950, q: 0.7, dur: 0.5, peak: 0.06, attack: 0.16 });
    for (let i = 0; i < 4; i++) ceramic(b, t + 0.52 + i * 0.085 + Math.random() * 0.02, 0.09, 0.93);
  },
  error() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    for (const at of [0, 0.13]) {
      tone(b, t + at, { f: 185, to: 128, dur: 0.1, peak: 0.2, type: "triangle", attack: 0.003 });
      hiss(b, t + at, { f: 520, q: 1.2, dur: 0.03, peak: 0.1 });
    }
  },
  /** the spin failed: whatever the wheel had going stops */
  stop: silence,
};
quiet(sfx);
