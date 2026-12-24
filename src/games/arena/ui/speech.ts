"use client";

/**
 * The commentator's voice: the commentary lines (src/games/arena/commentary) read out by the
 * browser's own speech engine (`speechSynthesis`), so there are no audio files and no service to
 * call. HOW each line is said comes from the booth's tone map (ui/delivery.ts): which voice, the
 * pace, pitch and loudness for the line's intensity, the beats it's said in, the pauses, the
 * cut-ins, and the room under it (sound.ts's boothCue and boothSting). Everything degrades
 * silently: with no speech engine, or no English voice, the ticker still shows the text, the room
 * still reacts under the big lines, and the PA keeps its usual sound.
 *
 * - The voices: each booth (the race caller, the fight-night announcer, the boxing booth) has two
 *   people, the play-by-play and the analyst (v0.6), and each gets the best English voice of their
 *   gender the device offers, the analyst a different one from the partner's where there's a good one
 *   (delivery.ts's pickCrewVoices); with one usable voice the analyst shares it at a pitch offset.
 *   A call's `voice` says who says it (none: the play-by-play). Novelty voices are never picked.
 * - The queue holds one line. A line is said at most `MAX_LATE_MS` after its moment or not at all:
 *   a call about who leads is wrong two seconds later. A surge or a peak can cut off what is being
 *   said (delivery.ts's cutsIn); steady lines never cut in. A line that waits is replaced by a
 *   newer, at least as important one.
 * - A surge or a peak is said in beats (one utterance each: "And here comes…" then "Comet!", the
 *   second faster, higher and louder), a peak after a held breath. One generation counter per line
 *   guards every beat, pause and watchdog, so a cut-off line never says another word.
 * - What the engine is given is delivery.ts's `forSpeech` (numbers and noises as words, no symbols;
 *   the ticker keeps the written line) in `voicingFor`'s voicing: inside the range where that class
 *   of voice still sounds natural, and never twice the same. The time each voice takes to start is
 *   measured as the show goes (`latencyOf`: network voices need about 0.4 s), so a held breath or a
 *   pause between beats isn't added on top of it.
 * - A device with only robotic voices is given fewer, shorter lines (delivery.ts's `plainSpoken`).
 * - The HD voice (ui/voice, hidden for now) can take the last step instead: each beat is made on this
 *   device by a small neural voice. A beat it can't start in time is said by the device's own voice.
 * - It is quiet when the arena sound is off (sound.ts's switch), when the viewer turns the voice
 *   off (remembered on this device), in a hidden tab, and whenever the ticker says the round isn't
 *   being watched live (a skip, a faster reduced-motion show, a jump in the clock).
 */
import type { ArenaGameId } from "../config";
import type { Call } from "../commentary";
import { DELIVERY, boothFor, crowdCue, cutsIn, forSpeech, pickCrewVoices, plainSpoken, planLine, tierFor, voiceClass, voicingFor, type BoothId, type CrewVoices, type LinePlan } from "./delivery";
import { boothCue, boothRelease, boothSting, isMuted, onMuteChange, setCommentator } from "./sound";
import { hdName, hdOn, hdSay, onHdChange, type HdJob } from "./voice/hd";

const VOICE_KEY = "simp-arena-voice";
/** a line said later than this after its moment (ms) is dropped */
export const MAX_LATE_MS = 1500;

const synth = (): SpeechSynthesis | null =>
  typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null;

/** the device can speak at all */
export const speechSupported = () => synth() !== null;

/* ── the voices ────────────────────────────────────────────────────────────────────────── */

type Seats = CrewVoices<SpeechSynthesisVoice>;
const NO_VOICE: Seats = { pbp: null, colour: null, colourPitch: 1 };
let voices: Record<BoothId, Seats> = { race: NO_VOICE, fightNight: NO_VOICE, boxing: NO_VOICE };
let voicesSeen = false;
let voicesListed = 0;
function pickVoice() {
  const s = synth();
  if (!s) return;
  const all = s.getVoices();
  if (!all.length) return;
  voicesSeen = true;
  voicesListed = all.length;
  voices = pickCrewVoices(all);
  voiceListeners.forEach((f) => f());
}
/**
 * The list arrives late, and in parts: Edge and Chrome start at none, list the local voices, then
 * the network ones (the good ones) a moment later, usually with a `voiceschanged` for each part.
 * Some browsers miss the event, so the list is looked at again a few times too, and picked from
 * again whenever it has grown or shrunk.
 */
const LOOK_AGAIN_MS = [250, 1000, 2500, 6000, 15000];
function lookAgain() {
  const n = synth()?.getVoices().length ?? 0;
  if (n && n !== voicesListed) pickVoice();
}

