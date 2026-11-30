/**
 * 21 (blackjack): the published rules.
 *
 * Isomorphic on purpose, like the slot's config: no `server-only`, no
 * `node:crypto`, no `@/` imports. The deal/action routes, the in-browser
 * verifier and the RTP sim all import this same file, so what players can
 * check is exactly what the server runs.
 *
 * ── Rules ─────────────────────────────────────────────────────────────────
 *   - 6 decks (312 cards), freshly shuffled for every hand (no shoe carry-over,
 *     nothing to count).
 *   - Dealer gets two cards, one face down. With an ace or a ten-value card
 *     showing, the dealer checks for blackjack before you act; a dealer
 *     blackjack ends the hand at once (your blackjack pushes it). You only ever
 *     lose your original bet to a dealer blackjack.
 *   - Dealer stands on all 17s, soft 17 included.
 *   - Blackjack pays 3 to 2. Every other win pays 1 to 1.
 *   - Double down on any first two cards, after a split too (not on split aces).
 *   - Split any two cards of the same value once (no re-splits). Split aces get
 *     one card each; an ace and a ten after a split is 21, not blackjack.
 *   - No insurance, no surrender.
 *
 * ── Return to player ──────────────────────────────────────────────────────
 * With perfect basic strategy these rules return about 99.5% of the original
 * bet (src/games/blackjack/sim, result in sim/rtp-result.txt). Re-run the sim
 * after changing anything here: `node src/games/blackjack/sim/run.mjs`.
 */

export const DECKS = 6;
export const SHOE_SIZE = DECKS * 52;

/** dealer draws to 16 and stands on every 17, soft or hard */
export const DEALER_HITS_SOFT_17 = false;
/** 3 to 2, as a ratio, so a 10-point bet's blackjack pays 15 */
export const BLACKJACK_PAYS = [3, 2] as const;
export const MAX_HANDS = 2; // one split, no re-split
export const DOUBLE_AFTER_SPLIT = true;

// ── bets ────────────────────────────────────────────────────────────────────

/**
 * Every step is even, so 3:2 is always a whole number of points (the ledger
 * only moves whole points; nothing is ever rounded).
 */
export const BET_STEPS: readonly number[] = [10, 20, 50, 100, 200, 500, 1000];
export const MIN_BET = BET_STEPS[0];
export const MAX_BET = BET_STEPS[BET_STEPS.length - 1];
export const DEFAULT_BET = 50;

export function isValidBet(bet: unknown): bet is number {
  return typeof bet === "number" && Number.isInteger(bet) && BET_STEPS.includes(bet);
}

/** Return to player under basic strategy, per original bet, from sim/rtp.ts (see rtp-result.txt). */
export const TARGET_RTP = 0.995;
export const HOUSE_EDGE = 1 - TARGET_RTP;

// ── provably fair ───────────────────────────────────────────────────────────

/** Domain-separation tag mixed into every HMAC, so these seeds can't be replayed in another game. */
export const FAIRNESS_VERSION = "simp-21:v1";
