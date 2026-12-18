/**
 * The live arena's clock and its bots. Pure and isomorphic (server, browser, the sim), no I/O.
 *
 * Everyone watches the SAME round. Time is cut into 5-minute slots from a fixed epoch; slot n runs
 * `rotation[n % 3]`, so the cycle is Chog Fight → Molandak Derby → Moncock Fight → … with no
 * scheduler to fail: any server or browser derives the current slot from the clock alone.
 *
 *   openAt ─── betting (175 s) ─── lockAt ─── the show (a fight is 110.2 s, a race ≤ 40 s) ─── result ─── next slot
 *
 * Fairness: the slot's server seed is HMAC(secret, "<tag>:<slot>") (server only). Its sha256 is
 * public from the moment the slot opens and fixes the lineup and odds (engine.lineupFor). The
 * winner and the show use the same commit–reveal as solo rounds (fair.winnerFor / scriptFor) with
 * a public client seed "live-<slot>" and nonce = slot; the seed is revealed at lock, when betting
 * has closed, so anyone can re-check the round with fair.verifyRound.
 */
import { BET_STEPS, type ArenaGameId } from "../config";
import type { Lineup } from "../engine";

export const LIVE = {
  slotMs: 300_000,
  /** betting is open for this long from the slot's start */
  betMs: 175_000,
  /** the server refuses a bet this close to the lock (network time); the UI closes earlier */
  serverGraceMs: 1_000,
  clientGraceMs: 3_000,
  /** slot 0 starts here (UTC) */
  epoch: Date.UTC(2026, 11, 18, 0, 0, 0),
  rotation: ["chog-fight", "molandak-race", "moncock-fight"] as const satisfies readonly ArenaGameId[],
  /** domain separation for the slot seed; bump if the derivation ever changes */
  tag: "simp-arena-live:v1",
} as const;

export type SlotInfo = {
  slot: number;
  game: ArenaGameId;
  openAt: number;
  lockAt: number;
  /** the next slot opens (this slot's result shows until then) */
  closeAt: number;
};

export const slotAt = (now: number): number => Math.floor((now - LIVE.epoch) / LIVE.slotMs);

export function slotInfo(slot: number): SlotInfo {
  const openAt = LIVE.epoch + slot * LIVE.slotMs;
  const game = LIVE.rotation[((slot % 3) + 3) % 3];
  return { slot, game, openAt, lockAt: openAt + LIVE.betMs, closeAt: openAt + LIVE.slotMs };
}

export const liveClientSeed = (slot: number) => `live-${slot}`;
export const liveRoundId = (slot: number, game: ArenaGameId) => `live-${game}-${slot}`;

export type LivePhase = "betting" | "showing" | "result";
/** the phase at `now` for a slot whose show lasts `showMs` (unknown before the reveal: then betting/showing only) */
export function phaseAt(info: SlotInfo, now: number, showMs?: number): LivePhase {
  if (now < info.lockAt) return "betting";
  if (showMs === undefined || now < info.lockAt + showMs) return "showing";
  return "result";
}

/* ── bots ────────────────────────────────────────────────────────────────────────────────────
 * A handful of computer bettors so a quiet room still feels alive. They are marked as bots
 * everywhere they appear, they never touch SIMP Points (nothing is debited or credited), and
 * their bets are a pure function of the slot's public hash, so every viewer sees the same ones
 * arrive at the same moments.
 */

export type BotStyle = "safe" | "steady" | "degen" | "chalk" | "wild";
export type Bot = { id: string; name: string; style: BotStyle };
export const BOTS: readonly Bot[] = [
  { id: "bot-penny", name: "penny", style: "safe" },
  { id: "bot-grinder", name: "grinder", style: "steady" },
  { id: "bot-yolo", name: "yolo", style: "degen" },
  { id: "bot-chalk", name: "chalk", style: "chalk" },
  { id: "bot-moonboy", name: "moonboy", style: "wild" },
];

export type BotBet = { bot: string; name: string; style: BotStyle; pick: number; stake: number; /** ms after the slot opens */ at: number };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAKES: Record<BotStyle, readonly number[]> = {
  safe: [10, 10, 25, 25, 50],
  steady: [50, 100, 100, 250],
  degen: [25, 50, 100, 1000, 2500],
  chalk: [100, 250, 250, 500],
  wild: [10, 50, 100, 250, 500],
};

export function botBets(hash: string, lineup: Lineup): BotBet[] {
  const n = lineup.entrants.length;
  const byWeight = lineup.entrants.map((e, i) => ({ i, w: e.weight })).sort((a, b) => b.w - a.w);
  const out: BotBet[] = [];
  // two of the five may sit a round out: there are always at least three bots betting
  const sitOut = new Set<number>();
  {
    const r = rng(parseInt(hash.slice(56, 64), 16));
    for (let k = 0; k < 2; k++) if (r() < 0.3) sitOut.add(Math.floor(r() * BOTS.length));
  }
  BOTS.forEach((b, k) => {
    const r = rng(parseInt(hash.slice(k * 8, k * 8 + 8), 16) ^ (k * 0x9e3779b9));
    if (sitOut.has(k)) return;
    let pick: number;
    if (b.style === "chalk" || b.style === "safe") pick = r() < 0.8 ? byWeight[0].i : byWeight[Math.min(1, n - 1)].i;
    else if (b.style === "degen") pick = r() < 0.7 ? byWeight[n - 1].i : byWeight[Math.floor(r() * n)].i;
    else if (b.style === "steady") {
      // in proportion to the chances
      let x = r() * lineup.total;
      pick = 0;
      for (let i = 0; i < n; i++) if ((x -= lineup.entrants[i].weight) < 0) { pick = i; break; }
    } else pick = Math.floor(r() * n);
    const choices = STAKES[b.style];
    const stake = choices[Math.floor(r() * choices.length)];
    if (!(BET_STEPS as readonly number[]).includes(stake)) throw new Error(`bot stake ${stake} is not a bet step`);
    out.push({ bot: b.id, name: b.name, style: b.style, pick, stake, at: Math.round(4_000 + r() * (LIVE.betMs - 12_000)) });
  });
  return out.sort((a, b) => a.at - b.at);
}

/** short display name for a wallet */
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
