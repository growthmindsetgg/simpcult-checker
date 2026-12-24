/**
 * The big win's show, picture and sound, and the small audio kit the three tables build on.
 *
 *  1. The audio kit: `makeBus` (one per game, on that game's own AudioContext: a room reverb, then a
 *     limiter nothing can clip through) and the few voices every sound here is made of.
 *  2. The show: `planShow` decides which shells fly, when and where. The canvas (`drawShow`) and the
 *     sound (`playShow`) both read that one plan, so a burst is heard when it's seen.
 *
 * Everything is made in code: no files, nothing to license, nothing to download. Every voice takes a
 * bus and a time and schedules itself on the audio clock, so none of them needs a timer.
 *
 * Particles are closed-form (position is a function of time, no per-frame integration): a phone at
 * 30 fps draws the same show as a desktop at 120, and a dropped frame changes nothing.
 */
import { CLAP_AT, clapForce } from "./bigWinRule";

// ── the audio kit ───────────────────────────────────────────────────────────

export type Bus = {
  ac: BaseAudioContext;
  /** where every voice plays into; `cutBus` swaps it, which drops everything scheduled so far */
  out: GainNode;
  /** the same, by way of the room's reverb */
  wet: GainNode;
  /** the game's level (0 = muted), before the limiter */
  master: GainNode;
  room: AudioNode;
  noise: AudioBuffer;
};

/** the loudest a sample can leave the bus: −1.2 dBFS */
export const CEILING = 0.875;

/** a deterministic 0..1 stream (mulberry32): the same buffers and the same show every time */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** y of a CSS cubic-bezier(x1, y1, x2, y2) at x: for sound that follows a CSS or WAAPI motion */
export function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const m = (lo + hi) / 2;
    if (3 * x1 * m * (1 - m) ** 2 + 3 * x2 * m * m * (1 - m) + m ** 3 < x) lo = m;
    else hi = m;
  }
  const m = (lo + hi) / 2;
  return 3 * y1 * m * (1 - m) ** 2 + 3 * y2 * m * m * (1 - m) + m ** 3;
}

/** a mono buffer from a function of time (s) */
export function buffer(ac: BaseAudioContext, seconds: number, f: (t: number, i: number) => number): AudioBuffer {
  const n = Math.max(1, Math.round(seconds * ac.sampleRate));
  const b = ac.createBuffer(1, n, ac.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = f(i / ac.sampleRate, i);
  return b;
}

/** straight up to 0.7, then bends over and never passes CEILING, whatever comes in */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const n = 2049;
  const c = new Float32Array(new ArrayBuffer(n * 4));
  const knee = 0.7;
  const room = CEILING - knee;
  const k = 1.57;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (room * Math.tanh((k * (a - knee)) / (1 - knee))) / Math.tanh(k);
    c[i] = Math.sign(x) * y;
  }
  return c;
}

/**
 * voices → out / wet (room) → master (level, mute) → limiter → speakers. The compressor holds the
 * peaks; its built-in make-up gain (part of the Web Audio spec, so the same in every browser) is
 * taken back out by the trim, so quiet sounds leave at the level they were written at.
 */
export function makeBus(ac: BaseAudioContext, level: number, roomSeconds = 0.8, roomLevel = 0.5): Bus {
  const master = ac.createGain();
  master.gain.value = level;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.knee.value = 8;
  comp.ratio.value = 12;
  comp.attack.value = 0.002;
  comp.release.value = 0.16;
  const trim = ac.createGain();
  trim.gain.value = 0.8;
  const clip = ac.createWaveShaper();
  clip.curve = ceilingCurve();
  master.connect(comp).connect(trim).connect(clip).connect(ac.destination);

  // the room: a short stereo tail of darkening noise
  const r = rng(7);
  const n = Math.round(roomSeconds * ac.sampleRate);
  const ir = ac.createBuffer(2, n, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const k = 0.55 * (1 - u) + 0.06;
      lp += (r() * 2 - 1 - lp) * k;
      d[i] = lp * Math.exp(-6.2 * u) * Math.min(1, i / (0.004 * ac.sampleRate));
    }
  }
  const conv = ac.createConvolver();
  conv.buffer = ir;
  const back = ac.createGain();
  back.gain.value = roomLevel;
  conv.connect(back).connect(master);

  const nr = rng(11);
  const noise = buffer(ac, 1, () => nr() * 2 - 1);
  const out = ac.createGain();
  const wet = ac.createGain();
  out.connect(master);
  wet.connect(conv);
  return { ac, out, wet, master, room: conv, noise };
}

