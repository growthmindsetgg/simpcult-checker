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
 * - It is quiet when the arena sound is off (sound.ts's switch), when the viewer turns the voice
 *   off (remembered on this device), in a hidden tab, and whenever the ticker says the round isn't
 *   being watched live (a skip, a faster reduced-motion show, a jump in the clock).
 * - The recorded voice (v0.7, ui/clips.ts): when the booth's library is loaded and can say every
 *   line of a show (prepareShow), the whole show is said from the recordings (the same voices for
 *   everyone, on any device) through the same queue, cut-ins and room cues. Otherwise the whole
 *   show is said by the device's engine, as before: the two are never mixed within a show. A line
 *   that arrives mid-show (a boost) in a recorded show is said from its clips or not at all.
 */
import type { ArenaGameId } from "../config";
import type { Call } from "../commentary";
import { crowdCue, cutsIn, pickCrewVoices, planLine, tierFor, type BoothId, type CrewVoices, type LinePlan } from "./delivery";
import { boothCue, boothRelease, boothSting, isMuted, onMuteChange, setCommentator, voiceOut } from "./sound";
import { clipsFor, clipsReady, loadClips, onClipsChange, planClips, planMs, planShow, playClips, warmClips, type Seg } from "./clips";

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
function pickVoice() {
  const s = synth();
  if (!s) return;
  const all = s.getVoices();
  if (!all.length) return;
  voicesSeen = true;
  voices = pickCrewVoices(all);
  voiceListeners.forEach((f) => f());
}
const voiceListeners = new Set<() => void>();
const anyVoice = () => voices.race.pbp ?? voices.fightNight.pbp ?? voices.boxing.pbp;
/** the voice a line's seat says it in, and the pitch on top of its plan (the analyst falls back to the partner's voice) */
const voiceFor = (plan: LinePlan): { voice: SpeechSynthesisVoice | null; pitch: number } => {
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

/** an English voice is available (after the browser has listed its voices) and really speaks, or a recorded voice library has loaded */
export const hasVoice = () => (synth() !== null && anyVoice() !== null && !voiceDead) || clipsLoaded;
let clipsLoaded = false;
/** the voice a game's booth uses (any booth's when no game is given), for the ticker's tooltip */
export const voiceName = (booth?: BoothId) => (booth ? voices[booth].pbp : anyVoice())?.name ?? null;
/** a booth's two voices by name (the analyst's null when they share the partner's), for the ticker's tooltip */
export const crewVoiceNames = (booth: BoothId): { pbp: string | null; colour: string | null; shared: boolean } => {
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
  const off = onClipsChange(f);
  return () => {
    voiceListeners.delete(f);
    off();
  };
}

const hidden = () => typeof document !== "undefined" && document.hidden;

/** the device's engine would speak right now: supported, an English voice, switched on, sound on, tab visible */
const deviceCanSpeak = () => {
  init();
  return synth() !== null && anyVoice() !== null && !voiceDead && isVoiceOn() && !isMuted() && !hidden();
};
/** the recorded voice would play right now: this show is a recorded one, switched on, sound on (the context made), tab visible */
const clipsCanPlay = (game?: ArenaGameId) => !!showVoice?.clips && (!game || showVoice.game === game) && isVoiceOn() && !isMuted() && !hidden() && voiceOut() !== null;
/** a voice would speak right now (the recorded one in a recorded show, else the device's) */
export const canSpeak = () => clipsCanPlay() || deviceCanSpeak();

/* ── the recorded voice (ui/clips.ts) ──────────────────────────────────────────────────── */

/** the show being called: its calls, and their recorded plans when the whole show is said from clips (null: the device's engine) */
let showVoice: { game: ArenaGameId; calls: readonly Call[]; clips: Map<Call, Seg[]> | null } | null = null;
/** development only (?voice=clips): a show the library only partly covers is still said from clips, its missing lines skipped */
const forceClips = () => process.env.NODE_ENV !== "production" && typeof location !== "undefined" && new URLSearchParams(location.search).get("voice") === "clips";
const warming = new Set<string>();
const asked = new Set<ArenaGameId>();
/** start fetching a game's library and, once the sound is on, decoding its sprites (once; cheap to call every frame) */
export function warmVoice(game: ArenaGameId) {
  if (!asked.has(game)) {
    asked.add(game);
    void loadClips(game).then((lib) => {
      if (lib && !clipsLoaded) {
        clipsLoaded = true;
        voiceListeners.forEach((f) => f());
      }
    });
  }
  const lib = clipsFor(game);
  if (!lib || warming.has(lib.booth) || !isVoiceOn() || !voiceOut()) return;
  warming.add(lib.booth);
  void warmClips(game).then((ok) => {
    if (!ok) warming.delete(lib.booth);
  });
}
/**
 * A show is about to be called (a round's calls, or Chog's ring walks): it is said all from the
 * recordings when the library has loaded, covers every one of its lines and has their sprites
 * decoded; otherwise all by the device's engine. Call again whenever the calls are rebuilt.
 */
export function prepareShow(game: ArenaGameId, calls: readonly Call[]) {
  if (showVoice?.calls === calls) return;
  warmVoice(game);
  const lib = clipsFor(game);
  let clips: Map<Call, Seg[]> | null = null;
  if (lib) {
    const { plans, missing } = planShow(lib.manifest, calls);
    const whole = missing.length === 0 || forceClips();
    if (whole && clipsReady(game, plans.values())) clips = plans;
    else if (whole) void warmClips(game, plans.values());
    if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
      (window as unknown as { __simpClipShow?: unknown }).__simpClipShow = { game, calls: calls.length, covered: plans.size, missing: missing.slice(0, 10).map((c) => c.text), recorded: clips !== null };
    }
  }
  showVoice = { game, calls, clips };
}
/** the recorded plan for a call in a recorded show (a call from outside the show, a boost, planned now); null: none */
function clipPlanFor(call: Call, game: ArenaGameId): Seg[] | null {
  if (!showVoice?.clips || showVoice.game !== game) return null;
  const p = showVoice.clips.get(call);
  if (p) return p;
  const lib = clipsFor(game);
  const q = lib ? planClips(lib.manifest, call) : null;
  return q && clipsReady(game, [q]) ? q : null;
}

/**
 * Development only: who said each line in which voice (window.__simpVoiceLog, the last 40), so a
 * check in a browser can see the two seats get two voices without hearing them.
 */
function logVoice(line: Line, voice: SpeechSynthesisVoice, pitch: number) {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const w = window as unknown as { __simpVoiceLog?: unknown[] };
  const log = (w.__simpVoiceLog ??= []);
  log.push({ seat: line.plan.seat, speaker: line.call.speaker ?? null, energy: line.call.energy ?? null, voice: voice.name, pitch, text: line.call.text });
  if (log.length > 40) log.splice(0, log.length - 40);
}

function logClip(line: Line) {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const w = window as unknown as { __simpVoiceLog?: unknown[] };
  const log = (w.__simpVoiceLog ??= []);
  const voice = clipsFor(line.game)?.manifest.voices[line.plan.seat] ?? "recorded";
  log.push({ seat: line.plan.seat, speaker: line.call.speaker ?? null, energy: line.call.energy ?? null, voice: `clips:${voice}`, parts: line.segs?.length ?? 0, ms: line.plan.estMs, text: line.call.text });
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
  /** the recorded parts it's said in (a recorded show); absent: the device's engine says it */
  segs?: Seg[];
};
let speaking: Line | null = null;
let waiting: Line | null = null;
let gen = 0;
// the beat being said: held so it isn't garbage-collected mid-beat (Chrome then never fires its
// end event); a watchdog in case the engine never reports the end at all; the pre-beat or the
// pause between two beats
let utterance: SpeechSynthesisUtterance | null = null;
let watchdog = 0;
let pause = 0;
/** the line being said right now (null in its pre-beat, or when nothing is) */
export const sayingNow = (): string | null => (clipOn ? clipOn.call.text : utterance ? (speaking?.call.text ?? utterance.text) : null);
/** the recorded line sounding now, and how to stop it */
let clipOn: Line | null = null;
let clipStop: (() => void) | null = null;
function stopClip() {
  const s = clipStop;
  clipStop = null;
  clipOn = null;
  s?.();
}

function clearTimers() {
  if (typeof window === "undefined") return;
  window.clearTimeout(watchdog);
  window.clearTimeout(pause);
}

/** the line is over (ended, failed, or the watchdog gave up on it): say the waiting one, if still fresh */
function finished(my: number) {
  if (my !== gen) return;
  clearTimers();
  speaking = null;
  utterance = null;
  clipOn = null;
  clipStop = null;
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

/** a recorded line: the same queue, timing rules and room cues as a spoken one, its parts played back to back */
function startClips(line: Line) {
  const now = performance.now();
  if (now - line.due + line.plan.preBeatMs > MAX_LATE_MS) {
    if (speaking === line) speaking = null;
    const next = waiting;
    waiting = null;
    if (next && next !== line && canSpeak()) begin(next);
    return;
  }
  const my = ++gen;
  const plan = line.plan;
  const segs = line.segs!;
  speaking = line;
  line.t0 = now;
  utterance = null;
  clearTimers();
  stopClip();
  cueRoom(line, true);
  const go = () => {
    if (my !== gen) return;
    const stopIt = playClips(line.game, segs, {
      onStart: () => {
        if (my !== gen) return;
        clipOn = line;
        logClip(line);
        // the sting lands with the line's big beat: its last part when the line leads in to it, else as it starts
        const lead = plan.emphasis > 0 && segs.length > 1 ? planMs(segs.slice(0, -1)) : 0;
        if (lead > 0) pause = window.setTimeout(() => my === gen && cueSting(line), lead);
        else cueSting(line);
      },
      onEnd: () => finished(my),
    });
    if (!stopIt) {
      finished(my);
      return;
    }
    clipStop = stopIt;
  };
  watchdog = window.setTimeout(() => {
    if (my !== gen) return;
    stopClip();
    finished(my);
  }, plan.estMs + 1500);
  if (plan.preBeatMs > 0) pause = window.setTimeout(go, plan.preBeatMs);
  else go();
}

function start(line: Line) {
  if (line.segs) {
    startClips(line);
    return;
  }
  const s = synth();
  const { voice, pitch: seatPitch } = voiceFor(line.plan);
  const now = performance.now();
  // too late by now (its pre-beat included): drop it, and give the waiting one its turn
  if (!s || !voice || now - line.due + line.plan.preBeatMs > MAX_LATE_MS) {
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
  const beat = (i: number) => {
    if (my !== gen) return;
    const b = plan.beats[i];
    const last = i === plan.beats.length - 1;
    const u = new SpeechSynthesisUtterance(b.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = b.rate;
    u.pitch = Math.round(Math.min(2, Math.max(0, b.pitch * seatPitch)) * 1000) / 1000;
    u.volume = b.volume;
    if (i === 0) logVoice(line, voice, u.pitch);
    u.onstart = () => {
      if (my !== gen) return;
      if (!started) {
        started = true;
        heard(true);
      }
      if (i === plan.emphasis) cueSting(line);
    };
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
  if (plan.preBeatMs > 0) pause = window.setTimeout(() => beat(0), plan.preBeatMs);
  else beat(0);
}

/**
 * Start a line now. The engine's own `speaking` flag can stay stuck after a line that never
 * started (a hidden page, a dropped utterance): when nothing of ours is on, clear it first.
 * Chrome drops an utterance queued in the same tick as cancel(), hence the short delay.
 */
function begin(line: Line) {
  const s = synth();
  if (line.segs) {
    // a recorded line: whatever is on (a clip, or the engine) stops, and it starts straight away
    stopClip();
    if (s && (s.speaking || s.pending)) s.cancel();
    start(line);
    return;
  }
  stopClip();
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
 * The caller decides whether the round is live; this checks the device, the switches and the queue.
 */
export function say(call: Call, lateMs = 0, game: ArenaGameId = "molandak-race") {
  if (lateMs > MAX_LATE_MS) return;
  const recorded = !!showVoice?.clips && showVoice.game === game;
  const segs = recorded ? clipPlanFor(call, game) : null;
  if (recorded ? !segs || !clipsCanPlay(game) : !deviceCanSpeak()) {
    // a voice that's merely switched off, muted or hidden stays quiet; a line the recordings can't
    // say in a recorded show, or a device with no voice, keeps the room
    if (recorded ? !segs && isVoiceOn() : !(speechSupported() && hasVoice())) roomOnly(call, game);
    return;
  }
  const now = performance.now();
  const plan = planLine(game, call);
  const line: Line = { call, game, plan: segs ? { ...plan, estMs: plan.preBeatMs + planMs(segs) } : plan, due: now - Math.max(0, lateMs), t0: 0 };
  if (segs) line.segs = segs;
  // nothing of ours on air: straight on
  if (!speaking) {
    waiting = null;
    begin(line);
    return;
  }
  // a surge or a peak over a lesser line (or the result): cut in
  const remaining = speaking.t0 ? speaking.t0 + speaking.plan.estMs - now : Infinity;
  if (cutsIn({ priority: call.priority, intensity: line.plan.intensity }, { priority: speaking.call.priority, intensity: speaking.plan.intensity }, remaining)) {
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
  stopClip();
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
