/**
 * The win celebration the slot, roulette and 21 share: what counts as a big win, and one small store
 * that says "a win just showed, this big, at this moment".
 *
 * Two things read the store, each on its own: the fireworks over the game (BigWin.tsx) and the
 * croupier (casino/character/croupier/controller.ts), who claps for a big win and nods for a small
 * one. Her claps and their sounds come from the same list of contact times (CLAP_AT), on the same
 * clock (performance.now()), so the sound can't drift from her hands.
 *
 * A table calls `celebrate()` once the reels, the ball or the cards have shown the result, never
 * before. Nothing here waits for anything or changes a result.
 *
 * No three.js, no DOM and no React in this file: the tables' first paint, the lazy 3D stages and the
 * node tests all import it.
 */

/**
 * What counts as a BIG win. The one place to tune it. A win is big when either is true:
 *
 *  - it returned at least `multiple` times everything staked on the round, at any size, or
 *  - it returned at least `points` points AND the profit is at least `profit` times the stake.
 *
 * "Stake" is the whole round's: every chip on the felt, and in 21 the bet with its doubles and
 * splits. The profit test keeps even-money wins out: red at 2,000 pays 4,000 back almost every other
 * spin, and fireworks for that would soon mean nothing.
 *
 * `profit` is 1.5 because a blackjack pays 3 to 2, the most 21 can ever pay on a stake. Anything
 * higher and 21 could never have a big win. With these numbers: a natural blackjack on the 1,000
 * bet, a roulette dozen from 834 up, any straight-up number played alone, any slot line of 8x or more.
 */
export const BIG_WIN = {
  /** returned ÷ staked that is big at any size */
  multiple: 8,
  /** or this many points back … */
  points: 2_500,
  /** … with a profit of at least this many stakes */
  profit: 1.5,
} as const;

export type WinLevel = "big" | "small";

/** how to cheer for a round: a big win, a small one (any real profit), or not at all */
export function winLevel(stake: number, returned: number): WinLevel | null {
  if (!(stake > 0) || !(returned > stake)) return null; // getting back less than you staked isn't a win
  if (returned >= stake * BIG_WIN.multiple) return "big";
  if (returned >= BIG_WIN.points && returned - stake >= stake * BIG_WIN.profit) return "big";
  return "small";
}

export const isBigWin = (stake: number, returned: number) => winLevel(stake, returned) === "big";

// ── the store ───────────────────────────────────────────────────────────────

export type Cheer = {
  /** a new number for every celebration */
  id: number;
  level: WinLevel;
  /** performance.now() when the win showed */
  at: number;
  stake: number;
  returned: number;
};

let cheer: Cheer | null = null;
let ids = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

