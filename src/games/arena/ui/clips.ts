"use client";

/**
 * The pre-recorded commentary voice (v0.7): the booth's lines said by recorded voices, so every
 * viewer on every device hears the same people (the owner's pick, 2026-12-21: Qwen3-TTS "Aiden" is
 * the play-by-play in every booth, with a second voice as the analyst). The device's own speech
 * engine (ui/speech.ts) stays as the fallback.
 *
 * The library, per booth, in public/voice/<booth>/ (made offline, see docs/v0.7/voice.md), listed
 * with its content hash in voiceLibrary.ts (a booth not listed is never fetched):
 *  - manifest.<hash>.json: which recorded parts make each template, per seat (pbp / colour), the clips
 *    for the values that go in its holes (names, shots, numbers in words…), and whole lines
 *    recorded as they are;
 *  - the sprites: MP3 files (every browser plays MP3, iOS included) the parts are cut from, as
 *    [sprite, start ms, length ms].
 *
 * A line (Call.line: the template it was dealt from and the facts that filled it) is said as its
 * template's parts with each hole's value spliced in, or as a whole recording when there is one.
 * planClips is pure (tested); the rest loads the library once per booth and plays a plan through
 * the arena's own audio context (sound.ts voiceOut: the sound switch, the master level).
 */
import type { ArenaGameId } from "../config";
import type { Call, Voice } from "../commentary";
import { fnv } from "../commentary/core";
import { voiceOut } from "./sound";
import { VOICE_LIBRARY } from "./voiceLibrary";

/** a recorded part: the sprite it's in (index into `sprites`), where it starts and how long it runs (ms) */
export type Seg = readonly [sprite: number, startMs: number, durMs: number];
/** a template's part: recorded words, or a hole its value goes in ({a} → { hole: "a" }) */
export type Part = Seg | { readonly hole: string };
/** where in the line a value is said: it opens the line, it's in the middle, it ends it */
export type Spot = "start" | "mid" | "end";

export type ClipManifest = {
  readonly version: 1;
  /** who says each seat (for the ticker's tooltip and the dev log) */
  readonly voices: Readonly<Partial<Record<Voice, string>>>;
  /** sprite files, relative to the manifest */
  readonly sprites: readonly string[];
  /** template id (tplId) → seat → its parts */
  readonly lines: Readonly<Record<string, Readonly<Partial<Record<Voice, { readonly parts: readonly Part[] }>>>>>;
  /** seat → hole → value (as filled, before any capital) → the value said at each spot */
  readonly values?: Readonly<Partial<Record<Voice, Readonly<Record<string, Readonly<Record<string, Readonly<Partial<Record<Spot, Seg>>>>>>>>>>;
  /** whole lines: `${tplId}|${seat}|${the line's text}` → its recording */
  readonly whole?: Readonly<Record<string, Seg>>;
};

/** the library each game's booth reads (Chog's ring walks are in the fight-night booth's library) */
export const CLIP_BOOTH: Readonly<Record<ArenaGameId, string | null>> = {
  "chog-fight": "fightNight",
  "moncock-fight": "boxing",
  "molandak-race": "race",
} as Record<ArenaGameId, string | null>;

/** a template's id in the library: FNV-1a (core.ts fnv) of its text exactly as written in the line file, 8 hex digits */
export const tplId = (tpl: string): string => fnv(tpl).toString(16).padStart(8, "0");

const isSeg = (p: Part): p is Seg => Array.isArray(p);
/** the spot of the hole at index `i` of `n` parts */
const spotOf = (i: number, n: number): Spot => (i === 0 ? "start" : i === n - 1 ? "end" : "mid");

/**
 * The recorded parts that say `call`, in order, or null when the library can't say exactly this
 * line (no template, no recording for its seat, or a value with no clip). A whole recording of the
 * line wins; otherwise its template's parts with each value at its spot (any other spot of the
 * same value will do when that one wasn't recorded).
 */
