import type { Lineup } from "@/games/arena/engine";
import { LIVE_GAMES, slotAt, slotInfo, type LiveGame } from "@/games/arena/live/schedule";
import type { StakeAssetId } from "./config";

/**
 * Staked animals: what they run in, how they tire and what a win pays. Everything here is worked out
 * from the round's public commitment and who was playing when its betting opened, so anyone can check
 * it. Nothing here changes a lineup, its odds or a winner: a staked animal is given one of the runners
 * that were in the round anyway.
 */
export const STABLE = {
  /** one round in this many is a staked round: every three hours in each game, an hour apart between the games */
  everySlots: 30,
  /** what the house puts on a staked round, always shown as the house's */
  house: { min: 10_000, max: 25_000, step: 500 },
  /** the winner's part of the house's stake, before how rested it was */
  share: 0.8,
  reward: { min: 5_000, max: 20_000, step: 100 },
  /** the most staked animals can win in one game in a UTC day */
  dayCeiling: 100_000,
  energy: { full: 100, run: 25, perHour: 5 },
  /** animals one wallet can have playing in one game */
  maxPlaying: 10,
  /** animals playing in one game, everybody's together */
  maxStable: 300,
} as const;

const HOUR = 3_600_000;
export const STABLE_GAMES: readonly LiveGame[] = LIVE_GAMES;

/** the game's first staked round of a day is an hour after the previous game's */
const offsetOf = (game: LiveGame) => (STABLE_GAMES.indexOf(game) * STABLE.everySlots) / STABLE_GAMES.length;
export const isStakedSlot = (game: LiveGame, slot: number) => slot >= 0 && slot % STABLE.everySlots === offsetOf(game);
/** the first staked round after `slot` */
export function nextStakedSlot(game: LiveGame, slot: number): number {
  const ahead = (offsetOf(game) - ((slot + 1) % STABLE.everySlots) + STABLE.everySlots) % STABLE.everySlots;
  return slot + 1 + ahead;
}
/** the next staked round whose betting hasn't opened yet */
export function upcoming(game: LiveGame, now: number) {
  return slotInfo(game, nextStakedSlot(game, slotAt(game, now)));
}

/** the house's stake on a staked round, from the round's public hash */
export function houseStake(hash: string): number {
  const { min, max, step } = STABLE.house;
  return min + (parseInt(hash.slice(-8), 16) % ((max - min) / step + 1)) * step;
}

export type Rested = { energy: number; at: number };
export const energyAt = (a: Rested, now: number): number =>
  Math.min(STABLE.energy.full, a.energy + (Math.max(0, now - a.at) / HOUR) * STABLE.energy.perHour);
export const afterRun = (a: Rested, at: number): Rested => ({ energy: Math.max(0, energyAt(a, at) - STABLE.energy.run), at });

/** what a win pays: a fresh animal the whole part, a worn-out one half of it, always within the reward's limits */
export function rewardFor(stake: number, energy: number, paidToday: number): number {
  const { min, max, step } = STABLE.reward;
  const form = 0.5 + (0.5 * Math.min(STABLE.energy.full, Math.max(0, energy))) / STABLE.energy.full;
  const reward = Math.min(max, Math.max(min, Math.round((stake * STABLE.share * form) / step) * step));
  const left = STABLE.dayCeiling - paidToday;
  return left < min ? 0 : Math.min(reward, left);
}

/** `ref`: the NFT's number, or which million of the wallet's tokens (0 is the first) */
export type AnimalId = { asset: StakeAssetId; ref: string; wallet: string };
export type Runner = { id: string; lastRun: number; energy: number };

/** a small hash for ties; nobody can steer it, the round's own hash is part of it */
function tie(hash: string, id: string): number {
  let h = 2166136261;
  for (const c of hash + id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Who runs, and as which runner. When more animals are playing than there are runners, those that have
 * waited longest go first. A fresh animal gets one of the round's favourites, a tired one a long shot.
 */
export function assign(lineup: Lineup, hash: string, playing: readonly Runner[]): Map<number, string> {
  const spots = lineup.entrants.map((e, i) => ({ i, w: e.weight })).sort((a, b) => b.w - a.w || a.i - b.i);
  const order = (a: Runner, b: Runner) => tie(hash, a.id) - tie(hash, b.id) || (a.id < b.id ? -1 : 1);
  const runs = [...playing].sort((a, b) => a.lastRun - b.lastRun || order(a, b)).slice(0, spots.length);
  const out = new Map<number, string>();
  const free = spots.map((s) => s.i);
  const rank = new Map(spots.map((s, k) => [s.i, k]));
  for (const r of runs.sort((a, b) => a.energy - b.energy || order(a, b))) {
    const want = Math.round((1 - r.energy / STABLE.energy.full) * (spots.length - 1));
    // the nearest place still free; of two as near, the better one
    free.sort((a, b) => Math.abs(rank.get(a)! - want) - Math.abs(rank.get(b)! - want) || rank.get(a)! - rank.get(b)!);
    out.set(free.shift()!, r.id);
  }
  return out;
}
