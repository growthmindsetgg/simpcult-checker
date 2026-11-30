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

export function unlockAudio() {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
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
  src.connect(bp).connect(g).connect(ctx.destination);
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
    o.connect(g).connect(ctx.destination);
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
    o.connect(g).connect(ctx!.destination);
    o.start(t);
    o.stop(t + 1);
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
  lose: (delayMs = 0) => flick(delayMs, 0.05),
  press: () => clack(0, 0.04),
};
