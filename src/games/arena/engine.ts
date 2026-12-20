/**
 * Arena engine: commitment → lineup and odds, hash bytes → winner, winner → what a pick pays,
 * and the show script (blows or race splits) the scene plays back.
 *
 * Pure and isomorphic (no server-only, no node:crypto, no `@/` imports): the play route, the
 * browser verifier and the RTP sim run this exact code.
 */
import { ARENA_GAMES, DERBY_V4, DERBY_V4_ROSTER, FORM_SPREAD, MIN_MULTIPLIER, TARGET_RTP, type ArenaGameId, type Contestant, type RunStyle } from "./config";

export type Entrant = {
  id: string;
  name: string;
  colors: Contestant["colors"];
  owner?: string;
  /** integer weight: wins with probability weight / total */
  weight: number;
  /** what a 1-point pick on it returns on a win (stake included) */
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
 *  - the field is 2–10 runners (DERBY_V4.fieldOdds) drawn from DERBY_V4_ROSTER;
 *  - each runner's power is rating × condition (condition 0.65–1.35 this round, shown in the form
 *    guide); chances are proportional to power^k, one k per race, chosen so the strongest runner's
 *    chance lands on a target drawn in DERBY_V4.fav (40–60%; a match race 52–62%). Class tells: a
 *    small edge in power is a bigger edge in chance, and the favourite wins about 2–3 races in 5.
 *    k never exceeds 12 (if the top two are nearly level the favourite gets what k = 12 gives);
 *  - odds are exact as always: every pick returns ≤ TARGET_RTP (multiplierFor).
 */
export function lineupForDerbyV4(commitHash: string): Lineup {
  const b = hexBytes(commitHash.toLowerCase());
  const next = stream(((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0);
  const u = () => next() / 4294967296;
  // the field size
  let roll = next() % 100;
  let n = 6;
  for (const [k, w] of Object.entries(DERBY_V4.fieldOdds)) {
    if (roll < w) {
      n = Number(k);
      break;
    }
    roll -= w;
  }
  const pool = [...DERBY_V4_ROSTER];
  n = Math.max(2, Math.min(n, DERBY_V4.maxField, pool.length));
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
  // no runner is a hopeless 1,000-to-1 shot (the longest price is about ×64)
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

/** what a pick pays against the winner */
export function settle(lineup: Lineup, pick: number, stake: number, winner: number): Settlement {
  if (!Number.isInteger(pick) || pick < 0 || pick >= lineup.entrants.length) throw new Error(`bad pick ${pick}`);
  if (!Number.isInteger(winner) || winner < 0 || winner >= lineup.entrants.length) throw new Error(`bad winner ${winner}`);
  const multiplier = lineup.entrants[pick].multiplier;
  const win = pick === winner ? Math.floor(stake * multiplier) : 0;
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
  v: 2;
  story: FightStory;
  rounds: FightRound[];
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
  v?: 2 | 3 | 4;
  laps?: number;
  shape?: RaceShape;
  /** v4: decided by a nose or a short head */
  photo?: boolean;
  order: number[];
  splits: number[][];
};
export type Script = FightScript | RaceScript;
/** what a stored round may hold: a current script or a v1 fight */
export type AnyScript = Script | FightScriptV1;

/** a strike connects this far through its beat (the scenes' contact frame) */
export const HIT_AT = 0.45;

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

/**
 * v4 races (Derby rounds from LIVE.derbyV4.at): 2–10 runners on the bigger track (DERBY_V4.runMs).
 * Like v3, from the round's own script bytes (never the winner's), but:
 *  - the field finishes within DERBY_V4.maxSpread of the winner, and about one race in six is a
 *    photo (DERBY_V4.photo): a nose or a short head;
 *  - the shape follows the winner's running style (RACE_SHAPE_ODDS_V4), and everyone else runs to
 *    theirs: front-runners show early and tire, closers sit last and come with a late run, so the
 *    form guide's styles are how they really race;
 *  - in a photo the runner-up comes with a late surge to the winner's girth.
 */
export function raceScriptV4(bytes: Uint8Array, winner: number, field: number, styles: readonly RunStyle[]): RaceScript {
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
  for (let p = 2; p < field; p++) gaps.push(0.004 + r.u() * 0.016);
  // a photo: a nose to a short head (≈ 0.03–0.17 m at the line); otherwise ¾ of a length or more
  const gap1 = photo ? 0.0001 + r.u() * 0.00055 : 0.006 + r.u() * 0.014;
  const behind = gaps.reduce((a, g) => a + g, 0);
  const room = DERBY_V4.maxSpread - gap1;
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
    const c = Array.from({ length: 9 }, () => (r.u() - 0.5) * 0.016);
    c[1] *= 0.5;
    c[2] *= 0.6;
    return c;
  };
  const shaped = (c: number[], m: number, w: number[]) => w.forEach((f, i) => (c[i + 1] = m * f));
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
        const back = 0.022 + r.u() * 0.014;
        const k = 0.85 + r.u() * 0.15;
        [0.55, 0.85, 1, k, 0.45].forEach((f, i) => (c[i + 3] = back * f));
      } else shaped(c, -(0.016 + r.u() * 0.008), [0.4, 0.75, 1, 1, 1, 1, 0.55]);
      winnerCtrl = c;
    } else if (place === rivalPlace) {
      if (photo && shape !== "duel") {
        // sits off the pace, then a late surge that just fails: level with the winner's line into the last furlong
        const gap = finish[place] - 1;
        const back = 0.01 + r.u() * 0.01;
        [0.4, 0.8, 1, 1, 0.7, 0.2].forEach((f, i) => (c[i + 1] = back * f));
        c[7] = winnerCtrl[7] - gap * (7 / 8) + 0.0012 + r.u() * 0.0015;
      } else if (shape === "wire") shaped(c, 0.012 + r.u() * 0.01, [0, 0.5, 0.8, 1, 1, 0.8, 0.35]);
      else if (shape === "stalk") shaped(c, -(0.026 + r.u() * 0.014), [0.4, 0.8, 1, 0.95, 0.7, 0.4, 0.15]);
      else if (shape === "closer") {
        const go = -(0.03 + r.u() * 0.015);
        [0.4, 0.85, 1, 0.95, 0.7, 0.3].forEach((f, i) => (c[i + 2] = go * f));
      } else {
        const gap = finish[place] - 1;
        const first = r.chance(0.5) ? 1 : -1;
        const swing = [0, first, first, -first, -first, first, first, r.chance(0.5) ? 1 : -1];
        for (let i = 1; i <= 7; i++) c[i] = winnerCtrl[i] - gap * (i / 8) - swing[i] * (0.0015 + r.u() * 0.0025) * (i === 1 ? 0.4 : 1);
      }
    } else {
      const amp = 0.008 + r.u() * 0.008;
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
      splits[lane].push(Math.round(t * 100000) / 100000);
    }
    splits[lane][N - 1] = Math.round(F * 100000) / 100000;
  });
  return { kind: "race", v: 4, laps, shape, photo, order, splits };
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
