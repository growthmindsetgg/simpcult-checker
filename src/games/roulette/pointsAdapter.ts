import "server-only";
import { getPurse, PointsError } from "@/lib/points";

/**
 * Roulette's single door to SIMP Points: a thin seam over the shared Points API in
 * `src/lib/points`. Nothing else in `src/games/roulette` imports points code.
 *
 * Contract the table relies on (see src/lib/points/index.ts):
 *   - `debit` is atomic and throws PointsError("insufficient_balance") without deducting
 *     anything when the balance is short.
 *   - `credit` / `debit` are idempotent per (address, direction, refId): a repeat with the same
 *     refId changes nothing and returns `duplicate: true`. The table uses ONE refId per spin
 *     (derived from that spin's single-use seed commitment) for both the stake and the win, so a
 *     retried or resumed spin can never double-debit or double-credit.
 *   - Both are house transfers: they never touch season pools or the leaderboard.
 */
export { getBalance, getPurse, credit, debit, PointsError } from "@/lib/points";

/** what a response says about both balances; nulls when they couldn't be read back */
export const purseOrNull = (addr: string): Promise<{ balance: number | null; sPoints: number | null }> =>
  getPurse(addr).catch(() => ({ balance: null, sPoints: null }));

export function isInsufficient(e: unknown): boolean {
  return e instanceof PointsError && e.code === "insufficient_balance";
}
