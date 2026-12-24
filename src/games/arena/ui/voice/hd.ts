"use client";

/**
 * The HD voice's engine: loads the neural voice after the viewer's click (never before), says a line
 * piece by piece as it is made, and hands back to the device's own voices when anything is slow or
 * goes wrong. Off by default and, for now, hidden altogether (voice/config.ts's `shipped`).
 *
 * speech.ts stays in charge of what is said and when; this only replaces the last step, one beat of
 * a line going to an engine (`hdSay`). With the HD voice off, `hdOn()` is false and nothing here runs.
 */
import type { BoothId } from "../delivery";
import { HD, type HdVoiceId } from "./config";

/** what we use of the runtime (phonon-tts 0.10, served from our own origin, outside the bundle) */
export type HdTts = {
  stream(text: string, o: { voice: string; signal?: AbortSignal }): AsyncIterable<Float32Array>;
  dispose(): void;
};
export type HdRuntime = {
  PhononTTS: {
    load(o: {
      lang: "en";
      device: string;
      model: { weights: { q8: string }; tokenizer: string; config: string; voices: Record<string, string>; defaultVoice: string };
      voices: string[];
      onProgress: (p: { file: string; loaded: number }) => void;
    }): Promise<HdTts>;
  };
};
/** "hidden": not offered here. The rest is what the switch shows. */
export type HdState = "hidden" | "off" | "loading" | "on" | "failed";
export type HdSnapshot = { state: HdState; /** 0..1 while loading */ progress: number; /** why it failed, for the viewer */ why: string };

const KEY = "simp-arena-voice-hd";
/** the runtime's own cache (its fetch.js), only looked into: is the model already on this device? */
const CACHE = "phonon-tts-v1";

/** the browser's parts, replaceable in the tests */
export const hdDeps = {
  // outside the bundle on purpose: nobody downloads a byte of it before the click
  runtime: (url: string): Promise<HdRuntime> => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url),
  audio: (): AudioContext => new AudioContext({ sampleRate: HD.sampleRate, latencyHint: "interactive" }),
};

const url = (file: string) => new URL(HD.base + file, window.location.href).href;

/** development only: `localStorage["simp-hd-dev"] = "1"` shows the switch, to work on it with the files in place */
function offered(): boolean {
  if (HD.shipped) return true;
  if (process.env.NODE_ENV === "production") return false;
  try {
    return localStorage.getItem("simp-hd-dev") === "1";
  } catch {
    return false;
  }
}
/** a desktop with room for it: phones keep their own voices (not measured there) */
function capable(): boolean {
  if (typeof window === "undefined" || typeof WebAssembly === "undefined" || typeof Worker === "undefined" || typeof AudioContext === "undefined") return false;
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 0) >= 4 && (n.deviceMemory ?? 8) >= 4 && !window.matchMedia?.("(pointer: coarse)").matches;
}

const HIDDEN: HdSnapshot = { state: "hidden", progress: 0, why: "" };
let snap: HdSnapshot = HIDDEN;
let looked = false;
const listeners = new Set<() => void>();
function set(next: HdSnapshot) {
  snap = next;
  listeners.forEach((f) => f());
}
/** what the switch shows; stable between changes */
export function hdSnapshot(): HdSnapshot {
  if (!looked && typeof window !== "undefined") {
    looked = true;
    if (offered() && capable()) snap = { state: "off", progress: 0, why: "" };
  }
  return snap;
}
export const hdServerSnapshot = (): HdSnapshot => HIDDEN;
export function onHdChange(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

let tts: HdTts | null = null;
let ac: AudioContext | null = null;
/** each switch on or off is a new turn: a load that finishes after its turn is thrown away */
let turn = 0;
let strikes = 0;
/** the head start a line gets now (ms) */
let lead: number = HD.leadMs[0];

/** the HD voice says the lines right now */
export const hdOn = () => snap.state === "on" && tts !== null;
const seatOf = (booth: BoothId, seat: "pbp" | "colour"): HdVoiceId => HD.crew[booth][seat];
/** the name of the voice a seat gets ("HD Sterling"), for the tooltip and the latency log */
export const hdName = (booth: BoothId, seat: "pbp" | "colour") => `HD ${HD.voices[seatOf(booth, seat)].name}`;

const remember = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
};
function drop() {
  const t = tts;
  tts = null;
  try {
    t?.dispose();
  } catch {}
}
function giveUp(why: string) {
  turn++;
  drop();
  set({ state: "failed", progress: 0, why });
}