export function planClips(m: ClipManifest, call: Pick<Call, "text" | "voice" | "line">): Seg[] | null {
  if (!call.line) return null;
  const seat: Voice = call.voice ?? "pbp";
  const id = tplId(call.line.tpl);
  const whole = m.whole?.[`${id}|${seat}|${call.text}`];
  if (whole) return [whole];
  const parts = m.lines[id]?.[seat]?.parts;
  if (!parts?.length) return null;
  const out: Seg[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p: Part = parts[i];
    if (isSeg(p)) {
      out.push(p);
      continue;
    }
    const hole = p.hole;
    const value = call.line.vars[hole];
    if (value === undefined) return null;
    if (value === "") continue;
    const clips = m.values?.[seat]?.[hole]?.[value];
    const seg = clips?.[spotOf(i, parts.length)] ?? clips?.mid ?? clips?.end ?? clips?.start;
    if (!seg) return null;
    out.push(seg);
  }
  return out.length ? out : null;
}

/** how long a plan runs (ms), the crossfades between its parts taken off */
export const planMs = (segs: readonly Seg[]): number => Math.max(0, segs.reduce((t, s) => t + s[2], 0) - Math.max(0, segs.length - 1) * XFADE_MS);

/** the plans for a whole show, or the calls the library can't say (a show is said all in clips or not at all) */
export function planShow(m: ClipManifest, calls: readonly Call[]): { plans: Map<Call, Seg[]>; missing: Call[] } {
  const plans = new Map<Call, Seg[]>();
  const missing: Call[] = [];
  for (const c of calls) {
    const p = planClips(m, c);
    if (p) plans.set(c, p);
    else missing.push(c);
  }
  return { plans, missing };
}

/* ── loading ───────────────────────────────────────────────────────────────────────────── */

/** the library's address, by booth */
const base = (booth: string) => `/voice/${booth}/`;

type Lib = { booth: string; manifest: ClipManifest; buffers: (AudioBuffer | null)[]; loading: (Promise<AudioBuffer | null> | null)[] };
const libs = new Map<string, Promise<Lib | null>>();
const loaded = new Map<string, Lib>();
const listeners = new Set<() => void>();

/** called whenever a library (or one of its sprites) finishes loading; returns the unsubscribe */
export function onClipsChange(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** the device can play the recorded voice at all (Web Audio) */
export const clipsSupported = (): boolean =>
  typeof window !== "undefined" && typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) === "function";

