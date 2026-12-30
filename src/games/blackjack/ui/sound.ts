"use client";
/**
 * The table's sounds, synthesised (no audio files): a card's flick on the
 * felt, a chip's clack, a soft two-note chime for a win. Quiet by design, and
 * off until the first tap (browsers keep audio locked until then).
 */

import { cutBus, makeBus, subBus, type Bus } from "../../shared/fireworks";
import { quiet } from "./quiet";

const KEY = "simp-21-muted";
/** the voices below are written very quiet (0.04-0.14); this brings them up to the other tables */
const LEVEL = 2.3;
let ctx: AudioContext | null = null;
let bus: Bus | null = null;
let muted = false;
let here = false;
let noise: AudioBuffer | null = null;

export function loadMuted(): boolean {
  try {
    muted = localStorage.getItem(KEY) === "1";
  } catch {}
  return muted;
}
export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(KEY, m ? "1" : "0");
  } catch {}
  // cards, chips and fireworks are booked ahead: the mute has to reach those too
  if (bus && ctx) bus.master.gain.setTargetAtTime(m ? 0 : LEVEL, ctx.currentTime, 0.02);
}

/** one bus for the table: a level, a small room and a limiter (shared/fireworks.ts), on one AudioContext */
export function unlockAudio() {
  if (muted) return;
  here = true;
  try {
    // iOS: "playback" keeps game sounds audible with the ring/silent switch on
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
    if (!ctx) {
      ctx = new AudioContext();
      bus = makeBus(ctx, LEVEL, 0.7, 0.4);
      noise = bus.noise;
      document.addEventListener("visibilitychange", () => {
        if (!ctx || !bus) return;
        if (document.hidden) {
          cutBus(bus);
          void ctx.suspend();
        } else if (here) void ctx.resume();
      });
    }
    // "suspended", or Safari's "interrupted" after a call or an app switch
    if (ctx.state !== "running") void ctx.resume();
  } catch {
    ctx = null;
    bus = null;
  }
}

/**
 * The bus when it can be heard: after a tap, unmuted, on a visible page. The big win plays into it
 * at the kit's own levels, so it goes in under this table's LEVEL.
 */
export function liveBus(): Bus | null {
  if (!ctx || !bus || !here || muted || document.hidden) return null;
  return subBus(bus, 0.8 / LEVEL);
}

/** the page is going: nothing plays on behind it, and the context sleeps until the next visit */
export function leave() {
  here = false;
  if (!ctx || !bus) return;
  cutBus(bus);
  const ac = ctx;
  window.setTimeout(() => {
    if (!here) void ac.suspend();
  }, 60);
}

/** where a voice plays into */
const into = (): AudioNode => bus!.out;

function at(delayMs: number) {
  return (ctx?.currentTime ?? 0) + Math.max(0, delayMs) / 1000;
}

/** a filtered noise burst: paper on felt */
function flick(delayMs: number, gain = 0.14) {
  if (!ctx || !bus || !noise || muted || document.hidden) return;
  const t = at(delayMs);
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(2600, t);
  bp.frequency.exponentialRampToValueAtTime(900, t + 0.07);
  bp.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  src.connect(bp).connect(g).connect(into());
  src.start(t);
  src.stop(t + 0.12);
}

/** two short clay knocks */
function clack(delayMs: number, gain = 0.1) {
  if (!ctx || !bus || muted || document.hidden) return;
  for (const [dt, f] of [
    [0, 2300],
    [0.028, 1900],
  ] as const) {
    const t = at(delayMs) + dt;
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.05);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g).connect(into());
    o.start(t);
    o.stop(t + 0.08);
  }
}

function chime(delayMs: number, notes: number[], gain = 0.07) {
  if (!ctx || !bus || muted || document.hidden) return;
  notes.forEach((f, i) => {
    const t = at(delayMs) + i * 0.11;
    const o = ctx!.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g).connect(into());
    o.start(t);
    o.stop(t + 1);
  });
}

/** falling tones: a losing hand (soft triangle "aww") or an error (short square buzz) */
function fall(delayMs: number, notes: [number, number][], type: OscillatorType, gain: number) {
  if (!ctx || !bus || muted || document.hidden) return;
  notes.forEach(([f, d], i) => {
    const t = at(delayMs) + i * 0.17;
    const o = ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.92, t + d);
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g).connect(into());
    o.start(t);
    o.stop(t + d + 0.02);
  });
}

export const sfx = {
  card: (delayMs = 0) => flick(delayMs),
  flip: (delayMs = 0) => flick(delayMs, 0.09),
  chips: (delayMs = 0, n = 1) => {
    for (let i = 0; i < Math.min(n, 4); i++) clack(delayMs + i * 45, 0.08);
  },
  win: (delayMs = 0) => chime(delayMs, [659.25, 987.77]),
  blackjack: (delayMs = 0) => chime(delayMs, [659.25, 830.61, 987.77, 1318.5], 0.08),
  push: (delayMs = 0) => chime(delayMs, [587.33], 0.05),
  lose: (delayMs = 0) => fall(delayMs, [[392, 0.2], [311, 0.38]], "triangle", 0.07),
  bust: (delayMs = 0) => fall(delayMs, [[330, 0.16], [262, 0.16], [196, 0.42]], "triangle", 0.07),
  error: () => fall(0, [[220, 0.12], [160, 0.16]], "square", 0.03),
  press: () => clack(0, 0.04),
};
quiet(sfx);
