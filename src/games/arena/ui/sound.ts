"use client";

/**
 * Arena sounds (Chog Fight, Moncock Fight, Molandak Derby), synthesised with Web Audio like the
 * slot's: no audio files, nothing to license, no CSP change. The context is made on the first tap
 * (`unlock`, called from the bet button), so browsers never block it. Muted state is shared by the
 * three arena games and remembered on this device.
 *
 * Each game has its own venue, and the crowd sounds like one:
 * - Chog Fight, a boxing hall: a ~2 s reverb (a small arena's design target), a murmur that rises
 *   as the fighters trade, "ooh" at a big miss, "ohh!" at a big one landing, the crowd counting
 *   along with the referee, an eruption at the KO, applause and whistles at the bell, boos in a
 *   long clinch, and the ring announcer's drawn-out cadence through the PA for the walk-out.
 * - Moncock Fight, a small rowdy room right up against the pit: a short, dense ~1 s reverb, louder
 *   individual shouts, more whistles, people stamping on the risers when it gets going.
 * - Molandak Derby, an open-air racecourse: no roof, so no reverb, a slap echo off the grandstand
 *   and the tannoy; the buzz before the off, the bell and the surge as the gates open, the race
 *   caller (a steady ~4.5 syllables/s whose pitch climbs toward the finish), a roar that swells
 *   from the final turn and peaks at the post, then cheers, groans and applause.
 *
 * Crowd voices are built the way speech is: buzzing sources (a few detuned sawtooth "voices" plus
 * breath noise) through vowel formant filters (Peterson & Barney's adult averages), so an "ooh",
 * an "ohh" and a chant read as people, not hiss. The bed's level follows the crowd's mood, which
 * the conductor computes from the show clock each tick (three/crowd/mood.ts), so the sound and the
 * spectators you see move together. No timers outlive `end()`: everything later than "now" is
 * scheduled on the audio clock.
 *
 * The commentary booth (ui/speech.ts, tuned in ui/delivery.ts) plays the room under each line: the
 * crowd ducks under a steady line so it's heard, swells under a takeover and roars under the big
 * moments (an envelope on top of the mood's level, `boothCue`), with a whoosh, a riser into a peak
 * and a broadcast sting as its big beat lands (`boothSting`). The PA's synthetic voices give way
 * while a real commentator has the microphone (`setCommentator`).
 */
import { duck } from "@/components/music/duck";
import type { ArenaGameId } from "../config";
import type { LineCue, StingKind } from "./delivery";
import { arenaShow } from "./showStore";

export type Venue = "hall" | "pit" | "course";
export const venueOf = (g: ArenaGameId): Venue => (g === "chog-fight" ? "hall" : g === "moncock-fight" ? "pit" : "course");

type Room = { venue: Venue; input: GainNode; nodes: AudioNode[] };
type Ctx = { ac: AudioContext; out: GainNode; noise: AudioBuffer; applause: AudioBuffer | null; irs: Partial<Record<Venue, AudioBuffer>>; room: Room | null; meter: AnalyserNode | null };

let ctx: Ctx | null = null;
let muted = false;
let venue: Venue = "hall";

const MUTE_KEY = "simp-arena-muted";
const LEVEL = 0.7;
/**
 * The voices on the PA (the ring announcer, the race caller) are synthetic babble with a real
 * cadence: the part most likely to sound off. One knob: 0 silences them, 1 is as designed.
 */
export const PA_LEVEL = 0.6;
const DEV = process.env.NODE_ENV !== "production";

/* ── the venues ─────────────────────────────────────────────────────────────────────────── */

type Profile = {
  /** reverb time (s) and pre-delay; 0: open air */
  rt: number;
  pre: number;
  wet: number;
  /** open air: the grandstand's slap echo (s) */
  echo: number;
  /** murmur bands: centre, Q, gain, pan */
  bed: { f: number; q: number; g: number; pan: number }[];
  level: number;
  /** the bed's lowpass: quiet .. roaring */
  bright: [number, number];
  shouts: number;
  stomp: number;
  whistle: number;
  claps: number;
  roar: number;
};

const VENUES: Record<Venue, Profile> = {
  hall: {
    rt: 2.0,
    pre: 0.024,
    wet: 0.5,
    echo: 0,
    bed: [
      { f: 300, q: 0.9, g: 1.0, pan: -0.45 },
      { f: 820, q: 1.2, g: 0.75, pan: 0.45 },
      { f: 2200, q: 1.5, g: 0.3, pan: 0 },
    ],
    level: 0.12,
    bright: [1150, 3000],
    shouts: 0.3,
    stomp: 0,
    whistle: 1,
    claps: 1,
    roar: 1,
  },
  pit: {
    rt: 1.0,
    pre: 0.008,
    wet: 0.38,
    echo: 0,
    bed: [
      { f: 340, q: 1.0, g: 1.0, pan: -0.55 },
      { f: 900, q: 1.3, g: 0.8, pan: 0.55 },
      { f: 2500, q: 1.6, g: 0.38, pan: 0.1 },
    ],
    level: 0.105,
    bright: [1400, 3400],
    shouts: 1,
    stomp: 1,
    whistle: 1.8,
    claps: 1.25,
    roar: 0.85,
  },
  course: {
    rt: 0,
    pre: 0,
    wet: 0.22,
    echo: 0.27,
    bed: [
      { f: 260, q: 0.7, g: 1.0, pan: -0.7 },
      { f: 700, q: 0.9, g: 0.7, pan: 0.7 },
      { f: 1700, q: 1.1, g: 0.22, pan: 0 },
    ],
    level: 0.125,
    bright: [900, 2600],
    shouts: 0.15,
    stomp: 0,
    whistle: 0.5,
    claps: 0.7,
    roar: 1.15,
  },
};

/* ── the context ────────────────────────────────────────────────────────────────────────── */

export function loadMuted(): boolean {
  const was = muted;
  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    muted = false;
  }
  if (muted !== was) muteListeners.forEach((f) => f(muted));
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {}
  if (ctx) ctx.out.gain.setTargetAtTime(m ? 0 : LEVEL, ctx.ac.currentTime, 0.02);
  if (m) stopAll();
  muteListeners.forEach((f) => f(m));
}

/** the arena's sound switch, for other voices on the page (ui/speech.ts, the English commentary) */
export const isMuted = () => muted;
const muteListeners = new Set<(m: boolean) => void>();
/** called with the new state whenever the sound is switched on or off; returns the unsubscribe */
export function onMuteChange(f: (m: boolean) => void): () => void {
  muteListeners.add(f);
  return () => void muteListeners.delete(f);
}

/**
 * The game whose show has a real English commentator speaking (ui/speech.ts sets it while a voice
 * is live for that show; null when none is). The synthetic PA voices (the ring announcer's
 * walk-out, the race caller) stay quiet for that game's venue so the two don't talk over each
 * other; the crowd, bells, impacts and the referee's count are untouched. Every venue yields the
 * same way: the hall (Chog Fight), the pit (Moncock Fight) and the course (the Derby).
 */
let commentatorFor: ArenaGameId | null = null;
export function setCommentator(g: ArenaGameId | null) {
  commentatorFor = g;
}

/** a phone or a small device: shorter reverbs, fewer voices */
let lightDevice: boolean | null = null;
const light = () => {
  if (lightDevice === null) lightDevice = typeof window !== "undefined" && (!!window.matchMedia?.("(pointer: coarse)").matches || (navigator.hardwareConcurrency ?? 8) <= 4);
  return lightDevice;
};

