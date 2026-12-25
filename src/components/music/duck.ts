/**
 * How the games ask the music to step back. A game calls one of these as it makes a sound of its
 * own; the player listens and turns house radio (or a visitor's own file) down for that long, then
 * lets it back up slowly. No audio code in here, so a game's sound file can import it for nothing.
 *
 * - `duck(seconds)`: a sound of known length (a win, a sting, a spoken line).
 * - `hold()`: a sound whose end isn't known yet (reels turning, a ball in flight). It returns the
 *   function that lets go; calling that twice is harmless. A hold ends by itself after `MAX_HOLD`,
 *   so a spin that never reports its end can't leave the music quiet for good.
 *
 * Spotify's and YouTube's own players can't be turned down from here: they keep their own volume.
 */

export const MAX_HOLD = 45;

type Hooks = { now: () => number; later: (f: () => void, ms: number) => unknown; drop: (id: unknown) => void };

/** made by a function so the tests can run one on a clock of their own */
export function createDuck({ now, later, drop }: Hooks) {
  let until = 0;
  const holds = new Set<symbol>();
  const subs = new Set<(down: boolean) => void>();
  let timer: unknown = null;
  let was = false;

  const down = () => holds.size > 0 || now() < until;
  const tell = () => {
    const d = down();
    if (d !== was) {
      was = d;
      subs.forEach((f) => f(d));
    }
    if (timer !== null) drop(timer);
    timer = null;
    // look again when the last known sound ends
    if (d && holds.size === 0) timer = later(tell, Math.max(10, until - now()));
  };

  return {
    /** the music steps back for this many seconds from now */
    duck(seconds: number) {
      if (!(seconds > 0)) return;
      until = Math.max(until, now() + Math.min(seconds, MAX_HOLD) * 1000);
      tell();
    },
    /** the music steps back until the returned function is called */
    hold(): () => void {
      const id = Symbol();
      holds.add(id);
      const end = later(release, MAX_HOLD * 1000);
      function release() {
        if (!holds.delete(id)) return;
        drop(end);
        tell();
      }
      tell();
      return release;
    },
    ducked: down,
    subscribe(f: (down: boolean) => void): () => void {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
}

const shared = createDuck({
  now: () => performance.now(),
  later: (f, ms) => setTimeout(f, ms),
  drop: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});

export const { duck, hold, ducked, subscribe: onDuck } = shared;
