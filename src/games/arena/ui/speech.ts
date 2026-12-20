"use client";

/**
 * The commentator's voice: the commentary lines (src/games/arena/commentary) read out by the
 * browser's own speech engine (`speechSynthesis`), so there are no audio files and no service to
 * call. Everything degrades silently: with no speech engine, or no English voice, the ticker still
 * shows the text and the PA keeps its usual sound.
 *
 * - The voice: the best English one the device offers. Natural or neural voices (Edge's "Online
 *   (Natural)", Chrome's "Google UK English Male", Apple's enhanced voices) beat the robotic
 *   defaults, British English is preferred, then American, then any English. Novelty voices are
 *   never picked.
 * - The queue holds one line. A line is said at most `MAX_LATE_MS` after its moment or not at all:
 *   a call about who leads is wrong two seconds later. A big moment (the line, a knockdown, the
 *   KO) cuts off whatever is being said; anything else waits for the current line to finish, and a
 *   newer waiting line replaces an older one.
 * - Energy by moment: the big calls are a touch faster and higher, the quiet ones level.
 * - It is quiet when the arena sound is off (sound.ts's switch), when the viewer turns the voice
 *   off (remembered on this device), in a hidden tab, and whenever the ticker says the round isn't
 *   being watched live (a skip, a faster reduced-motion show, a jump in the clock).
 */
import type { ArenaGameId } from "../config";
import type { Call } from "../commentary";
import { isMuted, onMuteChange, setCommentator } from "./sound";

const VOICE_KEY = "simp-arena-voice";
/** a line said later than this after its moment (ms) is dropped */
export const MAX_LATE_MS = 1500;
/** a waiting line this much more important cuts off the one being said */
const PREEMPT_BY = 2;

const synth = (): SpeechSynthesis | null =>
  typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null;

/** the device can speak at all */
export const speechSupported = () => synth() !== null;

/* ── the voice ─────────────────────────────────────────────────────────────────────────── */

// macOS novelty voices and the like: never a sports commentator
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|princess|grandma|grandpa|rocko|shelley|flo|eddy|reed|sandy/i;

function score(v: SpeechSynthesisVoice): number {
  const lang = v.lang.replace("_", "-").toLowerCase();
  if (!lang.startsWith("en")) return -1;
  let s = lang === "en-gb" ? 3 : lang === "en-us" ? 2 : 1;
  if (/natural|neural|online/i.test(v.name)) s += 4;
  if (/premium|enhanced/i.test(v.name)) s += 3;
  if (/google/i.test(v.name)) s += 2;
  if (NOVELTY.test(v.name)) s -= 10;
  return s;
}

let voice: SpeechSynthesisVoice | null = null;
let voicesSeen = false;
function pickVoice() {
  const s = synth();
  if (!s) return;
  const all = s.getVoices();
  if (!all.length) return;
  voicesSeen = true;
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = 0;
  for (const v of all) {
    const k = score(v) + (v.default ? 0.5 : 0);
    if (k > bestScore) {
      best = v;
      bestScore = k;
    }
  }
  voice = best;
  voiceListeners.forEach((f) => f());
}
const voiceListeners = new Set<() => void>();

/**
 * Some engines take every line and end it at once without saying a word (an embedded browser with
 * no audio, a broken voice). Two lines in a row ending within SILENT_MS without starting means
 * there is no voice here: the voice button hides, and the PA keeps its usual sound.
 */
const SILENT_MS = 150;
let silentStreak = 0;
let voiceDead = false;
function heard(spoke: boolean) {
  if (spoke) {
    silentStreak = 0;
    return;
  }
  if (++silentStreak >= 2 && !voiceDead) {
    voiceDead = true;
    voiceListeners.forEach((f) => f());
  }
}

/** an English voice is available (after the browser has listed its voices) and really speaks */
export const hasVoice = () => voice !== null && !voiceDead;
/** the chosen voice's name, for the ticker's tooltip */
export const voiceName = () => voice?.name ?? null;

let ready = false;
/** set up once: list the voices (they arrive late in Chrome), follow the sound switch, unlock on the first tap */
function init() {
  if (ready) return;
  const s = synth();
  if (!s) return;
  ready = true;
  pickVoice();
  s.addEventListener?.("voiceschanged", pickVoice);
  onMuteChange((m) => {
    if (m) stop();
  });
  // iOS Safari only speaks after a first utterance from a tap: a silent one on the first touch
  const prime = () => {
    window.removeEventListener("pointerdown", prime, true);
    window.removeEventListener("keydown", prime, true);
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      s.speak(u);
    } catch {}
    if (!voicesSeen) pickVoice();
  };
  window.addEventListener("pointerdown", prime, true);
  window.addEventListener("keydown", prime, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
}

/* ── the viewer's switch ───────────────────────────────────────────────────────────────── */

let voiceOn: boolean | null = null;
export function isVoiceOn(): boolean {
  if (voiceOn === null) {
    try {
      voiceOn = localStorage.getItem(VOICE_KEY) !== "0";
    } catch {
      voiceOn = true;
    }
  }
  return voiceOn;
}
export function setVoiceOn(on: boolean) {
  voiceOn = on;
  try {
    localStorage.setItem(VOICE_KEY, on ? "1" : "0");
  } catch {}
  if (!on) stop();
  voiceListeners.forEach((f) => f());
}
/** follow the voice switch and the voice list (for the ticker's button); returns the unsubscribe */
export function onVoiceChange(f: () => void): () => void {
  init();
  voiceListeners.add(f);
  return () => void voiceListeners.delete(f);
}