async function load(my: number) {
  let watch = 0;
  try {
    const got = new Map<string, number>();
    const names = (Object.keys(HD.voices) as HdVoiceId[]).filter((id) => Object.values(HD.crew).some((c) => c.pbp === id || c.colour === id));
    const next = await new Promise<HdTts>((resolve, reject) => {
      const alive = () => {
        window.clearTimeout(watch);
        watch = window.setTimeout(() => reject(new Error("The download stopped.")), HD.stallMs);
      };
      alive();
      hdDeps
        .runtime(url(HD.runtime))
        .then((rt) =>
          rt.PhononTTS.load({
            lang: "en",
            device: HD.device,
            model: {
              weights: { q8: url(HD.model.weights) },
              tokenizer: url(HD.model.tokenizer),
              config: url(HD.model.config),
              voices: Object.fromEntries(names.map((id) => [id, url(HD.voices[id].file)])),
              defaultVoice: "lead",
            },
            voices: names,
            onProgress: (p) => {
              alive();
              got.set(p.file, p.loaded);
              const sum = [...got.values()].reduce((a, b) => a + b, 0);
              const progress = Math.min(0.99, Math.floor((sum / HD.bytes) * 100) / 100);
              if (my === turn && snap.state === "loading" && progress > snap.progress) set({ ...snap, progress });
            },
          }),
        )
        .then((t) => {
          // switched off, or given up on, while it loaded
          if (my !== turn) t.dispose();
          resolve(t);
        }, reject);
    });
    window.clearTimeout(watch);
    if (my !== turn) return;
    // one line nobody hears: is this device fast enough to keep up with a live call?
    const t0 = performance.now();
    let samples = 0;
    for await (const pcm of next.stream(HD.testLine, { voice: "lead" })) samples += pcm.length;
    if (my !== turn) return next.dispose();
    if (!samples || (performance.now() - t0) / 1000 > (samples / HD.sampleRate) * HD.maxLoad) {
      next.dispose();
      return giveUp("This device is too slow for it.");
    }
    tts = next;
    strikes = 0;
    lead = HD.leadMs[0];
    set({ state: "on", progress: 1, why: "" });
  } catch {
    window.clearTimeout(watch);
    if (my === turn) giveUp("It could not be loaded.");
  }
}

/** the viewer's switch. Call it from the click: the sound has to be unlocked there. */
export function setHd(on: boolean) {
  if (hdSnapshot().state === "hidden") return;
  remember(on);
  const my = ++turn;
  drop();
  if (!on) {
    set({ state: "off", progress: 0, why: "" });
    return;
  }
  try {
    ac ??= hdDeps.audio();
    void ac.resume();
  } catch {
    return giveUp("This browser can't play it.");
  }
  set({ state: "loading", progress: 0, why: "" });
  void load(my);
}

/** a later visit: back on without a click, but only when it was left on and its files are already on this device */
export async function hdResume() {
  if (hdSnapshot().state !== "off" || typeof caches === "undefined") return;
  try {
    if (localStorage.getItem(KEY) !== "1" || !(await caches.has(CACHE))) return;
    if (!(await (await caches.open(CACHE)).match(url(HD.model.weights)))) return;
  } catch {
    return;
  }
  if (snap.state !== "off") return;
  setHd(true);
  // no click yet on this page: the sound starts with the first one
  const unlock = () => void ac?.resume();
  window.addEventListener("pointerdown", unlock, { once: true, capture: true });
}

/**
 * Plays `pcm` pieces at `rate` as one unbroken signal (cubic interpolation that carries over from
 * piece to piece: setting each piece's own playbackRate would click at every join). Pure, for the tests.
 */
export function resampler(rate: number) {
  let hist = new Float32Array(0);
  /** where the next output sample falls, in input samples from the start of `hist` */
  let pos = 1;
  return (pcm: Float32Array): Float32Array => {
    if (rate === 1) return pcm;
    // the signal starts from silence, one sample before the first
    const lead = hist.length ? hist : new Float32Array(1);
    const x = new Float32Array(lead.length + pcm.length);
    x.set(lead);
    x.set(pcm, lead.length);
    const n = Math.max(0, Math.ceil((x.length - 2 - pos) / rate));
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const p = pos + k * rate;
      const i = Math.floor(p);
      const f = p - i;
      const [a, b, c, d] = [x[i - 1], x[i], x[i + 1], x[i + 2] ?? x[i + 1]];
      out[k] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
    }
    const at = pos + n * rate;
    const keep = Math.max(0, Math.floor(at) - 1);
    hist = x.slice(keep);
    pos = at - keep;
    return out;
  };
}

