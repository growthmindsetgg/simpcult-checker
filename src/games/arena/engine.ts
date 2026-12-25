/**
 * Arena engine: commitment → lineup and odds, hash bytes → winner, winner → what a pick pays,
 * and the show script (blows or race splits) the scene plays back.
 *
 * Pure and isomorphic (no server-only, no node:crypto, no `@/` imports): the play route, the
 * browser verifier and the RTP sim run this exact code. (The one clock read: a payout asked for
 * without the round's time is priced by the rule in force now; see winOf.)
 */
import { ARENA_GAMES, CHOG_V3, CHOG_V6, CHOG_V7, DERBY_V4, DERBY_V4_ROSTER, DERBY_V5, EXACT_PAYOUT_AT, FIGHT_RESTS, FORM_SPREAD, MIN_MULTIPLIER, TARGET_RTP, specialtyOf, type ArenaGameId, type ChogSpecialty, type ChogStyleV6, type Contestant, type RunStyle } from "./config";

export type Entrant = {
  id: string;
  name: string;
  colors: Contestant["colors"];
  owner?: string;
  /** integer weight: wins with probability weight / total */
  weight: number;
  /** what a 1-point pick on it returns on a win (stake included); 2 decimals, so a whole number of hundredths */
  multiplier: number;
  /** Derby v4: its condition this round (× its rating; 0.65–1.35) and its running style */
  form?: number;
  style?: RunStyle;
};

export type Lineup = { game: ArenaGameId; entrants: Entrant[]; total: number };

const hexBytes = (hex: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i + 2 <= hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
};

/** a small deterministic stream of bytes (xorshift32 seeded from 4 bytes) for picks that need no secrecy */
function stream(seed: number) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

/** the multiplier for weight w of total D (2 decimals, floored, never below MIN_MULTIPLIER) */
export function multiplierFor(weight: number, total: number): number {
  const m = Math.floor(((TARGET_RTP * total) / weight) * 100 + 1e-9) / 100;
  return Math.max(MIN_MULTIPLIER, m);
}

/**
 * The round's lineup, a public function of the seed commitment (sha256 of the server seed).
 * Shown before you bet; the commitment can't change after it's shown, so neither can the odds.
 * The server can't steer a result through the lineup either: every pick returns ≤ TARGET_RTP.
 */
