"use client";

/**
 * The machine's sounds, all made in code with Web Audio (no files, nothing to license, no CSP
 * change). The context is made on the first tap, so browsers never block it, and there is only ever
 * one: the reels, the music and the big win's fireworks all play through it.
 *
 * A spin, by ear:
 *  - the lever's ratchet and clunk, and the motor winding up under it;
 *  - a tick for every symbol that passes, per reel, at the moment it passes. The 3D drums report
 *    each one (three/reels.ts); the DOM reels don't, so their motion is followed here from the same
 *    numbers Reels.tsx animates with (`domRows`). The motor's pitch follows the reels' real speed;
 *  - a heavy clunk with a small bounce as each reel lands, left to right. Both kinds of reel know their
 *    landing a moment ahead, so the clunk is booked to be heard as the reel hits (`thunk`);
 *  - a riser while the last reel hunts. It waits until the reel before it has landed, so it never
 *    says more than the reels already show, and it ends on the last clunk, win or not.
 *
 * Behind the spins, a quiet lounge loop (`music`) that fades in with the first one, carries on
 * between quick spins and leaves after a few idle seconds.
 *
 * Nothing can stick: ticks are one-shots, the motor lets go by itself when no reel has reported for a
 * moment, and a hidden tab, a mute or leaving the page cuts everything.
 */
import { duck, hold } from "../../../components/music/duck";
import { BELL, bezier, buffer, cutBus, heardAt, hiss, makeBus, motionStart, once, play, rng, struck, tone, type Bus } from "../../shared/fireworks";
import { quiet } from "../../blackjack/ui/quiet";

const LEVEL = 0.8;
const MUTE_KEY = "simp-slot-muted";
const MUSIC_KEY = "simp-slot-music";
/** the site's own radio (components/music/store.ts) writes "on" here while it plays */
const RADIO_KEY = "simp-music";
const REELS = 3;
const PAN = [-0.4, 0, 0.4] as const;

let bus: Bus | null = null;
let muted = false;
/** the page is mounted and has had its first tap */
let here = false;

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
  } catch {}
};

// ── the context ─────────────────────────────────────────────────────────────

export function loadMuted(): boolean {
  muted = read(MUTE_KEY) === "1";
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  write(MUTE_KEY, m ? "1" : "0");
  if (!bus) return;
  const t = bus.ac.currentTime;
  bus.master.gain.cancelScheduledValues(t);
  bus.master.gain.setTargetAtTime(m ? 0 : LEVEL, t, 0.02);
  if (m) {
    endMotor();
    musicOff(0.1);
  } else if (spin || t - lastSpin < IDLE_S) musicOn();
}

/** Call from a click handler. */
export function unlockAudio() {
  // iOS: "playback" keeps game sounds audible with the ring/silent switch on
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
  } catch {}
  here = true;
  if (!bus) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    bus = makeBus(new AC(), muted ? 0 : LEVEL);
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
}

/** the bus when it can be heard: after a tap, unmuted, on a visible page */
export function liveBus(): Bus | null {
  return bus && here && !muted && !document.hidden ? bus : null;
}

/** drop everything sounding or scheduled */
function silence() {
  if (!bus) return;
  endMotor(true);
  riser = null;
  spin = null;
  holdRadio(false);
  musicOff(0);
  cutBus(bus);
}

/** the page is going: nothing plays on behind it, and the context sleeps until the next visit */
export function leave() {
  here = false;
  lastSpin = -Infinity;
  if (!bus) return;
  silence();
  const ac = bus.ac as AudioContext;
  window.setTimeout(() => {
    if (!here) void ac.suspend();
  }, 60);
}

// ── the reels ───────────────────────────────────────────────────────────────

type Spin = {
  /** each reel's speed now, 1 = full */
  speed: number[];
  landed: boolean[];
  /** the DOM reels' motion, worked out here (null while the 3D drums report their own): `t0` on the page's clock, the rest seconds after it */
  dom: { t0: number; done: number[] } | null;
  /** the last reel is about to hunt: the riser waits for the reel before it to land */
  armed: number | null;
};
let spin: Spin | null = null;
/** when the last spin ended, on the audio clock */
let lastSpin = -Infinity;

type Motor = { src: AudioBufferSourceNode; gain: GainNode; low: BiquadFilterNode };
let motor: Motor | null = null;