/** how long each voice takes from speak() to its first sound (ms), as heard so far (a running average) */
const latency = new Map<string, number>();
const latencyOf = (name: string | null | undefined) => (name ? latency.get(name) : undefined) ?? DELIVERY.utteranceGapMs;
function heardStart(name: string, ms: number) {
  if (!(ms >= 0 && ms < 2000)) return;
  const was = latency.get(name);
  latency.set(name, was === undefined ? ms : was + 0.3 * (ms - was));
}
const voiceListeners = new Set<() => void>();
const anyVoice = () => voices.race.pbp ?? voices.fightNight.pbp ?? voices.boxing.pbp;
/** the voice a line's seat says it in, and the pitch on top of its plan (the analyst falls back to the partner's voice) */
const voiceFor = (plan: Pick<LinePlan, "booth" | "seat">): { voice: SpeechSynthesisVoice | null; pitch: number } => {
  const v = voices[plan.booth];
  // the analyst has a voice whenever the play-by-play has one (pickCrewVoices): theirs, or the partner's at a pitch offset
  if (plan.seat === "colour" && v.colour) return { voice: v.colour, pitch: v.colourPitch };
  return { voice: v.pbp, pitch: 1 };
};

/**
 * Some engines take every line and end it at once without saying a word (an embedded browser with
 * no audio, a broken voice). Two lines in a row ending within SILENT_MS without starting means
 * there is no voice here: the voice button hides, and the PA keeps its usual sound. Counted per
 * line, never per beat.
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
export const hasVoice = () => hdOn() || (anyVoice() !== null && !voiceDead);
/** the voice a game's booth uses (any booth's when no game is given), for the ticker's tooltip */
export const voiceName = (booth?: BoothId) => (booth ? voices[booth].pbp : anyVoice())?.name ?? null;
/** a booth's two voices by name (the analyst's null when they share the partner's), for the ticker's tooltip */
export const crewVoiceNames = (booth: BoothId): { pbp: string | null; colour: string | null; shared: boolean } => {
  if (hdOn()) return { pbp: hdName(booth, "pbp"), colour: hdName(booth, "colour"), shared: false };
  const v = voices[booth];
  return { pbp: v.pbp?.name ?? null, colour: v.colour?.name ?? null, shared: v.colour !== null && v.colour === v.pbp };
};

