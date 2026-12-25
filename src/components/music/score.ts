/**
 * House radio's songs, written out as notes. Everything here is original and made for this site:
 * no samples, no recordings, no one else's tune, so there is nothing to license and no audio file.
 *
 * A song is a loop of 60 to 100 seconds. `bar(n, put, r)` writes bar `n`: `put` places one sound at a
 * beat within the bar, `r` is the bar's own dice, so a song comes out the same every time. A bar may
 * ring on past its end; render.ts lets it, over the next one. This file is only data and sums (no
 * audio), so the tests can check lengths and levels in node; render.ts turns it into sound.
 */

/** how each sound behaves: its strongest level per unit of `vel`, and how it dies away (seconds) */
export const VOICES = {
  // struck or plucked: loudest at the start, then `fall` is the time to drop to about a third
  keys: { peak: 1, fall: 0.9, holds: true },
  vibes: { peak: 1.13, fall: 0.75, holds: false },
  bell: { peak: 1.18, fall: 0.6, holds: false },
  nylon: { peak: 1, fall: 0.5, holds: false },
  upright: { peak: 1, fall: 0.45, holds: true },
  arp: { peak: 1, fall: 0.16, holds: false },
  stab: { peak: 1.4, fall: 0.22, holds: false },
  // held for their length, then let go
  pad: { peak: 1.7, fall: 0.5, holds: true },
  flute: { peak: 1.16, fall: 0.12, holds: true },
  lead: { peak: 1.3, fall: 0.14, holds: true },
  sub: { peak: 1.1, fall: 0.07, holds: true },
  synthbass: { peak: 1.25, fall: 0.06, holds: true },
  // the kit
  kick: { peak: 1, fall: 0.09, holds: false },
  snare: { peak: 1, fall: 0.07, holds: false },
  gated: { peak: 1, fall: 0.12, holds: false },
  rim: { peak: 1, fall: 0.03, holds: false },
  clap: { peak: 1, fall: 0.07, holds: false },
  hat: { peak: 1, fall: 0.025, holds: false },
  openhat: { peak: 1, fall: 0.09, holds: false },
  ride: { peak: 1, fall: 0.28, holds: false },
  shaker: { peak: 1, fall: 0.035, holds: false },
  brush: { peak: 1, fall: 0.09, holds: false },
  dust: { peak: 1, fall: 0.004, holds: false },
} as const;
export type Voice = keyof typeof VOICES;

export type Hit = { voice: Voice; /** beats from the top of the loop */ at: number; /** midi; 0 for the kit */ note: number; /** beats */ len: number; vel: number; pan: number };
type Put = (voice: Voice, beat: number, note: number, len: number, vel: number, pan?: number) => void;
type Dice = () => number;

export type Song = {
  id: string;
  title: string;
  mood: string;
  bpm: number;
  bars: number;
  /** bars rendered (and played) as one piece */
  section: number;
  /** how far a beat's second half is pushed late, in beats (0 is straight, 0.17 swings hard) */
  swing: number;
  /** the whole band through one low-pass (Hz): how old the speaker is */
  tone: number;
  /** how much of the room and of the echo is mixed in */
  room: number;
  echo: { beats: number; back: number; level: number };
  /** the kick pushes the chords down a little on every beat (0 off) */
  pump: number;
  /** slow wander in pitch, like a worn tape (0 off) */
  wow: number;
  /** the last volume knob, set so every song is as loud as the others (render.ts measures it) */
  gain: number;
  bar: (n: number, put: Put, r: Dice) => void;
};

const BEATS = 4;