/** call from a click handler */
export function unlock() {
  if (typeof window === "undefined") return;
  try {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
  } catch {}
  if (ctx) {
    if (ctx.ac.state !== "running") void ctx.ac.resume();
    return;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  const ac = new AC();
  const out = ac.createGain();
  out.gain.value = muted ? 0 : LEVEL;
  const comp = ac.createDynamicsCompressor();
  out.connect(comp).connect(ac.destination);
  const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  let meter: AnalyserNode | null = null;
  if (DEV) {
    meter = ac.createAnalyser();
    meter.fftSize = 2048;
    comp.connect(meter);
  }
  ctx = { ac, out, noise, applause: null, irs: {}, room: null, meter };
  devProbe();
}

/**
 * A few seconds of a room applauding, rendered once in JS: hundreds of handclaps (each a short
 * burst of bright noise, 1-2.5 kHz, decaying in ~10 ms) at random times, panned across the stereo
 * field, the density a little uneven the way real applause swells and thins.
 */
function applauseBuffer(ac: AudioContext): AudioBuffer {
  const sr = ac.sampleRate;
  const len = Math.floor(sr * 3);
  const b = ac.createBuffer(2, len, sr);
  const L = b.getChannelData(0);
  const R = b.getChannelData(1);
  const claps = 520;
  for (let k = 0; k < claps; k++) {
    const at = Math.floor(Math.random() * (len - sr * 0.05));
    const pan = Math.random();
    const amp = 0.25 + Math.random() * 0.75;
    const tau = sr * (0.005 + Math.random() * 0.008);
    const n = Math.floor(tau * 5);
    // a crude band-pass: difference of two one-pole lowpasses
    let a = 0;
    let c = 0;
    const ka = 0.55 + Math.random() * 0.25;
    const kc = 0.12 + Math.random() * 0.08;
    for (let i = 0; i < n; i++) {
      const x = (Math.random() * 2 - 1) * Math.exp(-i / tau) * amp;
      a += (x - a) * ka;
      c += (x - c) * kc;
      const y = a - c;
      L[at + i] += y * (1 - pan);
      R[at + i] += y * pan;
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.9 / (peak || 1);
  for (let i = 0; i < len; i++) {
    L[i] *= g;
    R[i] *= g;
  }
  return b;
}

/** a stereo reverb tail: noise decaying to -60 dB at rt, darkening as it decays (air absorption) */
function impulse(ac: AudioContext, rt: number, pre: number): AudioBuffer {
  const sr = ac.sampleRate;
  const len = Math.floor(sr * (rt + pre));
  const b = ac.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr - pre;
      if (t < 0) continue;
      const a = 0.85 - 0.7 * Math.min(1, t / rt);
      lp += (Math.random() * 2 - 1 - lp) * a;
      d[i] = lp * Math.exp((-6.9 * t) / rt);
    }
  }
  return b;
}

/**
 * Close the current room: fade its input out (whatever was scheduled into it, a roar or applause
 * seconds long, goes quiet with it) and free its nodes a moment later. The next sound opens a
 * fresh room.
 */
function closeRoom(c: Ctx) {
  const r = c.room;
  if (!r) return;
  c.room = null;
  const t = c.ac.currentTime;
  r.input.gain.cancelScheduledValues(t);
  r.input.gain.setValueAtTime(r.input.gain.value, t);
  r.input.gain.linearRampToValueAtTime(0, t + 0.15);
  window.setTimeout(() => r.nodes.forEach((n) => n.disconnect()), 400);
}

/** the venue's room: everything a crowd makes goes in here (dry + its reverb or echo), then out */
function room(c: Ctx): GainNode {
  if (c.room && c.room.venue === venue) return c.room.input;
  closeRoom(c);
  const P = VENUES[venue];
  const ac = c.ac;
  const input = ac.createGain();
  const dry = ac.createGain();
  dry.gain.value = 1;
  input.connect(dry).connect(c.out);
  const wet = ac.createGain();
  wet.gain.value = P.wet;
  const nodes: AudioNode[] = [input, dry, wet];
  if (P.rt > 0) {
    const conv = ac.createConvolver();
    conv.buffer = c.irs[venue] ??= impulse(ac, light() ? P.rt * 0.6 : P.rt, P.pre);
    input.connect(conv).connect(wet).connect(c.out);
    nodes.push(conv);
  } else {
    // open air: the grandstand and the tannoy throw a slap back, a couple of repeats
    const dl = ac.createDelay(1);
    dl.delayTime.value = P.echo;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2200;
    const fb = ac.createGain();
    fb.gain.value = 0.3;
    input.connect(dl).connect(lp).connect(wet).connect(c.out);
    lp.connect(fb).connect(dl);
    nodes.push(dl, lp, fb);
  }
  c.room = { venue, input, nodes };
  return input;
}

const live = (): Ctx | null => (ctx && !muted && ctx.ac.state !== "closed" ? ctx : null);

/* ── building blocks ────────────────────────────────────────────────────────────────────── */

type Dest = "dry" | "room";
const destOf = (c: Ctx, d: Dest) => (d === "room" ? room(c) : c.out);

function tone(freq: number, at: number, dur: number, type: OscillatorType, peak: number, glideTo?: number, dest: Dest = "dry") {
  const c = live();
  if (!c) return;
  const t = c.ac.currentTime + at;
  const o = c.ac.createOscillator();
  const g = c.ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(destOf(c, dest));
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(at: number, dur: number, freq: number, q: number, peak: number, sweepTo?: number, type: BiquadFilterType = "bandpass", dest: Dest = "dry", attack = 0.005) {
  const c = live();
  if (!c) return;
  const t = c.ac.currentTime + at;
  const src = c.ac.createBufferSource();
  src.buffer = c.noise;
  const f = c.ac.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  f.Q.value = q;
  const g = c.ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(destOf(c, dest));
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur + 0.02);
}

/** Peterson & Barney (1952) adult vowel formants F1, F2, F3 (Hz) */
const V = {
  i: [270, 2290, 3010],
  I: [390, 1990, 2550],
  e: [530, 1840, 2480],
  ae: [660, 1720, 2410],
  a: [730, 1090, 2440],
  o: [570, 840, 2410],
  U: [440, 1020, 2240],
  u: [300, 870, 2240],
  A: [640, 1190, 2390],
  er: [490, 1350, 1690],
} as const;
type Vowel = readonly [number, number, number];
type Onset = "t" | "s" | "f" | "th" | "h" | "n" | "w" | null;

/** a consonant's burst before the vowel */
function onset(c: Ctx, t: number, kind: Onset, peak: number, dest: AudioNode) {
  if (!kind || kind === "n" || kind === "w") return;
  const spec = { t: [3800, 1.2, 0.018], s: [5600, 1.6, 0.07], f: [3000, 0.7, 0.06], th: [4200, 0.8, 0.05], h: [1500, 0.6, 0.05] }[kind];
  const src = c.ac.createBufferSource();
  src.buffer = c.noise;
  const f = c.ac.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = spec[0];
  f.Q.value = spec[1];
  const g = c.ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + spec[2]);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random() * 1.5);
  src.stop(t + spec[2] + 0.02);
}

/**
 * Human voices on a vowel: `n` buzzing voices (sawtooth at scattered pitches, each wandering a
 * little) plus breath, through three formant filters that glide from vowel `a` to `b`. One voice
 * is a shout; ten are a section of the crowd going "ooh". Returns nothing; stops itself.
 */