/** 2 s of a small motor and its belt: mains-like hum, a gear whine, a rubbing hiss. Loops cleanly. */
const motorBuffer = (ac: BaseAudioContext) =>
  once(ac, "motor", () => {
    const r = rng(3);
    const len = 2;
    const n = Math.round(len * ac.sampleRate);
    const w = 2 * Math.PI;
    // the rub: noise through a band, run round the loop twice so the end meets the start
    const rub = new Float32Array(n);
    const raw = Float32Array.from({ length: n }, () => r() * 2 - 1);
    let lp = 0;
    let hp = 0;
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < n; i++) {
        lp += (raw[i] - lp) * 0.16;
        hp += (lp - hp) * 0.03;
        rub[i] = lp - hp;
      }
    return buffer(ac, len, (t, i) => {
      const hum =
        0.3 * Math.sin(w * 62 * t) +
        0.42 * Math.sin(w * 124 * t + 0.6) +
        0.2 * Math.sin(w * 186 * t + 1.1) +
        0.16 * Math.sin(w * 248 * t) +
        0.09 * Math.sin(w * 372 * t + 0.4);
      const whine = 0.075 * Math.sin(w * 682 * t + 1.4 * Math.sin(w * 15.5 * t)) + 0.04 * Math.sin(w * 1023 * t);
      const turn = 0.72 + 0.28 * Math.sin(w * 15.5 * t);
      return (hum * (0.85 + 0.15 * Math.sin(w * 31 * t)) + whine) * 0.55 + rub[i] * 1.9 * turn;
    });
  });

function startMotor(b: Bus) {
  if (motor) return;
  const { ac } = b;
  const src = ac.createBufferSource();
  src.buffer = motorBuffer(ac);
  src.loop = true;
  const low = ac.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 500;
  const gain = ac.createGain();
  gain.gain.value = 0;
  src.connect(low).connect(gain).connect(b.out);
  src.playbackRate.value = 0.45;
  src.start();
  motor = { src, gain, low };
}

/** motor load 0..1. It fades by itself after `hold` seconds without another call. */
function driveMotor(load: number, hold = 0.4, glide = 0.07) {
  if (!motor || !bus) return;
  const t = bus.ac.currentTime;
  const g = motor.gain.gain;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(0.02 + 0.115 * load, t, glide);
  g.setTargetAtTime(0, t + hold, 0.09);
  motor.src.playbackRate.setTargetAtTime(0.5 + 0.5 * load, t, glide * 1.3);
  motor.low.frequency.setTargetAtTime(420 + 2300 * load, t, glide);
}

function endMotor(now = false) {
  if (!motor || !bus) return;
  const m = motor;
  motor = null;
  const t = bus.ac.currentTime;
  m.gain.gain.cancelScheduledValues(t);
  m.gain.gain.setTargetAtTime(0, t, now ? 0.005 : 0.07);
  m.src.playbackRate.setTargetAtTime(0.35, t, 0.12);
  m.src.stop(t + (now ? 0.03 : 0.45));
}

/** four slightly different clicks of a nylon pawl on a steel wheel */
const tickBuffer = (ac: BaseAudioContext, v: number) =>
  once(ac, `tick${v}`, () => {
    const r = rng(60 + v);
    const f = [1720, 1840, 1660, 1910][v];
    return buffer(ac, 0.032, (t) => {
      const n = (r() * 2 - 1) * Math.exp(-t / 0.0011);
      return (
        0.55 * n +
        0.5 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.0042) +
        0.28 * Math.sin(2 * Math.PI * f * 2.31 * t) * Math.exp(-t / 0.0022) +
        0.3 * Math.sin(2 * Math.PI * 430 * t) * Math.exp(-t / 0.006)
      );
    });
  });
let tickTurn = 0;

function tickAt(b: Bus, t: number, reel: number, speed: number) {
  // a blur of light clicks at full speed; as the reel slows each one lands on its own
  const slow = 1 - Math.min(1, speed);
  play(b, Math.max(b.ac.currentTime, t), tickBuffer(b.ac, tickTurn++ % 4), {
    peak: 0.13 + 0.15 * slow,
    rate: (1.1 - 0.09 * reel) * (0.98 + 0.04 * Math.random()),
    pan: PAN[reel] ?? 0,
    wet: 0.05 + 0.1 * slow,
  });
}

// the DOM reels (Reels.tsx): the numbers its Web Animations run on
const DOM = { speed: 20, stagger: 0.045, kick: 0.16, kickT: 0.14, first: 3.16, over: 0.12, landAt: 0.82 } as const;
const DOM_SPINUP = (3 * DOM.first) / DOM.speed / (1 - DOM.kickT);

