"use client";
/**
 * The table's sounds, synthesised with WebAudio (no files to download): a chip set down, the
 * ball's roll on the track (filtered noise whose level follows the ball's speed), clicks off the
 * deflector and the frets, and a short chime on a win. Muted is remembered per browser.
 * Audio only starts after a gesture (`unlock`), as browsers require.
 */
const MUTE_KEY = "simp-roulette-muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let noise: AudioBuffer | null = null;
let roll: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;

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
  if (master) master.gain.value = m ? 0 : 0.55;
  if (m) stopRoll();
}

export function unlock() {
  if (typeof window === "undefined") return;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.55;
      master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    // "suspended", or Safari's "interrupted" after a call or an app switch
    if (ctx.state !== "running") void ctx.resume();
    // iOS: "playback" keeps game sounds audible with the ring/silent switch on
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
  } catch {}
}

const live = () => (ctx && master && !muted && ctx.state !== "closed" ? { ctx, master } : null);

function click(freq: number, dur: number, level: number, q = 4) {
  const a = live();
  if (!a || !noise) return;
  const t = a.ctx.currentTime;
  const src = a.ctx.createBufferSource();
  src.buffer = noise;
  const f = a.ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = q;
  const g = a.ctx.createGain();
  g.gain.setValueAtTime(level, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(a.master);
  src.start(t, Math.random() * 0.5, dur + 0.02);
}

function tone(freq: number, at: number, dur: number, level: number) {
  const a = live();
  if (!a) return;
  const t = a.ctx.currentTime + at;
  const o = a.ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = freq;
  const g = a.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function stopRoll() {
  if (!roll || !ctx) return;
  const t = ctx.currentTime;
  roll.gain.gain.cancelScheduledValues(t);
  roll.gain.gain.setTargetAtTime(0, t, 0.05);
  const r = roll;
  roll = null;
  setTimeout(() => {
    try {
      r.src.stop();
    } catch {}
  }, 400);
}

export const sfx = {
  /** a clay chip set on the felt */
  chip() {
    click(2400, 0.05, 0.5, 2.5);
    click(1100, 0.07, 0.25, 6);
  },
  remove() {
    click(1600, 0.05, 0.3, 3);
  },
  /** the croupier spins the wheel */
  push() {
    click(320, 0.35, 0.18, 0.8);
  },
  /** the ball's roll: level 0–1 follows its speed; 0 ends it */
  roll(level: number) {
    const a = live();
    if (!a || !noise) return;
    if (level <= 0.01) return stopRoll();
    if (!roll) {
      const src = a.ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = a.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      const gain = a.ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(a.master);
      src.start();
      roll = { src, gain, filter };
    }
    const t = a.ctx.currentTime;
    roll.gain.gain.setTargetAtTime(0.16 * level, t, 0.05);
    roll.filter.frequency.setTargetAtTime(500 + 2600 * level, t, 0.05);
  },
  /** the ball off a deflector or across a fret */
  tick(level = 1) {
    click(3200 + Math.random() * 900, 0.03, 0.35 * level, 5);
  },
  win(big: boolean) {
    const notes = big ? [523, 659, 784, 1047] : [659, 988];
    notes.forEach((f, i) => tone(f, i * 0.09, 0.42, big ? 0.16 : 0.12));
  },
  /** a losing spin: a soft falling two-note "aww" */
  lose() {
    tone(392, 0, 0.22, 0.09);
    tone(294, 0.18, 0.4, 0.08);
  },
  error() {
    tone(220, 0, 0.2, 0.08);
  },
};
