/**
 * Arena engine: commitment → lineup and odds, hash bytes → winner, winner → what a pick pays,
 * and the show script (blows or race splits) the scene plays back.
 *
 * Pure and isomorphic (no server-only, no node:crypto, no `@/` imports): the play route, the
 * browser verifier and the RTP sim run this exact code.
 */
import { ARENA_GAMES, FORM_SPREAD, MIN_MULTIPLIER, TARGET_RTP, type ArenaGameId, type Contestant } from "./config";

export type Entrant = {
  id: string;
  name: string;
  colors: Contestant["colors"];
  owner?: string;
  /** integer weight: wins with probability weight / total */
  weight: number;
  /** what a 1-point pick on it returns on a win (stake included) */
  multiplier: number;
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

export type Blow = { by: number; power: number; kind: "jab" | "hook" | "kick" | "slam" };
export type FightScript = { kind: "fight"; blows: Blow[]; hp: [number, number] };
export type RaceScript = { kind: "race"; order: number[]; splits: number[][] };
export type Script = FightScript | RaceScript;

const KINDS: Blow["kind"][] = ["jab", "hook", "kick", "slam"];

/**
 * A fight the winner wins: exchanges until the loser's HP hits 0. Seeded from the script digest
 * (a separate HMAC message), so it never feeds back into who won.
 */
export function fightScript(bytes: Uint8Array, winner: number): FightScript {
  const next = stream(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
  const hp: [number, number] = [100, 100];
  const blows: Blow[] = [];
  const loser = 1 - winner;
  for (let n = 0; n < 40 && hp[loser] > 0; n++) {
    // the winner lands ~60% of exchanges; never finishes itself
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

/** a race the winner wins: finishing order (winner first) and 8 split times per lane */
export function raceScript(bytes: Uint8Array, winner: number, field: number): RaceScript {
  const next = stream(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
  const rest = Array.from({ length: field }, (_, i) => i).filter((i) => i !== winner);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const order = [winner, ...rest];
  const splits: number[][] = Array.from({ length: field }, () => []);
  order.forEach((lane, place) => {
    // finish time grows with place; the path there wanders (lead changes are part of the show)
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
