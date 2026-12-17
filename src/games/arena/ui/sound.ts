"use client";

/**
 * Arena sounds (Chog Fight, Moncock Fight, Molandak Derby), synthesised with Web Audio like the
 * slot's: no audio files, nothing to license, no CSP change. The context is made on the first tap
 * (`unlock`, called from the bet button), so browsers never block it. Muted state is shared by the
 * three arena games and remembered on this device.
 */

type Ctx = { ac: AudioContext; out: GainNode; noise: AudioBuffer };

let ctx: Ctx | null = null;
let muted = false;
let crowd: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
let hooves: { id: number } | null = null;

const MUTE_KEY = "simp-arena-muted";
const LEVEL = 0.7;

export function loadMuted(): boolean {
  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    muted = false;
  }
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {}
  if (ctx) ctx.out.gain.setTargetAtTime(m ? 0 : LEVEL, ctx.ac.currentTime, 0.02);
  if (m) stopAll();
}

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
  ctx = { ac, out, noise };
}

const live = (): Ctx | null => (ctx && !muted && ctx.ac.state !== "closed" ? ctx : null);

function tone(freq: number, at: number, dur: number, type: OscillatorType, peak: number, glideTo?: number) {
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
  o.connect(g).connect(c.out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(at: number, dur: number, freq: number, q: number, peak: number, sweepTo?: number, type: BiquadFilterType = "bandpass") {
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
  g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(c.out);
  src.start(t, Math.random() * 1.5);
  src.stop(t + dur + 0.02);
}

/** a boxing bell: two inharmonic partials, long ring */
function bell(at: number, rings = 1) {
  for (let i = 0; i < rings; i++) {
    const t = at + i * 0.32;
    tone(1180, t, 1.4, "sine", 0.2);
    tone(1180 * 2.76, t, 0.7, "sine", 0.06);
    tone(1180 * 5.4, t, 0.25, "sine", 0.03);
    noise(t, 0.03, 5000, 2, 0.08);
  }
}

/** the crowd bed: low-passed noise whose level follows the action */
function crowdLevel(level: number) {
  const c = live();
  if (!c) return;
  if (!crowd) {
    const src = c.ac.createBufferSource();
    src.buffer = c.noise;
    src.loop = true;
    const filter = c.ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 700;
    filter.Q.value = 0.5;
    const gain = c.ac.createGain();
    gain.gain.value = 0.0001;
    src.connect(filter).connect(gain).connect(c.out);
    src.start();
    crowd = { src, gain, filter };
  }
  const t = c.ac.currentTime;
  crowd.gain.gain.setTargetAtTime(Math.max(0.0001, 0.05 * level), t, 0.25);
  crowd.filter.frequency.setTargetAtTime(500 + 700 * level, t, 0.25);
}

function stopCrowd() {
  if (!crowd || !ctx) return;
  const { src, gain } = crowd;
  crowd = null;
  const t = ctx.ac.currentTime;
  gain.gain.cancelScheduledValues(t);
  gain.gain.setTargetAtTime(0.0001, t, 0.3);
  src.stop(t + 1.5);
}

function stopHooves() {
  if (hooves) clearInterval(hooves.id);
  hooves = null;
}

export function stopAll() {
  stopCrowd();
  stopHooves();
}

export const sfx = {
  /** a chip down on the bet */
  bet() {
    noise(0, 0.05, 2400, 2.5, 0.2);
    tone(1100, 0, 0.06, "triangle", 0.05, 800);
  },

  /* ── the fights ─────────────────────────────────────────────── */
  /** the opening bell and a crowd that wakes up */
  fightStart() {
    bell(0, 2);
    crowdLevel(0.6);
  },
  roundBell() {
    bell(0, 1);
  },
  /** a landed blow: a thump scaled by damage; a big one adds a crack and a crowd swell */
  hit(power = 0.5) {
    const p = Math.max(0.2, Math.min(1, power));
    tone(120 - 30 * p, 0, 0.12 + 0.08 * p, "sine", 0.35 + 0.35 * p, 45);
    noise(0, 0.07 + 0.05 * p, 1400, 1, 0.25 + 0.3 * p, 300);
    if (p > 0.6) {
      noise(0, 0.03, 4200, 3, 0.18);
      crowdLevel(1);
      setTimeout(() => crowdLevel(0.6), 900);
    }
  },
  /** a blow caught on the gloves: a duller, padded smack */
  block() {
    noise(0, 0.06, 800, 1.4, 0.22, 400);
    tone(180, 0, 0.07, "sine", 0.12, 120);
  },
  /** a swing at air */
  whiff() {
    noise(0, 0.16, 900, 1.2, 0.1, 2600, "bandpass");
  },
  /** down on the canvas: a heavy thud and the crowd roars */
  knockdown() {
    tone(70, 0, 0.45, "sine", 0.7, 32);
    noise(0, 0.25, 500, 0.8, 0.35, 120, "lowpass");
    crowdLevel(1.2);
    setTimeout(() => crowdLevel(0.7), 2200);
  },
  /** one number of the referee's count */
  count() {
    tone(660, 0, 0.09, "square", 0.04, 620);
  },
  /** back on their feet: a short rising cheer */
  rise() {
    tone(330, 0, 0.18, "triangle", 0.08, 495);
    crowdLevel(0.9);
    setTimeout(() => crowdLevel(0.6), 1200);
  },
  /** the KO: the thud, the bell rung out, the crowd erupts */
  ko() {
    tone(60, 0, 0.6, "sine", 0.8, 28);
    noise(0, 0.35, 400, 0.8, 0.4, 100, "lowpass");
    bell(0.35, 3);
    crowdLevel(1.4);
    setTimeout(() => crowdLevel(0.8), 3000);
  },
  /** a rooster's crow (Moncock): a rising then falling nasal sweep */
  crow() {
    tone(700, 0, 0.18, "sawtooth", 0.05, 1100);
    tone(1100, 0.18, 0.5, "sawtooth", 0.05, 650);
  },

  /* ── the derby ──────────────────────────────────────────────── */
  /** the starting gun and the crowd */
  raceStart() {
    noise(0, 0.25, 2000, 0.6, 0.5, 300, "lowpass");
    tone(90, 0, 0.2, "sine", 0.4, 40);
    crowdLevel(0.8);
    sfx.hooves(1);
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
  /** the leaders cross the line */
  finish() {
    stopHooves();
    noise(0, 0.03, 6000, 2, 0.12);
    tone(1568, 0.05, 0.4, "triangle", 0.1);
    crowdLevel(1.3);
    setTimeout(() => crowdLevel(0.6), 2500);
  },

  /* ── the result, for every arena game ──────────────────────── */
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
  /** the show is over (or skipped): let the crowd settle */
  end() {
    stopAll();
  },
};
