/**
 * What the music player is doing, for the button, the panel and the dock. One source plays at a
 * time: house radio, a Spotify or YouTube player, or a file from the visitor's own device.
 *
 * It lives outside React so the music carries on while people move between pages. Nothing here makes
 * a sound before a tap: house radio picks up at the first tap of a visit, and only if it was on when
 * they left. The heavy parts (the composer, the band) load the first time they're needed.
 */
import { ducked, onDuck } from "./duck";
import type { Engine } from "./engine";
import type { Link } from "./links";
import { DEFAULTS, SAVE_KEY, cleanName, current, jump, makeQueue, parseSaved, step, type LastPick, type Queue, type Saved } from "./playlist";
import { SONG_IDS } from "./station";

/** the slot reads this to know another music is on (games/slot/ui/sound.ts) */
export const FLAG_KEY = "simp-music";

export type Source = "house" | "embed" | "file";
export type Player = {
  source: Source;
  /** "tuning" is the moment before a song's first bars are ready */
  status: "off" | "tuning" | "playing";
  track: string;
  volume: number;
  shuffle: boolean;
  /** the Spotify or YouTube player that's on screen */
  embed: { link: Link; name: string } | null;
  /** the local file that's loaded in this visit */
  file: string | null;
  last: LastPick | null;
  /** what went wrong, in words for the panel */
  trouble: string | null;
};

const START: Player = {
  source: "house",
  status: "off",
  track: SONG_IDS[0],
  volume: DEFAULTS.volume,
  shuffle: false,
  embed: null,
  file: null,
  last: null,
  trouble: null,
};

let state = START;
const subs = new Set<() => void>();
export const getPlayer = () => state;
export const getServerPlayer = () => START;
export const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const set = (p: Partial<Player>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // private window: it just won't be remembered
  }
};
const save = () => {
  const { volume, shuffle, track, source, last } = state;
  write(SAVE_KEY, JSON.stringify({ volume, shuffle, track, source, last } satisfies Saved));
};
const flag = (on: boolean) => write(FLAG_KEY, on ? "on" : "off");

let queue: Queue = makeQueue(SONG_IDS, false, null);
let ac: AudioContext | null = null;
let engine: Engine | null = null;
/** the visitor's file, decoded; kept while it may be wanted again in this visit */
let tape: AudioBuffer | null = null;
/** what is only paused, and so can go on from where it stopped */
let paused: "house" | "file" | null = null;
/** goes up with every new wish, so a slow load never answers an old one */
let wish = 0;
let reading = 0;

/** must run inside the tap itself: browsers only let sound start there */
function context(): AudioContext | null {
  if (!ac) {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    // music can afford a longer buffer than a game's clicks: fewer wake-ups on a phone
    ac = new Ctx({ latencyHint: "playback" });
    const c = ac;
    // tab hidden: stop the clock, so it neither plays to an empty room nor drains a phone
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void c.suspend().catch(() => {});
      else if (state.status !== "off" && state.source !== "embed") void c.resume().catch(() => {});
    });
  }
  if (ac.state !== "running") void ac.resume().catch(() => {});
  return ac;
}

/** the engine, loaded once; ask for it early (the panel opening) and the first song starts sooner */
export const warmUp = () => import("./engine");

async function band(c: AudioContext): Promise<Engine> {
  const { createEngine } = await warmUp();
  if (!engine) {
    const e = (engine = createEngine(c));
    e.ducked(ducked());
    onDuck((d) => e.ducked(d));
  }
  return engine;
}

const NO_SOUND = "This browser can't play house radio. The Spotify and YouTube players still work.";

/** play house radio, or the loaded file; call it from a tap */
async function start(source: "house" | "file") {
  const c = context();
  if (!c) return set({ trouble: NO_SOUND, status: "off" });
  const mine = ++wish;
  const again = paused === source;
  paused = null;
  set({ source, status: again ? "playing" : "tuning", embed: null, trouble: null });
  flag(true);
  save();
  try {
    const e = await band(c);
    if (mine !== wish) return;
    e.volume(state.volume);
    if (again) e.resume();
    else if (source === "file" && tape) {
      e.file(tape);
      set({ status: "playing" });
    } else tuneIn(e);
  } catch {
    if (mine !== wish) return;
    flag(false);
    set({ status: "off", trouble: "House radio didn't load. Check your connection and try again." });
  }
}