/** the voice would speak right now: supported, an English voice, switched on, sound on, tab visible */
export const canSpeak = () => {
  init();
  return synth() !== null && hasVoice() && isVoiceOn() && !isMuted() && !(typeof document !== "undefined" && document.hidden);
};

/* ── saying a line ─────────────────────────────────────────────────────────────────────── */

type Line = { call: Call; due: number };
let speaking: Line | null = null;
let waiting: Line | null = null;
let gen = 0;
// the utterance being said: held so it isn't garbage-collected mid-line (Chrome then never fires
// its end event), and a watchdog in case the engine never reports the end at all
let utterance: SpeechSynthesisUtterance | null = null;
let watchdog = 0;
/** the line being said right now, if any */
export const sayingNow = (): string | null => utterance?.text ?? null;

/** rate and pitch by moment: big calls a touch faster and higher */
function delivery(c: Call): { rate: number; pitch: number } {
  if (c.kind === "pick") return { rate: 1.02, pitch: 1 };
  if (c.priority >= 10) return { rate: 1.14, pitch: 1.1 };
  if (c.priority >= 8) return { rate: 1.1, pitch: 1.06 };
  if (c.priority >= 6) return { rate: 1.08, pitch: 1.04 };
  return { rate: 1.04, pitch: 1 };
}

/** the line is over (ended, failed, or the watchdog gave up on it): say the waiting one, if still fresh */
function finished(my: number) {
  if (my !== gen) return;
  window.clearTimeout(watchdog);
  speaking = null;
  utterance = null;
  const next = waiting;
  waiting = null;
  if (next && canSpeak()) begin(next);
}

function start(line: Line) {
  const s = synth();
  if (!s || !voice) return;
  // too late by now: drop it
  if (performance.now() - line.due > MAX_LATE_MS) return;
  const u = new SpeechSynthesisUtterance(line.call.text);
  u.voice = voice;
  u.lang = voice.lang;
  const d = delivery(line.call);
  u.rate = d.rate;
  u.pitch = d.pitch;
  u.volume = 1;
  const my = ++gen;
  const t0 = performance.now();
  let started = false;
  u.onstart = () => {
    started = true;
    heard(true);
  };
  // only a line nobody cut off counts towards "no voice here"
  u.onend = () => {
    if (my === gen && !started) heard(performance.now() - t0 >= SILENT_MS);
    finished(my);
  };
  u.onerror = (e) => {
    if (my === gen && !started && e.error !== "interrupted" && e.error !== "canceled") heard(false);
    finished(my);
  };
  speaking = line;
  utterance = u;
  window.clearTimeout(watchdog);
  watchdog = window.setTimeout(() => {
    if (my !== gen) return;
    synth()?.cancel();
    finished(my);
  }, (line.call.hold / d.rate) * 1.6 + 1200);
  // Chrome can sit paused after a while in the background
  if (s.paused) s.resume();
  s.speak(u);
}

/**
 * Start a line now. The engine's own `speaking` flag can stay stuck after a line that never
 * started (a hidden page, a dropped utterance): when nothing of ours is on, clear it first.
 * Chrome drops an utterance queued in the same tick as cancel(), hence the short delay.
 */
function begin(line: Line) {
  const s = synth();
  if (!s) return;
  if (!s.speaking && !s.pending) {
    start(line);
    return;
  }
  const my = ++gen;
  speaking = null;
  utterance = null;
  window.clearTimeout(watchdog);
  s.cancel();
  window.setTimeout(() => {
    if (my === gen && canSpeak()) start(line);
  }, 40);
}

/**
 * Say a commentary line now. `lateMs`: how long ago (real ms) its moment was. The caller decides
 * whether the round is live; this checks the device, the switches and the queue.
 */
export function say(call: Call, lateMs = 0) {
  if (!canSpeak() || lateMs > MAX_LATE_MS) return;
  const line: Line = { call, due: performance.now() - Math.max(0, lateMs) };
  // nothing of ours on air, or a big moment that cuts in
  if (!speaking || call.priority >= Math.min(10, speaking.call.priority + PREEMPT_BY)) {
    waiting = null;
    begin(line);
    return;
  }
  if (!waiting || call.priority >= waiting.call.priority || performance.now() - waiting.due > MAX_LATE_MS / 2) waiting = line;
}

/** stop talking: the show ended or was left, the game changed, the sound or the voice went off */
export function stop() {
  gen++;
  speaking = null;
  waiting = null;
  utterance = null;
  if (typeof window !== "undefined") window.clearTimeout(watchdog);
  const s = synth();
  if (s && (s.speaking || s.pending)) s.cancel();
}

/**
 * Tell the arena's sound which game has a live commentator (null: none), so its synthetic PA
 * voices stay out of the way (sound.ts's setCommentator).
 */
export function liveFor(game: ArenaGameId | null) {
  setCommentator(game);
}
