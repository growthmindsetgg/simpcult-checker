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
type Crowd = { srcs: AudioBufferSourceNode[]; layers: GainNode[]; master: GainNode; tone: BiquadFilterNode; level: number; timer: number };
let crowd: Crowd | null = null;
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

/**
 * The crowd: a room full of people, built from noise. Three murmur layers sit in the bands where
 * voices live (chest, vowels, sibilance), each drifting in level on its own so the bed never
 * sounds like a steady hiss; on top of it, scattered handclaps and the odd whistle whose density
 * follows the action. `level` 0 (a quiet room between rounds) .. 1.4 (a KO).
 */
const MURMUR = [
  { f: 320, q: 0.9, g: 1.0 },
  { f: 850, q: 1.3, g: 0.75 },
  { f: 2300, q: 1.6, g: 0.32 },
];

function crowdLevel(level: number) {
  const c = live();
  if (!c) return;
  if (!crowd) {
    const master = c.ac.createGain();
    master.gain.value = 0.0001;
    const tone = c.ac.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 1800;
    tone.connect(master).connect(c.out);
    const srcs: AudioBufferSourceNode[] = [];
    const layers: GainNode[] = [];
    for (const m of MURMUR) {
      const src = c.ac.createBufferSource();
      src.buffer = c.noise;
      src.loop = true;
      const f = c.ac.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = m.f;
      f.Q.value = m.q;
      const g = c.ac.createGain();
      g.gain.value = m.g;
      src.connect(f).connect(g).connect(tone);
      src.start(0, Math.random() * 1.8);
      srcs.push(src);
      layers.push(g);
    }
    const cr: Crowd = { srcs, layers, master, tone, level: 0, timer: 0 };
    // the room breathes: every beat each layer drifts, claps and whistles pop up with the excitement
    cr.timer = window.setInterval(() => {
      const cc = live();
      if (!cc || crowd !== cr) return;
      const t = cc.ac.currentTime;
      cr.layers.forEach((g, i) => g.gain.setTargetAtTime(MURMUR[i].g * (0.55 + 0.6 * Math.random()), t, 0.35));
      const L = cr.level;
      if (Math.random() < 0.12 + 0.35 * L) claps(0.05 + Math.random() * 0.2, 2 + Math.floor(Math.random() * (3 + 8 * L)), 0.05 + 0.07 * Math.min(1, L));
      if (L > 0.75 && Math.random() < 0.12 * L) whistle(Math.random() * 0.3);
    }, 260);
    crowd = cr;
  }
  const t = c.ac.currentTime;
  crowd.level = level;
  crowd.master.gain.setTargetAtTime(Math.max(0.0001, 0.09 * Math.min(1.6, level) + 0.012), t, 0.3);
  // an excited crowd is brighter (more voices shouting, fewer talking)
  crowd.tone.frequency.setTargetAtTime(1300 + 1700 * Math.min(1.4, level), t, 0.3);
}

/** a handful of people clapping: short bright noise ticks, loosely in time */
function claps(at: number, n: number, peak: number) {
  for (let i = 0; i < n; i++) noise(at + i * (0.11 + Math.random() * 0.05) + Math.random() * 0.03, 0.018, 1500 + Math.random() * 900, 1.1, peak * (0.6 + 0.4 * Math.random()));
}

/** someone in the crowd whistling: a two-finger rise and fall */
function whistle(at: number) {
  const f = 1900 + Math.random() * 700;
  tone(f, at, 0.22, "sine", 0.03, f * 1.18);
  tone(f * 1.18, at + 0.22, 0.32, "sine", 0.028, f * 0.92);
}

/** the whole room reacts: a roar that swells and fades (`size` 0.5 .. 1.5) */
function roar(size: number) {
  const c = live();
  if (!c) return;
  noise(0, 1.1 + 0.8 * size, 700, 0.7, 0.12 + 0.12 * size, 1400);
  noise(0.05, 1.0 + 0.9 * size, 1700, 1.0, 0.06 + 0.07 * size, 2400);
  claps(0.35, 6 + Math.floor(10 * size), 0.09);
  if (size > 0.9) {
    whistle(0.5);
    whistle(0.9 + Math.random() * 0.3);
  }
}

/** "ooooh": the crowd sucks in a breath at a near miss */
function ooh() {
  const c = live();
  if (!c) return;
  const t = c.ac.currentTime;
  for (const [f, pk] of [
    [380, 0.12],
    [720, 0.07],
  ] as const) {
    const src = c.ac.createBufferSource();
    src.buffer = c.noise;
    const bp = c.ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 5;
    bp.frequency.setValueAtTime(f, t);
    bp.frequency.linearRampToValueAtTime(f * 0.82, t + 0.9);
    const g = c.ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    src.connect(bp).connect(g).connect(c.out);
    src.start(t, Math.random() * 1.5);
    src.stop(t + 1.05);
  }
}

function stopCrowd() {
  if (!crowd || !ctx) return;
  const { srcs, master, timer } = crowd;
  crowd = null;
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
      roar(0.5);
      setTimeout(() => crowdLevel(0.6), 900);
    }
  },
  /** a blow caught on the gloves: a duller, padded smack */
  block() {
    noise(0, 0.06, 800, 1.4, 0.22, 400);
    tone(180, 0, 0.07, "sine", 0.12, 120);
  },
  /** a swing at air */
  whiff(big = false) {
    noise(0, 0.16, 900, 1.2, 0.1, 2600, "bandpass");
    if (big) ooh();
  },
  /** keep the crowd going in the background (a viewer who turned the sound on mid-show) */
  crowd(level = 0.55) {
    if (!crowd) crowdLevel(level);
  },
  /** down on the canvas: a heavy thud and the crowd roars */
  knockdown() {
    tone(70, 0, 0.45, "sine", 0.7, 32);
    noise(0, 0.25, 500, 0.8, 0.35, 120, "lowpass");
    crowdLevel(1.2);
    roar(1);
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
    roar(1.5);
    setTimeout(() => roar(0.8), 1400);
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
    roar(1.2);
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