/**
 * Where a DOM reel is, `t` seconds after its spin began: a symbol passes each time this crosses a whole
 * number. Running, it's the curve the strip is animated with; braking, it's counted from the landing.
 */
export function domRows(reel: number, t: number, brake: Brake | null = null): number {
  if (brake && t >= brake.at) {
    const u = (t - brake.at) / brake.dur;
    return DOM.over - ((brake.dur * DOM.speed) / 3) * (1 - bezier(0.33, 1, 0.68, 1, u));
  }
  const u = t - reel * DOM.stagger;
  const k = u / DOM_SPINUP;
  // the strip is pulled back first, so it starts a little behind a symbol
  const rows = k < DOM.kickT ? 0 : k < 1 ? DOM.first * bezier(0.45, 0, 0.75, 0.25, (k - DOM.kickT) / (1 - DOM.kickT)) : DOM.first + (u - DOM_SPINUP) * DOM.speed;
  return rows - DOM.kick;
}
/** a reel braking from `at` (s into the spin), hitting the bottom `dur` seconds later */
export type Brake = { at: number; dur: number };

/** the reels' braking animations as the browser really runs them, first to last. It holds each for a
 *  frame or more before it starts, so they're read back rather than guessed. */
function domBrakes(t0: number): Brake[] {
  if (!document.getAnimations) return [];
  const [min, max] = [4, 5].map((rows) => (3 * (rows + DOM.over)) / DOM.speed);
  const out: Brake[] = [];
  for (const a of document.getAnimations()) {
    if (typeof a.startTime !== "number" || a instanceof CSSAnimation || a instanceof CSSTransition) continue;
    const dur = (Number(a.effect?.getTiming().duration ?? 0) / 1000) * DOM.landAt;
    const at = a.startTime / 1000 - t0;
    if (at > DOM_SPINUP && dur > min - 0.001 && dur < max + 0.001) out.push({ at, dur });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** the DOM reels have no per-frame hook: a short timer looks a little ahead and books their ticks and clunks */
let domTimer: ReturnType<typeof setInterval> | null = null;
function domAhead() {
  const b = bus;
  const d = spin?.dom;
  if (!b || !spin || !d) {
    if (domTimer) clearInterval(domTimer);
    domTimer = null;
    return;
  }
  // the picture's time now (s into the spin), and where that is on the audio clock: read afresh each
  // time, because a context made on this very tap doesn't know its own latency yet
  const pic = performance.now() / 1000 - d.t0;
  const heard = heardAt(b.ac) - pic;
  const until = Math.max(pic, b.ac.currentTime - heard) + 0.08;
  const brakes = domBrakes(d.t0);
  const speeds: number[] = [];
  for (let r = 0; r < REELS; r++) {
    if (spin.landed[r]) {
      speeds[r] = 0;
      continue;
    }
    const brake = brakes[r] ?? null;
    const from = Math.max(d.done[r], pic - 0.02);
    let prev = domRows(r, from, brake);
    for (let t = from + 0.004; t <= until; t += 0.004) {
      const rows = domRows(r, t, brake);
      if (Math.floor(rows) > Math.floor(prev) && rows - prev < 0.5) {
        const back = (rows - Math.floor(rows)) / Math.max(1e-6, rows - prev);
        tickAt(b, heard + t - back * 0.004, r, (rows - prev) / 0.004 / DOM.speed);
      }
      prev = rows;
    }
    d.done[r] = until;
    speeds[r] = Math.max(0, Math.min(1, (domRows(r, pic, brake) - domRows(r, pic - 0.02, brake)) / 0.02 / DOM.speed));
    const land = brake && brake.at + brake.dur;
    if (land !== null && land <= until) thunk(b, r, Math.max(b.ac.currentTime, heard + land));
  }
  spin.speed = speeds;
  driveMotor(load());
}

/** the motor's load: how much reel it's turning (it pulls from the lever on, before the reels have picked up) */
const load = () => (spin ? Math.min(1, Math.max(spin.landed[0] ? 0 : 0.36, spin.speed.reduce((a, v) => a + Math.min(1, Math.abs(v)), 0) / REELS)) : 0);

/** a reel hits the bottom at `t`: the brake, the drum's weight on its axle, then the small bounce of it settling back */
function thunk(b: Bus, i: number, t: number) {
  if (!spin || spin.landed[i]) return;
  const last = i === REELS - 1;
  const pan = PAN[i] ?? 0;
  const k = last ? 1.15 : 1;
  tone(b, t, { f: 138 - i * 9, to: 50, dur: 0.17, peak: 0.5 * k, attack: 0.002, pan: pan * 0.5 });
  hiss(b, t, { f: 520, q: 1.1, dur: 0.06, peak: 0.5 * k, attack: 0.001, pan });
  struck(
    b,
    t,
    1480 - i * 70,
    [
      [1, 0.8, 0.045],
      [2.42, 0.5, 0.03],
      [3.9, 0.25, 0.016],
    ],
    { peak: 0.17 * k, pan, wet: 0.35 },
  );
  tone(b, t + 0.13, { f: 118 - i * 7, to: 62, dur: 0.09, peak: 0.16 * k, attack: 0.003, pan: pan * 0.5 });
  hiss(b, t + 0.13, { f: 760, q: 1.4, dur: 0.035, peak: 0.13 * k, attack: 0.001, pan });
  spin.landed[i] = true;
  spin.speed[i] = 0;
  if (last) endRiser(t);
  else if (spin.armed === i + 1) {
    spin.armed = null;
    startRiser(b, t);
  }
}

// ── the riser ───────────────────────────────────────────────────────────────

let riser: { gain: GainNode; stops: AudioScheduledSourceNode[] } | null = null;

function startRiser(b: Bus, t: number) {
  if (riser) return;
  const { ac } = b;
  // longer than the longest hunt; the last reel's clunk ends it first
  const end = t + 4.6;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.05, t + 0.35);
  gain.gain.exponentialRampToValueAtTime(0.125, t + 2.4);
  gain.gain.setValueAtTime(0.125, end - 0.4);
  gain.gain.linearRampToValueAtTime(0, end);
  const low = ac.createBiquadFilter();
  low.type = "lowpass";
  low.Q.value = 1.4;
  low.frequency.setValueAtTime(420, t);
  low.frequency.exponentialRampToValueAtTime(2600, t + 2.6);
  // a shiver that quickens
  const trem = ac.createGain();
  trem.gain.value = 0.72;
  const lfo = ac.createOscillator();
  const depth = ac.createGain();
  depth.gain.value = 0.28;
  lfo.frequency.setValueAtTime(5.5, t);
  lfo.frequency.linearRampToValueAtTime(13, t + 2.8);
  lfo.connect(depth).connect(trem.gain);
  low.connect(trem).connect(gain).connect(b.out);
  const send = ac.createGain();
  send.gain.value = 0.5;
  gain.connect(send).connect(b.wet);
  const stops: AudioScheduledSourceNode[] = [lfo];
  // a fifth and its octave, leaning upward: strings holding their breath
  for (const [f, type, level] of [
    [196, "sawtooth", 0.4],
    [197.4, "sawtooth", 0.4],
    [293.7, "sawtooth", 0.25],
    [392, "triangle", 0.5],
  ] as const) {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 2.6);
    const g = ac.createGain();
    g.gain.value = level;
    o.connect(g).connect(low);
    stops.push(o);
  }
  for (const s of stops) {
    s.start(t);
    s.stop(end);
  }
  riser = { gain, stops };
}

