import "server-only";
import { getPurse, PointsError } from "@/lib/points";

/**
 * The table's single door to SIMP Points (same seam as the slot's adapter).
 *
 * Contract relied on (src/lib/points/index.ts):
 *   - `debit` is atomic and throws PointsError("insufficient_balance") without
 *     deducting anything when the balance is short. A repeated refId is
 *     recognised before the balance is checked.
 *   - `credit` / `debit` are idempotent per (address, direction, refId).
 *   - Both are house transfers: no season pools, no leaderboard.
 *
 * RefIds per hand (handId = "bj-" + first 32 hex of the seed commitment):
 *   debit  `${handId}:bet`          the opening bet      reason game:blackjack:bet
 *   debit  `${handId}:a${n}`        action n (double / split)  game:blackjack:double | split
 *   credit `${handId}:p${i}`        hand i's payout      game:blackjack:win | push
 */
export { getBalance, getPurse, credit, debit, PointsError } from "@/lib/points";

/** what a response says about both balances; nulls when they couldn't be read back */
export const purseOrNull = (addr: string): Promise<{ balance: number | null; sPoints: number | null }> =>
  getPurse(addr).catch(() => ({ balance: null, sPoints: null }));

export function isInsufficient(e: unknown): boolean {
  return e instanceof PointsError && e.code === "insufficient_balance";
}