function voices(o: { at: number; dur: number; n: number; f0: [number, number]; glide?: number; a: Vowel; b?: Vowel; gain: number; attack?: number; release?: number; pan?: number; breath?: number; onset?: Onset; formant?: number; dest?: AudioNode }) {
  const c = live();
  if (!c) return;
  const ac = c.ac;
  const t = ac.currentTime + o.at;
  const end = t + o.dur;
  const dest = o.dest ?? room(c);
  const pan = ac.createStereoPanner();
  pan.pan.value = o.pan ?? 0;
  pan.connect(dest);
  const env = ac.createGain();
  const atk = o.attack ?? 0.04;
  const rel = o.release ?? Math.min(0.5, o.dur * 0.45);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(o.gain, t + atk);
  env.gain.setValueAtTime(o.gain, Math.max(t + atk, end - rel));
  env.gain.exponentialRampToValueAtTime(0.0001, end);
  env.connect(pan);
  const sum = ac.createGain();
  sum.gain.value = 1 / Math.sqrt(o.n);
  const k = o.formant ?? 1;
  const b = o.b ?? o.a;
  const fg = [1, 0.5, 0.22];
  const fq = [6, 9, 12];
  for (let j = 0; j < 3; j++) {
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = fq[j];
    f.frequency.setValueAtTime(o.a[j] * k, t);
    f.frequency.linearRampToValueAtTime(b[j] * k, end);
    const g = ac.createGain();
    g.gain.value = fg[j] * (j === 0 ? 2.2 : 3.2);
    sum.connect(f).connect(g).connect(env);
  }
  for (let v = 0; v < o.n; v++) {
    const osc = ac.createOscillator();
    osc.type = "sawtooth";
    const f0 = o.f0[0] + Math.random() * (o.f0[1] - o.f0[0]);
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.linearRampToValueAtTime(f0 * (o.glide ?? 1) * (0.97 + Math.random() * 0.06), end);
    const g = ac.createGain();
    // each voice joins a touch late and at its own strength: a crowd is never in unison
    const late = Math.random() * Math.min(0.12, o.dur * 0.2);
    g.gain.setValueAtTime(0, t);
    g.gain.setValueAtTime(0.4 + Math.random() * 0.6, t + late);
    osc.connect(g).connect(sum);
    osc.start(t);
    osc.stop(end + 0.03);
  }
  const br = ac.createBufferSource();
  br.buffer = c.noise;
  const bg = ac.createGain();
  bg.gain.value = (o.breath ?? 0.5) * 0.6;
  br.connect(bg).connect(sum);
  br.start(t, Math.random() * 1.2);
  br.stop(end + 0.03);
  if (o.onset) onset(c, t - 0.01, o.onset, o.gain * 1.6, pan);
}

/** a boxing bell: two inharmonic partials, a long ring (into the room) */
function bell(at: number, rings = 1, f = 1180) {
  for (let i = 0; i < rings; i++) {
    const t = at + i * 0.32;
    tone(f, t, 1.4, "sine", 0.18, undefined, "room");
    tone(f * 2.76, t, 0.7, "sine", 0.05, undefined, "room");
    tone(f * 5.4, t, 0.25, "sine", 0.025, undefined, "room");
    noise(t, 0.03, 5000, 2, 0.07);
  }
}

/** a handful of people clapping: short bright noise ticks, loosely in time */
function claps(at: number, n: number, peak: number) {
  for (let i = 0; i < n; i++) noise(at + i * (0.11 + Math.random() * 0.05) + Math.random() * 0.03, 0.018, 1500 + Math.random() * 900, 1.1, peak * (0.6 + 0.4 * Math.random()), undefined, "bandpass", "room");
}

/** the whole room applauding (the pre-rendered applause, faded in and out) */
function applause(at: number, dur: number, peak: number) {
  const c = live();
  if (!c) return;
  const t = c.ac.currentTime + at;
  const src = c.ac.createBufferSource();
  // rendered on first use, not in the first tap's handler
  src.buffer = c.applause ??= applauseBuffer(c.ac);
  src.loop = true;
  const g = c.ac.createGain();
  const p = peak * VENUES[venue].claps;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p, t + 0.25);
  g.gain.setValueAtTime(p, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(g).connect(room(c));
  src.start(t, Math.random() * 2.5);
  src.stop(t + dur + 0.05);
}

/** someone whistling: a two-finger rise and fall, or a wolf whistle */
function whistle(at: number) {
  const f = 1900 + Math.random() * 900;
  const p = 0.026 * Math.min(1.4, VENUES[venue].whistle);
  if (Math.random() < 0.5) {
    tone(f, at, 0.22, "sine", p, f * 1.18, "room");
    tone(f * 1.18, at + 0.22, 0.32, "sine", p * 0.9, f * 0.92, "room");
  } else {
    tone(f * 0.8, at, 0.28, "sine", p, f * 1.3, "room");
    tone(f * 1.25, at + 0.34, 0.5, "sine", p * 0.9, f * 0.7, "room");
  }
}

/** one person shouting ("hey!", "go on!", "yeah!"), close by and off to one side */
function shout(at: number, loud = 1) {
  const pick = [
    { a: V.e, b: V.i, onset: "h" as Onset },
    { a: V.ae, b: V.a, onset: null },
    { a: V.o, b: V.U, onset: null },
    { a: V.A, b: V.A, onset: "t" as Onset },
  ][Math.floor(Math.random() * 4)];
  const f0 = 150 + Math.random() * 130;
  voices({ at, dur: 0.22 + Math.random() * 0.3, n: 1, f0: [f0, f0], glide: 0.8 + Math.random() * 0.3, a: pick.a, b: pick.b, gain: 0.022 * loud, attack: 0.02, pan: (Math.random() - 0.5) * 1.6, breath: 0.35, onset: pick.onset, formant: 1.05 + Math.random() * 0.12 });
}

/** a stamp on the wooden risers: a low thud */
function stamp(at: number, peak: number) {
  tone(58 + Math.random() * 14, at, 0.16, "sine", peak, 38, "room");
  noise(at, 0.08, 220, 0.9, peak * 0.5, 120, "lowpass", "room");
}

/** the whole room reacts: a roar of voices and noise that swells and fades (`size` 0.5 .. 1.5) */
function roar(size: number, at = 0) {
  const P = VENUES[venue];
  const s = size * P.roar;
  noise(at, 1.1 + 0.9 * s, 700, 0.7, 0.07 + 0.08 * s, 1300, "bandpass", "room", 0.15);
  noise(at + 0.05, 1.0 + 1.0 * s, 1700, 1.0, 0.035 + 0.045 * s, 2300, "bandpass", "room", 0.15);
  voices({ at, dur: 1.2 + 1.1 * s, n: light() ? 6 : 10, f0: [130, 280], glide: 1.12, a: V.ae, b: V.a, gain: 0.05 + 0.05 * s, attack: 0.18, release: 0.9 + 0.4 * s, breath: 0.8, formant: 1.08 });
  claps(at + 0.35, 4 + Math.floor(6 * s), 0.07);
  if (s > 0.8) applause(at + 0.4, 1.5 + 1.2 * s, 0.05 + 0.03 * s);
  if (size > 0.9) {
    whistle(at + 0.5);
    whistle(at + 0.9 + Math.random() * 0.3);
  }
}

/* ── the crowd bed ──────────────────────────────────────────────────────────────────────── */