/** fetch a game's library (its manifest; the sprites follow with warmClips). Null: none, or it failed */
export function loadClips(game: ArenaGameId): Promise<Lib | null> {
  const booth = CLIP_BOOTH[game];
  const hash = booth ? VOICE_LIBRARY[booth] : undefined;
  if (!booth || !hash || !clipsSupported() || process.env.NEXT_PUBLIC_VOICE_CLIPS === "0") return Promise.resolve(null);
  let p = libs.get(booth);
  if (!p) {
    p = fetch(`${base(booth)}manifest.${hash}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ClipManifest>) : null))
      .then((manifest) => {
        if (!manifest || manifest.version !== 1 || !manifest.sprites?.length) return null;
        const lib: Lib = { booth, manifest, buffers: manifest.sprites.map(() => null), loading: manifest.sprites.map(() => null) };
        loaded.set(booth, lib);
        listeners.forEach((f) => f());
        return lib;
      })
      .catch(() => null);
    libs.set(booth, p);
  }
  return p;
}

/** a game's library if it has loaded (no fetch) */
export const clipsFor = (game: ArenaGameId): Lib | null => {
  const booth = CLIP_BOOTH[game];
  return booth ? (loaded.get(booth) ?? null) : null;
};

/** decode one sprite (once) in the arena's audio context; null when it can't be */
function sprite(lib: Lib, i: number): Promise<AudioBuffer | null> {
  if (lib.buffers[i]) return Promise.resolve(lib.buffers[i]);
  const busy = lib.loading[i];
  if (busy) return busy;
  const out = voiceOut();
  if (!out) return Promise.resolve(null);
  const p = fetch(base(lib.booth) + lib.manifest.sprites[i])
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => (buf ? out.ac.decodeAudioData(buf) : null))
    .then((b) => {
      lib.buffers[i] = b;
      if (b) listeners.forEach((f) => f());
      return b;
    })
    .catch(() => null)
    .finally(() => {
      lib.loading[i] = null;
    });
  lib.loading[i] = p;
  return p;
}

/** start decoding every sprite a set of plans uses (or all of the library's); resolves when they're in */
export function warmClips(game: ArenaGameId, plans?: Iterable<readonly Seg[]>): Promise<boolean> {
  const lib = clipsFor(game);
  if (!lib) return Promise.resolve(false);
  const want = new Set<number>();
  if (plans) for (const p of plans) for (const s of p) want.add(s[0]);
  else lib.manifest.sprites.forEach((_, i) => want.add(i));
  return Promise.all([...want].map((i) => sprite(lib, i))).then((bs) => bs.every(Boolean));
}

/** every sprite the plans use is decoded and ready to play */
export function clipsReady(game: ArenaGameId, plans: Iterable<readonly Seg[]>): boolean {
  const lib = clipsFor(game);
  if (!lib) return false;
  for (const p of plans) for (const s of p) if (!lib.buffers[s[0]]) return false;
  return true;
}

/* ── playing ───────────────────────────────────────────────────────────────────────────── */

/** the overlap between two parts (ms): a short crossfade so a splice has no click and no gap */
export const XFADE_MS = 12;

/**
 * Play a plan now. Returns its stop, or null when it can't play (no sound, a sprite not decoded).
 * `onStart` as the first part sounds, `onEnd` once the last part has finished (not after a stop).
 */
export function playClips(game: ArenaGameId, segs: readonly Seg[], o: { volume?: number; onStart?: () => void; onEnd?: () => void } = {}): (() => void) | null {
  const lib = clipsFor(game);
  const out = voiceOut();
  if (!lib || !out || !segs.length) return null;
  if (segs.some((s) => !lib.buffers[s[0]])) return null;
  const ac = out.ac;
  const xf = XFADE_MS / 1000;
  const bus = ac.createGain();
  bus.gain.value = o.volume ?? 1;
  bus.connect(out.out);
  const t0 = ac.currentTime + 0.03;
  let t = t0;
  const sources: AudioBufferSourceNode[] = [];
  let stopped = false;
  segs.forEach((s, i) => {
    const buf = lib.buffers[s[0]]!;
    const off = s[1] / 1000;
    const dur = Math.max(0.01, Math.min(s[2] / 1000, buf.duration - off));
    const src = ac.createBufferSource();
    src.buffer = buf;
    const g = ac.createGain();
    // fade in and out at the joins only: the line's own start and end are as recorded
    const fadeIn = i > 0 ? xf : 0.002;
    const fadeOut = i < segs.length - 1 ? xf : 0.004;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + fadeIn);
    g.gain.setValueAtTime(1, t + Math.max(fadeIn, dur - fadeOut));
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(g).connect(bus);
    src.start(t, off, dur);
    sources.push(src);
    if (i === segs.length - 1) src.onended = () => {
      bus.disconnect();
      if (!stopped) o.onEnd?.();
    };
    t += dur - (i < segs.length - 1 ? xf : 0);
  });
  const startTimer = window.setTimeout(() => {
    if (!stopped) o.onStart?.();
  }, Math.max(0, (t0 - ac.currentTime) * 1000));
  return () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(startTimer);
    const now = ac.currentTime;
    // a quick fade rather than a click
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.03);
    for (const s of sources) {
      try {
        s.stop(now + 0.04);
      } catch {}
    }
    window.setTimeout(() => bus.disconnect(), 80);
  };
}