/** the delivery's pace for a line, as the small lift this voice takes naturally */
export const hdRate = (planned: number) => Math.min(HD.rate[1], Math.max(HD.rate[0], 1 + (planned - HD.steadyRate) * HD.rateShare));

export type HdJob = { cancel(): void };
/**
 * Say one beat now. `onStart` as its first sound plays, `onEnd` when its last one has; `onFail`
 * instead when it never started (too slow, an error): the caller says it in the device's voice.
 */
export function hdSay(text: string, o: { booth: BoothId; seat: "pbp" | "colour"; rate: number; volume: number; onStart: () => void; onEnd: () => void; onFail: () => void }): HdJob {
  const engine = tts;
  const out = ac;
  const ctl = new AbortController();
  let over = false;
  let begun = false;
  let timer = 0;
  let endTimer = 0;
  let bus: GainNode | null = null;
  const sources = new Set<AudioBufferSourceNode>();
  const close = () => {
    over = true;
    window.clearTimeout(timer);
    window.clearTimeout(endTimer);
    ctl.abort();
  };
  const fail = (strike: boolean) => {
    if (over) return;
    close();
    if (strike && ++strikes >= HD.maxStrikes) giveUp("This device is too slow for it.");
    o.onFail();
  };
  const cancel = () => {
    if (over) return;
    close();
    if (!begun || !out || !bus) return;
    // a cut-off voice stops in a breath, not with a click
    const t = out.currentTime;
    bus.gain.setTargetAtTime(0, t, 0.012);
    sources.forEach((s) => s.stop(t + 0.06));
  };
  if (!engine || !out || out.state !== "running") {
    // (no strike: the page's sound is still locked, or the voice was just switched off)
    void out?.resume();
    timer = window.setTimeout(() => fail(false), 0);
    return { cancel };
  }
  timer = window.setTimeout(() => fail(true), HD.firstMs);
  const play = async () => {
    const at = resampler(hdRate(o.rate));
    /** when the next piece starts, and when the last sound so far ends (the audio clock, s) */
    let next = 0;
    let lastSound = 0;
    let broken = false;
    const head = lead;
    for await (const piece of engine.stream(text, { voice: seatOf(o.booth, o.seat), signal: ctl.signal })) {
      if (over) return;
      let from = 0;
      if (!begun) {
        while (from < piece.length && Math.abs(piece[from]) < HD.silence) from++;
        if (from === piece.length) continue;
        // a few samples before the first sound, so it isn't clipped
        from = Math.max(0, from - 96);
      }
      const pcm = at(from ? piece.subarray(from) : piece);
      if (!pcm.length) continue;
      const now = out.currentTime;
      if (!begun) {
        begun = true;
        window.clearTimeout(timer);
        bus = out.createGain();
        bus.gain.value = o.volume * HD.gain;
        bus.connect(out.destination);
        next = now + head / 1000;
        timer = window.setTimeout(o.onStart, head);
      } else if (next < now) {
        // the voice couldn't keep up: a hole in the line
        broken = true;
        next = now + head / 1000;
      }
      const buf = out.createBuffer(1, pcm.length, HD.sampleRate);
      buf.getChannelData(0).set(pcm);
      const src = out.createBufferSource();
      src.buffer = buf;
      src.connect(bus!);
      src.onended = () => sources.delete(src);
      sources.add(src);
      src.start(next);
      let z = pcm.length;
      while (z > 0 && Math.abs(pcm[z - 1]) < HD.silence) z--;
      if (z > 0) lastSound = next + z / HD.sampleRate;
      next += pcm.length / HD.sampleRate;
    }
    if (over) return;
    if (!begun) return fail(true);
    lead = broken ? Math.min(HD.leadMs[1], head * HD.leadUp) : Math.max(HD.leadMs[0], head * HD.leadDown);
    strikes = broken && head >= HD.leadMs[1] ? strikes + 1 : 0;
    endTimer = window.setTimeout(
      () => {
        if (over) return;
        close();
        if (strikes >= HD.maxStrikes) giveUp("This device is too slow for it.");
        o.onEnd();
      },
      Math.max(0, (lastSound - out.currentTime) * 1000 + 40),
    );
  };
  play().catch(() => {
    if (over) return;
    if (!begun) return fail(true);
    // it broke down mid-line: what was made still plays out, then the line is over
    close();
    giveUp("It stopped working.");
    o.onEnd();
  });
  return { cancel };
}