type Bed = {
  venue: Venue;
  srcs: AudioScheduledSourceNode[];
  layers: GainNode[];
  master: GainNode;
  tone: BiquadFilterNode;
  /** the roar layer: voices on an open vowel that come in as the room gets loud */
  roarGain: GainNode;
  roarF: BiquadFilterNode[];
  oscs: OscillatorNode[];
  oscGains: GainNode[];
  /** the crowd's own level (its mood) */
  level: number;
  /** what it's at with the commentary line's duck or swell on top (lineFxAt) */
  eff: number;
  timer: number;
  nextStamp: number;
};
let bed: Bed | null = null;
let hooves: { id: number } | null = null;

/**
 * How the room moves on each beat (240 ms) at level `eff`. Below `CALM` (bets open, people finding
 * their seats) it is a steady murmur: the layers drift slowly and a little, and nothing sounds on
 * its own. From there up the drift quickens and deepens into a restless crowd by 0.6.
 */
export const CALM = 0.35;
export function roomBeat(eff: number): { calm: boolean; every: number; low: number; range: number; tc: number } {
  const k = Math.max(0, Math.min(1, (eff - CALM) / 0.25));
  return { calm: eff < CALM, every: k === 0 ? 6 : 1, low: 0.88 - 0.33 * k, range: 0.24 + 0.36 * k, tc: 1.4 - 1.05 * k };
}

/**
 * A room full of people, built from noise and voices: three murmur layers in the bands voices
 * live in (chest, vowels, sibilance), each drifting on its own so it never sounds like a steady
 * hiss, plus a bank of buzzing voices on an open vowel that rises out of the murmur as the room
 * gets excited (a roar is people shouting, not wind). On top: scattered claps, whistles, near
 * shouts and, in the pit, stamping, at a density that follows the level.
 */
function ensureBed(): Bed | null {
  const c = live();
  if (!c) return null;
  if (bed && bed.venue === venue) return bed;
  if (bed) stopBed();
  const ac = c.ac;
  const P = VENUES[venue];
  const master = ac.createGain();
  master.gain.value = 0.0001;
  const tone = ac.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = P.bright[0];
  tone.connect(master).connect(room(c));
  const srcs: AudioScheduledSourceNode[] = [];
  const layers: GainNode[] = [];
  for (const m of P.bed) {
    const src = ac.createBufferSource();
    src.buffer = c.noise;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = m.f;
    f.Q.value = m.q;
    const g = ac.createGain();
    g.gain.value = m.g;
    const p = ac.createStereoPanner();
    p.pan.value = m.pan;
    src.connect(f).connect(g).connect(p).connect(tone);
    src.start(0, Math.random() * 1.8);
    srcs.push(src);
    layers.push(g);
  }
  // the roar voices
  const roarGain = ac.createGain();
  roarGain.gain.value = 0;
  roarGain.connect(tone);
  const sum = ac.createGain();
  const roarF: BiquadFilterNode[] = [];
  const fg = [2.2, 1.6, 0.7];
  V.a.forEach((fr, j) => {
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = fr * 1.08;
    f.Q.value = [4, 6, 8][j];
    const g = ac.createGain();
    g.gain.value = fg[j];
    sum.connect(f).connect(g).connect(roarGain);
    roarF.push(f);
  });
  const oscs: OscillatorNode[] = [];
  const oscGains: GainNode[] = [];
  const n = light() ? 5 : 9;
  for (let i = 0; i < n; i++) {
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 130 + Math.random() * 150;
    const g = ac.createGain();
    g.gain.value = 0.5 / Math.sqrt(n);
    o.connect(g).connect(sum);
    o.start();
    oscs.push(o);
    oscGains.push(g);
  }
  const br = ac.createBufferSource();
  br.buffer = c.noise;
  br.loop = true;
  const bg = ac.createGain();
  bg.gain.value = 0.35;
  br.connect(bg).connect(sum);
  br.start(0, Math.random());
  srcs.push(br, ...oscs);
  const b: Bed = { venue, srcs, layers, master, tone, roarGain, roarF, oscs, oscGains, level: 0, eff: 0, timer: 0, nextStamp: 0 };
  let beats = 0;
  // the room breathes: every beat each layer drifts; claps, whistles, shouts follow the excitement
  b.timer = window.setInterval(() => {
    const cc = live();
    if (!cc || bed !== b) return;
    const t = cc.ac.currentTime;
    const P2 = VENUES[b.venue];
    // the room's bustle follows what it sounds like now (a swell under a big call included)
    b.eff = effLevel(b, t);
    const how = roomBeat(b.eff);
    if (beats++ % how.every === 0) b.layers.forEach((g, i) => g.gain.setTargetAtTime(P2.bed[i].g * (how.low + how.range * Math.random()), t, how.tc));
    // people waiting: only the murmur. Lone claps and voices over a quiet room sound like a
    // crackling speaker, not a crowd (the voices below are silent at this level anyway)
    if (how.calm) return;
    // the roar voices wander in pitch and drop in and out; the vowel drifts between "ah", "eh" and "ae"
    b.oscs.forEach((o, i) => {
      o.frequency.setTargetAtTime((120 + Math.random() * 170) * (1 + 0.25 * Math.min(1, b.eff)), t, 0.25);
      b.oscGains[i].gain.setTargetAtTime((Math.random() < 0.8 ? 0.6 : 0.1) / Math.sqrt(b.oscs.length), t, 0.2);
    });
    const vw = [V.a, V.ae, V.e, V.A][Math.floor(Math.random() * 4)];
    b.roarF.forEach((f, j) => f.frequency.setTargetAtTime(vw[j] * 1.08, t, 0.4));
    const L = b.eff;
    if (Math.random() < (0.1 + 0.3 * L) * P2.claps) claps(0.05 + Math.random() * 0.2, 2 + Math.floor(Math.random() * (3 + 7 * L)), 0.045 + 0.06 * Math.min(1, L));
    if (L > 0.6 && Math.random() < 0.1 * L * P2.whistle) whistle(Math.random() * 0.25);
    if (Math.random() < P2.shouts * (0.04 + 0.22 * Math.max(0, L - 0.25))) shout(Math.random() * 0.2, 0.7 + 0.6 * Math.min(1, L));
    // the pit: stamping on the risers, in time, when it gets going
    if (P2.stomp > 0 && L > 0.75) {
      const beat = 0.46;
      if (b.nextStamp < t) b.nextStamp = Math.ceil(t / beat) * beat;
      while (b.nextStamp < t + 0.3) {
        stamp(b.nextStamp - t, 0.09 * P2.stomp * Math.min(1, L - 0.55));
        b.nextStamp += beat;
      }
    }
  }, 240);
  bed = b;
  return b;
}

/**
 * The commentary line's hold on the room (boothCue): the crowd's level is multiplied by `duck`
 * and has `lift` added, fully from the cue until its hold ends (the gains' own time constants make
 * the attack), then let go linearly over the release. Audio-clock seconds. Never fed back into the
 * mood's level: when it ends, the room is wherever the show has taken it.
 */
type LineFx = { t0: number; hold: number; release: number; lift: number; duck: number };
let lineFx: LineFx | null = null;

function lineFxAt(t: number): { lift: number; duck: number } {
  const f = lineFx;
  if (!f) return { lift: 0, duck: 1 };
  const dt = t - f.t0;
  const k = dt < 0 ? 0 : dt <= f.hold ? 1 : dt < f.hold + f.release ? 1 - (dt - f.hold) / f.release : 0;
  if (dt >= f.hold + f.release) lineFx = null;
  return { lift: f.lift * k, duck: 1 - (1 - f.duck) * k };
}