/** stop everything that's sounding or scheduled, now (the tab hid, the page is leaving, a mute) */
export function cutBus(bus: Bus) {
  const { ac } = bus;
  for (const [old, to, key] of [
    [bus.out, bus.master, "out"],
    [bus.wet, bus.room, "wet"],
  ] as const) {
    old.gain.cancelScheduledValues(ac.currentTime);
    old.gain.value = 0;
    old.disconnect();
    const g = ac.createGain();
    g.connect(to);
    bus[key] = g;
  }
}

/** a part of the bus that can be stopped on its own: everything played into it goes with it */
export function subBus(bus: Bus, level = 1): Bus & { stop(fade?: number): void } {
  const { ac } = bus;
  const out = ac.createGain();
  const wet = ac.createGain();
  out.gain.value = level;
  wet.gain.value = level;
  out.connect(bus.out);
  wet.connect(bus.wet);
  return {
    ...bus,
    out,
    wet,
    stop(fade = 0.15) {
      const t = ac.currentTime;
      for (const g of [out, wet]) {
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0, t, Math.max(0.005, fade / 4));
      }
    },
  };
}

/**
 * The time on the audio clock to book a sound at so that it is HEARD at `page` (performance.now()).
 * `currentTime` alone won't do for picture and sound to meet: it moves in jumps as long as the
 * device's buffer, and what's written now comes out of the speakers a buffer or two later. The
 * output timestamp knows both. Browsers without it (or with a silly answer) get the reported latency.
 */
export function heardAt(ac: BaseAudioContext, page = performance.now()): number {
  const a = ac as AudioContext;
  const lag = a.outputLatency || a.baseLatency || 0;
  const rough = ac.currentTime - (Number.isFinite(lag) ? Math.min(0.25, Math.max(0, lag)) : 0);
  const from = (page - performance.now()) / 1000;
  const o = a.getOutputTimestamp?.();
  if (o?.contextTime && o.performanceTime) {
    const fine = o.contextTime + (performance.now() - o.performanceTime) / 1000;
    if (fine <= ac.currentTime + 0.05 && fine > ac.currentTime - 0.3) return fine + from;
  }
  return rough + from;
}

/**
 * When a Web Animation asked for just now really begins (performance.now()): browsers hold a new one
 * for a frame or two. `seconds` finds it by its length; without it, or if it's gone, the next frame.
 */
export function motionStart(then: (page: number) => void, seconds?: number) {
  requestAnimationFrame((frame) => {
    const next = () => then(Math.min(frame, performance.now()));
    if (seconds === undefined || !document.getAnimations) return next();
    const a = document.getAnimations().find((x) => Math.abs(Number(x.effect?.getTiming().duration ?? 0) - seconds * 1000) < 0.5);
    if (!a) return next();
    a.ready.then(() => {
      // the document timeline counts from the same zero as performance.now()
      if (typeof a.startTime === "number") then(a.startTime);
      else next();
    }, next);
  });
}

type Place = { pan?: number; wet?: number };

function into(bus: Bus, node: AudioNode, { pan = 0, wet = 0 }: Place) {
  let from = node;
  if (pan && bus.ac.createStereoPanner) {
    const p = bus.ac.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p);
    from = p;
  }
  from.connect(bus.out);
  if (wet > 0) {
    const s = bus.ac.createGain();
    s.gain.value = wet;
    from.connect(s).connect(bus.wet);
  }
}

/** an oscillator with a quick rise and an exponential fall, gliding to `to` if given */
export function tone(
  bus: Bus,
  t: number,
  o: { f: number; dur: number; peak: number; type?: OscillatorType; to?: number; attack?: number } & Place,
) {
  const { ac } = bus;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
  const a = Math.min(o.attack ?? 0.004, o.dur * 0.6);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  osc.connect(g);
  into(bus, g, o);
  osc.start(t);
  osc.stop(t + o.dur + 0.02);
}

