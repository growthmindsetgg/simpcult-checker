/**
 * The sounds house radio makes by arithmetic: a plucked string, a drum kit, a room. Each is worked
 * out once per song as plain numbers (no audio API, so the tests can read them) and every one of
 * them stays within -1..1. Tones that hold a note are left to the browser's oscillators (render.ts).
 */

function dice(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** scale to a peak of `top`, and let the last few milliseconds go to nothing so it can't click */
function seal(d: Float32Array, rate: number, top = 1): Float32Array {
  let peak = 0;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  const g = top / (peak || 1);
  const out = Math.min(d.length, Math.round(rate * 0.006));
  for (let i = 0; i < d.length; i++) d[i] *= g * Math.min(1, (d.length - 1 - i) / out);
  return d;
}

/**
 * A plucked string (Karplus and Strong's way): a burst of noise goes round a loop one period long and
 * a gentle average wears it down, high notes first, as a real string does.
 * `soft` 0..1 is how round the finger is, `ring` how long it sings (seconds to fall by 60 dB).
 */
export function string(rate: number, note: number, secs: number, soft: number, ring: number, seed: number): Float32Array {
  const f = hertz(note);
  const n = Math.round(rate * secs);
  const out = new Float32Array(n);
  // the average costs half a sample, the rest of the period is a whole delay plus a fraction
  const period = rate / f - 0.5;
  const whole = Math.floor(period);
  const part = period - whole;
  const loop = new Float32Array(whole + 2);
  const r = dice(seed);
  let lp = 0;
  for (let i = 0; i < loop.length; i++) {
    lp += ((r() * 2 - 1) - lp) * (1 - 0.86 * soft);
    loop[i] = lp;
  }
  // plucked a fifth of the way along: the harmonics with a node there go missing
  const at = Math.max(1, Math.round(loop.length / 5));
  const burst = loop.map((v, i) => v - loop[(i + at) % loop.length] * 0.8);
  let mean = 0;
  for (const v of burst) mean += v / burst.length;
  for (let i = 0; i < loop.length; i++) loop[i] = burst[i] - mean;
  const keep = 0.001 ** (1 / (ring * f));
  let p = 0;
  let last = 0;
  const L = loop.length;
  const get = (back: number) => loop[(((p - back) % L) + L) % L];
  for (let i = 0; i < n; i++) {
    const v = get(whole) * (1 - part) + get(whole + 1) * part;
    out[i] = v;
    loop[p] = keep * 0.5 * (v + last);
    last = v;
    p = (p + 1) % L;
  }
  // the finger is never instant
  const soften = Math.round(rate * 0.002);
  for (let i = 0; i < soften && i < n; i++) out[i] *= i / soften;
  return seal(out, rate);
}

type Make = (rate: number) => Float32Array;
const noise = (rate: number, secs: number, seed: number, f: (t: number, white: number) => number) => {
  const r = dice(seed);
  return Float32Array.from({ length: Math.round(rate * secs) }, (_, i) => f(i / rate, r() * 2 - 1));
};
/** a one-pole high-pass, run `times` over */
const thin = (d: Float32Array, rate: number, hz: number, times = 1) => {
  const a = Math.exp((-2 * Math.PI * hz) / rate);
  for (let k = 0; k < times; k++) {
    let x0 = 0;
    let y = 0;
    for (let i = 0; i < d.length; i++) {
      y = a * (y + d[i] - x0);
      x0 = d[i];
      d[i] = y;
    }
  }
  return d;
};
/** a one-pole low-pass, run `times` over */
const dull = (d: Float32Array, rate: number, hz: number, times = 1) => {
  const a = 1 - Math.exp((-2 * Math.PI * hz) / rate);
  for (let k = 0; k < times; k++) {
    let y = 0;
    for (let i = 0; i < d.length; i++) d[i] = y += (d[i] - y) * a;
  }
  return d;
};
const TAU = 2 * Math.PI;

/** the kit, one hit each */
export const KIT = {
  kick: (rate) => {
    // 105 Hz falling to 47: the phase is the sum of the falling pitch
    let ph = 0;
    return seal(
      noise(rate, 0.42, 3, (t, w) => {
        ph += (TAU * (47 + 58 * Math.exp(-t / 0.028))) / rate;
        return Math.sin(ph) * Math.min(1, t / 0.0015) * Math.exp(-t / 0.11) + w * 0.05 * Math.exp(-t / 0.004);
      }),
      rate,
    );
  },
  snare: (rate) =>
    seal(
      dull(
        thin(noise(rate, 0.26, 11, (t, w) => w * Math.exp(-t / 0.055) + 0.75 * Math.sin(TAU * 186 * t) * Math.exp(-t / 0.045)), rate, 130),
        rate,
        5200,
      ),
      rate,
    ),
  // a big room's snare with the door shut on it
  gated: (rate) =>
    seal(
      dull(
        thin(
          noise(rate, 0.4, 17, (t, w) => (w * (0.75 * Math.exp(-t / 0.05) + 0.4 * (t < 0.2 ? 1 : Math.exp(-(t - 0.2) / 0.012))) + 0.7 * Math.sin(TAU * 172 * t) * Math.exp(-t / 0.06)) * Math.min(1, t / 0.001)),
          rate,
          150,
        ),
        rate,
        5600,
      ),
      rate,
    ),
  rim: (rate) => seal(noise(rate, 0.09, 23, (t, w) => (Math.sin(TAU * 1680 * t) + 0.6 * Math.sin(TAU * 2480 * t) + 0.3 * w) * Math.min(1, t / 0.0006) * Math.exp(-t / 0.014)), rate),
  clap: (rate) =>
    seal(
      dull(
        thin(
          // three hands a hundredth of a second apart, then the room
          noise(rate, 0.3, 29, (t, w) => w * ([0, 0.011, 0.021].reduce((s, at) => s + (t >= at ? Math.exp(-(t - at) / 0.0045) : 0), 0) * 0.6 + (t > 0.021 ? 0.55 * Math.exp(-(t - 0.021) / 0.06) : 0))),
          rate,
          900,
          2,
        ),
        rate,
        5200,
      ),
      rate,
    ),
  hat: (rate) => seal(thin(noise(rate, 0.09, 31, (t, w) => w * Math.min(1, t / 0.0006) * Math.exp(-t / 0.02)), rate, 5200, 2), rate),
  openhat: (rate) => seal(thin(noise(rate, 0.34, 37, (t, w) => w * Math.min(1, t / 0.001) * Math.exp(-t / 0.075)), rate, 5000, 2), rate),
  // a ride cymbal: a few notes that don't agree, and a breath of noise
  ride: (rate) =>
    seal(
      thin(
        noise(rate, 1.1, 41, (t, w) => [2110, 2873, 3517, 4231, 5309].reduce((s, f, i) => s + Math.sin(TAU * f * t + i) * Math.exp(-t / (0.3 - i * 0.03)), 0) * 0.16 * Math.min(1, t / 0.0008) + w * (0.5 * Math.exp(-t / 0.012) + 0.12 * Math.exp(-t / 0.22))),
        rate,
        1800,
        2,
      ),
      rate,
    ),
  shaker: (rate) => seal(thin(noise(rate, 0.13, 43, (t, w) => w * Math.min(1, t / 0.022) * Math.exp(-Math.max(0, t - 0.022) / 0.024)), rate, 4200, 2), rate),
  // wire brushes drawn across the skin
  brush: (rate) => seal(dull(thin(noise(rate, 0.42, 47, (t, w) => w * Math.min(1, t / 0.05) * Math.exp(-Math.max(0, t - 0.05) / 0.075)), rate, 1500), rate, 5200), rate),
  dust: (rate) => seal(thin(noise(rate, 0.02, 53, (t, w) => w * Math.exp(-t / 0.0016)), rate, 900), rate),
} satisfies Record<string, Make>;
export type Drum = keyof typeof KIT;

/** a small warm room: noise dying away, its highs first; a different one for each ear */
export function roomEar(rate: number, secs: number, seed: number): Float32Array {
  const n = Math.round(rate * secs);
  const r = dice(seed);
  const d = new Float32Array(n);
  let lp = 0;
  const pre = Math.round(rate * 0.012);
  for (let i = pre; i < n; i++) {
    const t = (i - pre) / rate;
    lp += (r() * 2 - 1 - lp) * (0.62 - 0.45 * Math.min(1, t / (secs * 0.7)));
    d[i] = lp * Math.exp((-5.2 * t) / secs);
  }
  return seal(thin(d, rate, 140), rate, 0.7);
}