/** the bed's level at audio time `t`: its mood with the line's duck and swell on top */
function effLevel(b: Bed, t: number): number {
  const fx = lineFxAt(t);
  return Math.max(0, b.level * fx.duck + fx.lift);
}

/** point the bed's gains at level `eff`, from audio time `t`, with time constant `tc` (s) */
function aimBed(b: Bed, eff: number, t: number, tc: number) {
  const P = VENUES[b.venue];
  b.master.gain.setTargetAtTime(Math.max(0.0001, P.level * Math.min(1.6, eff) + 0.01), t, tc);
  // an excited crowd is brighter (more voices shouting, fewer talking)
  b.tone.frequency.setTargetAtTime(P.bright[0] + (P.bright[1] - P.bright[0]) * Math.min(1, eff / 1.2), t, tc + 0.05);
  b.roarGain.gain.setTargetAtTime(0.55 * Math.max(0, eff - 0.4) ** 1.3, t, tc + 0.05);
}

/** set the bed's level: `level` 0 (a quiet room) .. 1 (a roar) .. 1.4 (an eruption) */
function bedLevel(level: number) {
  const b = ensureBed();
  const c = live();
  if (!b || !c) return;
  const t = c.ac.currentTime;
  b.level = level;
  b.eff = effLevel(b, t);
  aimBed(b, b.eff, t, lineFx ? 0.15 : 0.25);
}

function stopBed() {
  if (!bed || !ctx) return;
  const { srcs, master, timer } = bed;
  bed = null;
  clearInterval(timer);
  const t = ctx.ac.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setTargetAtTime(0.0001, t, 0.4);
  for (const s of srcs) s.stop(t + 2);
}

function stopHooves() {
  if (hooves) clearInterval(hooves.id);
  hooves = null;
}

export function stopAll() {
  stopBed();
  stopHooves();
  if (ctx) closeRoom(ctx);
}

/* ── voices over the PA ─────────────────────────────────────────────────────────────────── */

/**
 * Someone on the microphone: one voice, a string of syllables (vowel, onset, length, pitch),
 * through a PA's band (a horn's 300 Hz - 3.5 kHz) into the room. Used for the ring announcer's
 * walk-out cadence and the race caller.
 */
function pa(at: number, syl: { v: Vowel; on?: Onset; d: number; f: number }[], level: number, f0: number) {
  const c = live();
  if (!c || PA_LEVEL <= 0) return;
  // a real commentator has the microphone (setCommentator)
  if (commentatorFor && venueOf(commentatorFor) === venue) return;
  const gain = level * PA_LEVEL;
  const ac = c.ac;
  let t = ac.currentTime + at;
  const hp = ac.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 300;
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 3500;
  hp.connect(lp).connect(room(c));
  const env = ac.createGain();
  env.gain.value = 0.0001;
  env.connect(hp);
  const sum = ac.createGain();
  const fs: BiquadFilterNode[] = [];
  [2.4, 3.4, 1.4].forEach((g0, j) => {
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = [7, 10, 12][j];
    const g = ac.createGain();
    g.gain.value = g0;
    sum.connect(f).connect(g).connect(env);
    fs.push(f);
  });
  const osc = ac.createOscillator();
  osc.type = "sawtooth";
  osc.connect(sum);
  const br = ac.createBufferSource();
  br.buffer = c.noise;
  const bg = ac.createGain();
  bg.gain.value = 0.12;
  br.connect(bg).connect(sum);
  const start = t;
  for (const s of syl) {
    const on = Math.min(0.03, s.d * 0.2);
    osc.frequency.setValueAtTime(f0 * s.f, t);
    osc.frequency.linearRampToValueAtTime(f0 * s.f * 0.94, t + s.d);
    fs.forEach((f, j) => f.frequency.setValueAtTime(s.v[j], t));
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + on);
    env.gain.setValueAtTime(gain, t + s.d * 0.75);
    env.gain.exponentialRampToValueAtTime(0.0001, t + s.d);
    if (s.on) onset(c, t - 0.005, s.on, gain * 1.2, hp);
    t += s.d + 0.015;
  }
  osc.start(start);
  osc.stop(t + 0.05);
  br.start(start, Math.random());
  br.stop(t + 0.05);
}

const VOWELS: Vowel[] = [V.a, V.e, V.i, V.o, V.u, V.A, V.ae, V.I, V.er];
const ONSETS: Onset[] = ["t", "s", "h", "f", "n", null, null, "th"];

/** the race caller: a phrase at a steady ~4.5 syllables/s; `x` 0..1 the race's tension (pitch, level, shorter phrases) */
function callerPhrase(at: number, x: number) {
  const n = Math.round(14 - 7 * x);
  const syl = Array.from({ length: n }, (_, i) => ({
    v: VOWELS[Math.floor(Math.random() * VOWELS.length)],
    on: ONSETS[Math.floor(Math.random() * ONSETS.length)],
    d: 0.16 + Math.random() * 0.1,
    // a phrase rises to its stressed name and falls off at the end
    f: 1 + 0.12 * Math.sin((i / n) * Math.PI) + (i === n - 1 ? -0.06 : 0) + (Math.random() - 0.5) * 0.08,
  }));
  // up to ~15 semitones higher by the finish, and a little louder
  pa(at, syl, 0.03 * (1 + 0.4 * x), 112 * 2 ** ((14 * x * x) / 12));
}

/* ── the booth: the room under the commentary (ui/speech.ts; tuned in ui/delivery.ts) ───────── */

const showMs = () => arenaShow.elapsed();

/**
 * The room under one commentary line, as it goes on air: the crowd ducks (a steady line, so it's
 * heard), edges up, swells or roars (an envelope on top of the mood's level that the conductor's
 * every-tick update keeps), plus a whoosh, a riser into a peak's held breath, and a one-off crowd
 * rise for a takeover the show has no sound of its own for (a lead change). Silent when muted.
 */
export function boothCue(c: LineCue) {
  const cc = live();
  if (!cc) return;
  const t = cc.ac.currentTime;
  logCue(`booth:${["steady", "lifted", "surge", "peak"][c.intensity]}${c.duck < 1 ? ":duck" : ""}${c.lift > 0 ? `:lift${c.lift}` : ""}${c.swell > 0 ? ":swell" : ""}`, showMs());
  if (c.duck < 1 || c.lift > 0) {
    duck((c.attackMs + c.holdMs) / 1000); // the radio makes room for the line too
    const attack = Math.max(0.03, c.attackMs / 1000);
    lineFx = { t0: t, hold: attack + c.holdMs / 1000, release: Math.max(0.1, c.releaseMs / 1000), lift: c.lift, duck: c.duck };
    const b = bed && bed.venue === venue ? bed : null;
    if (b) {
      // straight to the line's level (the attack is the gains' time constant), then let go at the
      // end of the hold even if nothing else updates the room (the ring walks, before the show)
      for (const p of [b.master.gain, b.tone.frequency, b.roarGain.gain]) p.cancelScheduledValues(t);
      b.eff = effLevel(b, t);
      aimBed(b, b.eff, t, attack / 3);
      aimBed(b, b.level, t + lineFx.hold, lineFx.release / 3);
    }
  }
  // (a line that neither ducks nor lifts leaves the last one's tail to run out)
  if (c.whoosh) whoosh(0);
  if (c.riserMs > 0) riser(c.riserMs / 1000);
  if (c.swell > 0) roar(c.swell);
}