export function lineupFor(game: ArenaGameId, commitHash: string, roster: readonly Contestant[] = ARENA_GAMES[game].roster): Lineup {
  const cfg = ARENA_GAMES[game];
  const b = hexBytes(commitHash.toLowerCase());
  const next = stream(((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0);
  // pick `field` distinct contestants (partial Fisher–Yates on a copy)
  const pool = [...roster];
  const field = Math.min(cfg.field, pool.length);
  for (let i = 0; i < field; i++) {
    const j = i + (next() % (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, field);
  // form: ±FORM_SPREAD around the rating, in 1/1000 steps
  const weights = picked.map((c) => {
    const form = 1 - FORM_SPREAD + ((next() % 1001) / 1000) * 2 * FORM_SPREAD;
    return Math.max(1, Math.round(c.rating * form * 10));
  });
  // nobody is more than a 9-in-10 favourite, so the MIN_MULTIPLIER floor never lifts a pick's return above TARGET_RTP
  for (let i = 0; i < weights.length; i++) {
    const others = weights.reduce((a, w, k) => (k === i ? a : a + w), 0);
    weights[i] = Math.min(weights[i], others * 9);
  }
  const total = weights.reduce((a, w) => a + w, 0);
  return {
    game,
    total,
    entrants: picked.map((c, i) => ({
      id: c.id,
      name: c.name,
      colors: c.colors,
      ...(c.owner ? { owner: c.owner } : {}),
      weight: weights[i],
      multiplier: multiplierFor(weights[i], total),
    })),
  };
}

/**
 * A v4 Derby lineup (live Derby rounds from LIVE.derbyV4.at), a public function of the commitment:
 *  - the field is 2–10 runners (DERBY_V4.fieldOdds) drawn from DERBY_V4_ROSTER; live Derby rounds
 *    from LIVE.derbyField5.at pass DERBY_FIELD5's odds and floor instead, for 5–10 runners. Earlier
 *    rounds call it with the defaults, so they derive exactly what they did;
 *  - each runner's power is rating × condition (condition 0.65–1.35 this round, shown in the form
 *    guide); chances are proportional to power^k, one k per race, chosen so the strongest runner's
 *    chance lands on a target drawn in DERBY_V4.fav (40–60%; a match race 52–62%). Class tells: a
 *    small edge in power is a bigger edge in chance, and the favourite wins about 2–3 races in 5.
 *    k never exceeds DERBY_V4.kMax (60): it goes past 12 in about one lineup in five, and sits on
 *    the cap in about one in forty, when the top two are so nearly level that even k = 60 can't
 *    lift the favourite to its target (it then gets what k = 60 gives, below the target);
 *  - nobody is a hopeless shot: everyone else's weight is floored at DERBY_V4.minChance / target
 *    of the favourite's, which is a 1.5% chance (a price of about ×64) when the favourite sits on
 *    its target. When the cap leaves the favourite short of its target, the same relative floor
 *    comes to less: in about 1.8% of lineups the longest shot's chance is below 1.5%, down to
 *    about 0.65% (a price of up to about ×150);
 *  - odds are exact as always: every pick returns ≤ TARGET_RTP (multiplierFor).
 */
export function lineupForDerbyV4(commitHash: string, fieldOdds: Readonly<Record<number, number>> = DERBY_V4.fieldOdds, minField = 2): Lineup {
  const b = hexBytes(commitHash.toLowerCase());
  const next = stream(((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0);
  const u = () => next() / 4294967296;
  // the field size
  let roll = next() % 100;
  let n = 6;
  for (const [k, w] of Object.entries(fieldOdds)) {
    if (roll < w) {
      n = Number(k);
      break;
    }
    roll -= w;
  }
  const pool = [...DERBY_V4_ROSTER];
  n = Math.max(minField, Math.min(n, DERBY_V4.maxField, pool.length));
  for (let i = 0; i < n; i++) {
    const j = i + (next() % (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, n);
  const form = picked.map(() => Math.round((1 - FORM_SPREAD + ((next() % 1001) / 1000) * 2 * FORM_SPREAD) * 1000) / 1000);
  const power = picked.map((c, i) => c.rating * form[i]);
  let fav = 0;
  for (let i = 1; i < n; i++) if (power[i] > power[fav]) fav = i;
  const [lo, hi] = n === 2 ? DERBY_V4.favMatch : DERBY_V4.fav;
  const target = lo + u() * (hi - lo);
  // relative powers (≤ 1), so power^k never overflows; everyone else is floored at a share of the
  // favourite's weight that comes to DERBY_V4.minChance once the favourite sits on its target, so
  // no runner is a hopeless 1,000-to-1 shot (the longest price is about ×64; when k hits K_MAX
  // with the favourite still short of its target the floor comes to less, down to about 0.65%)
  const rel = power.map((p) => p / power[fav]);
  const floor = DERBY_V4.minChance / target;
  const relAt = (k: number) => rel.map((x, i) => (i === fav ? 1 : Math.max(x ** k, floor)));
  const shareAt = (k: number) => 1 / relAt(k).reduce((a, x) => a + x, 0);
  const K_MAX: number = DERBY_V4.kMax;
  let k = K_MAX;
  if (shareAt(K_MAX) > target) {
    let a = 0;
    let z = K_MAX;
    for (let it = 0; it < 60; it++) {
      const m = (a + z) / 2;
      if (shareAt(m) < target) a = m;
      else z = m;
    }
    k = (a + z) / 2;
  }
  const raw = relAt(k);
  const sum = raw.reduce((a, x) => a + x, 0);
  const weights = raw.map((x) => Math.max(1, Math.round((x / sum) * DERBY_V4.total)));
  const total = weights.reduce((a, w) => a + w, 0);
  return {
    game: "molandak-race",
    total,
    entrants: picked.map((c, i) => ({
      id: c.id,
      name: c.name,
      colors: c.colors,
      weight: weights[i],
      multiplier: multiplierFor(weights[i], total),
      form: form[i],
      style: c.style ?? "stalker",
    })),
  };
}

/** largest multiple of `total` that fits in 2^32: values at or above it are rejected */
export const limitFor = (total: number) => Math.floor(2 ** 32 / total) * total;

/**
 * The winning entrant's INDEX from one 32-byte digest: the first big-endian uint32 below
 * limitFor(total), mod total, falls in an entrant's weight band (cumulative, in lineup order).
 * Null when all eight are rejected: the caller hashes the next round (see fair.ts).
 */
export function winnerFromDigest(bytes: Uint8Array, lineup: Lineup): number | null {
  const limit = limitFor(lineup.total);
  for (let i = 0; i + 4 <= bytes.length; i += 4) {
    const x = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3];
    if (x < limit) {
      let r = x % lineup.total;
      for (let k = 0; k < lineup.entrants.length; k++) {
        if (r < lineup.entrants[k].weight) return k;
        r -= lineup.entrants[k].weight;
      }
    }
  }
  return null;
}

export type Settlement = { winner: number; pick: number; stake: number; multiplier: number; win: number };

/**
 * What a winning stake returns (stake included): floor(stake × multiplier). `at` is when the round
 * was decided (a live round: its lockAt; a solo round: when it was played); omitted, the rule in
 * force now. From config.EXACT_PAYOUT_AT it is exact integer maths (the multiplier in hundredths:
 * 100 × 1.15 pays 115); a round decided before then keeps the float expression it was paid with
 * (Math.floor(stake * multiplier), which came out 1 short on ~1.8% of pairs), so a past result
 * re-verifies against what it paid.
 */
export function winOf(stake: number, multiplier: number, at: number = Date.now()): number {
  if (at < EXACT_PAYOUT_AT) return Math.floor(stake * multiplier);
  // a multiplier is 2 decimals (multiplierFor): a whole number of hundredths, read without float drift
  const n = stake * Math.round(multiplier * 100);
  return (n - (n % 100)) / 100;
}

/**
 * What several stakes on one contestant return if it wins: each stake is floored on its own (as
 * settlement pays them), so two stakes of 250 at ×2.41 pay 602 + 602 = 1204, not
 * floor(500 × 2.41) = 1205 (up to one point less per extra stake). Use this for any "a win
 * pays …" figure. `at` as in winOf.
 */
export function payoutFor(stakes: readonly number[], multiplier: number, at?: number): number {
  let sum = 0;
  for (const s of stakes) sum += winOf(s, multiplier, at);
  return sum;
}

/** what a pick pays against the winner; `at`: when the round was decided (see winOf) */
export function settle(lineup: Lineup, pick: number, stake: number, winner: number, at?: number): Settlement {
  if (!Number.isInteger(pick) || pick < 0 || pick >= lineup.entrants.length) throw new Error(`bad pick ${pick}`);
  if (!Number.isInteger(winner) || winner < 0 || winner >= lineup.entrants.length) throw new Error(`bad winner ${winner}`);
  const multiplier = lineup.entrants[pick].multiplier;
  const win = pick === winner ? winOf(stake, multiplier, at) : 0;
  return { winner, pick, stake, multiplier, win };
}

/* ── the show: derived from the revealed seed, so it can be replayed and checked ─────────── */

/**
 * The show generator's version. Version 1 (rounds settled before 2026-12-17) was one short burst
 * of blows or an 8-split dash; version 2 is three 30-second rounds or a three-lap race. A stored
 * script keeps its own shape: `scriptFor(..., version)` re-derives either from the same seed, and
 * the client plays both (ui/timeline.ts upgrades a v1 fight). Version 3 changes races only (the
 * winner no longer always comes from behind: see raceScriptV3); a v3 fight is the v2 fight. Who
 * wins never depends on this.
 */
export const SCRIPT_VERSION = 3;

/** the fight format (v2): three rounds, each at least `roundMs` of action, decided by a KO in the last */
export const FIGHT_FORMAT = { rounds: 3, roundMs: 30_000 } as const;
/** the race format (v2): laps, and timed splits per lap (each split is an equal slice of distance) */
export const RACE_FORMAT = { laps: 3, splitsPerLap: 8 } as const;

export type BlowKind = "jab" | "hook" | "kick" | "slam";
/** a landed blow in the v1 shape (also sent with v2 fights, for tabs still running the v1 show) */
export type Blow = { by: number; power: number; kind: BlowKind };
/** a v1 fight: one 700 ms exchange per landed blow */
export type FightScriptV1 = { kind: "fight"; v?: undefined; blows: Blow[]; hp: [number, number] };

export type StrikeOutcome = "hit" | "block" | "dodge" | "miss";
/**
 * One beat of a v2 fight. `at` is ms from the start of its round, `d` its length; beats tile the
 * round exactly. A strike connects (or is blocked, slipped, whiffed) `HIT_AT` of the way through.
 *  - strike: `by` throws `kind`; `dmg` HP comes off the other fighter on a hit; `combo` numbers
 *    the punches of a flurry (0, 1, 2…); `down`: a knockdown (a `down` beat follows); `ko`: the end
 *  - clinch: `by` ties the other up; circle: footwork and feints; taunt: `by` showboats
 *  - down: `by` is on the canvas while the ref counts to `count`, and beats it
 */
export type FightEvent =
  | { k: "strike"; at: number; d: number; by: number; kind: BlowKind; out: StrikeOutcome; dmg: number; combo?: number; down?: true; ko?: true }
  | { k: "clinch"; at: number; d: number; by: number }
  | { k: "circle"; at: number; d: number }
  | { k: "taunt"; at: number; d: number; by: number }
  | { k: "down"; at: number; d: number; by: number; count: number };
export type FightRound = { ms: number; events: FightEvent[] };
/** the shape of the fight, for commentary: who has the upper hand when */
export type FightStory = "domination" | "comeback" | "seesaw" | "slugfest";
export type FightScript = {
  kind: "fight";
  /** 10: the same fight with the longer rests (config.FIGHT_RESTS) */
  v: 2 | 10;
  story: FightStory;
  rounds: FightRound[];
  /** v10: the corner rests (ms) after rounds 1 and 2; v2's are all FIGHT.breakMs (ui/timeline.ts) */
  breaks?: number[];
  /** HP at the end (the loser's is 0) */
  hp: [number, number];
  /** the landed blows in the v1 shape: only for clients that predate v2 */
  blows: Blow[];
};
/**
 * A race: finishing order (winner first) and, per lane, the cumulative times (in units of the
 * show's run length) at which it covers each equal slice of the distance. v2: 3 laps × 8 splits.
 */
/** how a v3 race is run (see raceScriptV3) */
export type RaceShape = "wire" | "stalk" | "closer" | "duel";
export type RaceScript = {
  kind: "race";
  /** 8 is Derby v5's race (5–7 are Chog's fights) */
  v?: 2 | 3 | 4 | 8;
  laps?: number;
  shape?: RaceShape;
  /** v4 on: decided by a nose or a short head */
  photo?: boolean;
  order: number[];
  splits: number[][];
};
/* ── Chog Fight v3 (script version 5, live Chog rounds from LIVE.chogV3.at): the shared format ──
 * Read by the generator (fightScriptV3), the show clock (ui/timeline.ts), the commentary, the
 * sound and the 3D Chog scene. Moncock keeps the v2 fight (FightScript) unchanged.
 *
 * A v3 fight can end three ways (who wins never changes: winnerFor decides it, the script only
 * dramatises it, from its own HMAC message):
 *  - "ko":       a strike with `ko` (or a flying move with `ko`) ends it, in any round
 *  - "pin":      a takedown/slam leaves the other on the canvas and a `pin` beat reaches the 3-count
 *  - "decision": all three rounds go the distance; three judges score them (10-9 a round, 10-8 for
 *                a round with a knockdown); the winner takes at least two cards; then the hand raise
 * Between rounds the corner rest is `breaks[r]` ms (5,000–8,000, drawn per break).
 *
 * Timing inside the beats (shared by the generator, ui/timeline.ts and the scenes):
 *  - strike / flying: contact HIT_AT (0.45) through the beat
 *  - takedown: the mat (or the sprawl, when stuffed) SLAM_AT (0.55) through the beat
 *  - ground: its damage counts GROUND_AT (0.5) through the beat; `n` punches spread over it
 *  - pin: the cover at the start, the referee's hand down at PIN_COUNT.firstMs + k × stepMs
 *    (k = 0, 1, 2); a kick-out PIN_COUNT.kickMs after the last slap; the beat runs holdMs past its
 *    last moment (pinBeatMs). The count of 3 is the end of the fight (its round ends with the beat)
 * Which fighter is down: a landed takedown or a landed flying move (not a knockdown) leaves the
 * other on the canvas to the end of its beat; a `ground` or `pin` beat that follows keeps them
 * there; the next standing beat (a short `circle` after every wrestling chain) is them back up.
 * `end.round` is 1-based (1–3) and always equals `rounds.length` for a KO or a pin.
 */
export type FightEndV3 =
  | { how: "ko"; round: number }
  | { how: "pin"; round: number }
  /**
   * cards: each judge's totals [fighter 0, fighter 1], e.g. [[29, 28], [28, 29], [30, 27]] (a split
   * decision), in the order they are read: the deciding card is always last. `split`: one judge
   * scored it the other way (one close round seen for the loser)
   */
  | { how: "decision"; cards: [number, number][]; split?: true };
/** a wrestling-style takedown or throw: `out` "stuffed" = defended (no damage, `by` ends up off balance) */
export type TakedownKind = "double-leg" | "suplex" | "slam" | "clothesline" | "spear";
/** a move off the ropes */
export type FlyingKind = "elbow" | "crossbody" | "knee";
export type FightEventV3 =
  | FightEvent
  /** `by` takes the other down; on "hit" the other is on the canvas until the beat ends (a `ground` or `pin` may follow) */
  | { k: "takedown"; at: number; d: number; by: number; kind: TakedownKind; out: "hit" | "stuffed"; dmg: number }
  /** ground-and-pound: `by` strikes the downed other (follows a landed takedown); `n` punches (2–4) */
  | { k: "ground"; at: number; d: number; by: number; dmg: number; n?: number }
  /** `by` covers the downed other; the ref counts to `count` (1 or 2 = a kick-out, 3 = the pin, the end) */
  | { k: "pin"; at: number; d: number; by: number; count: 1 | 2 | 3 }
  /** `by` climbs the ropes and dives: contact HIT_AT through the beat, like a strike; `ko` ends it */
  | { k: "flying"; at: number; d: number; by: number; kind: FlyingKind; out: StrikeOutcome; dmg: number; down?: true; ko?: true; /** v6: climbed the corner and leapt from the top rope (never set before v6) */ top?: true };
export type FightRoundV3 = { ms: number; events: FightEventV3[] };
/**
 * A Chog Fight v3 script: v 5 (fightScriptV3) or, from LIVE.chogV6.at, v 6 (fightScriptV6: the
 * same format, the fighters' specialties shaping the moves and the ending, top-rope flying moves
 * with `top`) or, from LIVE.chogV7.at, v 7 (fightScriptV7: v6 with judges who score on their own).
 * Everything that plays a v5 script plays them all (ui/timeline.ts: plan.v3 for all three, plan.v6
 * from v6 on).
 */
export type FightScriptV3 = {
  kind: "fight";
  /** 9: v7's fight with the longer rests (config.FIGHT_RESTS) */
  v: 5 | 6 | 7 | 9;
  /** from v6: each fighter's specialty (lineup order; config.CHOG_SPECIALTY by its id) */
  spec?: [ChogSpecialty, ChogSpecialty];
  story: FightStory;
  /** 1–3 rounds: a fight stopped early has fewer */
  rounds: FightRoundV3[];
  /** corner rests (ms) between rounds: breaks[r] follows round r; length rounds.length − 1 */
  breaks: number[];
  end: FightEndV3;
  /** HP at the end (the loser's is 0 after a KO; a pin or decision may leave both standing) */
  hp: [number, number];
  /** the landed blows in the v1 shape (old clients) */
  blows: Blow[];
};

export type Script = FightScript | FightScriptV3 | RaceScript;
/** what a stored round may hold: a current script or a v1 fight */
export type AnyScript = Script | FightScriptV1;
/** any fight the show clock plays directly (a v1 fight is upgraded to v2 first: ui/timeline.ts fightOf) */
export type AnyFight = FightScript | FightScriptV3;

/** a strike connects this far through its beat (the scenes' contact frame) */
export const HIT_AT = 0.45;
/** v3: a takedown or throw meets the mat (or is sprawled on, when stuffed) this far through its beat */
export const SLAM_AT = 0.55;
/** v3: ground-and-pound's damage counts this far through its beat */
export const GROUND_AT = 0.5;
/**
 * v3: the referee's count over a pin (ms into the pin beat): the hand comes down at firstMs, then
 * every stepMs; a kick-out comes kickMs after the last slap it reached; the beat runs holdMs past
 * its last moment (the kick-out, or the third slap)
 */
export const PIN_COUNT = { firstMs: 650, stepMs: 650, kickMs: 380, holdMs: 520 } as const;
/** a pin beat's length for a count of `count` */
export const pinBeatMs = (count: 1 | 2 | 3): number => PIN_COUNT.firstMs + (count - 1) * PIN_COUNT.stepMs + (count < 3 ? PIN_COUNT.kickMs : 0) + PIN_COUNT.holdMs;
/** ms into a pin beat of its decisive moment: the kick-out (count 1–2) or the third slap */
export const pinMomentMs = (count: 1 | 2 | 3): number => PIN_COUNT.firstMs + (count - 1) * PIN_COUNT.stepMs + (count < 3 ? PIN_COUNT.kickMs : 0);

const KINDS: BlowKind[] = ["jab", "hook", "kick", "slam"];

type Rand = { u: () => number; int: (lo: number, hi: number) => number; pick: <T>(a: readonly T[]) => T; chance: (p: number) => boolean };
function rand(bytes: Uint8Array): Rand {
  // two words of the digest, so neighbouring seeds don't share a stream
  const w = (i: number) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  const next = stream((w(0) ^ Math.imul(w(4) || 1, 0x9e3779b1)) >>> 0);
  const u = () => next() / 4294967296;
  return {
    u,
    int: (lo, hi) => lo + Math.floor(u() * (hi - lo + 1)),
    pick: (a) => a[Math.floor(u() * a.length)],
    chance: (p) => u() < p,
  };
}

/* ── fights (v2) ──────────────────────────────────────────────────────────────────────────── */

/** a beat's length (ms) by what's thrown; a flurry's follow-ups come faster */
const STRIKE_MS: Record<BlowKind, number> = { jab: 640, hook: 800, kick: 880, slam: 1060 };
const COMBO_MS: Record<BlowKind, number> = { jab: 440, hook: 560, kick: 640, slam: 780 };
/** nominal damage of a landed blow (scaled to the round's plan) */
const NOMINAL: Record<BlowKind, [number, number]> = { jab: [4, 6], hook: [7, 10], kick: [8, 11], slam: [11, 15] };

/**
 * HP each fighter holds at the end of rounds 1 and 2 (w: the winner, l: the loser), the winner's
 * HP at the KO, and the knockdowns ([round index, who]) the story calls for.
 */
const STORIES: Record<FightStory, { w: [number, number]; l: [number, number]; wEnd: number; downs: [number, "w" | "l"][][] }> = {
  // the winner controls it from the bell, drops the loser in round 2, finishes in 3
  domination: { w: [90, 76], l: [72, 46], wEnd: 56, downs: [[[1, "l"]], [[1, "l"], [2, "l"]]] },
  // the loser starts hot and drops the winner in round 1; the winner climbs off the canvas and takes over
  comeback: { w: [62, 46], l: [90, 70], wEnd: 22, downs: [[[0, "w"]], [[0, "w"], [2, "l"]]] },
  // even, then swinging, then the winner pulls away
  seesaw: { w: [80, 58], l: [82, 52], wEnd: 34, downs: [[[1, "l"]], [[0, "w"], [1, "l"]]] },
  // both swing for the fences: one knockdown each, a war, a KO
  slugfest: { w: [70, 42], l: [68, 40], wEnd: 16, downs: [[[1, "w"], [2, "l"]], [[0, "l"], [1, "w"]]] },
};
const STORY_KEYS = Object.keys(STORIES) as FightStory[];
/** who presses in each round (-1: the loser has the edge, +1: the winner), shapes the beat order */
const PRESSURE: Record<FightStory, [number, number, number]> = {
  domination: [0.3, 0.4, 0.5],
  comeback: [-0.45, 0.1, 0.55],
  seesaw: [0, -0.25, 0.45],
  slugfest: [0.05, -0.1, 0.4],
};

type Unit = { key: number; beats: FightEvent[] };
const strike = (by: number, kind: BlowKind, out: StrikeOutcome, dmg: number, d: number, extra: Partial<Extract<FightEvent, { k: "strike" }>> = {}): FightEvent => ({
  k: "strike",
  at: 0,
  d,
  by,
  kind,
  out,
  dmg,
  ...extra,
});

/** split `budget` HP of damage into `n` landed blows, heavier kinds taking more */
function landed(r: Rand, n: number, budget: number): { kind: BlowKind; dmg: number }[] {
  if (n <= 0 || budget <= 0) return [];
  n = Math.min(n, budget);
  const kinds = Array.from({ length: n }, () => {
    const x = r.u();
    return x < 0.36 ? "jab" : x < 0.66 ? "hook" : x < 0.86 ? "kick" : ("slam" as BlowKind);
  });
  const nom = kinds.map((k) => r.int(NOMINAL[k][0], NOMINAL[k][1]));
  const sum = nom.reduce((a, x) => a + x, 0);
  const dmg = nom.map((x) => Math.max(1, Math.floor((x * budget) / sum)));
  let left = budget - dmg.reduce((a, x) => a + x, 0);
  for (let i = 0; left !== 0; i = (i + 1) % n) {
    if (left > 0) {
      dmg[i]++;
      left--;
    } else if (dmg[i] > 1) {
      dmg[i]--;
      left++;
    }
  }
  return kinds.map((kind, i) => ({ kind, dmg: dmg[i] }));
}

/** a big blow that puts someone down: hooks, slams and the odd kick */
const bigKind = (r: Rand): BlowKind => r.pick(["hook", "slam", "slam", "kick"] as const);

/**
 * A fight the winner wins, by KO in the last round. Seeded from the script digest (a separate
 * HMAC message), so it never feeds back into who won. Planned backward from the ending: a story
 * picks each round's HP targets and knockdowns, the landed blows share those targets exactly, then
 * blocks, slips, whiffs, clinches and footwork fill each round to its length.
 */
export function fightScript(bytes: Uint8Array, winner: number): FightScript {
  const r = rand(bytes);
  const w = winner;
  const l = 1 - winner;
  const story = r.pick(STORY_KEYS);
  const S = STORIES[story];
  const jit = () => r.int(-5, 5);
  // HP at the end of each round, per fighter
  const w1 = Math.min(96, S.w[0] + jit());
  const w2 = Math.min(w1 - 8, S.w[1] + jit());
  const wEnd = Math.max(10, Math.min(w2 - 8, S.wEnd + jit()));
  const l1 = Math.min(96, S.l[0] + jit());
  const l2 = Math.max(26, Math.min(l1 - 10, S.l[1] + jit()));
  const koDmg = Math.min(l2 - 10, r.int(12, 19));
  const hpEnd: [number, number][] = [];
  const at = (wh: number, lh: number): [number, number] => (w === 0 ? [wh, lh] : [lh, wh]);
  hpEnd.push(at(w1, l1), at(w2, l2), at(wEnd, 0));
  const downs = r.pick(S.downs);
  const { rounds: R, roundMs } = FIGHT_FORMAT;
  const rounds: FightRound[] = [];
  let hp: [number, number] = [100, 100];

  for (let ri = 0; ri < R; ri++) {
    const last = ri === R - 1;
    const end = hpEnd[ri];
    // damage each fighter DEALS this round (excluding the KO blow)
    const deal: [number, number] = [hp[1] - end[1], hp[0] - end[0]];
    if (last) deal[w] -= koDmg;
    const units: Unit[] = [];
    const press = PRESSURE[story][ri];
    // how early in the round a fighter's work tends to come (the presser finishes stronger)
    const bias = (by: number) => (by === w ? press : -press) * 0.35;
    for (const by of [0, 1]) {
      let budget = deal[by];
      const target = 1 - by;
      const kd = downs.find(([dr, who]) => dr === ri && (who === "w" ? w : l) === target);
      if (kd && budget >= 12) {
        const big = Math.min(budget - 4, r.int(15, 20));
        budget -= big;
        const count = r.int(3, 7);
        const beats: FightEvent[] = [];
        if (r.chance(0.6)) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
        const kind = bigKind(r);
        beats.push(strike(by, kind, "hit", big, STRIKE_MS[kind] + 120, { down: true, ...(beats.length ? { combo: 1 } : {}) }));
        beats.push({ k: "down", at: 0, d: 900 + count * 560, by: target, count });
        if (r.chance(0.55)) beats.push({ k: "taunt", at: 0, d: r.int(1000, 1400), by });
        units.push({ key: 0.35 + 0.4 * r.u(), beats });
      }
      // the final flurry of the last round is the winner's own unit, kept for the end
      let hits = landed(r, Math.max(budget > 0 ? 1 : 0, Math.min(9, Math.round(budget / 7.5))), budget);
      let flurry: { kind: BlowKind; dmg: number }[] = [];
      if (last && by === w) {
        flurry = hits.slice(-Math.min(hits.length, r.int(2, 3)));
        hits = hits.slice(0, hits.length - flurry.length);
      }
      // group into singles and combos
      for (let i = 0; i < hits.length; ) {
        const len = r.chance(0.42) ? Math.min(hits.length - i, r.int(2, 3)) : 1;
        const beats: FightEvent[] = [];
        const lead = len > 1 && r.chance(0.35);
        if (lead) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
        for (let j = 0; j < len; j++) {
          const h = hits[i + j];
          const c = beats.length;
          beats.push(strike(by, h.kind, "hit", h.dmg, c > 0 ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], len > 1 || lead ? { combo: c } : {}));
        }
        // a counter: the other one swings first and gets slipped
        if (len === 1 && r.chance(0.3)) beats.unshift(strike(target, r.pick(["jab", "hook"] as const), "dodge", 0, STRIKE_MS.hook));
        units.push({ key: Math.min(0.97, Math.max(0.02, r.u() + bias(by) * (r.u() * 2))), beats });
        i += len;
      }
      if (flurry.length) {
        const beats = flurry.map((h, j) => strike(by, h.kind, "hit", h.dmg, j ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], { combo: j }));
        units.push({ key: 2, beats });
      }
    }
    units.sort((a, b) => a.key - b.key);
    // the bell: both feel each other out first
    const open: FightEvent = { k: "circle", at: 0, d: r.int(900, 1500) };
    // the last round ends on the winner's flurry and the KO blow
    const finish: FightEvent[] = [];
    if (last) {
      if (units.length && units[units.length - 1].key === 2) finish.push(...units.pop()!.beats);
      const kind: BlowKind = r.pick(["slam", "hook", "slam", "kick"] as const);
      finish.push(strike(w, kind, "hit", koDmg, STRIKE_MS[kind] + 260, { ko: true }));
    }
    const len = (bs: FightEvent[]) => bs.reduce((a, b) => a + b.d, 0);
    let used = open.d + units.reduce((a, u) => a + len(u.beats), 0) + len(finish);
    // trim if the plan overflows the round (rare): drop the lead-in jabs and counters first
    for (const u of units) {
      if (used <= roundMs - 2500) break;
      const i = u.beats.findIndex((b) => b.k === "strike" && b.dmg === 0 && !b.down);
      if (i >= 0 && u.beats.length > 1) {
        used -= u.beats[i].d;
        u.beats.splice(i, 1);
      }
    }
    // fill: blocks, slips, whiffs, clinches and footwork between the scoring exchanges
    const fillers: FightEvent[][] = [];
    let clinches = 0;
    const presserOf = () => (r.u() < 0.5 + press * 0.4 ? w : l);
    while (roundMs - used >= 1500) {
      const x = r.u();
      let bs: FightEvent[];
      const by = presserOf();
      if (x < 0.3) {
        const kind = r.pick(KINDS);
        const two = r.chance(0.35);
        bs = [strike(by, kind, "block", 0, STRIKE_MS[kind], two ? { combo: 0 } : {})];
        if (two) bs.push(strike(by, r.pick(["jab", "hook"] as const), "block", 0, COMBO_MS.hook, { combo: 1 }));
      } else if (x < 0.5) {
        const kind = r.pick(["jab", "hook", "hook", "kick"] as const);
        bs = [strike(by, kind, "dodge", 0, STRIKE_MS[kind])];
      } else if (x < 0.64) {
        const kind = r.pick(["hook", "slam", "kick"] as const);
        bs = [strike(by, kind, "miss", 0, STRIKE_MS[kind] + 80)];
      } else if (x < 0.74 && clinches < 2) {
        clinches++;
        bs = [{ k: "clinch", at: 0, d: r.int(1700, 2500), by }];
      } else {
        bs = [{ k: "circle", at: 0, d: r.int(700, 1400) }];
      }
      const bl = len(bs);
      if (used + bl > roundMs - 400) break;
      used += bl;
      fillers.push(bs);
    }
    // interleave the fillers among the units (never after the KO)
    const seq: FightEvent[][] = units.map((u) => u.beats);
    for (const f of fillers) seq.splice(r.int(0, seq.length), 0, f);
    // the remainder goes to footwork (before the finish in the last round) so the round is exact
    const rest = roundMs - used;
    if (rest >= 500) seq.push([{ k: "circle", at: 0, d: rest }]);
    else open.d += rest;
    const flat: FightEvent[] = [];
    for (const e of [open, ...seq.flat(), ...finish]) {
      // back-to-back footwork reads as one stretch
      const prev = flat[flat.length - 1];
      if (prev && prev.k === "circle" && e.k === "circle") prev.d += e.d;
      else flat.push(e);
    }
    let t = 0;
    for (const e of flat) {
      e.at = t;
      t += e.d;
    }
    rounds.push({ ms: t, events: flat });
    hp = end;
  }
  const blows: Blow[] = [];
  for (const rd of rounds) for (const e of rd.events) if (e.k === "strike" && e.out === "hit") blows.push({ by: e.by, power: e.dmg, kind: e.kind });
  return { kind: "fight", v: 2, story, rounds, hp: [...hpEnd[R - 1]] as [number, number], blows };
}

/* ── fights (v3: Chog Fight v3, script version 5) ─────────────────────────────────────────── */
/*
 * Every table and inline chance below, like config.CHOG_V3, is a derivation input: a round's
 * script (and so its show length, which the live round's timing is built on) is re-derived from
 * its seed whenever it's verified or replayed. Change any of them only behind a new script
 * version and a cutover (live/schedule.ts), never in place; chog-v3-cutover.test.ts pins v5.
 */

/** a takedown or throw: its beat (ms, before a little jitter) and nominal damage */
const TAKEDOWN_MS: Record<TakedownKind, number> = { "double-leg": 1250, suplex: 1550, slam: 1450, clothesline: 1050, spear: 1150 };
const TAKEDOWN_DMG: Record<TakedownKind, readonly [number, number]> = { "double-leg": [6, 9], suplex: [10, 14], slam: [11, 15], clothesline: [9, 13], spear: [12, 16] };
/** how often each takedown comes in the fight, and as the move a pin comes from */
const TAKEDOWN_ODDS: Readonly<Record<TakedownKind, number>> = { "double-leg": 30, suplex: 20, slam: 20, clothesline: 15, spear: 15 };
const PIN_MOVE_ODDS: Readonly<Record<TakedownKind, number>> = { "double-leg": 10, suplex: 25, slam: 25, clothesline: 20, spear: 20 };
const FLYING_DMG: Record<FlyingKind, readonly [number, number]> = { elbow: [10, 14], crossbody: [9, 13], knee: [12, 16] };
const FLYING_KINDS: readonly FlyingKind[] = ["elbow", "crossbody", "knee"];
const GROUND_DMG = [5, 10] as const;

/**
 * Who takes each round and how ([w = the winner | l = the loser, c = close (1–4 HP, no
 * knockdown) | x = clear (9–15 HP) | k = a knockdown round]), by story. A decision is scored from
 * these (10-9 a round, 10-8 with the knockdown); a KO or pin uses the rounds up to its own. The
 * split patterns give the winner exactly two rounds, one close, so one judge seeing that close
 * round the other way gives the loser that card and never a draw (checked on every card).
 */
type RoundCall = readonly ["w" | "l", "c" | "x" | "k"];
type Pattern = readonly [RoundCall, RoundCall, RoundCall];
const V3_PATTERNS: Record<FightStory, { unanimous: readonly Pattern[]; split: readonly Pattern[] }> = {
  // the winner controls it from the bell
  domination: {
    unanimous: [
      [["w", "x"], ["w", "k"], ["w", "x"]],
      [["w", "c"], ["w", "k"], ["w", "x"]],
    ],
    split: [],
  },
  // the loser starts hot (and may drop the winner); the winner climbs back and takes over
  comeback: {
    unanimous: [
      [["l", "k"], ["w", "x"], ["w", "k"]],
      [["l", "x"], ["w", "x"], ["w", "k"]],
    ],
    split: [
      [["l", "x"], ["w", "c"], ["w", "x"]],
      [["l", "k"], ["w", "k"], ["w", "c"]],
    ],
  },
  // even, then swinging, then the winner pulls away
  seesaw: {
    unanimous: [
      [["w", "x"], ["l", "c"], ["w", "x"]],
      [["w", "x"], ["l", "x"], ["w", "k"]],
    ],
    split: [[["w", "c"], ["l", "x"], ["w", "x"]]],
  },
  // both swing for the fences: a knockdown each, a war
  slugfest: {
    unanimous: [
      [["w", "k"], ["l", "k"], ["w", "x"]],
      [["w", "k"], ["l", "k"], ["w", "k"]],
    ],
    split: [[["w", "k"], ["l", "k"], ["w", "c"]]],
  },
};

function weighted<K extends string>(r: Rand, odds: Readonly<Record<K, number>>): K {
  const keys = Object.keys(odds) as K[];
  let x = r.u() * keys.reduce((a, k) => a + odds[k], 0);
  for (const k of keys) {
    x -= odds[k];
    if (x < 0) return k;
  }
  return keys[keys.length - 1];
}
function weightedIndex(r: Rand, odds: readonly number[]): number {
  let x = r.u() * odds.reduce((a, b) => a + b, 0);
  for (let i = 0; i < odds.length; i++) {
    x -= odds[i];
    if (x < 0) return i;
  }
  return odds.length - 1;
}

type UnitV3 = { key: number; beats: FightEventV3[] };
const beatsMs = (bs: readonly FightEventV3[]) => bs.reduce((a, b) => a + b.d, 0);

/** one round's plan: the damage each fighter deals in it, its knockdown, and (the last round of a KO or pin) the finish */
type RoundPlanV3 = {
  deal: [number, number];
  kd: { by: number; dmg: number } | null;
  finish: null | { how: "ko"; dmg: number; flying: boolean } | { how: "pin" };
  /** the round's length: roundMs (to the bell), or where the finish should land */
  target: number;
};

/** the judges' scores for a round as fought: [fighter 0, fighter 1], and whether it was close */
function scoreRound(events: readonly FightEventV3[]): { score: [number, number]; win: number; close: boolean; kd: boolean; margin: number } {
  const dmg = [0, 0];
  const kd = [0, 0];
  for (const e of events) {
    if ((e.k === "strike" || e.k === "flying") && e.out === "hit") {
      dmg[e.by] += e.dmg;
      if (e.down) kd[e.by]++;
    } else if (e.k === "takedown" && e.out === "hit") dmg[e.by] += e.dmg;
    else if (e.k === "ground") dmg[e.by] += e.dmg;
  }
  const win = kd[0] !== kd[1] ? (kd[0] > kd[1] ? 0 : 1) : dmg[0] >= dmg[1] ? 0 : 1;
  const lose = 10 - (kd[win] > kd[1 - win] ? 2 : 1);
  const score: [number, number] = win === 0 ? [10, lose] : [lose, 10];
  const margin = Math.abs(dmg[0] - dmg[1]);
  return { score, win, close: kd[0] === 0 && kd[1] === 0 && margin <= CHOG_V3.closeDmg, kd: kd[0] !== kd[1], margin };
}

/**
 * Chog Fight v3: a fight the winner wins by KO, pin or decision (CHOG_V3 in config.ts has the
 * odds and the timings). Seeded from the script digest (a separate HMAC message), so it never
 * feeds back into who won. Planned backward from the ending: first how it ends, in which round,
 * the corner rests, the story and (a decision) whether it is split; then who takes each round and
 * by how much; the landed strikes, takedowns, ground-and-pound and flying moves share each
 * fighter's damage exactly; blocks, slips, whiffs, clinches, stuffed shots and footwork fill each
 * round to its bell (or to its finish). A decision's cards are scored from the rounds as fought.
 */
export function fightScriptV3(bytes: Uint8Array, winner: number): FightScriptV3 {
  const r = rand(bytes);
  const w = winner;
  const l = 1 - winner;
  // the ending first, then everything else around it
  const how = weighted(r, CHOG_V3.ending);
  const R = how === "decision" ? FIGHT_FORMAT.rounds : 1 + weightedIndex(r, how === "ko" ? CHOG_V3.koRound : CHOG_V3.pinRound);
  const breaks = Array.from({ length: R - 1 }, () => r.int(CHOG_V3.breakMs[0], CHOG_V3.breakMs[1]));
  const story = r.pick(STORY_KEYS);
  const split = how === "decision" && r.chance(CHOG_V3.split[story]);
  const pats = V3_PATTERNS[story];
  const pattern = r.pick(split ? pats.split : pats.unanimous);
  const { roundMs } = CHOG_V3;
  const finishAt = R === 1 ? CHOG_V3.finishAt.first : CHOG_V3.finishAt.later;

  // the damage each fighter deals, round by round
  const plans: RoundPlanV3[] = [];
  let lost: [number, number] = [0, 0]; // HP each fighter has lost so far
  for (let ri = 0; ri < R; ri++) {
    const [who, type] = pattern[ri];
    const rw = who === "w" ? w : l;
    const deal: [number, number] = [0, 0];
    let kd: RoundPlanV3["kd"] = null;
    const finishing = how !== "decision" && ri === R - 1;
    if (type === "k") kd = { by: rw, dmg: r.int(14, 18) };
    if (finishing) {
      // the loser's part of the round, then the winner takes the rest (a pin leaves a little)
      deal[l] = kd && kd.by === l ? kd.dmg + r.int(3, 8) : r.int(3, 10);
      const left = 100 - lost[l];
      deal[w] = how === "ko" ? left : left - r.int(6, 22);
      const target = Math.round(roundMs * (finishAt[0] + (finishAt[1] - finishAt[0]) * r.u()));
      const finish: RoundPlanV3["finish"] = how === "ko" ? { how: "ko", dmg: Math.min(left - 10, ri === 2 ? r.int(13, 20) : r.int(16, 26)), flying: r.chance(0.2) } : { how: "pin" };
      plans.push({ deal, kd, finish, target });
    } else {
      if (type === "k") {
        deal[rw] = kd!.dmg + r.int(3, 8);
        deal[1 - rw] = r.int(3, 9);
      } else {
        const base = type === "x" ? r.int(4, 10) : r.int(8, 14);
        deal[rw] = base + (type === "x" ? r.int(9, 15) : r.int(1, 4));
        deal[1 - rw] = base;
      }
      plans.push({ deal, kd, finish: null, target: roundMs });
    }
    lost = [lost[0] + deal[1], lost[1] + deal[0]];
  }
  // a decision: the winner did more damage over the fight (the HP bars agree with the cards)
  if (how === "decision") {
    const margin = lost[l] - lost[w];
    if (margin < 3) {
      const ri = pattern.findIndex(([who, type]) => who === "w" && type !== "c");
      plans[ri].deal[w] += 3 - margin + r.int(0, 3);
    }
  }

  const rounds: FightRoundV3[] = plans.map((pl, ri) => buildRoundV3(r, pl, story, ri, w));

  // the end
  let end: FightEndV3;
  if (how === "decision") {
    const scored = rounds.map((rd) => scoreRound(rd.events));
    const total = (flips: ReadonlySet<number>): [number, number] => {
      const t: [number, number] = [0, 0];
      scored.forEach((s, i) => {
        const sc = flips.has(i) ? ([s.score[1], s.score[0]] as const) : s.score;
        t[0] += sc[0];
        t[1] += sc[1];
      });
      return t;
    };
    const forW = (c: [number, number]) => c[w] > c[l];
    const forL = (c: [number, number]) => c[l] > c[w];
    let cards: [number, number][] = [];
    let isSplit = false;
    if (split) {
      // one judge sees the winner's close round the other way
      const close = scored.findIndex((s) => s.close && s.win === w);
      const dissent = close >= 0 ? total(new Set([close])) : null;
      if (dissent && forL(dissent) && forW(total(new Set()))) {
        const at = r.int(0, 1);
        const fair = total(new Set());
        cards = [fair, fair];
        cards.splice(at, 0, dissent);
        isSplit = true;
      }
    }
    if (!isSplit) {
      // each judge may see a close round the other way, as long as the card stays the winner's
      for (let j = 0; j < 3; j++) {
        const flips = new Set<number>();
        scored.forEach((s, i) => {
          if (!s.close || !r.chance(0.35)) return;
          flips.add(i);
          if (!forW(total(flips))) flips.delete(i);
        });
        cards.push(total(flips));
      }
      if (!cards.every(forW)) cards = [total(new Set()), total(new Set()), total(new Set())];
    }
    end = { how: "decision", cards, ...(isSplit ? { split: true as const } : {}) };
  } else end = { how, round: R };

  const blows: Blow[] = [];
  const hp: [number, number] = [100, 100];
  for (const rd of rounds)
    for (const e of rd.events) {
      const dmg = (e.k === "strike" || e.k === "flying" || e.k === "takedown") && e.out === "hit" ? e.dmg : e.k === "ground" ? e.dmg : 0;
      if (!dmg || !("by" in e)) continue;
      hp[1 - e.by] = Math.max(0, hp[1 - e.by] - dmg);
      blows.push({ by: e.by, power: dmg, kind: e.k === "strike" ? e.kind : e.k === "flying" ? "kick" : e.k === "takedown" ? "slam" : "hook" });
    }
  return { kind: "fight", v: 5, story, rounds, breaks, end, hp, blows };
}

/** one v3 round: each fighter's damage shared out exactly, the finish last, filled to its length */
function buildRoundV3(r: Rand, pl: RoundPlanV3, story: FightStory, ri: number, w: number): FightRoundV3 {
  const l = 1 - w;
  const press = PRESSURE[story][ri];
  const bias = (by: number) => (by === w ? press : -press) * 0.35;
  const units: UnitV3[] = [];
  const finish: FightEventV3[] = [];
  const recover = (): FightEventV3 => ({ k: "circle", at: 0, d: r.int(700, 1000) });
  /** a cover after a big move, kicked out of at one or (mostly) two */
  const nearFall = (by: number, p: number): FightEventV3[] => {
    if (!r.chance(p)) return [];
    const count = r.chance(0.6) ? 2 : 1;
    return [{ k: "pin", at: 0, d: pinBeatMs(count), by, count }];
  };
  const keyOf = (by: number) => Math.min(0.97, Math.max(0.02, r.u() + bias(by) * (r.u() * 2)));
  const tdBeat = (by: number, kind: TakedownKind, out: "hit" | "stuffed", dmg: number): FightEventV3 => ({ k: "takedown", at: 0, d: TAKEDOWN_MS[kind] + r.int(0, 150) - (out === "stuffed" ? 100 : 0), by, kind, out, dmg });
  const flyBeat = (by: number, kind: FlyingKind, out: StrikeOutcome, dmg: number, extra: { down?: true; ko?: true } = {}): FightEventV3 => ({ k: "flying", at: 0, d: r.int(2200, 2600), by, kind, out, dmg, ...extra });
  const groundBeat = (by: number, dmg: number): FightEventV3 => {
    const n = r.int(2, 4);
    return { k: "ground", at: 0, d: 1200 + n * 180 + r.int(0, 200), by, dmg, n };
  };

  for (const by of [w, l]) {
    let left = pl.deal[by];
    const other = 1 - by;
    const take = (lo: number, hi: number) => Math.min(left, r.int(lo, hi));
    // the finish (the winner's, the last round of a KO or a pin) takes its damage first
    if (pl.finish && by === w) {
      if (pl.finish.how === "ko") {
        const ko = pl.finish.dmg;
        left -= ko;
        if (pl.finish.flying) {
          // staggered, then off the top rope
          const kind = r.pick(FLYING_KINDS);
          if (left >= 4) {
            const dmg = take(4, 9);
            left -= dmg;
            const k = r.pick(["hook", "slam"] as const);
            finish.push(strike(w, k, "hit", dmg, STRIKE_MS[k]));
          }
          finish.push(flyBeat(w, kind, "hit", ko, { ko: true }));
        } else {
          const fl = left >= 6 ? landed(r, r.int(2, 3), Math.min(left, r.int(8, 16))) : [];
          for (const h of fl) left -= h.dmg;
          fl.forEach((h, j) => finish.push(strike(w, h.kind, "hit", h.dmg, j ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], { combo: j })));
          const kind: BlowKind = r.pick(["slam", "hook", "slam", "kick"] as const);
          finish.push(strike(w, kind, "hit", ko, STRIKE_MS[kind] + 260, { ko: true, ...(fl.length ? { combo: fl.length } : {}) }));
        }
      } else {
        // a big move, maybe a few shots on the ground, the cover and the three
        const fly = r.chance(0.25);
        if (left >= 14 && r.chance(0.55)) {
          const dmg = take(4, 9);
          left -= dmg;
          const k = r.pick(["hook", "kick", "jab"] as const);
          finish.push(strike(w, k, "hit", dmg, STRIKE_MS[k]));
        }
        if (fly) {
          const kind = r.pick(FLYING_KINDS);
          const dmg = Math.max(1, take(FLYING_DMG[kind][0], FLYING_DMG[kind][1]));
          left -= dmg;
          finish.push(flyBeat(w, kind, "hit", dmg));
        } else {
          const kind = weighted(r, PIN_MOVE_ODDS);
          const dmg = Math.max(1, take(TAKEDOWN_DMG[kind][0], TAKEDOWN_DMG[kind][1]));
          left -= dmg;
          finish.push(tdBeat(w, kind, "hit", dmg));
          if (left >= 5 && r.chance(0.45)) {
            const g = take(GROUND_DMG[0], GROUND_DMG[1]);
            left -= g;
            finish.push(groundBeat(w, g));
          }
        }
        finish.push({ k: "pin", at: 0, d: pinBeatMs(3), by: w, count: 3 });
      }
    }
    // the round's knockdown
    if (pl.kd && pl.kd.by === by && left >= pl.kd.dmg) {
      left -= pl.kd.dmg;
      const count = r.int(3, 7);
      const beats: FightEventV3[] = [];
      if (r.chance(0.2)) beats.push(flyBeat(by, r.pick(FLYING_KINDS), "hit", pl.kd.dmg, { down: true }));
      else {
        if (r.chance(0.6)) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
        const kind = bigKind(r);
        beats.push(strike(by, kind, "hit", pl.kd.dmg, STRIKE_MS[kind] + 120, { down: true, ...(beats.length ? { combo: 1 } : {}) }));
      }
      beats.push({ k: "down", at: 0, d: 900 + count * 560, by: other, count });
      if (r.chance(0.45)) beats.push({ k: "taunt", at: 0, d: r.int(1000, 1400), by });
      units.push({ key: 0.25 + 0.5 * r.u(), beats });
    }
    // wrestling: a takedown or a throw, maybe ground-and-pound, maybe a cover that's kicked out of
    let chains = left >= 12 && r.chance(0.65) ? 1 : 0;
    if (left >= 28 && r.chance(0.35)) chains++;
    if (left >= 50 && r.chance(0.5)) chains++;
    for (let c = 0; c < chains; c++) {
      const kind = weighted(r, TAKEDOWN_ODDS);
      if (left < TAKEDOWN_DMG[kind][0]) break;
      const beats: FightEventV3[] = [];
      if (r.chance(0.25)) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab));
      const dmg = take(TAKEDOWN_DMG[kind][0], TAKEDOWN_DMG[kind][1]);
      left -= dmg;
      beats.push(tdBeat(by, kind, "hit", dmg));
      if (left >= GROUND_DMG[0] && r.chance(0.55)) {
        const g = take(GROUND_DMG[0], GROUND_DMG[1]);
        left -= g;
        beats.push(groundBeat(by, g));
      }
      beats.push(...nearFall(by, pl.finish?.how === "pin" ? 0.45 : 0.35), recover());
      units.push({ key: keyOf(by), beats });
    }
    // off the top rope (a miss is a wipeout: no damage)
    if (left >= 9 && r.chance(by === (press >= 0 ? w : l) ? 0.22 : 0.12)) {
      const kind = r.pick(FLYING_KINDS);
      const hit = r.chance(0.75);
      const dmg = hit ? take(FLYING_DMG[kind][0], FLYING_DMG[kind][1]) : 0;
      left -= dmg;
      const beats: FightEventV3[] = [flyBeat(by, kind, hit ? "hit" : r.chance(0.5) ? "miss" : "dodge", dmg)];
      if (hit) beats.push(...nearFall(by, 0.35));
      beats.push(recover());
      units.push({ key: keyOf(by), beats });
    }
    // the other one shoots, this one sprawls and makes it pay
    if (r.chance(0.22)) {
      const beats: FightEventV3[] = [tdBeat(other, r.pick(["double-leg", "spear", "suplex"] as const), "stuffed", 0)];
      if (left >= 4 && r.chance(0.6)) {
        const k = r.pick(["hook", "jab", "kick"] as const);
        const dmg = take(NOMINAL[k][0], NOMINAL[k][1]);
        left -= dmg;
        beats.push(strike(by, k, "hit", dmg, STRIKE_MS[k]));
      }
      units.push({ key: keyOf(by), beats });
    }
    // the rest is strikes: singles and combinations
    const hits = landed(r, left > 0 ? Math.max(1, Math.min(9, Math.round(left / 7.5))) : 0, left);
    for (let i = 0; i < hits.length; ) {
      const len = r.chance(0.42) ? Math.min(hits.length - i, r.int(2, 3)) : 1;
      const beats: FightEventV3[] = [];
      const lead = len > 1 && r.chance(0.35);
      if (lead) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
      for (let j = 0; j < len; j++) {
        const h = hits[i + j];
        const c = beats.length;
        beats.push(strike(by, h.kind, "hit", h.dmg, c > 0 ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], len > 1 || lead ? { combo: c } : {}));
      }
      if (len === 1 && r.chance(0.3)) beats.unshift(strike(other, r.pick(["jab", "hook"] as const), "dodge", 0, STRIKE_MS.hook));
      units.push({ key: keyOf(by), beats });
      i += len;
    }
  }
  units.sort((a, b) => a.key - b.key);
  const open: FightEventV3 = { k: "circle", at: 0, d: r.int(900, 1500) };
  const length = (): number => open.d + units.reduce((a, u) => a + beatsMs(u.beats), 0) + beatsMs(finish);
  const { roundMs } = CHOG_V3;
  const room = pl.finish ? roundMs - 300 : roundMs - 1500;
  // too much for the round (rare, a big finishing round): drop what deals no damage, then merge strikes
  for (const drop of [(e: FightEventV3) => e.k === "strike" && e.dmg === 0 && !e.down, (e: FightEventV3) => e.k === "pin" || e.k === "taunt", (e: FightEventV3) => e.k === "takedown" && e.out === "stuffed"]) {
    for (const u of units) {
      if (length() <= room) break;
      const i = u.beats.findIndex(drop);
      if (i >= 0 && u.beats.length > 1) u.beats.splice(i, 1);
    }
  }
  // a landed blow or move that can take more damage (not a knockdown, not the finish)
  type Dealt = Extract<FightEventV3, { k: "strike" | "takedown" | "ground" | "flying" }>;
  const carries = (b: FightEventV3, by: number): b is Dealt => (b.k === "strike" || b.k === "flying" || b.k === "takedown" || b.k === "ground") && (b.k === "ground" || b.out === "hit") && b.by === by && !("down" in b && b.down) && !("ko" in b && b.ko);
  const dealtBy = (bs: readonly FightEventV3[], by: number) => bs.reduce((a, b) => a + (carries(b, by) ? b.dmg : 0), 0);
  const plain = (u: UnitV3) => u.beats.every((b) => b.k === "strike");
  while (length() > room) {
    // a unit with no knockdown folds its damage into the same fighters' other landed blows and
    // moves (plain strikes first, then wrestling and flying), so the HP still add up exactly
    const order = [...units.keys()].filter((k) => !units[k].beats.some((b) => (b.k === "strike" || b.k === "flying") && (b.down || b.ko))).sort((a, b) => Number(plain(units[b])) - Number(plain(units[a])));
    let folded = false;
    for (const k of order) {
      const rest = [...units.flatMap((x, j) => (j === k ? [] : x.beats)), ...finish];
      // (onto the lightest of them: no one blow carries it all)
      const into = [0, 1].map((by) => (dealtBy(units[k].beats, by) ? rest.filter((b): b is Dealt => carries(b, by)).sort((a, b) => a.dmg - b.dmg)[0] : undefined));
      if ([0, 1].some((by) => dealtBy(units[k].beats, by) > 0 && !into[by])) continue;
      for (const by of [0, 1]) if (into[by]) into[by]!.dmg += dealtBy(units[k].beats, by);
      units.splice(k, 1);
      folded = true;
      break;
    }
    if (!folded) break;
  }
  let used = length();
  // a round to its bell is exactly roundMs; a finish lands where planned, or as soon as the action allows
  const target = pl.finish ? Math.max(used, Math.min(room, pl.target)) : Math.max(used, roundMs);
  // fill: blocks, slips, whiffs, clinches, a stuffed shot, a wipeout off the ropes, footwork
  const fillers: FightEventV3[][] = [];
  let clinches = 0;
  const presserOf = () => (r.u() < 0.5 + press * 0.4 ? w : l);
  while (target - used >= 1500) {
    const x = r.u();
    let bs: FightEventV3[];
    const by = presserOf();
    if (x < 0.27) {
      const kind = r.pick(KINDS);
      const two = r.chance(0.35);
      bs = [strike(by, kind, "block", 0, STRIKE_MS[kind], two ? { combo: 0 } : {})];
      if (two) bs.push(strike(by, r.pick(["jab", "hook"] as const), "block", 0, COMBO_MS.hook, { combo: 1 }));
    } else if (x < 0.45) {
      const kind = r.pick(["jab", "hook", "hook", "kick"] as const);
      bs = [strike(by, kind, "dodge", 0, STRIKE_MS[kind])];
    } else if (x < 0.58) {
      const kind = r.pick(["hook", "slam", "kick"] as const);
      bs = [strike(by, kind, "miss", 0, STRIKE_MS[kind] + 80)];
    } else if (x < 0.67 && clinches < 2) {
      clinches++;
      bs = [{ k: "clinch", at: 0, d: r.int(1700, 2500), by }];
    } else if (x < 0.685) {
      bs = [tdBeat(by, r.pick(["double-leg", "spear"] as const), "stuffed", 0)];
    } else if (x < 0.715) {
      bs = [flyBeat(by, r.pick(FLYING_KINDS), r.chance(0.5) ? "miss" : "dodge", 0), recover()];
    } else {
      bs = [{ k: "circle", at: 0, d: r.int(700, 1400) }];
    }
    const bl = beatsMs(bs);
    if (used + bl > target - 400) break;
    used += bl;
    fillers.push(bs);
  }
  const seq: FightEventV3[][] = units.map((u) => u.beats);
  for (const f of fillers) seq.splice(r.int(0, seq.length), 0, f);
  // the remainder goes to footwork (before the finish) so the round ends on its bell or its finish
  const rest = target - used;
  if (rest >= 500) seq.push([{ k: "circle", at: 0, d: rest }]);
  else open.d += rest;
  const flat: FightEventV3[] = [];
  for (const e of [open, ...seq.flat(), ...finish]) {
    const prev = flat[flat.length - 1];
    if (prev && prev.k === "circle" && e.k === "circle") prev.d += e.d;
    else flat.push(e);
  }
  let t = 0;
  for (const e of flat) {
    e.at = t;
    t += e.d;
  }
  return { ms: t, events: flat };
}

/* ── fights (v6: Chog Fight v6, script version 6) ─────────────────────────────────────────── */
/*
 * v3's format (CHOG_V3, V3_PATTERNS, the cards, the finish timing) with each fighter's specialty
 * (config.CHOG_V6) shaping its own moves and the winner's deciding how the win comes. A new
 * generator beside v5's, which stays exactly as it was (fightScriptV3 / buildRoundV3). Every table
 * and inline chance here is a derivation input of v6 rounds: change any of them only behind a new
 * script version and cutover; chog-v6.test.ts pins v6.
 */

/** the specialties of a Chog lineup's two fighters, by id (config.CHOG_SPECIALTY; an unknown id fights as CHOG_SPECIALTY_DEFAULT) */
export const specialtiesOf = (lineup: Lineup): [ChogSpecialty, ChogSpecialty] => [specialtyOf(lineup.entrants[0]?.id ?? ""), specialtyOf(lineup.entrants[1]?.id ?? "")];

/** landed() with a specialty's own blow mix (cumulative jab / hook / kick, the rest slams) */
function landedV6(r: Rand, n: number, budget: number, mix: readonly [number, number, number]): { kind: BlowKind; dmg: number }[] {
  if (n <= 0 || budget <= 0) return [];
  n = Math.min(n, budget);
  const kinds = Array.from({ length: n }, (): BlowKind => {
    const x = r.u();
    return x < mix[0] ? "jab" : x < mix[1] ? "hook" : x < mix[2] ? "kick" : "slam";
  });
  const nom = kinds.map((k) => r.int(NOMINAL[k][0], NOMINAL[k][1]));
  const sum = nom.reduce((a, x) => a + x, 0);
  const dmg = nom.map((x) => Math.max(1, Math.floor((x * budget) / sum)));
  let left = budget - dmg.reduce((a, x) => a + x, 0);
  for (let i = 0; left !== 0; i = (i + 1) % n) {
    if (left > 0) {
      dmg[i]++;
      left--;
    } else if (dmg[i] > 1) {
      dmg[i]--;
      left++;
    }
  }
  return kinds.map((kind, i) => ({ kind, dmg: dmg[i] }));
}

/** the shots a stuffed takedown can be (a sprawl, a duck): the specialty's own odds over these */
const shotOdds = (t: Readonly<Record<TakedownKind, number>>, kinds: readonly TakedownKind[]): Record<string, number> => Object.fromEntries(kinds.map((k) => [k, t[k]]));

/**
 * Chog Fight v6: fightScriptV3's fight, shaped by the two fighters' specialties (`spec`, lineup
 * order: engine.specialtiesOf). The winner is given (fair.winnerFor, from the lineup's weights);
 * its specialty draws how it wins (CHOG_V6.style[...].ending) and in which round, then everything
 * is planned exactly as v5 plans it (the story, the round pattern, the HP each fighter deals in
 * each round, the cards), and each fighter's specialty decides what that damage is made of: the
 * takedowns and throws, the ground-and-pound, the covers, the flying moves (and how many come off
 * the top rope, `top`), the sprawls, the blows and the combinations, what it throws that lands
 * nothing. Same digest, same seed rule: it never feeds back into who won.
 */
export function fightScriptV6(bytes: Uint8Array, winner: number, spec: readonly [ChogSpecialty, ChogSpecialty]): FightScriptV3 {
  return fightScriptStyled(bytes, winner, spec, 6);
}

/**
 * Chog Fight v7 (script version 7): v6's fight, blow for blow (same digest, same draws), with the
 * three judges scoring a decision independently (cardsOfV7), so the cards vary from fight to fight
 * and from judge to judge; the fight's winner always takes at least two of them.
 */
export function fightScriptV7(bytes: Uint8Array, winner: number, spec: readonly [ChogSpecialty, ChogSpecialty]): FightScriptV3 {
  return fightScriptStyled(bytes, winner, spec, 7);
}

/**
 * Chog Fight's longer rests (script version 9, live Chog rounds from LIVE.rests.at): v7's fight, blow
 * for blow, each rest's own draw stretched from CHOG_V3.breakMs to FIGHT_RESTS.chogMs.
 */
export function fightScriptV7Rested(bytes: Uint8Array, winner: number, spec: readonly [ChogSpecialty, ChogSpecialty]): FightScriptV3 {
  const s = fightScriptV7(bytes, winner, spec);
  const [a, b] = CHOG_V3.breakMs;
  const [c, d] = FIGHT_RESTS.chogMs;
  return { ...s, v: 9, breaks: s.breaks.map((ms) => c + Math.round(((ms - a) * (d - c)) / (b - a))) };
}

/**
 * Moncock Fight's longer rests (script version 10, live Moncock rounds from LIVE.rests.at): v2's
 * fight, blow for blow, with a rest of its own after each round but the last (FIGHT_RESTS.moncockMs,
 * two bytes of the round's digest each).
 */
export function fightScriptRested(bytes: Uint8Array, winner: number): FightScript {
  const s = fightScript(bytes, winner);
  const [a, b] = FIGHT_RESTS.moncockMs;
  return { ...s, v: 10, breaks: s.rounds.slice(1).map((_, i) => a + (((bytes[2 * i] << 8) | bytes[2 * i + 1]) % (b - a + 1))) };
}

function fightScriptStyled(bytes: Uint8Array, winner: number, spec: readonly [ChogSpecialty, ChogSpecialty], v: 6 | 7): FightScriptV3 {
  const r = rand(bytes);
  const w = winner;
  const l = 1 - winner;
  const S: readonly [ChogStyleV6, ChogStyleV6] = [CHOG_V6.style[spec[0]], CHOG_V6.style[spec[1]]];
  const W = S[w];
  // the ending first (the winner's specialty), then everything else around it
  const how = weighted(r, W.ending);
  const R = how === "decision" ? FIGHT_FORMAT.rounds : 1 + weightedIndex(r, how === "ko" ? W.koRound : W.pinRound);
  const breaks = Array.from({ length: R - 1 }, () => r.int(CHOG_V3.breakMs[0], CHOG_V3.breakMs[1]));
  const story = r.pick(STORY_KEYS);
  const split = how === "decision" && r.chance(CHOG_V3.split[story]);
  const pats = V3_PATTERNS[story];
  const pattern = r.pick(split ? pats.split : pats.unanimous);
  const { roundMs } = CHOG_V3;
  const finishAt = R === 1 ? CHOG_V3.finishAt.first : CHOG_V3.finishAt.later;

  // the damage each fighter deals, round by round (as v5)
  const plans: RoundPlanV3[] = [];
  let lost: [number, number] = [0, 0];
  for (let ri = 0; ri < R; ri++) {
    const [who, type] = pattern[ri];
    const rw = who === "w" ? w : l;
    const deal: [number, number] = [0, 0];
    let kd: RoundPlanV3["kd"] = null;
    const finishing = how !== "decision" && ri === R - 1;
    if (type === "k") kd = { by: rw, dmg: r.int(14, 18) };
    if (finishing) {
      deal[l] = kd && kd.by === l ? kd.dmg + r.int(3, 8) : r.int(3, 10);
      const left = 100 - lost[l];
      deal[w] = how === "ko" ? left : left - r.int(6, 22);
      const target = Math.round(roundMs * (finishAt[0] + (finishAt[1] - finishAt[0]) * r.u()));
      const finish: RoundPlanV3["finish"] = how === "ko" ? { how: "ko", dmg: Math.min(left - 10, ri === 2 ? r.int(13, 20) : r.int(16, 26)), flying: r.chance(W.koFly) } : { how: "pin" };
      plans.push({ deal, kd, finish, target });
    } else {
      if (type === "k") {
        deal[rw] = kd!.dmg + r.int(3, 8);
        deal[1 - rw] = r.int(3, 9);
      } else {
        const base = type === "x" ? r.int(4, 10) : r.int(8, 14);
        deal[rw] = base + (type === "x" ? r.int(9, 15) : r.int(1, 4));
        deal[1 - rw] = base;
      }
      plans.push({ deal, kd, finish: null, target: roundMs });
    }
    lost = [lost[0] + deal[1], lost[1] + deal[0]];
  }
  if (how === "decision") {
    const margin = lost[l] - lost[w];
    if (margin < 3) {
      const ri = pattern.findIndex(([who, type]) => who === "w" && type !== "c");
      plans[ri].deal[w] += 3 - margin + r.int(0, 3);
    }
  }

  const rounds: FightRoundV3[] = plans.map((pl, ri) => buildRoundV6(r, pl, story, ri, w, S));
  const end: FightEndV3 = how === "decision" ? { how: "decision", ...(v === 7 ? cardsOfV7 : cardsOf)(r, rounds, split, w) } : { how, round: R };

  const blows: Blow[] = [];
  const hp: [number, number] = [100, 100];
  for (const rd of rounds)
    for (const e of rd.events) {
      const dmg = (e.k === "strike" || e.k === "flying" || e.k === "takedown") && e.out === "hit" ? e.dmg : e.k === "ground" ? e.dmg : 0;
      if (!dmg || !("by" in e)) continue;
      hp[1 - e.by] = Math.max(0, hp[1 - e.by] - dmg);
      blows.push({ by: e.by, power: dmg, kind: e.k === "strike" ? e.kind : e.k === "flying" ? "kick" : e.k === "takedown" ? "slam" : "hook" });
    }
  return { kind: "fight", v, spec: [spec[0], spec[1]], story, rounds, breaks, end, hp, blows };
}

/**
 * A v7 decision's cards: three judges, each scoring every round as fought on its own (the draws
 * are the script digest's, after the whole fight is built, so they never touch the fight).
 *  - a round with a knockdown goes to the one who scored it, 10-8 (now and then 10-9);
 *  - a clear round goes to the one who did more damage, 10-9 (a lopsided one sometimes 10-8);
 *  - a close round can go either way, and once in a while is even, 10-10.
 * A card is kept only if it agrees with the decision: every judge for the winner, or in a split
 * exactly one (never the last read) for the loser. A set with three equal cards is drawn again.
 * v6's own rule stands in on the rare fight no draw fits.
 */
function cardsOfV7(r: Rand, rounds: readonly FightRoundV3[], split: boolean, w: number): { cards: [number, number][]; split?: true } {
  const scored = rounds.map((rd) => scoreRound(rd.events));
  const J = CHOG_V7.judges;
  const judge = (): [number, number] => {
    const t: [number, number] = [0, 0];
    for (const s of scored) {
      const u = r.u();
      const x = r.u();
      if (s.close && u < J.even) {
        t[0] += 10;
        t[1] += 10;
        continue;
      }
      const other = !s.kd && u < (s.close ? J.flipClose : s.margin <= J.narrow ? J.flipNarrow : 0);
      const to = other ? 1 - s.win : s.win;
      const wide = !other && (s.kd ? x >= J.kdTen9 : s.margin >= J.lopsided && x < J.lopsidedTen8);
      t[to] += 10;
      t[1 - to] += wide ? 8 : 9;
    }
    return t;
  };
  /** one judge's card for `side`, or null when these rounds won't give one */
  const cardFor = (side: number): [number, number] | null => {
    for (let k = 0; k < J.tries; k++) {
      const c = judge();
      if (c[side] > c[1 - side]) return c;
    }
    return null;
  };
  const dissentAt = r.int(0, 1);
  for (let k = 0; k < J.tries; k++) {
    const dissent = split ? cardFor(1 - w) : null;
    const cards = [cardFor(w), cardFor(w), cardFor(w)];
    if (dissent) cards[dissentAt] = dissent;
    if (cards.some((c) => !c)) break;
    const set = cards as [number, number][];
    if (new Set(set.map((c) => c.join())).size === 1) continue;
    return { cards: set, ...(dissent ? { split: true as const } : {}) };
  }
  return cardsOf(r, rounds, split, w);
}

/** a v6 decision's cards, scored from the rounds as fought: v5's rule (fightScriptV3) exactly */
function cardsOf(r: Rand, rounds: readonly FightRoundV3[], split: boolean, w: number): { cards: [number, number][]; split?: true } {
  const l = 1 - w;
  const scored = rounds.map((rd) => scoreRound(rd.events));
  const total = (flips: ReadonlySet<number>): [number, number] => {
    const t: [number, number] = [0, 0];
    scored.forEach((s, i) => {
      const sc = flips.has(i) ? ([s.score[1], s.score[0]] as const) : s.score;
      t[0] += sc[0];
      t[1] += sc[1];
    });
    return t;
  };
  const forW = (c: [number, number]) => c[w] > c[l];
  const forL = (c: [number, number]) => c[l] > c[w];
  let cards: [number, number][] = [];
  let isSplit = false;
  if (split) {
    const close = scored.findIndex((s) => s.close && s.win === w);
    const dissent = close >= 0 ? total(new Set([close])) : null;
    if (dissent && forL(dissent) && forW(total(new Set()))) {
      const at = r.int(0, 1);
      const fair = total(new Set());
      cards = [fair, fair];
      cards.splice(at, 0, dissent);
      isSplit = true;
    }
  }
  if (!isSplit) {
    for (let j = 0; j < 3; j++) {
      const flips = new Set<number>();
      scored.forEach((s, i) => {
        if (!s.close || !r.chance(0.35)) return;
        flips.add(i);
        if (!forW(total(flips))) flips.delete(i);
      });
      cards.push(total(flips));
    }
    if (!cards.every(forW)) cards = [total(new Set()), total(new Set()), total(new Set())];
  }
  return { cards, ...(isSplit ? { split: true as const } : {}) };
}

/**
 * One v6 round: buildRoundV3's round with each fighter's moves drawn from its specialty, then one
 * more trim (top-rope moves come down to plain flying ones) so a round never runs past its bell:
 * every round to the bell is exactly CHOG_V3.roundMs, a stopped one shorter.
 */
function buildRoundV6(r: Rand, pl: RoundPlanV3, story: FightStory, ri: number, w: number, S: readonly [ChogStyleV6, ChogStyleV6]): FightRoundV3 {
  const l = 1 - w;
  const press = PRESSURE[story][ri];
  const bias = (by: number) => (by === w ? press : -press) * 0.35;
  /** who has the upper hand this round */
  const upper = press >= 0 ? w : l;
  const units: UnitV3[] = [];
  const finish: FightEventV3[] = [];
  const recover = (): FightEventV3 => ({ k: "circle", at: 0, d: r.int(700, 1000) });
  const nearFall = (by: number, p: number): FightEventV3[] => {
    if (!r.chance(p)) return [];
    const count = r.chance(0.6) ? 2 : 1;
    return [{ k: "pin", at: 0, d: pinBeatMs(count), by, count }];
  };
  const keyOf = (by: number) => Math.min(0.97, Math.max(0.02, r.u() + bias(by) * (r.u() * 2)));
  const tdBeat = (by: number, kind: TakedownKind, out: "hit" | "stuffed", dmg: number): FightEventV3 => ({ k: "takedown", at: 0, d: TAKEDOWN_MS[kind] + r.int(0, 150) - (out === "stuffed" ? 100 : 0), by, kind, out, dmg });
  /** a flying move: off the TOP rope (the corner, the climb, the leap: a longer beat) as often as `by`'s specialty goes up there, else off the ropes */
  const flyBeat = (by: number, kind: FlyingKind, out: StrikeOutcome, dmg: number, extra: { down?: true; ko?: true } = {}): FightEventV3 =>
    r.chance(S[by].top)
      ? { k: "flying", at: 0, d: r.int(CHOG_V6.topMs[0], CHOG_V6.topMs[1]), by, kind, out, dmg, ...extra, top: true }
      : { k: "flying", at: 0, d: r.int(CHOG_V6.flyMs[0], CHOG_V6.flyMs[1]), by, kind, out, dmg, ...extra };
  const groundBeat = (by: number, dmg: number): FightEventV3 => {
    const n = r.int(2, 4);
    return { k: "ground", at: 0, d: 1200 + n * 180 + r.int(0, 200), by, dmg, n };
  };

  for (const by of [w, l]) {
    const P = S[by];
    let left = pl.deal[by];
    const other = 1 - by;
    const take = (lo: number, hi: number) => Math.min(left, r.int(lo, hi));
    // the finish (the winner's, the last round of a KO or a pin) takes its damage first
    if (pl.finish && by === w) {
      if (pl.finish.how === "ko") {
        const ko = pl.finish.dmg;
        left -= ko;
        if (pl.finish.flying) {
          // staggered, then the dive (off the top, for a high-flyer)
          const kind = r.pick(FLYING_KINDS);
          if (left >= 4) {
            const dmg = take(4, 9);
            left -= dmg;
            const k = r.pick(["hook", "slam"] as const);
            finish.push(strike(w, k, "hit", dmg, STRIKE_MS[k]));
          }
          finish.push(flyBeat(w, kind, "hit", ko, { ko: true }));
        } else {
          const fl = left >= 6 ? landedV6(r, r.int(2, 3), Math.min(left, r.int(8, 16)), P.blows) : [];
          for (const h of fl) left -= h.dmg;
          fl.forEach((h, j) => finish.push(strike(w, h.kind, "hit", h.dmg, j ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], { combo: j })));
          const kind = weighted(r, P.koBlow);
          finish.push(strike(w, kind, "hit", ko, STRIKE_MS[kind] + 260, { ko: true, ...(fl.length ? { combo: fl.length } : {}) }));
        }
      } else {
        // a big move (the specialty's: a throw, a slam, a dive off the top), maybe ground-and-pound, the cover and the three
        const fly = r.chance(P.pinFly);
        if (left >= 14 && r.chance(0.55)) {
          const dmg = take(4, 9);
          left -= dmg;
          const k = r.pick(["hook", "kick", "jab"] as const);
          finish.push(strike(w, k, "hit", dmg, STRIKE_MS[k]));
        }
        if (fly) {
          const kind = r.pick(FLYING_KINDS);
          const dmg = Math.max(1, take(FLYING_DMG[kind][0], FLYING_DMG[kind][1]));
          left -= dmg;
          finish.push(flyBeat(w, kind, "hit", dmg));
        } else {
          const kind = weighted(r, P.pinMove);
          const dmg = Math.max(1, take(TAKEDOWN_DMG[kind][0], TAKEDOWN_DMG[kind][1]));
          left -= dmg;
          finish.push(tdBeat(w, kind, "hit", dmg));
          if (left >= 5 && r.chance(P.gnp)) {
            const g = take(GROUND_DMG[0], GROUND_DMG[1]);
            left -= g;
            finish.push(groundBeat(w, g));
          }
        }
        finish.push({ k: "pin", at: 0, d: pinBeatMs(3), by: w, count: 3 });
      }
    }
    // the round's knockdown: its specialty's big blow, or a dive
    if (pl.kd && pl.kd.by === by && left >= pl.kd.dmg) {
      left -= pl.kd.dmg;
      const count = r.int(3, 7);
      const beats: FightEventV3[] = [];
      if (r.chance(P.kdFly)) beats.push(flyBeat(by, r.pick(FLYING_KINDS), "hit", pl.kd.dmg, { down: true }));
      else {
        if (r.chance(0.6)) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
        const kind = weighted(r, P.koBlow);
        beats.push(strike(by, kind, "hit", pl.kd.dmg, STRIKE_MS[kind] + 120, { down: true, ...(beats.length ? { combo: 1 } : {}) }));
      }
      beats.push({ k: "down", at: 0, d: 900 + count * 560, by: other, count });
      if (r.chance(0.45)) beats.push({ k: "taunt", at: 0, d: r.int(1000, 1400), by });
      units.push({ key: 0.25 + 0.5 * r.u(), beats });
    }
    // wrestling: a takedown or a throw, maybe ground-and-pound, maybe a cover that's kicked out of
    const wrestle = () => {
      let chains = left >= P.chainMin && r.chance(P.chains[0]) ? 1 : 0;
      if (left >= 28 && r.chance(P.chains[1])) chains++;
      if (left >= 50 && r.chance(P.chains[2])) chains++;
      for (let c = 0; c < chains; c++) {
        const kind = weighted(r, P.takedowns);
        if (left < TAKEDOWN_DMG[kind][0]) break;
        const beats: FightEventV3[] = [];
        if (r.chance(0.25)) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab));
        const dmg = take(TAKEDOWN_DMG[kind][0], TAKEDOWN_DMG[kind][1]);
        left -= dmg;
        beats.push(tdBeat(by, kind, "hit", dmg));
        if (left >= GROUND_DMG[0] && r.chance(P.gnp)) {
          const g = take(GROUND_DMG[0], GROUND_DMG[1]);
          left -= g;
          beats.push(groundBeat(by, g));
        }
        beats.push(...nearFall(by, pl.finish?.how === "pin" ? P.cover + 0.1 : P.cover), recover());
        units.push({ key: keyOf(by), beats });
      }
    };
    // flying moves (a miss is a wipeout: no damage)
    const dive = () => {
      let n = left >= 9 && r.chance(by === upper ? P.fly[0] : P.fly[1]) ? 1 : 0;
      if (n && r.chance(P.fly2)) n++;
      for (let k = 0; k < n && left >= 9; k++) {
        const kind = r.pick(FLYING_KINDS);
        const hit = r.chance(P.flyLand);
        const dmg = hit ? take(FLYING_DMG[kind][0], FLYING_DMG[kind][1]) : 0;
        left -= dmg;
        const beats: FightEventV3[] = [flyBeat(by, kind, hit ? "hit" : r.chance(0.5) ? "miss" : "dodge", dmg)];
        if (hit) beats.push(...nearFall(by, P.cover));
        beats.push(recover());
        units.push({ key: keyOf(by), beats });
      }
    };
    // what it goes for first gets the round's damage first: a high-flyer flies, the rest wrestle first
    if (P.fly[0] > P.chains[0]) {
      dive();
      wrestle();
    } else {
      wrestle();
      dive();
    }
    // the other one shoots, this one sprawls (or ducks it) and makes it pay
    if (r.chance(P.sprawl)) {
      const beats: FightEventV3[] = [tdBeat(other, weighted(r, shotOdds(S[other].takedowns, ["double-leg", "spear", "suplex"])) as TakedownKind, "stuffed", 0)];
      if (left >= 4 && r.chance(0.6)) {
        const k = r.pick(["hook", "jab", "kick"] as const);
        const dmg = take(NOMINAL[k][0], NOMINAL[k][1]);
        left -= dmg;
        beats.push(strike(by, k, "hit", dmg, STRIKE_MS[k]));
      }
      units.push({ key: keyOf(by), beats });
    }
    // the rest is strikes: singles and combinations, as many and as heavy as its specialty throws them
    const hits = landedV6(r, left > 0 ? Math.max(1, Math.min(10, Math.round(left / P.perBlow))) : 0, left, P.blows);
    for (let i = 0; i < hits.length; ) {
      const len = r.chance(P.combo) ? Math.min(hits.length - i, r.int(2, 3)) : 1;
      const beats: FightEventV3[] = [];
      const lead = len > 1 && r.chance(0.35);
      if (lead) beats.push(strike(by, "jab", "block", 0, COMBO_MS.jab, { combo: 0 }));
      for (let j = 0; j < len; j++) {
        const h = hits[i + j];
        const c = beats.length;
        beats.push(strike(by, h.kind, "hit", h.dmg, c > 0 ? COMBO_MS[h.kind] : STRIKE_MS[h.kind], len > 1 || lead ? { combo: c } : {}));
      }
      if (len === 1 && r.chance(0.3)) beats.unshift(strike(other, r.pick(["jab", "hook"] as const), "dodge", 0, STRIKE_MS.hook));
      units.push({ key: keyOf(by), beats });
      i += len;
    }
  }
  units.sort((a, b) => a.key - b.key);
  const open: FightEventV3 = { k: "circle", at: 0, d: r.int(900, 1500) };
  const length = (): number => open.d + units.reduce((a, u) => a + beatsMs(u.beats), 0) + beatsMs(finish);
  const { roundMs } = CHOG_V3;
  const room = pl.finish ? roundMs - 300 : roundMs - 1500;
  // too much for the round: drop what deals no damage, then merge strikes (v5's trim)
  for (const drop of [(e: FightEventV3) => e.k === "strike" && e.dmg === 0 && !e.down, (e: FightEventV3) => e.k === "pin" || e.k === "taunt", (e: FightEventV3) => e.k === "takedown" && e.out === "stuffed"]) {
    for (const u of units) {
      if (length() <= room) break;
      const i = u.beats.findIndex(drop);
      if (i >= 0 && u.beats.length > 1) u.beats.splice(i, 1);
    }
  }
  type Dealt = Extract<FightEventV3, { k: "strike" | "takedown" | "ground" | "flying" }>;
  const carries = (b: FightEventV3, by: number): b is Dealt => (b.k === "strike" || b.k === "flying" || b.k === "takedown" || b.k === "ground") && (b.k === "ground" || b.out === "hit") && b.by === by && !("down" in b && b.down) && !("ko" in b && b.ko);
  const dealtBy = (bs: readonly FightEventV3[], by: number) => bs.reduce((a, b) => a + (carries(b, by) ? b.dmg : 0), 0);
  const plain = (u: UnitV3) => u.beats.every((b) => b.k === "strike");
  while (length() > room) {
    const order = [...units.keys()].filter((k) => !units[k].beats.some((b) => (b.k === "strike" || b.k === "flying") && (b.down || b.ko))).sort((a, b) => Number(plain(units[b])) - Number(plain(units[a])));
    let folded = false;
    for (const k of order) {
      const rest = [...units.flatMap((x, j) => (j === k ? [] : x.beats)), ...finish];
      const into = [0, 1].map((by) => (dealtBy(units[k].beats, by) ? rest.filter((b): b is Dealt => carries(b, by)).sort((a, b) => a.dmg - b.dmg)[0] : undefined));
      if ([0, 1].some((by) => dealtBy(units[k].beats, by) > 0 && !into[by])) continue;
      for (const by of [0, 1]) if (into[by]) into[by]!.dmg += dealtBy(units[k].beats, by);
      units.splice(k, 1);
      folded = true;
      break;
    }
    if (!folded) break;
  }
  // v6: still too long (top-rope moves are long beats): bring them down off the top, the round's
  // first and the finish's last, until it fits (with every top-rope move down it always does)
  for (const b of [...units.flatMap((u) => u.beats), ...finish]) {
    if (length() <= room) break;
    if (b.k === "flying" && b.top) {
      b.d = CHOG_V6.plainFlyMs;
      delete b.top;
    }
  }
  let used = length();
  const target = pl.finish ? Math.max(used, Math.min(room, pl.target)) : Math.max(used, roundMs);
  // fill: what lands nothing, as the one pressing throws it (its specialty's mix; slipped more often against a fighter who evades)
  const fillers: FightEventV3[][] = [];
  let clinches = 0;
  const presserOf = () => (r.u() < 0.5 + press * 0.4 ? w : l);
  while (target - used >= 1500) {
    const by = presserOf();
    const F = S[by].filler;
    const x = weighted(r, { ...F, dodge: F.dodge * S[1 - by].evade, clinch: clinches < 2 ? F.clinch : 0 });
    let bs: FightEventV3[];
    if (x === "block") {
      const kind = r.pick(KINDS);
      const two = r.chance(0.35);
      bs = [strike(by, kind, "block", 0, STRIKE_MS[kind], two ? { combo: 0 } : {})];
      if (two) bs.push(strike(by, r.pick(["jab", "hook"] as const), "block", 0, COMBO_MS.hook, { combo: 1 }));
    } else if (x === "dodge") {
      const kind = r.pick(["jab", "hook", "hook", "kick"] as const);
      bs = [strike(by, kind, "dodge", 0, STRIKE_MS[kind])];
    } else if (x === "miss") {
      const kind = r.pick(["hook", "slam", "kick"] as const);
      bs = [strike(by, kind, "miss", 0, STRIKE_MS[kind] + 80)];
    } else if (x === "clinch") {
      clinches++;
      bs = [{ k: "clinch", at: 0, d: r.int(1700, 2500), by }];
    } else if (x === "shot") {
      bs = [tdBeat(by, weighted(r, shotOdds(S[by].takedowns, ["double-leg", "spear"])) as TakedownKind, "stuffed", 0)];
    } else if (x === "fly") {
      bs = [flyBeat(by, r.pick(FLYING_KINDS), r.chance(0.5) ? "miss" : "dodge", 0), recover()];
    } else {
      bs = [{ k: "circle", at: 0, d: r.int(700, 1400) }];
    }
    const bl = beatsMs(bs);
    if (used + bl > target - 400) break;
    used += bl;
    fillers.push(bs);
  }
  const seq: FightEventV3[][] = units.map((u) => u.beats);
  for (const f of fillers) seq.splice(r.int(0, seq.length), 0, f);
  const rest = target - used;
  if (rest >= 500) seq.push([{ k: "circle", at: 0, d: rest }]);
  else open.d += rest;
  const flat: FightEventV3[] = [];
  for (const e of [open, ...seq.flat(), ...finish]) {
    const prev = flat[flat.length - 1];
    if (prev && prev.k === "circle" && e.k === "circle") prev.d += e.d;
    else flat.push(e);
  }
  let t = 0;
  for (const e of flat) {
    e.at = t;
    t += e.d;
  }
  return { ms: t, events: flat };
}

