/**
 * The player's sound: house radio's sections laid end to end, or one local file going round.
 *
 *   sections or file → deck (fades a song in and out) → duck (a game is talking) → volume → out
 *
 * It is loaded only when someone wants music (store.ts imports it), and it never makes its own
 * AudioContext: that has to happen inside the visitor's tap, before any waiting, or Safari stays mute.
 */
import { renderSection } from "./render";
import { sectionCount, sectionSeconds, songById } from "./score";

/** times round a song before the next one comes on */
const ROUNDS = 2;
/** how quiet the music gets behind a game's own sounds */
const DUCKED = 0.32;
/** a piece is booked at least this far ahead (seconds), so its start is exact */
const SOON = 0.08;

type Place = { id: string; section: number; round: number };
type Deck = { gain: GainNode; live: Set<AudioBufferSourceNode> };

export type Engine = {
  /** start a song from the top; `next` names the one after it when it has gone round */
  song(id: string, next: () => string, started: (id: string) => void): void;
  /** one decoded file, round and round */
  file(b: AudioBuffer): void;
  pause(): void;
  resume(): void;
  /** let go of everything (another player has the floor) */
  stop(): void;
  volume(v: number): void;
  ducked(d: boolean): void;
};

/** the slider as the ear hears it: half way sounds like half */
export const loud = (v: number) => Math.min(1, Math.max(0, v)) ** 1.6;

export function createEngine(ac: AudioContext): Engine {
  const vol = ac.createGain();
  const duck = ac.createGain();
  vol.gain.value = 0;
  duck.connect(vol).connect(ac.destination);

  let deck: Deck | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let resting: ReturnType<typeof setTimeout> | null = null;
  /** goes up whenever what's playing is thrown away: late renders look at it and bow out */
  let run = 0;
  /** this song's sections, kept so its second round costs nothing */
  let kept = new Map<string, AudioBuffer>();

  const ease = (p: AudioParam, to: number, tau: number) => {
    const t = ac.currentTime;
    p.cancelScheduledValues(t);
    p.setTargetAtTime(to, t, tau);
  };

  const newDeck = (rise: number): Deck => {
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0, ac.currentTime);
    gain.gain.linearRampToValueAtTime(1, ac.currentTime + rise);
    gain.connect(duck);
    return { gain, live: new Set() };
  };
  /** the old song leaves by fading, not by being cut */
  const clear = (fade = 0.12) => {
    run++;
    if (timer) clearInterval(timer);
    timer = null;
    const d = deck;
    deck = null;
    if (!d) return;
    ease(d.gain.gain, 0, fade);
    const end = ac.currentTime + fade * 6;
    d.live.forEach((s) => s.stop(end));
    setTimeout(() => d.gain.disconnect(), fade * 6000 + 200);
  };
  const lay = (d: Deck, b: AudioBuffer, at: number, loop = false) => {
    const src = ac.createBufferSource();
    src.buffer = b;
    src.loop = loop;
    src.connect(d.gain);
    src.onended = () => {
      d.live.delete(src);
      src.disconnect();
    };
    d.live.add(src);
    src.start(at);
  };

  const wake = () => {
    if (resting) clearTimeout(resting);
    resting = null;
    if (ac.state !== "running") void ac.resume().catch(() => {});
  };
  /** stop the clock once the fade is over: a song goes on from where it was, and a phone rests */
  const doze = (ms: number) => {
    if (resting) clearTimeout(resting);
    resting = setTimeout(() => void ac.suspend().catch(() => {}), ms);
  };

  return {
    song(id, next, started) {
      clear();
      kept = new Map([...kept].filter(([key]) => key.startsWith(`${id}:`)));
      wake();
      const mine = run;
      const d = newDeck(0.05);
      deck = d;
      /** the piece to book next, and when it's due (0: as soon as it's ready) */
      let place: Place = { id, section: 0, round: 0 };
      let due = 0;
      let busy = false;
      /** songs booked but not heard yet, to tell the panel when one really begins */
      const coming: { id: string; at: number }[] = [];

      const book = async () => {
        busy = true;
        const { id: song, section, round } = place;
        const s = songById(song);
        const key = `${song}:${section}`;
        try {
          const b = kept.get(key) ?? (await renderSection(s, section, () => run !== mine));
          if (!b || run !== mine) return;
          kept.set(key, b);
          // a slow phone may finish late: carry on from now, a short breath instead of a skipped bar
          const at = Math.max(due, ac.currentTime + SOON);
          lay(d, b, at);
          if (section === 0 && round === 0) coming.push({ id: song, at });
          due = at + sectionSeconds(s);
          if (section + 1 < sectionCount(s)) place = { id: song, section: section + 1, round };
          else if (round + 1 < ROUNDS) place = { id: song, section: 0, round: round + 1 };
          else place = { id: next(), section: 0, round: 0 };
        } catch {
          // out of memory, or a browser that gave up on the render: the next tick tries again
        } finally {
          busy = false;
        }
      };
      const tick = () => {
        if (run !== mine) return;
        const now = ac.currentTime;
        while (coming.length && coming[0].at <= now) {
          const on = coming.shift()!.id;
          // the last song's pieces can go; what is booked keeps its own hold on its sound
          for (const key of [...kept.keys()]) if (!key.startsWith(`${on}:`)) kept.delete(key);
          started(on);
        }
        // one piece ahead: the next is made while this one plays
        if (!busy && ac.state === "running" && due - now < 9) void book();
      };
      void book();
      timer = setInterval(tick, 120);
    },
    file(b) {
      clear();
      kept.clear();
      wake();
      deck = newDeck(0.3);
      lay(deck, b, ac.currentTime + SOON, true);
    },
    pause() {
      ease(vol.gain, 0, 0.04);
      doze(220);
    },
    resume: wake,
    stop() {
      clear(0.06);
      kept.clear();
      doze(600);
    },
    volume: (v) => ease(vol.gain, loud(v), 0.05),
    ducked: (d) => ease(duck.gain, d ? DUCKED : 1, d ? 0.07 : 0.4),
  };
}
