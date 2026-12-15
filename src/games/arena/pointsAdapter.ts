import "server-only";
import { PointsError } from "@/lib/points";

/**
 * The arena's single door to SIMP Points (same contract as roulette's adapter): `debit` is
 * atomic and refuses a short balance, `credit`/`debit` are idempotent per refId, and both are
 * house transfers, so they never touch season pools. Reasons are "game:<id>:bet" / "game:<id>:win",
 * which the Combined and Weekly game boards count.
 */
export { getBalance, credit, debit, PointsError } from "@/lib/points";

export function isInsufficient(e: unknown): boolean {
  return e instanceof PointsError && e.code === "insufficient_balance";
}