/** the line on air was cut short or the show stopped: the room lets go of its duck or swell */
export function boothRelease() {
  if (!lineFx) return;
  lineFx = null;
  const c = live();
  const b = bed;
  if (!c || !b) return;
  const t = c.ac.currentTime;
  for (const p of [b.master.gain, b.tone.frequency, b.roarGain.gain]) p.cancelScheduledValues(t);
  b.eff = b.level;
  aimBed(b, b.level, t, 0.3);
}

/**
 * The broadcast sting as a peak line's big beat lands, one per booth: the race caller's bright
 * "shing" (a TV race graphic), fight night's heavy impact, the boxing booth's tight thump with the
 * timekeeper's clapper. Dry, not in the venue's room: it's the broadcast, not the building.
 */
export function boothSting(kind: StingKind) {
  const c = live();
  if (!c) return;
  logCue(`booth:sting:${kind}`, showMs());
  duck(1.2);
  if (kind === "impact") {
    tone(52, 0, 0.9, "sine", 0.5, 28);
    noise(0, 0.45, 420, 0.7, 0.3, 90, "lowpass");
    noise(0, 0.05, 2600, 2.2, 0.2);
    tone(196, 0, 0.16, "square", 0.03, 98);
    // the hall throws it back
    noise(0.03, 0.9, 900, 0.8, 0.045, 300, "bandpass", "room", 0.02);
  } else if (kind === "shing") {
    tone(72, 0, 0.4, "sine", 0.24, 42);
    tone(1568, 0, 0.6, "triangle", 0.065, 1610);
    tone(2349, 0.012, 0.45, "sine", 0.032);
    noise(0, 0.5, 7000, 0.7, 0.055, 9500, "highpass", "dry", 0.004);
  } else {
    tone(84, 0, 0.3, "sine", 0.32, 46);
    noise(0, 0.05, 1800, 1.4, 0.14);
    tone(2860, 0.02, 0.28, "sine", 0.026);
  }
}

/** a quick sweep of air as a takeover is called */
function whoosh(at: number) {
  noise(at, 0.36, 500, 1.1, 0.065, 3200, "bandpass", "dry", 0.14);
}

/** a rising sweep through a peak's held breath, ending as the voice comes in (`dur` s) */
function riser(dur: number) {
  noise(0, dur + 0.05, 900, 0.9, 0.055, 5200, "bandpass", "dry", Math.max(0.01, dur));
}

/* ── the API ────────────────────────────────────────────────────────────────────────────── */