function endRiser(at = 0) {
  if (!riser || !bus) return;
  const { gain, stops } = riser;
  riser = null;
  const t = Math.max(at, bus.ac.currentTime);
  gain.gain.cancelScheduledValues(t);
  gain.gain.setTargetAtTime(0, t, 0.03);
  for (const s of stops) s.stop(t + 0.25);
}

// ── the music ───────────────────────────────────────────────────────────────

/**
 * A lounge loop in C, 88 to the minute, a little swung: electric-piano chords, a soft bass, brushes
 * and a few vibraphone notes that are never quite the same twice. Every chord sits well with the win
 * jingles (C, E, G). Written bar by bar just ahead of time, so there is nothing to load.
 */
const BEAT = 60 / 88;
const BAR = BEAT * 4;
const SWING = 0.12 * BEAT;
const IDLE_S = 8;
const MUSIC_LEVEL = 0.24;
const mid = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** [bass, chord, notes the vibraphone may pick from] */
const FORM: readonly (readonly [number, readonly number[], readonly number[]])[] = [
  [36, [55, 59, 62, 64], [76, 79, 83, 74]], // Cmaj9
  [45, [55, 59, 60, 64], [76, 72, 79, 71]], // Am9
  [38, [57, 60, 64, 65], [77, 81, 76, 72]], // Dm9
  [43, [57, 59, 64, 65], [74, 71, 77, 76]], // G13
  [40, [55, 59, 62, 64], [79, 74, 83, 71]], // Em7
  [45, [55, 59, 60, 64], [76, 72, 69, 79]], // Am9
  [38, [57, 60, 64, 65], [77, 72, 81, 74]], // Dm9
  [43, [57, 60, 62, 65], [74, 72, 77, 79]], // G9sus
  [41, [57, 60, 64, 67], [76, 79, 72, 81]], // Fmaj9
  [40, [55, 59, 62, 64], [74, 79, 71, 83]], // Em7
  [38, [57, 60, 64, 65], [77, 76, 72, 81]], // Dm9
  [36, [55, 59, 62, 64], [79, 76, 74, 83]], // Cmaj9
  [41, [57, 60, 64, 67], [81, 79, 76, 72]], // Fmaj9
  [45, [55, 59, 60, 64], [72, 76, 79, 71]], // Am9
  [38, [57, 60, 64, 65], [77, 74, 72, 81]], // Dm9
  [43, [57, 59, 64, 65], [71, 74, 77, 76]], // G13
];