/** mulberry32: the same dice every time */
function dice(seed: number): Dice {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a tune: [beat within its phrase, note, beats long] */
type Tune = readonly (readonly [number, number, number])[];

/** the part of a tune that starts in bar `n` of its phrase */
function sing(put: Put, tune: Tune, n: number, voice: Voice, vel: number, r: Dice, pan = 0, shift = 0) {
  for (const [at, note, len] of tune) {
    if (at >= n * BEATS && at < (n + 1) * BEATS) put(voice, at - n * BEATS, note + shift, len, vel * (0.88 + 0.12 * r()), pan);
  }
}

/** a chord struck like a hand does it: low to high, a few milliseconds apart */
function strum(put: Put, voice: Voice, beat: number, notes: readonly number[], len: number, vel: number, spread = 0.02, pan = 0) {
  notes.forEach((n, i) => put(voice, beat + i * spread, n, len, vel * (1 - 0.05 * i), pan));
}

// ── 1. lounge ───────────────────────────────────────────────────────────────

type Change = readonly [root: number, chord: readonly number[], third: 3 | 4];
/* F major, 32 bars, A A B A: the shape most bar-room tunes have */
const LOUNGE_A: readonly Change[] = [
  [43, [53, 57, 58, 62], 3], // Gm9
  [36, [52, 57, 58, 62], 4], // C13
  [41, [52, 55, 57, 60], 4], // Fmaj9
  [38, [54, 57, 60, 63], 4], // D7b9
  [43, [53, 57, 58, 62], 3],
  [36, [52, 55, 58, 62], 4], // C9
  [45, [55, 60, 64, 67], 3], // Am7
  [38, [54, 57, 60, 63], 4],
];
const LOUNGE_B: readonly Change[] = [
  [46, [57, 60, 62, 65], 4], // Bbmaj9
  [39, [55, 60, 61, 65], 4], // Eb13
  [45, [55, 59, 60, 64], 3], // Am9
  [38, [54, 57, 60, 63], 4],
  [43, [53, 57, 58, 62], 3],
  [36, [52, 57, 58, 62], 4],
  [45, [55, 60, 64, 67], 3],
  [38, [54, 57, 60, 63], 4],
];
const LOUNGE_TUNE_A: Tune = [
  [0.5, 74, 0.5], [1, 77, 1], [2.5, 76, 0.5], [3, 74, 1],
  [4, 69, 2], [6.5, 70, 0.5], [7, 72, 1],
  [8, 69, 2.5], [10.5, 67, 0.5], [11, 69, 1],
  [12, 72, 1], [13, 75, 1], [14, 74, 1], [15, 72, 1],
  [16, 69, 1.5], [17.5, 74, 0.5], [18, 77, 2],
  [20, 76, 1], [21, 74, 0.5], [21.5, 70, 0.5], [22, 67, 2],
  [24, 72, 1.5], [25.5, 76, 0.5], [26, 79, 1], [27, 76, 1],
  [28, 74, 2], [30.5, 75, 0.5], [31, 72, 1],
];
const LOUNGE_TUNE_B: Tune = [
  [0, 74, 3], [3, 77, 1],
  [4, 79, 1.5], [5.5, 77, 0.5], [6, 72, 2],
  [8, 76, 3], [11, 79, 1],
  [12, 78, 1.5], [13.5, 75, 0.5], [14, 72, 2],
  [16, 70, 1], [17, 74, 1], [18, 77, 1], [19, 81, 1],
  [20, 79, 1.5], [21.5, 76, 0.5], [22, 74, 2],
  [24.5, 72, 0.5], [25, 69, 2.5],
  [28.5, 75, 0.5], [29, 72, 1], [30, 69, 1], [31, 72, 1],
];

const lounge: Song = {
  id: "last-call",
  title: "Last Call at the Velvet Bar",
  mood: "Lounge jazz",
  bpm: 96,
  bars: 32,
  section: 4,
  swing: 0.16,
  tone: 5200,
  room: 0.34,
  echo: { beats: 0.75, back: 0.2, level: 0.06 },
  pump: 0,
  wow: 0,
  gain: 1.07,
  bar(n, put, r) {
    const part = Math.floor(n / 8) % 4; // A A B A
    const i = n % 8;
    const form = part === 2 ? LOUNGE_B : LOUNGE_A;
    const [root, chord, third] = form[i];
    const after = i < 7 ? form[i + 1] : (part === 1 ? LOUNGE_B : LOUNGE_A)[0];
    // the bass walks: home, up the chord, and a half step from where it's going next
    const lead = after[0] + (r() < 0.5 ? 1 : -1);
    const line = r() < 0.5 ? [root, root + third, root + 7, lead] : [root, root + 7, root + (r() < 0.5 ? 9 : 5), lead];
    line.forEach((note, q) => put("upright", q, note, 0.92, q === 0 ? 0.3 : 0.25));
    if (r() < 0.3) put("upright", 2.5, line[2], 0.35, 0.13);
    // the piano leaves room: a held chord, or two short pushes
    if (r() < 0.55) {
      strum(put, "keys", 0, chord, 2.2, 0.075, 0.018, -0.25);
      if (r() < 0.6) strum(put, "keys", 2.5, chord.slice(1), 0.7, 0.05, 0.014, -0.25);
    } else {
      strum(put, "keys", 0.5, chord, 0.6, 0.066, 0.016, -0.25);
      strum(put, "keys", r() < 0.5 ? 2.5 : 3, chord, 0.8, 0.06, 0.016, -0.25);
    }
    // brushes and a ride: ding, ding-a-ding
    for (let q = 0; q < 4; q++) {
      put("ride", q, 0, 1, q % 2 ? 0.075 : 0.055, 0.35);
      if (q % 2) put("ride", q + 0.5, 0, 1, 0.045, 0.35);
      put("brush", q, 0, 1, q % 2 ? 0.1 : 0.05, -0.3);
    }
    put("kick", 0, 0, 1, 0.13);
    if (r() < 0.35) put("rim", 3.5, 0, 1, 0.045, 0.2);
    // the tune: vibes for the first two rounds, piano for the middle, vibes home
    if (part === 2) sing(put, LOUNGE_TUNE_B, i, "keys", 0.17, r, 0.12);
    else sing(put, LOUNGE_TUNE_A, i, "vibes", part === 0 ? 0.15 : 0.165, r, 0.18);
    if (part === 3 && i % 2 === 1) put("vibes", 3.5, chord[3] + 12, 0.5, 0.06, 0.3);
  },
};

// ── 2. lo-fi ────────────────────────────────────────────────────────────────

const RAIN: readonly (readonly (readonly [number, readonly number[]])[])[] = [
  [[37, [53, 56, 60, 63]]], // Dbmaj9
  [[36, [51, 55, 58, 62]]], // Cm9
  [[41, [56, 60, 63, 67]]], // Fm9
  [[39, [49, 55, 60, 65]]], // Eb13
  [[37, [53, 56, 60, 63]]],
  [[36, [52, 58, 63, 68]]], // C7 with a sharp nine: the cloud
  [[41, [56, 60, 63, 67]]],
  [[39, [54, 58, 61, 65]], [44, [54, 60, 65, 70]]], // Ebm9, Ab13: home again
];
const RAIN_TUNE: Tune = [
  [0.5, 72, 0.5], [1, 75, 0.5], [1.5, 77, 1.5], [3.5, 75, 0.5],
  [4, 72, 2.5],
  [8.5, 68, 0.5], [9, 72, 0.5], [9.5, 70, 1], [11, 65, 1],
  [12, 67, 2.5],
  [16.5, 72, 0.5], [17, 75, 0.5], [17.5, 80, 1.5], [19.5, 79, 0.5],
  [20, 75, 1], [21, 73, 1], [22, 70, 1.5],
  [24, 72, 1.5], [25.5, 68, 0.5], [26, 65, 2],
  [30, 65, 0.5], [30.5, 68, 0.5], [31, 70, 1],
];

const rain: Song = {
  id: "table-nine",
  title: "Rain on Table Nine",
  mood: "Lo-fi",
  bpm: 76,
  bars: 24,
  section: 4,
  swing: 0.12,
  tone: 3000,
  room: 0.24,
  echo: { beats: 0.75, back: 0.3, level: 0.14 },
  pump: 0.12,
  wow: 1,
  gain: 1.26,
  bar(n, put, r) {
    const i = n % 8;
    const pass = Math.floor(n / 8);
    const changes = RAIN[i];
    changes.forEach(([root, chord], c) => {
      const from = c * 2;
      const long = changes.length === 2 ? 1.8 : 2.4;
      strum(put, "keys", from, chord, long, 0.1, 0.035, -0.15);
      put("sub", from, root, changes.length === 2 ? 1.5 : 1.7, 0.2);
      if (changes.length === 1) {
        strum(put, "keys", 2.5, chord.slice(1), 1.2, 0.064, 0.025, -0.15);
        put("sub", 2.5, root + (r() < 0.4 ? 12 : 0), 0.9, 0.15);
      }
    });
    // a dusty kit, a little behind the beat
    put("kick", 0, 0, 1, 0.34);
    put("kick", r() < 0.5 ? 1.75 : 2.5, 0, 1, 0.24);
    put("snare", 1.03, 0, 1, 0.2, 0.05);
    put("snare", 3.03, 0, 1, 0.21, 0.05);
    if (i % 4 === 3) put("snare", 3.75, 0, 1, 0.07, 0.05);
    for (let q = 0; q < 8; q++) put("hat", q / 2 + 0.01 * r(), 0, 1, (q % 2 ? 0.045 : 0.065) * (0.8 + 0.4 * r()), 0.25);
    // needle dust
    for (let k = 0; k < 7; k++) put("dust", r() * 3.98, 0, 1, 0.02 + 0.05 * r() ** 3, r() * 1.4 - 0.7);
    if (pass === 0) {
      // the first time round it only rains
      if (i % 2 === 1) put("bell", 2 + (r() < 0.5 ? 0.5 : 0), changes[0][1][3] + 12, 1, 0.07, 0.3);
    } else sing(put, RAIN_TUNE, i, pass === 1 ? "nylon" : "vibes", pass === 1 ? 0.2 : 0.14, r, 0.1);
  },
};

// ── 3. soft house ───────────────────────────────────────────────────────────

const UPSTAIRS: readonly (readonly [number, readonly number[]])[] = [
  [45, [55, 59, 60, 64]], // Am9
  [41, [55, 57, 60, 64]], // Fmaj9
  [38, [53, 57, 60, 64]], // Dm9
  [40, [55, 59, 62, 64]], // Em7
];
const UPSTAIRS_TUNE: Tune = [
  [0.5, 76, 0.5], [1.5, 79, 0.5], [2.5, 81, 1],
  [4.5, 79, 0.5], [5.5, 76, 1.5],
  [8.5, 74, 0.5], [9.5, 76, 0.5], [10.5, 72, 1.5],
  [12.5, 71, 0.5], [13.5, 74, 1.5],
];
const UPSTAIRS_REPLY: Tune = [
  [1.5, 72, 0.5], [2, 76, 1.5],
  [5.5, 72, 0.5], [6, 69, 1.5],
  [8.5, 77, 0.5], [9, 76, 0.5], [9.5, 74, 1.5],
  [13, 71, 0.5], [13.5, 67, 0.5], [14, 71, 1.5],
];

const upstairs: Song = {
  id: "upstairs",
  title: "Upstairs After Two",
  mood: "Soft house",
  bpm: 118,
  bars: 40,
  section: 4,
  swing: 0.05,
  tone: 5600,
  room: 0.26,
  echo: { beats: 0.75, back: 0.42, level: 0.22 },
  pump: 0.55,
  wow: 0,
  gain: 1.16,
  bar(n, put, r) {
    const part = Math.floor(n / 8); // open, tune, tune, breath, all
    const i = n % 4;
    const [root, chord] = UPSTAIRS[i];
    const breath = part === 3;
    // the chords: a held bed that leans away from the kick, and short stabs that the echo answers
    chord.forEach((c, k) => put("pad", 0, c, 3.9, breath ? 0.042 : 0.03, k % 2 ? 0.4 : -0.4));
    if (!breath) for (const at of i % 2 ? [0.5, 2] : [0.5, 2, 3.25]) strum(put, "stab", at, chord, 0.3, 0.036, 0.004, 0.1);
    // the bass talks between the kicks
    if (!breath) {
      put("sub", 0.5, root, 0.4, 0.21);
      put("sub", 1.5, root, 0.4, 0.2);
      put("sub", 2.25, root + 12, 0.2, 0.12);
      put("sub", 2.5, root, 0.4, 0.2);
      put("sub", 3.5, i === 3 ? root + 3 : root + 7, 0.4, 0.17);
    } else put("sub", 0, root, 3.6, 0.15);
    // the floor
    for (let q = 0; q < 4; q++) {
      if (!breath || n % 8 === 7) put("kick", q, 0, 1, 0.36);
      if (q % 2) put("clap", q, 0, 1, breath ? 0.05 : 0.11, 0.05);
      put("openhat", q + 0.5, 0, 1, breath ? 0.03 : 0.065, 0.2);
      for (const s of [0, 0.25, 0.5, 0.75]) put("shaker", q + s, 0, 1, (s === 0.5 ? 0.045 : 0.026) * (0.75 + 0.5 * r()), -0.35);
    }
    if (part === 1) sing(put, UPSTAIRS_TUNE, i, "bell", 0.1, r, 0.15);
    if (part === 2) sing(put, n % 8 < 4 ? UPSTAIRS_TUNE : UPSTAIRS_REPLY, i, "vibes", 0.12, r, 0.15);
    if (breath) sing(put, UPSTAIRS_REPLY, i, "keys", 0.15, r, 0);
    if (part === 4) {
      sing(put, UPSTAIRS_TUNE, i, "bell", 0.09, r, 0.2);
      if (n % 8 >= 4) sing(put, UPSTAIRS_REPLY, i, "vibes", 0.07, r, -0.2);
    }
  },
};

// ── 4. synthwave ────────────────────────────────────────────────────────────

const ROAD_A: readonly (readonly [number, readonly number[]])[] = [
  [38, [57, 62, 65, 69]], // Dm
  [38, [57, 60, 65, 69]], // Dm7
  [34, [58, 62, 65, 70]], // Bb
  [34, [58, 62, 65, 67]],
  [41, [57, 60, 65, 69]], // F
  [41, [57, 60, 64, 67]],
  [36, [55, 60, 64, 67]], // C
  [36, [55, 60, 62, 67]],
];
const ROAD_B: readonly (readonly [number, readonly number[]])[] = [
  [43, [55, 58, 62, 67]], // Gm
  [43, [55, 58, 62, 65]],
  [34, [53, 58, 62, 65]], // Bb
  [34, [53, 58, 60, 65]],
  [38, [57, 62, 65, 69]], // Dm
  [38, [57, 60, 65, 69]],
  [33, [57, 62, 64, 69]], // Asus4
  [33, [57, 61, 64, 69]], // A
];
const ROAD_TUNE: Tune = [
  [0, 69, 1.5], [1.5, 74, 0.5], [2, 77, 2],
  [4, 76, 1], [5, 74, 1], [6, 69, 2],
  [8, 70, 1.5], [9.5, 74, 0.5], [10, 77, 2],
  [12, 74, 1], [13, 72, 1], [14, 70, 2],
  [16, 72, 1.5], [17.5, 69, 0.5], [18, 77, 2],
  [20, 76, 0.5], [20.5, 77, 0.5], [21, 79, 1], [22, 81, 2],
  [24, 79, 3], [27, 76, 1],
  [28, 74, 1], [29, 76, 1], [30, 72, 2],
];
const ROAD_TUNE_B: Tune = [
  [0, 74, 2], [2, 70, 1], [3, 67, 1],
  [4, 69, 3],
  [8, 77, 2], [10, 74, 1], [11, 70, 1],
  [12, 72, 3],
  [16, 81, 2], [18, 77, 1], [19, 74, 1],
  [20, 76, 3],
  [24, 74, 2], [26, 76, 2],
  [28, 73, 3.5],
];

const road: Song = {
  id: "toll-road",
  title: "Neon Toll Road",
  mood: "Synthwave",
  bpm: 90,
  bars: 32,
  section: 4,
  swing: 0,
  tone: 5200,
  room: 0.3,
  echo: { beats: 0.75, back: 0.36, level: 0.2 },
  pump: 0.22,
  wow: 0,
  gain: 1.15,
  bar(n, put, r) {
    const part = Math.floor(n / 8); // the road, the tune, the bridge, home
    const i = n % 8;
    const [root, chord] = (part === 2 ? ROAD_B : ROAD_A)[i];
    chord.forEach((c, k) => put("pad", 0, c, 3.95, 0.036, k % 2 ? 0.45 : -0.45));
    // eighths down the middle of the road, the octave now and then
    for (let q = 0; q < 8; q++) put("synthbass", q / 2, root + (q === 3 || q === 7 ? 12 : 0), 0.42, q % 2 ? 0.13 : 0.165);
    // sixteenths passing like lamps
    const lamps = [chord[0], chord[1], chord[2], chord[3], chord[2] + 12, chord[3], chord[2], chord[1]];
    for (let q = 0; q < 16; q++) put("arp", q / 4, lamps[q % 8] + 12, 0.22, (q % 4 === 0 ? 0.075 : 0.05) * (part === 2 ? 0.75 : 1), q % 2 ? 0.4 : -0.4);
    put("kick", 0, 0, 1, 0.4);
    put("kick", 2, 0, 1, 0.38);
    if (i % 2) put("kick", 2.5, 0, 1, 0.24);
    if (part > 0 || i >= 4) {
      put("gated", 1, 0, 1, 0.2);
      put("gated", 3, 0, 1, 0.21);
    }
    for (let q = 0; q < 8; q++) put("hat", q / 2, 0, 1, (q % 2 ? 0.05 : 0.032) * (0.85 + 0.3 * r()), 0.2);
    if (i === 7) for (let k = 0; k < 3; k++) put("gated", 3.25 + k * 0.25, 0, 1, 0.08 + 0.03 * k);
    if (part === 1) sing(put, ROAD_TUNE, i, "lead", 0.105, r, 0);
    if (part === 2) sing(put, ROAD_TUNE_B, i, "lead", 0.1, r, 0);
    if (part === 3) {
      sing(put, ROAD_TUNE, i, "lead", 0.1, r, 0);
      sing(put, ROAD_TUNE, i, "bell", 0.05, r, 0.3, 12);
    }
  },
};

// ── 5. bossa ────────────────────────────────────────────────────────────────

type Pair = readonly (readonly [number, readonly number[]])[];
const SALT_A: readonly Pair[] = [
  [[38, [54, 57, 61, 64]]], // Dmaj9
  [[47, [57, 62, 64, 66]]], // Bm11
  [[40, [55, 59, 62, 66]]], // Em9
  [[45, [55, 59, 61, 66]]], // A13
  [[42, [57, 61, 64, 66]]], // F#m7
  [[47, [57, 60, 63, 66]]], // B7b9
  [[40, [55, 59, 62, 66]]],
  [[45, [55, 60, 64, 67]], [38, [54, 59, 60, 64]]], // Am7, D13
];
const SALT_B: readonly Pair[] = [
  [[43, [54, 57, 59, 62]]], // Gmaj9
  [[43, [52, 58, 62, 67]]], // Gm6
  [[42, [57, 61, 64, 66]]],
  [[41, [56, 59, 62, 65]]], // F dim
  [[40, [55, 59, 62, 66]]],
  [[45, [55, 59, 61, 66]]],
  [[38, [54, 57, 61, 64]]],
  [[40, [55, 59, 62, 66]], [45, [55, 61, 65, 69]]], // Em9, A7b13
];
const SALT_TUNE_A: Tune = [
  [0.5, 69, 0.5], [1, 73, 1], [2, 76, 1.5], [3.5, 78, 0.5],
  [4, 74, 3],
  [8.5, 71, 0.5], [9, 74, 1], [10, 78, 1.5], [11.5, 79, 0.5],
  [12, 76, 1.5], [13.5, 73, 0.5], [14, 71, 2],
  [16.5, 69, 0.5], [17, 73, 1], [18, 76, 1.5], [19.5, 81, 0.5],
  [20, 78, 1.5], [21.5, 75, 0.5], [22, 72, 1], [23, 71, 1],
  [24, 71, 1.5], [25.5, 74, 0.5], [26, 78, 2],
  [28, 72, 1.5], [29.5, 71, 0.5], [30, 76, 1], [31, 78, 1],
];
const SALT_TUNE_B: Tune = [
  [0, 74, 1.5], [1.5, 78, 0.5], [2, 81, 2],
  [4, 79, 1.5], [5.5, 76, 0.5], [6, 70, 2],
  [8, 69, 1], [9, 73, 1], [10, 76, 2],
  [12, 74, 1.5], [13.5, 71, 0.5], [14, 68, 2],
  [16, 69, 1], [17, 71, 1], [18, 74, 1], [19, 78, 1],
  [20, 76, 1.5], [21.5, 78, 0.5], [22, 73, 2],
  [24, 69, 3.5],
  [29, 71, 1], [30, 77, 1], [31, 73, 1],
];

const salt: Song = {
  id: "salt-shade",
  title: "Salt and Shade",
  mood: "Slow bossa",
  bpm: 104,
  bars: 32,
  section: 4,
  swing: 0,
  tone: 6000,
  room: 0.3,
  echo: { beats: 1.5, back: 0.15, level: 0.06 },
  pump: 0,
  wow: 0,
  gain: 1.36,
  bar(n, put, r) {
    const part = Math.floor(n / 8); // A B A B
    const i = n % 8;
    const pair = (part % 2 ? SALT_B : SALT_A)[i];
    const at = (beat: number) => (pair.length === 2 && beat >= 2 ? pair[1] : pair[0]);
    // the guitar: two bars make one pattern, the last push belongs to the next chord
    for (const b of i % 2 ? [0, 1, 2.5, 3.5] : [0, 1.5, 2.5]) {
      const push = b === 3.5 && pair.length === 1;
      const chord = push ? (part % 2 ? SALT_B : SALT_A)[(i + 1) % 8][0][1] : at(b)[1];
      strum(put, "nylon", b, chord, 0.9, b === 0 ? 0.11 : 0.09, 0.012, -0.22);
    }
    // the thumb: home and the fifth, like a slow heartbeat
    const [r1] = at(0);
    const [r2] = at(2);
    put("upright", 0, r1, 1.35, 0.27);
    put("upright", 1.5, pair.length === 2 ? r1 : r1 + (r1 > 42 ? -5 : 7), 0.4, 0.13);
    put("upright", 2, pair.length === 2 ? r2 : r1 + (r1 > 42 ? -5 : 7), 1.35, 0.23);
    // the rim plays the clave; the shaker is the sea
    for (const b of i % 2 ? [1, 2.5] : [0, 1.5, 3]) put("rim", b, 0, 1, 0.06, 0.3);
    for (let q = 0; q < 16; q++) put("shaker", q / 4, 0, 1, (q % 4 === 2 ? 0.05 : q % 2 ? 0.02 : 0.03) * (0.8 + 0.4 * r()), 0.45);
    put("kick", 0, 0, 1, 0.12);
    put("kick", 2, 0, 1, 0.1);
    if (part === 0) sing(put, SALT_TUNE_A, i, "flute", 0.12, r, 0.1);
    if (part === 1) sing(put, SALT_TUNE_B, i, "flute", 0.12, r, 0.1);
    if (part === 2) sing(put, SALT_TUNE_A, i, "nylon", 0.2, r, 0.15);
    if (part === 3) {
      sing(put, SALT_TUNE_B, i, "flute", 0.11, r, 0.1);
      sing(put, SALT_TUNE_B, i, "vibes", 0.045, r, 0.35);
    }
  },
};

// ── 6. the first Simp Radio song ────────────────────────────────────────────

/* the loop this button has played since it was put here, grown from eight bars to twenty-four */
const FIRST: readonly (readonly [number, readonly number[]])[] = [
  [41, [53, 57, 60, 64]], // Fmaj7
  [40, [52, 55, 59, 62]], // Em7
  [38, [50, 53, 57, 60]], // Dm7
  [43, [55, 60, 62, 65]], // G7sus4
];
const FIRST_TUNE: Tune = [
  [0, 76, 1.5], [1.5, 77, 0.5], [2, 76, 1], [3, 72, 1],
  [4, 74, 1.5], [5.5, 72, 0.5], [6, 71, 2],
  [8, 69, 1], [9, 72, 1], [10, 77, 1.5], [11.5, 76, 0.5],
  [12, 74, 3], [15, 67, 1],
  [16, 76, 1.5], [17.5, 77, 0.5], [18, 79, 1], [19, 76, 1],
  [20, 74, 1], [21, 76, 1], [22, 71, 1], [23, 74, 1],
  [24, 77, 1.5], [25.5, 76, 0.5], [26, 74, 1], [27, 72, 1],
  [28, 74, 2], [30, 79, 2],
];
const FIRST_REPLY: Tune = [
  [0.5, 81, 1], [2, 79, 1], [3, 76, 1],
  [4.5, 79, 1.5], [6, 74, 2],
  [8.5, 77, 1], [10, 76, 1], [11, 74, 1],
  [12, 72, 1.5], [13.5, 74, 2],
  [16.5, 81, 1], [18, 84, 1.5], [19.5, 83, 0.5],
  [20, 79, 2], [22, 78, 0.5], [22.5, 79, 1.5],
  [24, 81, 1.5], [25.5, 77, 0.5], [26, 76, 1], [27, 74, 1],
  [28, 71, 1.5], [29.5, 72, 0.5], [30, 74, 2],
];

const first: Song = {
  id: "text-you-first",
  title: "Text You First",
  mood: "Slow love song",
  bpm: 70,
  bars: 24,
  section: 4,
  swing: 0,
  tone: 3400,
  room: 0.26,
  echo: { beats: 0.75, back: 0.28, level: 0.24 },
  pump: 0,
  wow: 0,
  gain: 0.95,
  bar(n, put, r) {
    const pass = Math.floor(n / 8);
    const i = n % 8;
    const [root, chord] = FIRST[i % 4];
    strum(put, "keys", 0, chord, 3.6, 0.105, 0.03, -0.1);
    if (pass > 0) strum(put, "keys", 2.5, chord.slice(1), 1.4, 0.05, 0.02, 0.2);
    if (pass === 2) chord.forEach((c, k) => put("pad", 0, c + (k === 0 ? 12 : 0), 3.95, 0.022, k % 2 ? 0.4 : -0.4));
    put("sub", 0, root, 2.3, 0.24);
    put("sub", 2.5, root + 7, 1.3, 0.15);
    if (pass > 0) {
      // a brush kit so soft it could be someone breathing
      for (let q = 0; q < 4; q++) put("brush", q, 0, 1, q % 2 ? 0.1 : 0.045, 0.25);
      put("kick", 0, 0, 1, 0.16);
      put("kick", 2, 0, 1, 0.1);
    }
    if (pass === 1) {
      sing(put, FIRST_REPLY, i, "vibes", 0.13, r, 0.1);
      if (i % 4 === 3) put("bell", 3.5, 91, 0.5, 0.03, 0.4);
    } else sing(put, FIRST_TUNE, i, "bell", 0.15, r, 0.05);
  },
};

// ── the station ─────────────────────────────────────────────────────────────

export const SONGS: readonly Song[] = [lounge, rain, salt, upstairs, first, road];
export const SONG_IDS = SONGS.map((s) => s.id);
export const songById = (id: string): Song => SONGS.find((s) => s.id === id) ?? SONGS[0];

export const beatSeconds = (s: Song) => 60 / s.bpm;
export const loopSeconds = (s: Song) => s.bars * BEATS * beatSeconds(s);
export const sectionSeconds = (s: Song) => s.section * BEATS * beatSeconds(s);
export const sectionCount = (s: Song) => s.bars / s.section;

/** the notes that start in section `n`, timed from the section's own start, swing and all */
export function sectionHits(s: Song, n: number): Hit[] {
  const out: Hit[] = [];
  for (let b = 0; b < s.section; b++) {
    const bar = n * s.section + b;
    const r = dice(bar * 7919 + s.bpm * 31 + s.bars);
    s.bar(
      bar,
      (voice, beat, note, len, vel, pan = 0) => {
        // the second half of a beat comes late when the song swings
        const half = Math.abs((beat % 1) - 0.5) < 0.05 ? s.swing : 0;
        out.push({ voice, at: b * BEATS + beat + half, note, len, vel, pan });
      },
      r,
    );
  }
  return out.sort((x, y) => x.at - y.at);
}

/** how long after a section's own length its last notes, its echo and its room may ring (seconds) */
export const TAIL = 3;

/**
 * The most the song could ever reach: every note at its strongest level at once, all pulling the
 * same way, the room and the echo on top. Real music adds up to far less: rendered in Chromium, the six
 * songs peak at 0.24 to 0.32 of this figure (0.55 to 0.75 of full scale). So it's a yardstick for a new
 * or louder song, not its real peak: keep it under 2.9 and there's room to spare. In steps of `every` seconds.
 */
export function loudest(s: Song, every = 0.02): number {
  const beat = beatSeconds(s);
  const n = Math.ceil(loopSeconds(s) / every);
  const sum = new Float64Array(n);
  for (let k = 0; k < sectionCount(s); k++) {
    const from = k * sectionSeconds(s);
    for (const h of sectionHits(s, k)) {
      const v = VOICES[h.voice];
      const on = from + h.at * beat;
      const held = v.holds ? h.len * beat : 0;
      const top = h.vel * v.peak;
      const last = held + v.fall * 6;
      for (let i = Math.floor(on / every); i * every <= on + last; i++) {
        const t = i * every - on;
        // the loop goes round: what rings past the end is heard over the start
        sum[((i % n) + n) % n] += top * (t <= held ? 1 : Math.exp(-(t - held) / v.fall));
      }
    }
  }
  return Math.max(...sum) * s.gain * (1 + s.room * 0.5 + s.echo.level / (1 - s.echo.back));
}