export const sfx = {
  /** a chip down on the bet */
  bet() {
    noise(0, 0.05, 2400, 2.5, 0.2);
    tone(1100, 0, 0.06, "triangle", 0.05, 800);
  },

  /** which venue's room and crowd to use (the conductor sets it per round) */
  venue(g: ArenaGameId) {
    venue = venueOf(g);
  },
  /** keep a crowd going (betting, or a viewer who turned the sound on mid-show) */
  crowd(level = 0.55) {
    venue = venueOf(arenaShow.get().game);
    const had = bed && bed.venue === venue;
    if (!had) bedLevel(level);
  },
  /** the crowd's level from its mood (three/crowd/mood.ts), set every tick by the conductor */
  mood(energy: number) {
    bedLevel(energy);
  },

  /* ── the fights ─────────────────────────────────────────────────────────────── */
  /** the walk-out: the ring announcer on the PA, and the room cheering the fighters in */
  walkout() {
    if (live()) duck(4);
    const loud = venue === "pit" ? 0.8 : 1;
    // "Ladies and gentlemen ... (the long drawn-out line)": quick syllables, a pause, then held vowels that climb
    const s = (v: Vowel, d: number, f: number, on: Onset = null) => ({ v, d, f, on });
    pa(
      0.1,
      [s(V.e, 0.16, 1.05, "n"), s(V.I, 0.13, 1.0, "t"), s(V.ae, 0.14, 1.1), s(V.e, 0.12, 1.0, "n"), s(V.e, 0.12, 0.95, "t"), s(V.I, 0.2, 0.9, "s"), s(V.a, 0.4, 1.0, "h"), s(V.e, 0.32, 1.15, "t"), s(V.a, 0.95, 1.3, "w")],
      0.045 * loud,
      venue === "pit" ? 128 : 104,
    );
    applause(0.2, 3.2, 0.05);
    roar(0.6, 2.6);
  },
  /** the opening bell */
  fightStart() {
    bell(0, 2, venue === "pit" ? 1420 : 1180);
  },
  roundBell() {
    bell(0, 1, venue === "pit" ? 1420 : 1180);
  },
  /** the end of a round: the bell, then applause and whistles for the round */
  roundEnd() {
    bell(0, 1, venue === "pit" ? 1420 : 1180);
    applause(0.25, 2.6, 0.06);
    whistle(0.6);
    if (venue === "pit") {
      shout(0.5, 1.2);
      shout(0.9, 1);
    }
  },
  /** a landed blow: a thump scaled by damage; a big one adds a crack and the crowd's "ohh!" */
  hit(power = 0.5) {
    const p = Math.max(0.2, Math.min(1, power));
    tone(120 - 30 * p, 0, 0.12 + 0.08 * p, "sine", 0.35 + 0.35 * p, 45);
    noise(0, 0.07 + 0.05 * p, 1400, 1, 0.25 + 0.3 * p, 300);
    if (p > 0.6) {
      noise(0, 0.03, 4200, 3, 0.18);
      sfx.ohh(p);
    }
  },
  /** "ohhh!": the room lifts as a big one lands */
  ohh(p = 0.8) {
    voices({ at: 0.06, dur: 1.1, n: light() ? 6 : 10, f0: [135, 240], glide: 1.15, a: V.o, b: V.a, gain: 0.05 + 0.04 * p, attack: 0.09, release: 0.6, breath: 0.6, formant: 1.08 });
    roar(0.45 * p, 0.12);
  },
  /** a blow caught on the gloves: a duller, padded smack */
  block() {
    noise(0, 0.06, 800, 1.4, 0.22, 400);
    tone(180, 0, 0.07, "sine", 0.12, 120);
  },
  /** a swing at air; a big one draws the crowd's sharp "ooh" */
  whiff(big = false) {
    noise(0, 0.16, 900, 1.2, 0.1, 2600, "bandpass");
    if (big) sfx.ooh();
  },
  /** "ooooh": the room sucks in a breath at a near miss */
  ooh() {
    voices({ at: 0.04, dur: 1.0, n: light() ? 6 : 10, f0: [140, 230], glide: 0.85, a: V.u, b: V.U, gain: 0.06, attack: 0.14, release: 0.55, breath: 0.45, formant: 1.06 });
  },
  /** boos: a long clinch, nobody throwing (`dur` s) */
  boo(dur: number) {
    const d = Math.max(0.8, Math.min(3, dur));
    voices({ at: 0, dur: d, n: light() ? 6 : 12, f0: [92, 150], glide: 0.9, a: V.u, b: V.u, gain: 0.05 * (venue === "pit" ? 1.2 : 1), attack: 0.35, release: 0.5, breath: 0.35, formant: 1.0 });
    if (venue === "pit") whistle(0.4);
  },
  /** down on the canvas: a heavy thud and the crowd roars */
  knockdown() {
    tone(70, 0, 0.45, "sine", 0.7, 32);
    noise(0, 0.25, 500, 0.8, 0.35, 120, "lowpass");
    roar(1);
  },
  /**
   * One number of the referee's count (`n` 1..10), the crowd counting along with it. They chant
   * louder number by number; over a KO (`ko`) the whole room is on it.
   */
  count(n = 1, ko = false) {
    const k = Math.max(1, Math.min(10, n)) - 1;
    const NUM: [Vowel, Vowel, Onset][] = [
      [V.A, V.A, "w"],
      [V.u, V.u, "t"],
      [V.i, V.i, "th"],
      [V.o, V.o, "f"],
      [V.a, V.i, "f"],
      [V.I, V.I, "s"],
      [V.e, V.e, "s"],
      [V.e, V.i, null],
      [V.a, V.i, "n"],
      [V.e, V.e, "t"],
    ];
    const [a, b, on] = NUM[k];
    // the referee, close and clipped
    voices({ at: 0, dur: 0.26, n: 1, f0: [118, 118], glide: 0.86, a, b, gain: 0.04, attack: 0.015, release: 0.12, breath: 0.4, onset: on });
    // the crowd, a beat behind and building
    const loud = (ko ? 0.035 : 0.022) + (ko ? 0.004 : 0.003) * k;
    voices({ at: 0.05, dur: 0.34, n: light() ? 6 : ko ? 12 : 9, f0: [120, 230], glide: 0.88, a, b, gain: loud, attack: 0.03, release: 0.16, breath: 0.6, onset: on, formant: 1.08 });
  },
  /** back on their feet: a cheer and applause */
  rise() {
    roar(0.55);
    applause(0.2, 1.8, 0.05);
  },
  /** the KO: the thud, the bell rung out, the crowd erupts, then a second wave */
  ko() {
    tone(60, 0, 0.6, "sine", 0.8, 28);
    noise(0, 0.35, 400, 0.8, 0.4, 100, "lowpass");
    bell(0.35, 3, venue === "pit" ? 1420 : 1180);
    roar(1.5);
    roar(0.9, 1.6);
    applause(0.6, 4, 0.07);
    if (venue === "pit") for (let i = 0; i < 6; i++) shout(0.4 + i * 0.3, 1.3);
  },
  /** the winner's moment after the replay: applause and cheering */
  celebrate() {
    roar(0.8);
    applause(0, 3.5, 0.06);
    whistle(0.3);
    whistle(0.9);
  },
  /** showboating: whistles and a few jeers */
  taunt() {
    whistle(0.1);
    shout(0.3, 1);
    if (venue === "pit") shout(0.55, 1.1);
  },
  /* ── Chog Fight v3: the wrestling, the pin, the judges (conductor.ts fightCuesV3) ─────── */
  /** a takedown or a throw hits the mat: the boom of the canvas, the ropes rattling, the room's "ohh" (`power` 0..1) */
  matSlam(power = 0.7) {
    const p = Math.max(0.3, Math.min(1, power));
    tone(64 - 14 * p, 0, 0.55, "sine", 0.55 + 0.3 * p, 30);
    noise(0, 0.32, 380, 0.7, 0.32 + 0.2 * p, 90, "lowpass");
    // the ring's boards and the ropes shaking
    for (let i = 0; i < 4; i++) noise(0.03 + i * 0.045, 0.05, 1100 + i * 180, 3.5, 0.06 * p, undefined, "bandpass", "room");
    noise(0.02, 0.8, 900, 0.8, 0.04 * p, 260, "bandpass", "room", 0.01);
    sfx.ohh(0.6 + 0.4 * p);
  },
  /** a shot sprawled on and stuffed: a scuffle on the canvas and a few cheers for the defence */
  stuffed() {
    noise(0, 0.12, 700, 1.1, 0.2, 260, "lowpass");
    tone(150, 0, 0.1, "sine", 0.14, 90);
    claps(0.15, 5, 0.05);
    shout(0.25, 0.9);
  },
  /** up off the ropes: a rush of air and the room rising with the flyer */
  takeFlight() {
    whoosh(0);
    voices({ at: 0.05, dur: 0.9, n: light() ? 6 : 10, f0: [140, 250], glide: 1.25, a: V.o, b: V.a, gain: 0.045, attack: 0.12, release: 0.4, breath: 0.6, formant: 1.08 });
  },
  /** v6: up the corner to the top rope: the turnbuckle and the ropes creaking under each step, and the room rising with the climb */
  ropeClimb() {
    for (let i = 0; i < 3; i++) {
      noise(i * 0.2, 0.09, 520 + i * 140, 4, 0.07, 300, "bandpass", "room");
      tone(92 + i * 9, i * 0.2, 0.14, "sine", 0.1, 70, "room");
    }
    // the murmur building as it stands up there: "ooooh", climbing
    voices({ at: 0.05, dur: 1.4, n: light() ? 6 : 12, f0: [130, 240], glide: 1.35, a: V.u, b: V.o, gain: 0.05, attack: 0.4, release: 0.5, breath: 0.55, formant: 1.06 });
    whistle(0.5);
  },
  /** v6: the leap off the top rope: a long rush of air and the whole room going up with it */
  topLeap() {
    noise(0, 0.45, 450, 1.1, 0.08, 3600, "bandpass", "dry", 0.12);
    voices({ at: 0.02, dur: 0.8, n: light() ? 6 : 12, f0: [150, 270], glide: 1.3, a: V.o, b: V.a, gain: 0.06, attack: 0.08, release: 0.35, breath: 0.6, formant: 1.08 });
    roar(0.6, 0.1);
  },
  /** a flying move that hits nothing: a body on the canvas and the room wincing */
  wipeout() {
    tone(70, 0, 0.4, "sine", 0.45, 34);
    noise(0, 0.25, 420, 0.8, 0.28, 110, "lowpass");
    sfx.ooh();
  },
  /** one slap of the referee's palm on the canvas (`n` 1..3), the room counting with it, louder each time */
  pinSlap(n = 1) {
    const k = Math.max(1, Math.min(3, n)) - 1;
    noise(0, 0.04, 2200, 1.6, 0.3 + 0.06 * k);
    tone(150, 0, 0.09, "sine", 0.22, 90);
    sfx.count(n, k >= 1);
  },
  /** a kick-out: the shoulder comes up just in time, the room gasps and roars */
  kickOut(two = true) {
    voices({ at: 0, dur: 0.5, n: light() ? 6 : 10, f0: [150, 260], glide: 1.3, a: V.o, b: V.o, gain: 0.05, attack: 0.03, release: 0.25, breath: 0.6, formant: 1.06 });
    roar(two ? 1.1 : 0.6, 0.2);
    if (two) stamp(0.25, 0.12);
  },
  /** the third slap: the count's last number, the bell rung out, the room erupting (as the KO) */
  pinFall() {
    noise(0, 0.05, 2200, 1.6, 0.42);
    tone(140, 0, 0.12, "sine", 0.3, 80);
    sfx.count(3, true);
    bell(0.25, 3, venue === "pit" ? 1420 : 1180);
    roar(1.5, 0.1);
    roar(0.9, 1.6);
    applause(0.5, 4, 0.07);
  },
  /** the bell at the end of the last round, rung out; the room on its feet for both */
  finalBell() {
    bell(0, 3, venue === "pit" ? 1420 : 1180);
    roar(0.9, 0.2);
    applause(0.3, 3, 0.07);
    whistle(0.7);
  },
  /**
   * Under the judges' cards and the suspense: a low drum roll that builds for `dur` s and stops
   * dead for the raise (the conductor hushes the crowd bed under it)
   */
  drumroll(dur: number) {
    const d = Math.max(1, Math.min(14, dur));
    const n = Math.round(d * 9);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      // slow rolls at first, a tight roll at the end; quiet, then up
      const at = d * (1 - (1 - x) ** 1.35);
      noise(at, 0.06, 190 + 60 * x, 0.9, 0.04 + 0.1 * x * x, 110, "lowpass");
      if (i % 3 === 0) tone(62, at, 0.12, "sine", 0.05 + 0.1 * x, 44);
    }
  },
  /** a judge's card read out: one deep drum hit and a murmur */
  cardThud() {
    tone(58, 0, 0.5, "sine", 0.4, 36);
    noise(0, 0.2, 300, 0.8, 0.16, 120, "lowpass");
    voices({ at: 0.15, dur: 0.8, n: light() ? 5 : 8, f0: [110, 190], glide: 0.95, a: V.er, b: V.U, gain: 0.025, attack: 0.2, release: 0.4, breath: 0.5 });
  },
  /** the hand goes up: a brass sting, the room erupting, then a second wave */
  handRaise() {
    tone(52, 0, 0.8, "sine", 0.45, 30);
    for (const [i, f] of [392, 523, 659, 784].entries()) {
      tone(f, 0.04 + i * 0.05, 0.9, "sawtooth", 0.028, undefined, "room");
      tone(f * 2, 0.04 + i * 0.05, 0.5, "triangle", 0.02, undefined, "room");
    }
    noise(0.05, 0.6, 6500, 0.7, 0.05, 9000, "highpass");
    roar(1.5, 0.05);
    roar(1, 1.5);
    applause(0.4, 4, 0.08);
    if (venue === "pit") for (let i = 0; i < 4; i++) shout(0.4 + i * 0.3, 1.2);
  },
  /** a rooster's crow (Moncock): a rising then falling nasal sweep */
  crow() {
    tone(700, 0, 0.18, "sawtooth", 0.05, 1100);
    tone(1100, 0.18, 0.5, "sawtooth", 0.05, 650);
  },

  /* ── the derby ──────────────────────────────────────────────────────────────── */
  /** "and they're off!": the gates bang open, the starting bell, the caller, the surge */
  raceStart() {
    // the stall doors: a metal clatter down the gate
    for (let i = 0; i < 6; i++) {
      noise(i * 0.012, 0.09, 2400 + i * 200, 2.5, 0.12);
      tone(320 + i * 30, i * 0.012, 0.12, "square", 0.025, 180);
    }
    tone(90, 0, 0.2, "sine", 0.3, 40);
    // the starting bell rings as the doors open
    for (let i = 0; i < 10; i++) tone(1560, i * 0.075, 0.08, "triangle", 0.05, undefined, "room");
    pa(0.15, [{ v: V.ae, d: 0.14, f: 1.0 }, { v: V.e, d: 0.16, f: 1.06, on: "th" }, { v: V.o, d: 0.5, f: 1.35, on: null }], 0.04, 120);
    roar(0.9, 0.1);
    sfx.hooves(1);
  },
  /** the race caller, one phrase; `x` 0..1 the race's tension */
  caller(x: number) {
    callerPhrase(0, Math.max(0, Math.min(1, x)));
  },
  /** galloping feet; `speed` 0..1.5 sets the beat, 0 stops it */
  hooves(speed: number) {
    stopHooves();
    if (speed <= 0 || !live()) return;
    const period = Math.max(70, 190 - 80 * speed);
    let k = 0;
    const id = window.setInterval(() => {
      const beat = k++ % 4;
      noise(0, 0.04, 300 + beat * 60, 1.5, beat === 0 ? 0.16 : 0.09);
    }, period);
    hooves = { id };
  },
  /** the leaders cross the line: the roar peaks, the caller calls it, then cheers and groans */
  finish() {
    stopHooves();
    noise(0, 0.03, 6000, 2, 0.12);
    roar(1.4);
    roar(0.8, 1.3);
    pa(0.05, [{ v: V.a, d: 0.2, f: 1.5, on: "h" }, { v: V.I, d: 0.18, f: 1.6, on: "t" }, { v: V.o, d: 0.8, f: 1.7, on: null }], 0.045, 112 * 2 ** (14 / 12) * 0.6);
    // the tickets that lost: a groan under the cheering
    voices({ at: 1.2, dur: 1.4, n: light() ? 5 : 9, f0: [100, 170], glide: 0.75, a: V.o, b: V.a, gain: 0.03, attack: 0.25, release: 0.8, breath: 0.5 });
    applause(1.6, 4, 0.06);
  },

  /* ── the result, for every arena game ──────────────────────────────────────────── */
  win(big = false) {
    const notes = big ? [523, 659, 784, 1047, 1319] : [659, 784, 988];
    notes.forEach((n, i) => {
      tone(n, i * 0.09, 0.34, "triangle", 0.2);
      tone(n * 2, i * 0.09, 0.18, "sine", 0.05);
    });
    if (big) noise(notes.length * 0.09, 0.6, 6000, 0.8, 0.06);
  },
  lose() {
    tone(392, 0, 0.2, "triangle", 0.12, 370);
    tone(311, 0.17, 0.4, "triangle", 0.11, 262);
  },
  /** the show is over (or skipped, or the room switched): let the crowd settle */
  end() {
    stopAll();
  },
};

