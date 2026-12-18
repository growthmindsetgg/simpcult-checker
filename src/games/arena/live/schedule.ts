/**
 * The live arena's clock and its bots. Pure and isomorphic (server, browser, the sim), no I/O.
 *
 * Three live games, each with its own round every 5 minutes, staggered so their shows follow one
 * another: Chog Fight's bell at 0:00 of the cycle (a 110 s show), the Molandak Derby's gates at
 * 2:03 (≤ 40 s), Moncock Fight's bell at 2:56 (110 s), about 13 s between shows. Each game's
 * betting opens ~15 s after its own show ends (the result stays up that long), so at most one show
 * is on at a time and, while it runs, the other two games are both taking bets (bar a couple of
 * seconds at each handover). No scheduler to fail: any server or browser derives every round from
 * the clock.
 *
 *   openAt ─── betting (betMs) ─── lockAt ─── the show ─── result (~15 s) ─── closeAt = the game's next openAt
 *
 * Fairness: a round's server seed is HMAC(secret, "<tag>:<game>:<slot>") (server only). Its sha256
 * is public from the moment the round opens and fixes the lineup and odds (engine.lineupFor). The
 * winner and the show use the same commit–reveal as solo rounds (fair.winnerFor / scriptFor) with
 * a public client seed "live-<game>-<slot>" and nonce = slot; the seed is revealed at the lock,
 * when betting has closed, so anyone can re-check the round with fair.verifyRound.
 */
import { BET_STEPS, type ArenaGameId } from "../config";
import type { Lineup } from "../engine";

export const LIVE_GAMES = ["chog-fight", "molandak-race", "moncock-fight"] as const satisfies readonly ArenaGameId[];
export type LiveGame = (typeof LIVE_GAMES)[number];

export const LIVE = {
  /** each game runs a round this often */
  cycleMs: 300_000,
  /** each game's betting is open this long before its lock: the cycle less its longest show and ~15 s of result */
  betMs: { "chog-fight": 175_000, "molandak-race": 245_000, "moncock-fight": 175_000 } satisfies Record<LiveGame, number>,
  /** the server refuses a bet this close to the lock (network time); the UI closes earlier */
  serverGraceMs: 1_000,
  clientGraceMs: 3_000,
  /** cycle 0 starts here (UTC) */
  epoch: Date.UTC(2026, 11, 18, 0, 0, 0),
  /** where in the cycle each game's betting closes and its show starts */
  lockOffsetMs: { "chog-fight": 0, "molandak-race": 123_000, "moncock-fight": 176_000 } satisfies Record<LiveGame, number>,
  /** the longest each game's show can run (fights are always 110.2 s; a race is ≤ 39.8 s); the sim checks it */
  showMaxMs: { "chog-fight": 110_200, "molandak-race": 40_000, "moncock-fight": 110_200 } satisfies Record<LiveGame, number>,
  /** domain separation for the round seed; bump if the derivation ever changes */
  tag: "simp-arena-live:v2",
  /**
   * Derby rounds locking from here on run the v3 race (varied shapes: the early leader can win);
   * earlier rounds re-derive the v2 race they were shown with. Fights are the same either way.
   */
  raceV3At: Date.UTC(2026, 11, 18, 20, 0, 0),
} as const;

/** the show generator version for a round (fair.scriptFor's `version`) */
export const liveScriptVersion = (game: LiveGame, slot: number): 2 | 3 =>
  game === "molandak-race" && slotInfo(game, slot).lockAt < LIVE.raceV3At ? 2 : 3;

export const isLiveGame = (g: unknown): g is LiveGame => typeof g === "string" && (LIVE_GAMES as readonly string[]).includes(g);

export type SlotInfo = {
  game: LiveGame;
  /** the game's round number (each game counts its own) */
  slot: number;
  openAt: number;
  lockAt: number;
  /** the game's next round opens (this round's result shows until then) */
  closeAt: number;
};

/** the game's round that is open (betting, showing or showing its result) at `now` */
export const slotAt = (game: LiveGame, now: number): number => Math.floor((now - LIVE.epoch - LIVE.lockOffsetMs[game] + LIVE.betMs[game]) / LIVE.cycleMs);

export function slotInfo(game: LiveGame, slot: number): SlotInfo {
  const lockAt = LIVE.epoch + slot * LIVE.cycleMs + LIVE.lockOffsetMs[game];
  const openAt = lockAt - LIVE.betMs[game];
  return { game, slot, openAt, lockAt, closeAt: openAt + LIVE.cycleMs };
}

export const liveClientSeed = (game: LiveGame, slot: number) => `live-${game}-${slot}`;
export const liveRoundId = (game: LiveGame, slot: number) => `live-${game}-${slot}`;
/** a round's name in storage and in-memory maps */
export const roundKey = (game: LiveGame, slot: number) => `${game}:${slot}`;

export type LivePhase = "betting" | "showing" | "result";
/** the phase at `now` for a round whose show lasts `showMs` (unknown before the reveal: the game's longest is assumed) */
export function phaseAt(info: SlotInfo, now: number, showMs?: number): LivePhase {
  if (now < info.lockAt) return "betting";
  if (now < info.lockAt + (showMs ?? LIVE.showMaxMs[info.game])) return "showing";
  return "result";
}

/** every game's current round at `now` */
export const roundsAt = (now: number): SlotInfo[] => LIVE_GAMES.map((g) => slotInfo(g, slotAt(g, now)));

/** the next `n` show starts (locks) after `now`, across the three games */
export function upcomingLocks(now: number, n: number): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (const g of LIVE_GAMES) {
    let k = slotAt(g, now);
    for (let i = 0; i < n + 1; i++, k++) {
      const info = slotInfo(g, k);
      if (info.lockAt > now) out.push(info);
    }
  }
  return out.sort((a, b) => a.lockAt - b.lockAt).slice(0, n);
}

/**
 * The game on stage for someone following the action: the latest show to start (its result stays
 * up until the next show's bell).
 */
export function onStage(now: number): LiveGame {
  let best: SlotInfo | null = null;
  for (const g of LIVE_GAMES) {
    let info = slotInfo(g, slotAt(g, now));
    if (info.lockAt > now) info = slotInfo(g, info.slot - 1);
    if (!best || info.lockAt > best.lockAt) best = info;
  }
  return best!.game;
}

/**
 * What to put on screen first: the show that's on; between shows, the one that starts next (it's
 * taking bets now).
 */
export function featuredGame(now: number): LiveGame {
  const rs = roundsAt(now);
  const on = rs.find((r) => phaseAt(r, now) === "showing");
  if (on) return on.game;
  return upcomingLocks(now, 1)[0]?.game ?? LIVE_GAMES[0];
}

/** how long a game's betting runs, for its bots (any other game id: the shortest window) */
const botWindow = (g: string) => (isLiveGame(g) ? LIVE.betMs[g] : Math.min(...Object.values(LIVE.betMs)));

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
    out.push({ bot: b.id, name: b.name, style: b.style, pick, stake, at: Math.round(4_000 + r() * (botWindow(lineup.game) - 12_000)) });
  });
  return out.sort((a, b) => a.at - b.at);
}

/** short display name for a wallet */
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