export const getCheer = () => cheer;
export function subscribeCheer(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

/** the result is on screen: cheer for it if it's a win. Returns how big it was. */
export function celebrate(stake: number, returned: number, now = performance.now()): WinLevel | null {
  const level = winLevel(stake, returned);
  if (!level) return null;
  cheer = { id: ++ids, level, at: now, stake, returned };
  emit();
  return level;
}

/** a new round started, or the table is gone: whatever is still going stops */
export function endCelebration() {
  if (!cheer) return;
  cheer = null;
  emit();
}

// ── the croupier's part ─────────────────────────────────────────────────────

/** ms after the win shows: her hands come up, clap `count` times, and go back to the table */
export const CLAP = { up: 430, first: 860, period: 268, count: 12, down: 480 } as const;

/**
 * When her palms meet (ms after the win shows). Nobody claps like a metronome: the beat wanders a
 * little and slows over the last few. Fixed offsets, so the picture and the sound share them.
 */
export const CLAP_AT: readonly number[] = (() => {
  const wander = [0, 7, -9, 11, -4, 9, -11, 4, 12, -6, 9, 0];
  const out: number[] = [];
  let t: number = CLAP.first;
  for (let i = 0; i < CLAP.count; i++) {
    out.push(Math.round(t + wander[i % wander.length]));
    t += CLAP.period * (i > CLAP.count - 5 ? 1.05 + 0.05 * (i - (CLAP.count - 5)) : 1);
  }
  return out;
})();
/** how hard each clap is (0..1): warms up, peaks, eases off */
export const clapForce = (i: number) => 0.62 + 0.38 * Math.sin((Math.PI * (i + 1.5)) / (CLAP.count + 1.5)) - (i % 2 ? 0.07 : 0);

const LAST_CLAP = CLAP_AT[CLAP_AT.length - 1];
/** the whole move, ms: after this she's back at work */
export const CLAP_END = LAST_CLAP + CLAP.down + 160;
/** a small win's nod, ms */
export const NOD = { from: 280, to: 1250 } as const;

export type CheerPose = {
  /** 0..1: how far her hands are in the clap (0 = the table's own choreography has them) */
  clap: number;
  /** palm to palm, 0 (touching) .. 1 (widest) */
  gap: number;
  /** 0..1: smiling at the player */
  face: number;
  /** a nod, radians added to the head's pitch */
  nod: number;
  /** a small bounce of the body, 0..1 */
  bounce: number;
};
export const makeCheerPose = (): CheerPose => ({ clap: 0, gap: 1, face: 0, nod: 0, bounce: 0 });

const smooth = (t: number) => {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return u * u * (3 - 2 * u);
};

/** her pose `since` ms after the win showed. Pure: no clock, no state. */
export function cheerPose(level: WinLevel | null, since: number, out: CheerPose): CheerPose {
  out.clap = 0;
  out.gap = 1;
  out.face = 0;
  out.nod = 0;
  out.bounce = 0;
  if (!level || since < 0) return out;

  if (level === "small") {
    if (since > 2600) return out;
    out.face = smooth((since - 150) / 300) * (1 - smooth((since - 1900) / 700));
    if (since > NOD.from && since < NOD.to) {
      // two dips, the second one smaller
      const u = (since - NOD.from) / (NOD.to - NOD.from);
      out.nod = 0.2 * Math.sin(Math.PI * 2 * u) ** 2 * (u < 0.5 ? 1 : 0.55);
    }
    return out;
  }

  if (since > CLAP_END + 900) return out;
  out.face = smooth((since - 200) / 350) * (1 - smooth((since - CLAP_END) / 800));
  out.clap = smooth((since - CLAP.up) / (CLAP.first - CLAP.up - 70)) * (1 - smooth((since - LAST_CLAP - 160) / CLAP.down));
  if (since < CLAP_AT[0]) {
    // the hands come up apart, then close on the first clap
    out.gap = 1 - smooth((since - (CLAP_AT[0] - 170)) / 170) ** 1.5;
    if (since >= CLAP_AT[0] - 1) out.gap = 0;
    return out;
  }
  let i = CLAP_AT.length - 1;
  while (i > 0 && CLAP_AT[i] > since) i--;
  if (i === CLAP_AT.length - 1) {
    // after the last clap the palms stay together a moment
    out.gap = 0.25 * smooth((since - LAST_CLAP - 120) / 400);
    return out;
  }
  const u = (since - CLAP_AT[i]) / (CLAP_AT[i + 1] - CLAP_AT[i]);
  // spring apart fast, hang, then swing shut: the palms are still speeding up as they meet
  out.gap = (0.55 + 0.45 * clapForce(i)) * Math.sin(Math.PI * Math.pow(u, 0.82));
  out.bounce = Math.sin(Math.PI * u);
  out.nod = 0.035 * Math.sin(Math.PI * u);
  return out;
}

/**
 * Is she on screen? Her controller stamps every frame it draws her (never with reduced motion, when
 * she stands still), so a page with no 3D table, a hidden stage or a stage scrolled away has no
 * clapping to hear.
 */
let seenAt = -Infinity;
export const croupierSeen = (now = performance.now()) => {
  seenAt = now;
};
export const croupierHere = (now = performance.now()) => now - seenAt < 400;