type Band = { fade: GainNode; duck: GainNode; in: GainNode; lfo: OscillatorNode; next: number; timer: ReturnType<typeof setInterval> };
let band: Band | null = null;
/** which bar comes next: it carries on where it left off instead of always starting at the top */
let bar = 0;
let wanted = true;
let wantedRead = false;
const musicSubs = new Set<() => void>();

const radioOn = () => read(RADIO_KEY) === "on";
/** the site's radio steps back while the reels turn; this lets it up again */
let radioUp: (() => void) | null = null;
function holdRadio(on: boolean) {
  radioUp?.();
  radioUp = on ? hold() : null;
}
const musicWanted = () => {
  if (!wantedRead) {
    wantedRead = true;
    wanted = read(MUSIC_KEY) !== "0";
  }
  return wanted;
};

/** the music's own switch (the note key in the HUD), remembered on this device */
export const music = {
  on: musicWanted,
  subscribe(cb: () => void) {
    musicSubs.add(cb);
    return () => void musicSubs.delete(cb);
  },
  toggle() {
    wanted = !musicWanted();
    write(MUSIC_KEY, wanted ? "1" : "0");
    if (!wanted) musicOff(0.4);
    else {
      // heard at once, so the key visibly does something; it leaves again if nobody spins
      unlockAudio();
      if (bus) lastSpin = bus.ac.currentTime;
      musicOn();
    }
    musicSubs.forEach((s) => s());
  },
};

function musicOn() {
  const b = liveBus();
  if (!b || band || !musicWanted() || radioOn()) return;
  const { ac } = b;
  const t = ac.currentTime;
  const input = ac.createGain();
  const warm = ac.createBiquadFilter();
  warm.type = "lowpass";
  warm.frequency.value = 2600;
  // the electric piano's slow shimmer, on the whole band
  const trem = ac.createGain();
  trem.gain.value = 0.93;
  const lfo = ac.createOscillator();
  lfo.frequency.value = 4.1;
  const depth = ac.createGain();
  depth.gain.value = 0.07;
  lfo.connect(depth).connect(trem.gain);
  lfo.start();
  const duck = ac.createGain();
  const fade = ac.createGain();
  fade.gain.setValueAtTime(0.0001, t);
  fade.gain.exponentialRampToValueAtTime(MUSIC_LEVEL, t + 1.6);
  input.connect(warm).connect(trem).connect(duck).connect(fade).connect(b.out);
  const send = ac.createGain();
  send.gain.value = 0.35;
  fade.connect(send).connect(b.wet);
  band = { fade, duck, in: input, lfo, next: t + 0.12, timer: setInterval(musicAhead, 180) };
  musicAhead();
}

function musicOff(fade: number) {
  if (!band || !bus) return;
  const m = band;
  band = null;
  clearInterval(m.timer);
  const t = bus.ac.currentTime;
  m.fade.gain.cancelScheduledValues(t);
  m.fade.gain.setTargetAtTime(0, t, Math.max(0.004, fade / 4));
  m.lfo.stop(t + fade * 1.6 + 0.1);
  m.lfo.onended = () => m.fade.disconnect();
}