let ready = false;
/** set up once: list the voices (they arrive late in Chrome), follow the sound switch, unlock on the first tap */
function init() {
  if (ready) return;
  const s = synth();
  if (!s) return;
  ready = true;
  pickVoice();
  s.addEventListener?.("voiceschanged", pickVoice);
  for (const ms of LOOK_AGAIN_MS) window.setTimeout(lookAgain, ms);
  onMuteChange((m) => {
    if (m) stop();
  });
  onHdChange(() => voiceListeners.forEach((f) => f()));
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

const hidden = () => typeof document !== "undefined" && document.hidden;

/** the voice would speak right now: supported, an English voice, switched on, sound on, tab visible */
export const canSpeak = () => {
  init();
  return synth() !== null && hasVoice() && isVoiceOn() && !isMuted() && !hidden();
};

/**
 * Development only: who said each line in which voice (window.__simpVoiceLog, the last 40), so a
 * check in a browser can see the two seats get two voices without hearing them.
 */
function logVoice(line: Line, voice: string, pitch: number) {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const w = window as unknown as { __simpVoiceLog?: unknown[] };
  const log = (w.__simpVoiceLog ??= []);
  log.push({ seat: line.plan.seat, speaker: line.call.speaker ?? null, energy: line.call.energy ?? null, voice, pitch, text: line.call.text });
  if (log.length > 40) log.splice(0, log.length - 40);
}

/* ── saying a line ─────────────────────────────────────────────────────────────────────── */

type Line = {
  call: Call;
  game: ArenaGameId;
  plan: LinePlan;
  /** performance.now() of its moment */
  due: number;
  /** performance.now() it went on air (its pre-beat included); 0 until then */
  t0: number;
};
/** a line said in beats leaves this much of the silence after it alone (ms) */
const ROOM_BREATH_MS = 350;
/** performance.now() the last line ended */
let quietSince = -Infinity;
let speaking: Line | null = null;
let waiting: Line | null = null;
let gen = 0;
// the beat being said: held so it isn't garbage-collected mid-beat (Chrome then never fires its
// end event); a watchdog in case the engine never reports the end at all; the pre-beat or the
// pause between two beats
let utterance: SpeechSynthesisUtterance | null = null;
let watchdog = 0;
let pause = 0;
/** the beat the HD voice is saying, when it's the one speaking */
let hdJob: HdJob | null = null;
/** the line being said right now (null in its pre-beat, or when nothing is) */
export const sayingNow = (): string | null => (utterance || hdJob ? (speaking?.call.text ?? utterance?.text ?? null) : null);

/** nothing of the line on air may go on: its timers, and its beat if the HD voice has it */
function clearTimers() {
  hdJob?.cancel();
  hdJob = null;
  if (typeof window === "undefined") return;
  window.clearTimeout(watchdog);
  window.clearTimeout(pause);
}

/** the line is over (ended, failed, or the watchdog gave up on it): say the waiting one, if still fresh */
function finished(my: number) {
  if (my !== gen) return;
  clearTimers();
  quietSince = performance.now();
  speaking = null;
  utterance = null;
  const next = waiting;
  waiting = null;
  if (next && canSpeak()) begin(next);
}

/** the room under the line as it goes on air: the crowd ducks, lifts or roars, a whoosh, the riser into a peak */
function cueRoom(line: Line, voice: boolean) {
  try {
    boothCue(crowdCue(line.game, line.plan.intensity, { voice, lineMs: line.plan.estMs }));
  } catch {}
}
/** the sting as the line's big beat lands (peaks) */
function cueSting(line: Line) {
  const k = tierFor(line.game, line.plan.intensity).sting;
  if (!k) return;
  try {
    boothSting(k);
  } catch {}
}

function start(line: Line) {
  const s = synth();
  const { voice, pitch: seatPitch } = voiceFor(line.plan);
  const now = performance.now();
  // too late by now (its pre-beat included): drop it, and give the waiting one its turn
  if (!s || !(voice || hdOn()) || now - line.due + line.plan.preBeatMs > MAX_LATE_MS) {
    if (speaking === line) speaking = null;
    const next = waiting;
    waiting = null;
    if (next && next !== line && canSpeak()) begin(next);
    return;
  }
  const my = ++gen;
  const plan = line.plan;
  speaking = line;
  line.t0 = now;
  utterance = null;
  clearTimers();
  cueRoom(line, true);
  let started = false;
  let t1 = 0;
  const hd = hdName(plan.booth, plan.seat);
  /** a beat's first sound */
  const begun = (i: number, name: string, asked: number) => {
    heardStart(name, performance.now() - asked);
    if (my !== gen) return;
    if (!started) {
      started = true;
      heard(true);
    }
    if (i === plan.emphasis) cueSting(line);
  };
  const beat = (i: number) => {
    if (my !== gen) return;
    if (hdOn()) hdBeat(i);
    else deviceBeat(i);
  };
  const hdBeat = (i: number) => {
    const b = plan.beats[i];
    const v = voicingFor(b, "natural");
    if (i === 0) logVoice(line, hd, 1);
    const asked = performance.now();
    if (i === 0) t1 = asked;
    hdJob = hdSay(forSpeech(b.text), {
      booth: plan.booth,
      seat: plan.seat,
      rate: v.rate,
      volume: v.volume,
      onStart: () => begun(i, hd, asked),
      onEnd: () => {
        if (my !== gen) return;
        hdJob = null;
        if (i === plan.beats.length - 1) finished(my);
        else pause = window.setTimeout(() => beat(i + 1), plan.gapMs);
      },
      // not in time, or not at all: the device's own voice says it
      onFail: () => {
        if (my !== gen) return;
        hdJob = null;
        deviceBeat(i);
      },
    });
  };
  const deviceBeat = (i: number) => {
    if (!voice) return finished(my);
    const b = plan.beats[i];
    const last = i === plan.beats.length - 1;
    const v = voicingFor(b, voiceClass(voice.name), seatPitch);
    const u = new SpeechSynthesisUtterance(forSpeech(b.text));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = v.rate;
    u.pitch = v.pitch;
    u.volume = v.volume;
    if (i === 0) logVoice(line, voice.name, u.pitch);
    const asked = performance.now();
    u.onstart = () => begun(i, voice.name, asked);
    u.onend = () => {
      if (my !== gen) return;
      if (!last) {
        pause = window.setTimeout(() => beat(i + 1), plan.gapMs);
        return;
      }
      // only a whole line that nobody cut off counts towards "no voice here"
      if (!started) heard(performance.now() - t1 - plan.gapMs * (plan.beats.length - 1) >= SILENT_MS);
      finished(my);
    };
    u.onerror = (e) => {
      if (my !== gen) return;
      if (!started && e.error !== "interrupted" && e.error !== "canceled") heard(false);
      finished(my);
    };
    utterance = u;
    if (i === 0) t1 = performance.now();
    // Chrome can sit paused after a while in the background
    if (s.paused) s.resume();
    s.speak(u);
  };
  watchdog = window.setTimeout(() => {
    if (my !== gen) return;
    // the line stalled: clear the engine, and give the waiting line its turn after the same short
    // delay begin() uses (Chrome drops an utterance queued in the same tick as cancel()). The
    // waiting line holds the air meanwhile, so a lesser one can't jump in.
    const after = ++gen;
    clearTimers();
    utterance = null;
    const next = waiting;
    waiting = null;
    speaking = next;
    if (next) next.t0 = performance.now() + 40;
    synth()?.cancel();
    if (next)
      window.setTimeout(() => {
        if (after !== gen) return;
        if (canSpeak()) start(next);
        else if (speaking === next) speaking = null;
      }, 40);
  }, plan.estMs * 1.6 + 1200);
  // the held breath before a peak: a voice that takes its time to start has already taken it
  const breath = Math.max(0, Math.min(plan.preBeatMs, plan.preBeatMs + DELIVERY.utteranceGapMs - latencyOf(hdOn() ? hd : voice?.name)));
  if (breath > 0) pause = window.setTimeout(() => beat(0), breath);
  else beat(0);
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
  // the line holds the air while the engine clears, so a lesser one can't jump in meanwhile
  speaking = line;
  line.t0 = performance.now() + 40;
  utterance = null;
  clearTimers();
  s.cancel();
  window.setTimeout(() => {
    if (my === gen && canSpeak()) start(line);
  }, 40);
}

/**
 * The room's reaction to a line nobody can say (no speech engine here, or no English voice that
 * speaks): the crowd still lifts under the big lines and the peaks still get their sting. Not when
 * the viewer switched the voice off, the sound is off or the tab is hidden.
 */
function roomOnly(call: Call, game: ArenaGameId) {
  if (hidden() || isMuted() || !isVoiceOn()) return;
  const line: Line = { call, game, plan: planLine(game, call), due: performance.now(), t0: performance.now() };
  cueRoom(line, false);
  cueSting(line);
}

/**
 * Say a commentary line now, in `game`'s booth. `lateMs`: how long ago (real ms) its moment was.
 * `roomMs`: how long until the next line's moment, so a big call can be said in beats when there's
 * silence for them. The caller decides whether the round is live; this checks the device, the
 * switches and the queue.
 */
export function say(written: Call, lateMs = 0, game: ArenaGameId = "molandak-race", roomMs = 0) {
  if (lateMs > MAX_LATE_MS) return;
  if (!canSpeak()) {
    // a voice that's merely switched off, muted or hidden stays quiet; a device with no voice keeps the room
    if (!(speechSupported() && hasVoice())) roomOnly(written, game);
    return;
  }
  const now = performance.now();
  const booth = boothFor(game).id;
  const seat = written.voice === "colour" ? "colour" : "pbp";
  const { voice } = voiceFor({ booth, seat });
  // only robotic voices here: the calls that matter, short (the ticker shows them all, whole)
  const call = voice && !hdOn() && voiceClass(voice.name) === "robotic" ? plainSpoken(written, speaking ? 0 : now - quietSince) : written;
  if (!call) return;
  const plan = planLine(game, { ...call, hold: Math.max(call.hold, roomMs - ROOM_BREATH_MS) }, latencyOf(hdOn() ? hdName(booth, seat) : voice?.name));
  const line: Line = { call, game, plan, due: now - Math.max(0, lateMs), t0: 0 };
  // nothing of ours on air: straight on
  if (!speaking) {
    waiting = null;
    begin(line);
    return;
  }
  // a surge or a peak over a lesser line (or the result): cut in
  const remaining = speaking.t0 ? speaking.t0 + speaking.plan.estMs - now : Infinity;
  if (cutsIn({ priority: call.priority, intensity: line.plan.intensity }, { priority: speaking.call.priority, intensity: speaking.plan.intensity, pool: speaking.call.pool }, remaining)) {
    waiting = null;
    begin(line);
    return;
  }
  if (!waiting || call.priority >= waiting.call.priority || now - waiting.due > MAX_LATE_MS / 2) waiting = line;
}

/** stop talking: the show ended or was left, the game changed, the sound or the voice went off */
export function stop() {
  gen++;
  speaking = null;
  waiting = null;
  utterance = null;
  clearTimers();
  // a duck or a swell under a line that's no longer said lets go
  try {
    boothRelease();
  } catch {}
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