/** a burst of filtered noise */
export function hiss(
  bus: Bus,
  t: number,
  o: { f: number; dur: number; peak: number; q?: number; to?: number; attack?: number; type?: BiquadFilterType } & Place,
) {
  const { ac } = bus;
  const src = ac.createBufferSource();
  src.buffer = bus.noise;
  src.loop = o.dur > 0.4;
  const f = ac.createBiquadFilter();
  f.type = o.type ?? "bandpass";
  f.frequency.setValueAtTime(o.f, t);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
  f.Q.value = o.q ?? 1;
  const g = ac.createGain();
  const a = Math.min(o.attack ?? 0.003, o.dur * 0.8);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  src.connect(f).connect(g);
  into(bus, g, o);
  src.start(t, Math.random() * 0.5);
  src.stop(t + o.dur + 0.02);
}

/** something struck: partials as [ratio, level, seconds]. Metal, ceramic, bells, wood. */
export function struck(bus: Bus, t: number, f: number, partials: readonly (readonly [number, number, number])[], o: { peak: number } & Place) {
  const { ac } = bus;
  const g = ac.createGain();
  g.gain.value = o.peak;
  into(bus, g, o);
  for (const [ratio, level, dur] of partials) {
    const fr = f * ratio;
    if (fr > ac.sampleRate * 0.45) continue;
    const osc = ac.createOscillator();
    osc.frequency.value = fr;
    const e = ac.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(level, t + 0.0015);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(e).connect(g);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}

/** a ready-made buffer, once */
export function play(bus: Bus, t: number, b: AudioBuffer, o: { peak: number; rate?: number } & Place) {
  const src = bus.ac.createBufferSource();
  src.buffer = b;
  src.playbackRate.value = o.rate ?? 1;
  const g = bus.ac.createGain();
  g.gain.value = o.peak;
  src.connect(g);
  into(bus, g, o);
  src.start(t);
}

/** a soft struck bell: what the win jingles are played on */
export const BELL = [
  [1, 1, 0.95],
  [2, 0.34, 0.6],
  [3.01, 0.16, 0.32],
  [5.4, 0.07, 0.12],
] as const;

/** buffers that are costly to build, made once per context */
const made = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
export function once(ac: BaseAudioContext, name: string, make: () => AudioBuffer): AudioBuffer {
  let m = made.get(ac);
  if (!m) made.set(ac, (m = new Map()));
  let b = m.get(name);
  if (!b) m.set(name, (b = make()));
  return b;
}

// ── the croupier's hands ────────────────────────────────────────────────────

/** two palms: the slap is a few tiny contacts a couple of ms apart, then the air caught between */
const clapBuffer = (ac: BaseAudioContext) =>
  once(ac, "clap", () => {
    const r = rng(23);
    let lp = 0;
    let hp = 0;
    return buffer(ac, 0.2, (t) => {
      let e = Math.exp(-t / 0.019);
      for (const [at, level] of [
        [0.0045, 0.75],
        [0.0098, 0.5],
      ])
        if (t >= at) e += level * Math.exp(-(t - at) / 0.007);
      const n = (r() * 2 - 1) * e;
      lp += (n - lp) * 0.34;
      hp += (lp - hp) * 0.055;
      const hollow = 0.42 * Math.sin(2 * Math.PI * 860 * t) * Math.exp(-t / 0.011);
      return (lp - hp) * 1.15 + hollow;
    });
  });

/** her clapping, from the same contact times her hands meet on. `t0`: when the win showed (audio clock) */
export function playClaps(bus: Bus, t0: number) {
  const b = clapBuffer(bus.ac);
  CLAP_AT.forEach((ms, i) => {
    const t = t0 + ms / 1000;
    if (t < bus.ac.currentTime) return;
    play(bus, t, b, { peak: 0.5 * clapForce(i), rate: 0.96 + 0.09 * ((i * 7) % 5) * 0.25, pan: 0.12, wet: 0.35 });
  });
}

// ── the show ────────────────────────────────────────────────────────────────

export type ShellKind = "peony" | "ring" | "willow" | "heart";
export type Shell = {
  /** seconds after the win: the rocket leaves, and how long it climbs */
  at: number;
  rise: number;
  /** where it leaves from and where it bursts, 0..1 of the view */
  x0: number;
  x: number;
  y: number;
  kind: ShellKind;
  /** the burst's radius, against the view's shorter side */
  size: number;
  colour: number;
  seed: number;
};

/** the house colours: hot pink, gold, Monad purple, cream. [streak, bright head] */
export const COLOURS = [
  ["#ff4fb0", "#ffd3ec"],
  ["#ffc24a", "#fff1c9"],
  ["#8f78ff", "#ddd5ff"],
  ["#ffe9c4", "#ffffff"],
] as const;

/** how long a burst's stars live, s */
const LIFE: Record<ShellKind, number> = { peony: 1.5, ring: 1.35, willow: 2.1, heart: 1.9 };

/**
 * The shells of one show. A first burst almost at once, a volley, and a big heart to finish.
 * `multiple` (what the win paid per point staked) adds a few more shells for the very big ones.
 */
export function planShow(seed: number, multiple = 8): Shell[] {
  const r = rng(seed * 7919 + 17);
  const volley = multiple >= 40 ? 9 : multiple >= 15 ? 7 : 6;
  const kinds: ShellKind[] = ["peony", "ring", "peony", "willow"];
  const out: Shell[] = [];
  let at = 0;
  for (let i = 0; i < volley; i++) {
    // left, right, middle, … so no two in a row share a spot
    const lane = [0.27, 0.74, 0.5, 0.18, 0.83, 0.4, 0.64][i % 7];
    const x = lane + (r() - 0.5) * 0.1;
    out.push({
      at,
      rise: 0.42 + r() * 0.16,
      x0: x + (0.5 - x) * 0.25 + (r() - 0.5) * 0.06,
      x,
      y: 0.2 + r() * 0.2 + (i % 3 === 2 ? -0.06 : 0),
      kind: kinds[(i + (seed % 3)) % kinds.length],
      size: 0.3 + r() * 0.09,
      colour: i % COLOURS.length,
      seed: Math.floor(r() * 1e9),
    });
    at += 0.3 + r() * 0.14;
  }
  out.push({ at: at + 0.05, rise: 0.56, x0: 0.5, x: 0.5, y: 0.31, kind: "heart", size: 0.5, colour: 0, seed: Math.floor(r() * 1e9) });
  return out;
}

export const burstAt = (s: Shell) => s.at + s.rise;
/** when the last star is out, s */
export const showEnds = (shells: readonly Shell[]) => Math.max(0, ...shells.map((s) => burstAt(s) + LIFE[s.kind]));

type Stars = { vx: Float32Array; vy: Float32Array; tw: Float32Array; n: number };
const stars = new WeakMap<Shell, Stars>();
/** each star's launch velocity (in burst radii), worked out once per shell */
function starsOf(s: Shell): Stars {
  const had = stars.get(s);
  if (had) return had;
  const r = rng(s.seed);
  const n = s.kind === "heart" ? 110 : s.kind === "ring" ? 56 : s.kind === "willow" ? 70 : 96;
  const st: Stars = { vx: new Float32Array(n), vy: new Float32Array(n), tw: new Float32Array(n), n };
  for (let i = 0; i < n; i++) {
    let x: number;
    let y: number;
    if (s.kind === "heart") {
      const a = (i / n) * Math.PI * 2;
      const j = 0.95 + r() * 0.08;
      x = ((16 * Math.sin(a) ** 3) / 17) * j;
      y = (-(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17) * j;
    } else if (s.kind === "ring") {
      const a = (i / n) * Math.PI * 2;
      // a tilted hoop
      x = Math.cos(a) * 0.98;
      y = Math.sin(a) * 0.98 * 0.62 + Math.cos(a) * 0.22;
    } else {
      // a ball of stars seen flat: more of them toward the rim
      const a = r() * Math.PI * 2;
      const z = r() * 2 - 1;
      const k = Math.sqrt(1 - z * z) * (0.72 + 0.28 * r());
      x = Math.cos(a) * k;
      y = Math.sin(a) * k;
    }
    st.vx[i] = x;
    st.vy[i] = y;
    st.tw[i] = r();
  }
  stars.set(s, st);
  return st;
}

/** drag: how far a star has got (of its full reach) after `t` seconds */
const reach = (t: number, k: number) => 1 - Math.exp(-k * t);

/** draw the show at `t` seconds. The canvas's own pixels: W × H. */
export function drawShow(c: CanvasRenderingContext2D, shells: readonly Shell[], t: number, W: number, H: number) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  c.globalCompositeOperation = "lighter";
  c.lineCap = "round";
  const S = Math.min(W, H * 0.9);
  const px = Math.max(1, S / 620);

  for (const s of shells) {
    if (t < s.at) continue;
    const [streak, head] = COLOURS[s.colour];
    const cx = s.x * W;
    const cy = s.y * H;
    const since = t - burstAt(s);

    if (since < 0) {
      // the rocket: slowing as it climbs, a spark trail behind it
      const pos = (tt: number): [number, number] => {
        const u = Math.max(0, Math.min(1, (tt - s.at) / s.rise));
        const e = 1 - (1 - u) ** 2;
        return [(s.x0 + (s.x - s.x0) * e) * W + Math.sin(tt * 31 + s.seed) * 1.6 * px, H * 1.02 + (cy - H * 1.02) * e];
      };
      const N = 7;
      for (let i = 0; i < N; i++) {
        const [x1, y1] = pos(t - i * 0.016);
        const [x2, y2] = pos(t - (i + 1) * 0.016);
        c.strokeStyle = i < 2 ? head : streak;
        c.globalAlpha = 0.75 * (1 - i / N) ** 1.4;
        c.lineWidth = px * (3 - (2.1 * i) / N);
        c.beginPath();
        c.moveTo(x1, y1);
        c.lineTo(x2, y2);
        c.stroke();
      }
      continue;
    }

    const life = LIFE[s.kind];
    if (since > life) continue;
    const R = s.size * S;
    const u = since / life;
    const k = s.kind === "willow" ? 2.2 : s.kind === "heart" ? 3.4 : 3;
    const fall = (s.kind === "willow" ? 0.5 : s.kind === "heart" ? 0.1 : 0.24) * R;
    const st = starsOf(s);
    const full = reach(life, k);

    // the flash, and a glow that lingers where it burst
    const flash = Math.max(0, 1 - since / 0.2);
    const glow = 0.3 * (1 - u) ** 1.6 + 0.7 * flash * flash;
    if (glow > 0.01) {
      const rad = R * (0.75 + 0.6 * Math.min(1, since / 0.3));
      const g = c.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, flash > 0.4 ? head : streak);
      g.addColorStop(0.3, `${streak}66`);
      g.addColorStop(1, `${streak}00`);
      c.globalAlpha = Math.min(1, glow * 0.62);
      c.fillStyle = g;
      c.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }

    const at = (i: number, tt: number, out: [number, number]) => {
      const q = Math.max(0, tt);
      const d = reach(q, k) / full;
      out[0] = cx + st.vx[i] * R * d;
      out[1] = cy + st.vy[i] * R * d + fall * q * q * 0.5;
    };
    const a: [number, number] = [0, 0];
    const b: [number, number] = [0, 0];
    const fade = u < 0.45 ? 1 : (1 - (u - 0.45) / 0.55) ** 1.35;

    // tails: three lengths laid over each other, so they thin and dim toward the end
    const tail = (s.kind === "willow" ? 0.3 : 0.13) * Math.min(1, since / 0.12);
    for (const [len, alpha, w] of [
      [1, 0.22, 1.5],
      [0.55, 0.38, 2],
      [0.22, 0.6, 2.5],
    ]) {
      c.strokeStyle = streak;
      c.globalAlpha = alpha * fade;
      c.lineWidth = w * px;
      c.beginPath();
      for (let i = 0; i < st.n; i++) {
        at(i, since, a);
        at(i, since - tail * len, b);
        c.moveTo(b[0], b[1]);
        c.lineTo(a[0], a[1]);
      }
      c.stroke();
    }

    // heads: bright points; late on they crackle, each on its own beat
    c.fillStyle = head;
    c.globalAlpha = Math.min(1, fade * 1.1);
    c.beginPath();
    for (let i = 0; i < st.n; i++) {
      let rad = px * 1.9;
      if (u > 0.4) {
        const beat = Math.sin(t * (26 + 18 * st.tw[i]) + st.tw[i] * 40);
        if (beat < -0.1) continue;
        if (beat > 0.86) rad *= 1.9;
      }
      at(i, since, a);
      c.moveTo(a[0] + rad, a[1]);
      c.arc(a[0], a[1], rad, 0, Math.PI * 2);
    }
    c.fill();
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = "source-over";
}

/** a second of crackling stars: many tiny pops, thick at first, thinning out */
const crackleBuffer = (ac: BaseAudioContext) =>
  once(ac, "crackle", () => {
    const r = rng(41);
    const len = 1.25;
    const n = Math.round(len * ac.sampleRate);
    const d = new Float32Array(n);
    for (let k = 0; k < 95; k++) {
      const at = Math.floor(Math.pow(r(), 1.5) * (n - 900));
      const level = (0.25 + 0.75 * r() ** 2) * (1 - (at / n) * 0.6);
      const f = 2300 + r() * 4200;
      const decay = 0.0012 + r() * 0.0028;
      const m = Math.min(900, Math.round(decay * 8 * ac.sampleRate));
      for (let i = 0; i < m; i++) {
        const t = i / ac.sampleRate;
        d[at + i] += level * Math.exp(-t / decay) * (0.6 * (r() * 2 - 1) + 0.4 * Math.sin(2 * Math.PI * f * t));
      }
    }
    return buffer(ac, len, (_, i) => d[i] * 0.6);
  });

/** the whole show's sound. `t0`: when the win showed, on the audio clock */
export function playShow(bus: Bus, shells: readonly Shell[], t0: number) {
  const now = bus.ac.currentTime;
  const crackle = crackleBuffer(bus.ac);
  for (const s of shells) {
    const r = rng(s.seed + 5);
    const pan = (s.x - 0.5) * 1.3;
    const big = s.kind === "heart" ? 1.25 : 1;
    const up = t0 + s.at;
    const pop = t0 + burstAt(s);
    if (up >= now) {
      // the whistle: a thin glide up with a shiver in it, and the rocket's breath
      const f = 1050 + r() * 350;
      tone(bus, up, { f, to: f * 2.1, dur: s.rise * 0.96, peak: 0.032, attack: s.rise * 0.5, pan, wet: 0.5 });
      tone(bus, up, { f: f * 1.012, to: f * 2.17, dur: s.rise * 0.96, peak: 0.02, attack: s.rise * 0.5, pan, wet: 0.3 });
      hiss(bus, up, { f: 1800, to: 4200, dur: s.rise, peak: 0.035, attack: s.rise * 0.4, q: 0.8, pan });
    }
    if (pop < now) continue;
    // the burst: a crack, a chest thump and air rolling away
    const deep = (0.92 + r() * 0.2) / (s.kind === "heart" ? 1.18 : 1);
    hiss(bus, pop, { type: "highpass", f: 1500, dur: 0.05, peak: 0.32 * big, attack: 0.001, pan });
    tone(bus, pop, { f: 128 * deep, to: 40 * deep, dur: 0.42, peak: 0.34 * big, attack: 0.003, pan: pan * 0.4 });
    tone(bus, pop, { f: 250 * deep, to: 82 * deep, dur: 0.2, peak: 0.2 * big, attack: 0.002, type: "triangle", pan: pan * 0.6, wet: 0.4 });
    hiss(bus, pop, { type: "lowpass", f: 3800, to: 320, dur: 0.62 * big, peak: 0.42 * big, attack: 0.004, pan, wet: 0.9 });
    // the stars crackle out
    if (s.kind !== "ring") play(bus, pop + 0.22 + r() * 0.1, crackle, { peak: 0.2 * big, rate: 0.86 + r() * 0.35, pan, wet: 0.35 });
  }
}