/** the band steps back under a win, and so does the site's radio */
function duckMusic(to: number, secs: number) {
  duck(secs);
  if (!band || !bus) return;
  const g = band.duck.gain;
  const t = bus.ac.currentTime;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(to, t, 0.05);
  g.setTargetAtTime(1, t + secs, 0.7);
}

/** runs every 180 ms: books the next bar shortly before it's due, and ends the music when it's time */
function musicAhead() {
  const b = bus;
  const m = band;
  if (!b || !m) return;
  const now = b.ac.currentTime;
  if (radioOn()) return musicOff(0.8); // the site's radio came on: one song at a time
  if (!spin && now - lastSpin > IDLE_S) return musicOff(2.4);
  // the page froze past a bar line: pick the beat up again instead of cramming in the past
  while (m.next < now - 0.05) m.next += BEAT;
  while (m.next < now + 0.75) {
    playBar(b, m.in, m.next, bar);
    m.next += BAR;
    bar++;
  }
}

/** one bar of the loop into `to`, at `t` */
function playBar(b: Bus, to: AudioNode, t: number, n: number) {
  const { ac } = b;
  const r = rng(n * 131 + 9);
  const [root, chord, tune] = FORM[n % FORM.length];
  const note = (at: number, f: number, len: number, peak: number, kind: "keys" | "bass" | "vibes") => {
    const g = ac.createGain();
    g.connect(to);
    const attack = kind === "keys" ? 0.016 : kind === "bass" ? 0.02 : 0.004;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.setTargetAtTime(peak * (kind === "vibes" ? 0 : 0.42), at + attack, kind === "vibes" ? 0.42 : 0.5);
    if (kind !== "vibes") g.gain.setTargetAtTime(0, at + len, kind === "bass" ? 0.05 : 0.16);
    const stop = at + len + (kind === "vibes" ? 1.8 : 0.9);
    const layers: readonly (readonly [number, number, OscillatorType])[] =
      kind === "keys"
        ? [
            [1, 1, "sine"],
            [2.003, 0.42, "sine"],
            [3.01, 0.13, "sine"],
          ]
        : kind === "bass"
          ? [
              [1, 1, "sine"],
              [2, 0.4, "triangle"],
            ]
          : [
              [1, 1, "sine"],
              [4, 0.13, "sine"],
            ];
    for (const [k, level, type] of layers) {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = f * k;
      const lg = ac.createGain();
      lg.gain.value = level;
      o.connect(lg).connect(g);
      o.start(at);
      o.stop(stop);
    }
  };
  const brush = (at: number, len: number, f: number, peak: number) => {
    const src = ac.createBufferSource();
    src.buffer = b.noise;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f;
    bp.Q.value = 0.7;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + len * 0.35);
    g.gain.setTargetAtTime(0, at + len * 0.35, len * 0.25);
    src.connect(bp).connect(g).connect(to);
    src.start(at, r() * 0.6, len + 0.15);
  };

  // chords: one long, then a light push whose place moves about
  chord.forEach((c, i) => note(t + i * 0.012, mid(c), BEAT * 1.7, 0.1, "keys"));
  const push = r() < 0.6 ? 2.5 : 3;
  chord.slice(1).forEach((c, i) => note(t + push * BEAT + (push % 1 ? SWING : 0) + i * 0.009, mid(c), BEAT * 0.7, 0.066, "keys"));
  // bass: root, then the fifth or a step toward the next root
  const next = FORM[(n + 1) % FORM.length][0];
  note(t, mid(root), BEAT * 1.5, 0.12, "bass");
  note(t + 2 * BEAT, mid(root + 7), BEAT * 0.9, 0.085, "bass");
  if (r() < 0.7) note(t + 3.5 * BEAT + SWING, mid(next + (r() < 0.5 ? 1 : -1)), BEAT * 0.35, 0.065, "bass");
  // brushes: a swish on every beat, a tap on two and four, a soft heartbeat on one
  for (let q = 0; q < 4; q++) {
    brush(t + q * BEAT, 0.2, 4200, q % 2 ? 0.075 : 0.04);
    if (r() < 0.75) brush(t + (q + 0.5) * BEAT + SWING, 0.07, 6200, 0.034);
  }
  const kick = ac.createOscillator();
  const kg = ac.createGain();
  kick.frequency.setValueAtTime(92, t);
  kick.frequency.exponentialRampToValueAtTime(48, t + 0.09);
  kg.gain.setValueAtTime(0.07, t);
  kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
  kick.connect(kg).connect(to);
  kick.start(t);
  kick.stop(t + 0.2);
  // vibraphone: a couple of notes in two bars out of three, never the first time round
  if (n > 1 && r() < 0.66) {
    let at = r() < 0.5 ? 0.5 : 1;
    const count = 1 + Math.floor(r() * 3);
    for (let i = 0; i < count && at < 4; i++) {
      note(t + at * BEAT + (at % 1 ? SWING : 0), mid(tune[Math.floor(r() * tune.length)]), 0.3, 0.085 + 0.035 * r(), "vibes");
      at += r() < 0.5 ? 0.5 : 1;
    }
  }
}

