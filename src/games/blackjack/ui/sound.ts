"use client";
/**
 * The table's sounds, synthesised (no audio files): a card's flick on the
 * felt, a chip's clack, a soft two-note chime for a win. Quiet by design, and
 * off until the first tap (browsers keep audio locked until then).
 */

const KEY = "simp-21-muted";
let ctx: AudioContext | null = null;
let muted = false;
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
}

/* everything goes through one master gain and a compressor, like the slot's: the table used to
   play straight to the speakers at 0.04-0.14 and was close to inaudible on phones */
let master: GainNode | null = null;
function bus(): AudioNode {
  if (!master && ctx) {
    master = ctx.createGain();
    master.gain.value = 1.8;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  return master ?? ctx!.destination;
}

export function unlockAudio() {
  if (muted) return;
  try {
    // iOS: "playback" keeps game sounds audible with the ring/silent switch on
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
    ctx ??= new AudioContext();
    // "suspended", or Safari's "interrupted" after a call or an app switch
    if (ctx.state !== "running") void ctx.resume();
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  } catch {
    ctx = null;
  }
}

function at(delayMs: number) {
  return (ctx?.currentTime ?? 0) + Math.max(0, delayMs) / 1000;
}

/** a filtered noise burst: paper on felt */
function flick(delayMs: number, gain = 0.14) {
  if (!ctx || !noise || muted) return;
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
  src.connect(bp).connect(g).connect(bus());
  src.start(t);
  src.stop(t + 0.12);
}

/** two short clay knocks */
function clack(delayMs: number, gain = 0.1) {
  if (!ctx || muted) return;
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
    o.connect(g).connect(bus());
    o.start(t);
    o.stop(t + 0.08);
  }
}

function chime(delayMs: number, notes: number[], gain = 0.07) {
  if (!ctx || muted) return;
  notes.forEach((f, i) => {
    const t = at(delayMs) + i * 0.11;
    const o = ctx!.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    const g = ctx!.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g).connect(bus());
    o.start(t);
    o.stop(t + 1);
  });
}

/** falling tones: a losing hand (soft triangle "aww") or an error (short square buzz) */
function fall(delayMs: number, notes: [number, number][], type: OscillatorType, gain: number) {
  if (!ctx || muted) return;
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
    o.connect(g).connect(bus());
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