function tuneIn(e: Engine) {
  e.song(
    current(queue),
    () => {
      queue = step(queue, 1, state.shuffle);
      return current(queue);
    },
    (id) => {
      set({ track: id, status: state.status === "tuning" ? "playing" : state.status });
      save();
    },
  );
}

/** another house song: from a tap */
function change(q: Queue) {
  queue = q;
  paused = null;
  set({ track: current(q) });
  void start("house");
}
/** the panel's song is what counts: the queue may already be one ahead, for the join */
const here = () => jump(queue, state.track);

export const player = {
  /** play or pause house radio or the file. A Spotify or YouTube player has its own controls */
  toggle() {
    if (state.status !== "off") return player.pause();
    void start(state.source === "file" && tape ? "file" : "house");
  },
  pause() {
    wish++;
    flag(false);
    if (state.source === "embed") return player.closeEmbed();
    // a song that never got as far as sounding has nowhere to go on from
    paused = state.status === "playing" ? state.source : null;
    if (paused) engine?.pause();
    else engine?.stop();
    set({ status: "off" });
  },
  next: () => change(step(here(), 1, state.shuffle)),
  prev: () => change(step(here(), -1, state.shuffle)),
  pick: (id: string) => change(jump(queue, id)),
  shuffle(on: boolean) {
    queue = makeQueue(SONG_IDS, on, state.track);
    set({ shuffle: on });
    save();
  },
  volume(v: number) {
    set({ volume: Math.min(1, Math.max(0, v)) });
    if (state.status !== "off") engine?.volume(state.volume);
    save();
  },
  /** put a Spotify or YouTube player on screen; our own music stops for it. `own` remembers it as the visitor's song */
  embed(link: Link, name: string, own = false) {
    wish++;
    paused = null;
    tape = null;
    engine?.stop();
    const clean = cleanName(name);
    set({ source: "embed", status: "playing", embed: { link, name: clean }, file: null, trouble: null, ...(own && { last: { kind: "link" as const, link, name: clean } }) });
    flag(true);
    save();
  },
  /** taking the player off the page is what stops it: it is never left running out of sight */
  closeEmbed() {
    flag(false);
    set({ embed: null, source: "house", status: "off" });
    save();
  },
  /** walking into a game: Spotify's terms keep its player out of one, so say why it went quiet */
  enterGame() {
    player.closeEmbed();
    set({ trouble: "Spotify and YouTube keep their players out of games, so yours was closed. House radio and your own files play here." });
  },
  /** a file from the visitor's device: read here, played here, sent nowhere */
  async file(f: File): Promise<void> {
    if (!context()) return set({ trouble: NO_SOUND });
    const before = wish;
    const mine = ++reading;
    set({ trouble: null });
    const { readTape } = await import("./tape");
    const got = await readTape(f);
    // they've picked something else meanwhile
    if (mine !== reading || before !== wish) return;
    if ("trouble" in got) return set({ trouble: got.trouble });
    tape = got.tape;
    paused = null;
    set({ file: got.name, last: { kind: "file", name: got.name } });
    await start("file");
  },
  /** the file that's already loaded, again */
  replay: () => void (tape && start("file")),
};

let woke = false;
/** once, when the button first mounts: what was remembered, and house radio at the first tap if it was on */
export function wakeUp() {
  if (woke) return;
  woke = true;
  const s = parseSaved(read(SAVE_KEY));
  queue = makeQueue(SONG_IDS, s.shuffle, s.track);
  set({ volume: s.volume, shuffle: s.shuffle, track: current(queue), last: s.last });
  if (read(FLAG_KEY) !== "on") return;
  // a Spotify, YouTube or file song needs a tap of its own; until then the slot may play its own music
  if (s.source !== "house") return flag(false);
  const go = (e: Event) => {
    window.removeEventListener("pointerup", go, true);
    window.removeEventListener("keydown", go, true);
    // a tap on the player itself is their own choice, and so is anything already on
    if (state.status !== "off" || (e.target instanceof Element && e.target.closest("[data-simp-player]"))) return;
    void start("house");
  };
  window.addEventListener("pointerup", go, true);
  window.addEventListener("keydown", go, true);
}