// ── the sounds ──────────────────────────────────────────────────────────────

/** a coin on a metal tray */
function coin(b: Bus, t: number, peak: number, pan = 0) {
  const f = 2350 + Math.random() * 1500;
  struck(
    b,
    t,
    f,
    [
      [1, 1, 0.13],
      [1.51, 0.6, 0.09],
      [2.27, 0.35, 0.06],
    ],
    { peak, pan, wet: 0.2 },
  );
}
const bell = (b: Bus, t: number, f: number, peak: number, pan = 0) => struck(b, t, f, BELL, { peak, pan, wet: 0.35 });

export const sfx = {
  press() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    tone(b, t, { f: 520, to: 340, dur: 0.05, peak: 0.09, type: "triangle" });
    hiss(b, t, { f: 2600, q: 1.5, dur: 0.02, peak: 0.07 });
  },
  /** a spin begins: the relay, the motor winding up, the music */
  spinStart() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    endRiser();
    endMotor();
    spin = { speed: [0, 0, 0], landed: [false, false, false], dom: null, armed: null };
    hiss(b, t, { f: 1500, q: 1.2, dur: 0.03, peak: 0.12 });
    tone(b, t, { f: 170, to: 84, dur: 0.12, peak: 0.16 });
    startMotor(b);
    driveMotor(0.42, 2.6, 0.16);
    holdRadio(true);
    musicOn();
  },
  /** the DOM reels were started just now (the 3D drums report themselves) */
  domReels() {
    const b = liveBus();
    if (!b || !spin) return;
    const mine = spin;
    motionStart((page) => {
      if (spin !== mine || liveBus() !== b) return;
      mine.dom = { t0: page / 1000, done: [0, 0, 0] };
      if (!domTimer) domTimer = setInterval(domAhead, 40);
      domAhead();
    }, DOM_SPINUP);
  },
  /** the 3D drums, every frame they turn: each reel's speed, 1 = full */
  reelSpeed(a: number, b2: number, c: number) {
    if (!spin || !liveBus()) return;
    spin.speed[0] = a;
    spin.speed[1] = b2;
    spin.speed[2] = c;
    if (!motor && bus && load() > 0.1) startMotor(bus);
    driveMotor(load());
  },
  /** one symbol passing the window, `ago` seconds before this frame of `frame` seconds (the 3D drums call this) */
  reelTick(i = 0, speed = 1, ago = 0, frame = 0.017) {
    const b = liveBus();
    if (!b || !spin) return;
    // booked one frame late on purpose, so ticks that fell between frames keep their even spacing
    tickAt(b, b.ac.currentTime + Math.max(0, Math.min(0.05, frame) - ago), i, speed);
  },
  /**
   * A reel lands `ahead` seconds from now. The 3D drums say so a moment early, so the clunk is heard as
   * the drum hits; the DOM reels' clunks are booked from their motion, and only sound here without it.
   */
  reelStop(i: number, ahead = 0) {
    const b = liveBus();
    if (!b || !spin || spin.landed[i]) return;
    thunk(b, i, ahead > 0 ? Math.max(b.ac.currentTime, heardAt(b.ac) + ahead) : b.ac.currentTime);
  },
  /** the last reel is going to hunt (the reels call this as it begins) */
  anticipation(dur: number) {
    void dur; // open-ended: the riser holds until that reel lands
    const b = liveBus();
    if (!b || !spin) return;
    if (spin.landed[REELS - 2]) startRiser(b, b.ac.currentTime);
    else spin.armed = REELS - 1;
  },
  win(tier: "nice" | "big" | "mega") {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime + 0.01;
    duckMusic(tier === "nice" ? 0.45 : 0.16, tier === "nice" ? 1 : tier === "big" ? 2.6 : 4);
    const notes = tier === "nice" ? [659, 784, 988] : tier === "big" ? [523, 659, 784, 1047, 1319] : [523, 659, 784, 1047, 784, 1047, 1319, 1568];
    const step = tier === "nice" ? 0.09 : 0.085;
    notes.forEach((f, i) => bell(b, t + i * step, f, 0.2, (i / notes.length - 0.5) * 0.4));
    const end = t + notes.length * step;
    if (tier === "nice") {
      for (let i = 0; i < 3; i++) coin(b, t + 0.2 + i * 0.09 + Math.random() * 0.03, 0.05);
      return;
    }
    // the top chord rings on
    for (const f of [523, 784, 1047, 1319]) bell(b, end, f, 0.13);
    hiss(b, end, { type: "highpass", f: 6500, dur: 0.9, peak: 0.03, attack: 0.02, wet: 0.5 });
    // the machine's own bell on top of the cabinet, hammering away
    const hits = tier === "mega" ? 30 : 14;
    for (let i = 0; i < hits; i++) {
      const k = Math.min(1, i / 3) * (1 - (i / hits) ** 3);
      struck(
        b,
        end + 0.12 + i * 0.066,
        i % 2 ? 1865 : 1760,
        [
          [1, 1, 0.16],
          [2.76, 0.4, 0.09],
          [5.4, 0.16, 0.04],
        ],
        { peak: 0.066 * k, wet: 0.3 },
      );
    }
  },
  smallWin() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    duckMusic(0.6, 0.5);
    bell(b, t, 784, 0.1);
    coin(b, t + 0.07, 0.045);
  },
  countTick() {
    const b = liveBus();
    if (b) coin(b, b.ac.currentTime, 0.02);
  },
  /** the lever: the ratchet clicks down over the pull, and it bottoms out as the reels let go (0.34 s) */
  lever() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    for (const [i, at] of [0.03, 0.095, 0.15, 0.198, 0.24, 0.277, 0.31].entries())
      struck(
        b,
        t + at,
        1250 + i * 45,
        [
          [1, 0.8, 0.024],
          [2.7, 0.6, 0.014],
        ],
        { peak: 0.1 + i * 0.012, pan: 0.45 },
      );
    tone(b, t + 0.34, { f: 104, to: 44, dur: 0.2, peak: 0.42, attack: 0.002, pan: 0.2 });
    hiss(b, t + 0.34, { f: 640, q: 1, dur: 0.07, peak: 0.32, attack: 0.001, pan: 0.35, wet: 0.2 });
    // the arm springs back up against its stop
    hiss(b, t + 0.62, { f: 1500, q: 2, dur: 0.04, peak: 0.06, pan: 0.45 });
  },
  /** coins pouring into the tray; as many as the win is big */
  coinShower(tier: "big" | "mega") {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime + 0.04;
    const n = tier === "mega" ? 46 : 22;
    const len = tier === "mega" ? 2.6 : 1.4;
    duckMusic(0.16, len + 0.6);
    for (let k = 0; k < n; k++) coin(b, t + (k / n) ** 0.85 * len + Math.random() * 0.05, 0.05 + Math.random() * 0.04, (Math.random() - 0.5) * 0.6);
    hiss(b, t, { f: 5200, q: 0.6, dur: len, peak: 0.03, attack: 0.1 });
  },
  /** a losing spin: a soft falling "aww" (most rounds end here, so it stays gentle) */
  lose() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime + 0.02;
    tone(b, t, { f: 392, to: 370, dur: 0.24, peak: 0.11, type: "triangle", attack: 0.02, wet: 0.3 });
    tone(b, t + 0.17, { f: 311, to: 262, dur: 0.4, peak: 0.1, type: "triangle", attack: 0.02, wet: 0.3 });
    tone(b, t + 0.17, { f: 156, to: 131, dur: 0.34, peak: 0.1, attack: 0.02 });
  },
  error() {
    const b = liveBus();
    if (!b) return;
    const t = b.ac.currentTime;
    tone(b, t, { f: 220, to: 160, dur: 0.12, peak: 0.05, type: "square" });
    tone(b, t + 0.1, { f: 160, to: 110, dur: 0.16, peak: 0.05, type: "square" });
  },
  /** the reels are at rest (landed, or a spin that failed): the machine lets go. The music lingers. */
  stopWhir() {
    endMotor();
    endRiser();
    if (spin && bus) lastSpin = bus.ac.currentTime;
    spin = null;
    holdRadio(false);
  },
};
quiet(sfx);