/* ── dev probe: what is playing, and how loud (no ears needed) ──────────────────────────── */

export type SoundProbe = {
  log: { at: number; cue: string }[];
  state: () => { venue: Venue; bed: boolean; level: number; eff: number; commentator: ArenaGameId | null; room: Venue | null; ctx: string };
  meter: () => { rms: number; peak: number } | null;
};

function devProbe() {
  if (!DEV || typeof window === "undefined") return;
  const w = window as Window & { __arenaSound?: SoundProbe };
  const buf = new Float32Array(2048);
  w.__arenaSound = {
    log: w.__arenaSound?.log ?? [],
    state: () => ({ venue, bed: !!bed, level: bed?.level ?? 0, eff: bed?.eff ?? 0, commentator: commentatorFor, room: ctx?.room?.venue ?? null, ctx: ctx?.ac.state ?? "none" }),
    meter: () => {
      const m = ctx?.meter;
      if (!m) return null;
      m.getFloatTimeDomainData(buf);
      let s = 0;
      let p = 0;
      for (const x of buf) {
        s += x * x;
        p = Math.max(p, Math.abs(x));
      }
      return { rms: Math.sqrt(s / buf.length), peak: p };
    },
  };
}

/** dev only: note a cue in the probe's log (the conductor calls it as each cue fires) */
export function logCue(cue: string, at: number) {
  if (!DEV || typeof window === "undefined") return;
  const w = window as Window & { __arenaSound?: SoundProbe };
  if (!w.__arenaSound) w.__arenaSound = { log: [], state: () => ({ venue, bed: !!bed, level: bed?.level ?? 0, eff: bed?.eff ?? 0, commentator: commentatorFor, room: null, ctx: ctx?.ac.state ?? "none" }), meter: () => null };
  const log = w.__arenaSound.log;
  log.push({ at: Math.round(at), cue });
  if (log.length > 400) log.splice(0, log.length - 400);
}