/** v1 fight generator, kept so a round settled before v2 can be re-derived exactly */
export function fightScriptV1(bytes: Uint8Array, winner: number): FightScriptV1 {
  const next = stream(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
  const hp: [number, number] = [100, 100];
  const blows: Blow[] = [];
  const loser = 1 - winner;
  for (let n = 0; n < 40 && hp[loser] > 0; n++) {
    let by = next() % 100 < 60 ? winner : loser;
    if (by === loser && hp[winner] <= 18) by = winner;
    const kind = KINDS[next() % KINDS.length];
    const base = kind === "jab" ? 8 : kind === "hook" ? 13 : kind === "kick" ? 16 : 22;
    let power = base + (next() % 7);
    const target = 1 - by;
    if (target === winner) power = Math.min(power, hp[winner] - 6);
    if (power <= 0) continue;
    hp[target] = Math.max(0, hp[target] - power);
    blows.push({ by, power, kind });
  }
  if (hp[loser] > 0) {
    blows.push({ by: winner, power: hp[loser], kind: "slam" });
    hp[loser] = 0;
  }
  return { kind: "fight", blows, hp };
}

/* ── races (v2) ───────────────────────────────────────────────────────────────────────────── */

/** cosine interpolation through control values at evenly spaced split indices */
function curve(ctrl: number[], k: number, n: number): number {
  const x = (k / n) * (ctrl.length - 1);
  const i = Math.min(ctrl.length - 2, Math.floor(x));
  const f = x - i;
  const s = (1 - Math.cos(f * Math.PI)) / 2;
  return ctrl[i] * (1 - s) + ctrl[i + 1] * s;
}

/**
 * A race the winner wins, three laps long: the field leaves together and runs as a pack through
 * lap 1, a front-runner (never the winner) breaks clear in lap 2, and the winner, sitting back,
 * surges through the last lap to win going away (at least ~1% of the distance clear at the line:
 * a couple of lengths on the oval, never a photo finish).
 *
 * Each lane's split k (of N) is at time F·k/N + offset(k): F is its finish time, the offset a
 * smooth curve that is 0 at the start and the finish (negative = ahead of its average pace).
 */
export function raceScript(bytes: Uint8Array, winner: number, field: number): RaceScript {
  const r = rand(bytes);
  const { laps, splitsPerLap } = RACE_FORMAT;
  const N = laps * splitsPerLap;
  const rest = Array.from({ length: field }, (_, i) => i).filter((i) => i !== winner);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const order = [winner, ...rest];
  // finish times by place: a clear gap to second, then the pack strings out
  const finish: number[] = [1];
  finish.push(1 + 0.011 + r.u() * 0.009);
  for (let p = 2; p < field; p++) finish.push(finish[p - 1] + 0.006 + r.u() * 0.016);
  // the decoy: someone from places 2–4 who leads mid-race and fades
  const decoyPlace = Math.min(field - 1, r.int(1, 3));
  // 9 control points (every lap/3): 0 at the start and at the finish
  const ctrlFor = (place: number): number[] => {
    const c = Array.from({ length: 9 }, () => (r.u() - 0.5) * 0.016);
    c[1] *= 0.5; // the pack in lap 1
    c[2] *= 0.6;
    if (place === 0) {
      // sits in behind, then the late surge
      const back = 0.022 + r.u() * 0.014;
      c[3] = back * 0.55;
      c[4] = back * 0.85;
      c[5] = back;
      c[6] = back * (0.85 + r.u() * 0.15);
      c[7] = back * 0.45;
    } else if (place === decoyPlace) {
      const go = -(0.03 + r.u() * 0.015);
      c[2] = go * 0.4;
      c[3] = go * 0.85;
      c[4] = go;
      c[5] = go * 0.95;
      c[6] = go * 0.7;
      c[7] = go * 0.3;
    }
    c[0] = 0;
    c[8] = 0;
    return c;
  };
  const splits: number[][] = Array.from({ length: field }, () => []);
  order.forEach((lane, place) => {
    const F = finish[place];
    const c = ctrlFor(place);
    let prev = 0;
    const min = (F / N) * 0.55;
    for (let k = 1; k <= N; k++) {
      let t = (F * k) / N + curve(c, k, N);
      if (k === N) t = F;
      t = Math.max(t, prev + min);
      prev = t;
      splits[lane].push(Math.round(t * 10000) / 10000);
    }
    // the floor above can push the last split past F; pull it back so the order holds
    splits[lane][N - 1] = Math.round(F * 10000) / 10000;
  });
  return { kind: "race", v: 2, laps, order, splits };
}

/**
 * How often each v3 race shape is drawn (out of 100). The draw comes from the round's own script
 * bytes, after the order and finish times, so it never depends on the lineup, the odds or who wins.
 */
export const RACE_SHAPE_ODDS: Readonly<Record<RaceShape, number>> = { wire: 20, stalk: 28, closer: 34, duel: 18 };

/**
 * v3 races (Derby rounds from LIVE.raceV3At on): the same order and finish times as v2 (so the
 * same places, margins and show length), run one of four ways:
 *  - wire    the winner goes to the front early and holds on; a closer from places 2–4 runs on late
 *            but never gets there
 *  - stalk   a pacesetter from places 2–4 leads early; the winner sits handy and takes over in lap 2–3
 *  - closer  the v2 race: a front-runner leads mid-race and fades, the winner comes from behind
 *  - duel    the winner and a rival race together clear of the rest, the lead swapping, until the
 *            winner pulls away in the last furlong
 * So the leader after lap 1 wins about three races in ten, and nobody can tell which race it is
 * before the off: the shape is in the secret script bytes, revealed with the seed after betting.
 */
export function raceScriptV3(bytes: Uint8Array, winner: number, field: number): RaceScript {
  const r = rand(bytes);
  const { laps, splitsPerLap } = RACE_FORMAT;
  const N = laps * splitsPerLap;
  // the order and finish times: exactly v2's draws
  const rest = Array.from({ length: field }, (_, i) => i).filter((i) => i !== winner);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const order = [winner, ...rest];
  const finish: number[] = [1];
  finish.push(1 + 0.011 + r.u() * 0.009);
  for (let p = 2; p < field; p++) finish.push(finish[p - 1] + 0.006 + r.u() * 0.016);
  // how the race is run
  let roll = r.u() * 100;
  let shape: RaceShape = "closer";
  for (const k of Object.keys(RACE_SHAPE_ODDS) as RaceShape[]) {
    if (roll < RACE_SHAPE_ODDS[k]) {
      shape = k;
      break;
    }
    roll -= RACE_SHAPE_ODDS[k];
  }
  // the rival from places 2–4: the closer that falls short (wire), the pacesetter (stalk), the
  // front-runner that fades (closer), the other half of the duel (duel)
  const rivalPlace = Math.min(field - 1, r.int(1, 3));
  // 9 control points (every lap/3), negative = ahead of the lane's own average pace
  const noise = (): number[] => {
    const c = Array.from({ length: 9 }, () => (r.u() - 0.5) * 0.016);
    c[1] *= 0.5; // the pack in lap 1
    c[2] *= 0.6;
    return c;
  };
  const shaped = (c: number[], m: number, w: number[]) => w.forEach((f, i) => (c[i + 1] = m * f));
  let winnerCtrl: number[] = [];
  const ctrlFor = (place: number): number[] => {
    const c = noise();
    if (place === 0) {
      if (shape === "wire") shaped(c, -(0.014 + r.u() * 0.008), [0.55, 0.85, 1, 1, 0.9, 0.7, 0.35]);
      else if (shape === "stalk") shaped(c, -(0.012 + r.u() * 0.008), [0.15, 0.3, 0.45, 0.8, 1, 0.85, 0.45]);
      else if (shape === "closer") {
        const back = 0.022 + r.u() * 0.014;
        const k = 0.85 + r.u() * 0.15;
        [0.55, 0.85, 1, k, 0.45].forEach((f, i) => (c[i + 3] = back * f)); // lap 1 stays in the pack
      } else shaped(c, -(0.016 + r.u() * 0.008), [0.4, 0.75, 1, 1, 1, 1, 0.55]);
      winnerCtrl = c;
    } else if (place === rivalPlace) {
      if (shape === "wire") shaped(c, 0.012 + r.u() * 0.01, [0, 0.5, 0.8, 1, 1, 0.8, 0.35]);
      else if (shape === "stalk") shaped(c, -(0.026 + r.u() * 0.014), [0.4, 0.8, 1, 0.95, 0.7, 0.4, 0.15]);
      else if (shape === "closer") {
        const go = -(0.03 + r.u() * 0.015);
        [0.4, 0.85, 1, 0.95, 0.7, 0.3].forEach((f, i) => (c[i + 2] = go * f)); // lap 1 stays in the pack
      }
      else {
        // level with the winner's line, the lead swapping, the winner a nose up or down into the last furlong
        // d > 0: the rival is ahead at that point; it swaps over two or three times
        const behind = finish[place] - 1;
        const first = r.chance(0.5) ? 1 : -1;
        const swing = [0, first, first, -first, -first, first, first, r.chance(0.5) ? 1 : -1];
        for (let i = 1; i <= 7; i++) c[i] = winnerCtrl[i] - behind * (i / 8) - swing[i] * (0.0015 + r.u() * 0.0025) * (i === 1 ? 0.4 : 1);
      }
    }
    c[0] = 0;
    c[8] = 0;
    return c;
  };
  const splits: number[][] = Array.from({ length: field }, () => []);
  order.forEach((lane, place) => {
    const F = finish[place];
    const c = ctrlFor(place);
    let prev = 0;
    const min = (F / N) * 0.55;
    for (let k = 1; k <= N; k++) {
      let t = (F * k) / N + curve(c, k, N);
      if (k === N) t = F;
      t = Math.max(t, prev + min);
      prev = t;
      splits[lane].push(Math.round(t * 10000) / 10000);
    }
    splits[lane][N - 1] = Math.round(F * 10000) / 10000;
  });
  return { kind: "race", v: 3, laps, shape, order, splits };
}

/**
 * v4: how likely each shape is, given the WINNER's running style (out of 100). A front-runner
 * mostly makes all, a closer mostly comes late; any of them can win any way. The winner is drawn
 * first and in secret, so this tells nobody anything before the off.
 */
export const RACE_SHAPE_ODDS_V4: Readonly<Record<RunStyle, Readonly<Record<RaceShape, number>>>> = {
  front: { wire: 44, stalk: 22, closer: 12, duel: 22 },
  stalker: { wire: 16, stalk: 44, closer: 18, duel: 22 },
  closer: { wire: 6, stalk: 18, closer: 60, duel: 16 },
};

/** what sets one version of the stable race apart from another: how far apart the runners are, as fractions of the run */
interface StableRace {
  readonly v: 4 | 8;
  readonly maxSpread: number;
  /** × every lead and run: how far the runners get from their average pace */
  readonly leads: number;
  /** × the gaps at the finish */
  readonly gaps: number;
  /** × a photo's winning margin, and the late surge into it */
  readonly nose: number;
  /** splits are rounded to 1 / grain */
  readonly grain: number;
}

const RACE_V4: StableRace = { v: 4, maxSpread: DERBY_V4.maxSpread, leads: 1, gaps: 1, nose: 1, grain: 100_000 };
const RACE_V5: StableRace = { v: 8, maxSpread: DERBY_V5.maxSpread, leads: DERBY_V5.leads, gaps: DERBY_V5.gaps, nose: DERBY_V5.nose, grain: 1_000_000 };

/** a v4 race: Derby rounds from LIVE.derbyV4.at */
export const raceScriptV4 = (bytes: Uint8Array, winner: number, field: number, styles: readonly RunStyle[]): RaceScript =>
  stableRace(bytes, winner, field, styles, RACE_V4);

/**
 * a Derby v5 race (script version 8; 5–7 are Chog's): Derby rounds from LIVE.derbyV5.at. v4's race
 * on an oval 1.5 × as long, the leads and gaps scaled so the pack runs as close as it did
 */
export const raceScriptV5 = (bytes: Uint8Array, winner: number, field: number, styles: readonly RunStyle[]): RaceScript =>
  stableRace(bytes, winner, field, styles, RACE_V5);

/**
 * The stable race, v4 on (at v4's settings every factor is 1, so v4 rounds re-derive exactly):
 * 2–10 runners on the bigger track (DERBY_V4.runMs; raceScriptV5 is the same race over the v5 oval).
 * Like v3, from the round's own script bytes (never the winner's), but:
 *  - the field finishes within DERBY_V4.maxSpread of the winner, and about one race in six is a
 *    photo (DERBY_V4.photo): a nose or a short head;
 *  - the shape follows the winner's running style (RACE_SHAPE_ODDS_V4), and everyone else runs to
 *    theirs: front-runners show early and tire, closers sit last and come with a late run, so the
 *    form guide's styles are how they really race;
 *  - in a photo the runner-up comes with a late surge to the winner's girth.
 */
function stableRace(bytes: Uint8Array, winner: number, field: number, styles: readonly RunStyle[], T: StableRace): RaceScript {
  const r = rand(bytes);
  const { laps, splitsPerLap } = RACE_FORMAT;
  const N = laps * splitsPerLap;
  const styleOf = (lane: number): RunStyle => styles[lane] ?? "stalker";
  const rest = Array.from({ length: field }, (_, i) => i).filter((i) => i !== winner);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const order = [winner, ...rest];
  const photo = field > 1 && r.u() < DERBY_V4.photo;
  const gaps: number[] = [];
  for (let p = 2; p < field; p++) gaps.push((0.004 + r.u() * 0.016) * T.gaps);
  // a photo: a nose to a short head (≈ 0.03–0.17 m at the line); otherwise a clear win, 0.6–2% of
  // the run behind: on the v4 track (about 405 lengths) that is about 2 lengths or more (the least ≈ 2.1)
  const gap1 = photo ? (0.0001 + r.u() * 0.00055) * T.nose : (0.006 + r.u() * 0.014) * T.gaps;
  const behind = gaps.reduce((a, g) => a + g, 0);
  const room = T.maxSpread - gap1;
  const scale = behind > room ? room / behind : 1;
  const finish: number[] = [1];
  if (field > 1) finish.push(1 + gap1);
  for (let p = 2; p < field; p++) finish.push(finish[p - 1] + gaps[p - 2] * scale);
  // how the race is run, from the winner's style
  const odds = RACE_SHAPE_ODDS_V4[styleOf(winner)];
  let roll = r.u() * 100;
  let shape: RaceShape = "closer";
  for (const k of Object.keys(odds) as RaceShape[]) {
    if (roll < odds[k]) {
      shape = k;
      break;
    }
    roll -= odds[k];
  }
  // the rival from places 2–4, preferring the style its part calls for: a front-runner to set the
  // pace (stalk) or to lead and fade (closer), a closer to run on (wire); in a photo the runner-up
  const drawn = Math.min(field - 1, r.int(1, 3));
  const want: RunStyle | null = shape === "stalk" || shape === "closer" ? "front" : shape === "wire" ? "closer" : null;
  let rivalPlace = drawn;
  if (want && field > 2) {
    const near = [drawn, drawn - 1, drawn + 1, drawn - 2, drawn + 2].filter((p) => p >= 1 && p <= Math.min(3, field - 1));
    const hit = near.find((p) => styleOf(order[p]) === want);
    if (hit !== undefined) rivalPlace = hit;
  }
  if (photo && shape !== "duel") rivalPlace = 1;
  const noise = (): number[] => {
    const c = Array.from({ length: 9 }, () => (r.u() - 0.5) * 0.016 * T.leads);
    c[1] *= 0.5;
    c[2] *= 0.6;
    return c;
  };
  const shaped = (c: number[], m: number, w: number[]) => w.forEach((f, i) => (c[i + 1] = m * T.leads * f));
  // a runner's own way of going (everyone but the winner and the rival): negative = ahead of its average pace
  const STYLE_BIAS: Record<RunStyle, number[]> = {
    front: [0, -0.5, -0.9, -1, -0.7, -0.2, 0.35, 0.5, 0],
    stalker: [0, -0.15, -0.3, -0.3, -0.2, 0, 0.1, 0.1, 0],
    closer: [0, 0.5, 0.9, 1, 0.8, 0.4, -0.1, -0.4, 0],
  };
  let winnerCtrl: number[] = [];
  const ctrlFor = (place: number): number[] => {
    const c = noise();
    if (place === 0) {
      if (shape === "wire") shaped(c, -(0.014 + r.u() * 0.008), [0.55, 0.85, 1, 1, 0.9, 0.7, 0.35]);
      else if (shape === "stalk") shaped(c, -(0.012 + r.u() * 0.008), [0.15, 0.3, 0.45, 0.8, 1, 0.85, 0.45]);
      else if (shape === "closer") {
        const back = (0.022 + r.u() * 0.014) * T.leads;
        const k = 0.85 + r.u() * 0.15;
        [0.55, 0.85, 1, k, 0.45].forEach((f, i) => (c[i + 3] = back * f));
      } else shaped(c, -(0.016 + r.u() * 0.008), [0.4, 0.75, 1, 1, 1, 1, 0.55]);
      winnerCtrl = c;
    } else if (place === rivalPlace) {
      if (photo && shape !== "duel") {
        // sits off the pace, then a late surge that just fails: level with the winner's line into the last furlong
        const gap = finish[place] - 1;
        const back = (0.01 + r.u() * 0.01) * T.leads;
        [0.4, 0.8, 1, 1, 0.7, 0.2].forEach((f, i) => (c[i + 1] = back * f));
        c[7] = winnerCtrl[7] - gap * (7 / 8) + (0.0012 + r.u() * 0.0015) * T.nose;
      } else if (shape === "wire") shaped(c, 0.012 + r.u() * 0.01, [0, 0.5, 0.8, 1, 1, 0.8, 0.35]);
      else if (shape === "stalk") shaped(c, -(0.026 + r.u() * 0.014), [0.4, 0.8, 1, 0.95, 0.7, 0.4, 0.15]);
      else if (shape === "closer") {
        const go = -(0.03 + r.u() * 0.015) * T.leads;
        [0.4, 0.85, 1, 0.95, 0.7, 0.3].forEach((f, i) => (c[i + 2] = go * f));
      } else {
        const gap = finish[place] - 1;
        const first = r.chance(0.5) ? 1 : -1;
        const swing = [0, first, first, -first, -first, first, first, r.chance(0.5) ? 1 : -1];
        for (let i = 1; i <= 7; i++) c[i] = winnerCtrl[i] - gap * (i / 8) - swing[i] * (0.0015 + r.u() * 0.0025) * T.leads * (i === 1 ? 0.4 : 1);
      }
    } else {
      const amp = (0.008 + r.u() * 0.008) * T.leads;
      STYLE_BIAS[styleOf(order[place])].forEach((f, i) => (c[i] += amp * f));
    }
    c[0] = 0;
    c[8] = 0;
    return c;
  };
  const splits: number[][] = Array.from({ length: field }, () => []);
  order.forEach((lane, place) => {
    const F = finish[place];
    const c = ctrlFor(place);
    let prev = 0;
    const min = (F / N) * 0.55;
    for (let k = 1; k <= N; k++) {
      let t = (F * k) / N + curve(c, k, N);
      if (k === N) t = F;
      t = Math.max(t, prev + min);
      prev = t;
      splits[lane].push(Math.round(t * T.grain) / T.grain);
    }
    splits[lane][N - 1] = Math.round(F * T.grain) / T.grain;
  });
  return { kind: "race", v: T.v, laps, shape, photo, order, splits };
}

/** v1 race generator (8 splits, one dash), kept so a round settled before v2 can be re-derived */
export function raceScriptV1(bytes: Uint8Array, winner: number, field: number): RaceScript {
  const next = stream(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
  const rest = Array.from({ length: field }, (_, i) => i).filter((i) => i !== winner);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const order = [winner, ...rest];
  const splits: number[][] = Array.from({ length: field }, () => []);
  order.forEach((lane, place) => {
    const finish = 1 + place * 0.035 + (next() % 20) / 1000;
    let acc = 0;
    const raw = Array.from({ length: 8 }, () => 0.7 + (next() % 600) / 1000);
    const sum = raw.reduce((a, x) => a + x, 0);
    for (const x of raw) {
      acc += (x / sum) * finish;
      splits[lane].push(Math.round(acc * 1000) / 1000);
    }
  });
  return { kind: "race", order, splits };
}
