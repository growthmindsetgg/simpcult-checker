import "server-only";
import { getPurse, PointsError } from "@/lib/points";

/**
 * The arena's single door to SIMP Points (same contract as roulette's adapter): `debit` is
 * atomic and refuses a short balance, `credit`/`debit` are idempotent per refId, and both are
 * house transfers, so they never touch season pools. Reasons are "game:<id>:bet" / "game:<id>:win",
 * which the Combined and Weekly game boards count. The live arena counts its rounds itself, at
 * settlement (`countRound`), and passes `{ countRound: false }` with those bets' debits.
 */
export { getBalance, getPurse, credit, debit, PointsError, countGameRound as countRound } from "@/lib/points";

/** what a response says about both balances; nulls when they couldn't be read back */
export const purseOrNull = (addr: string): Promise<{ balance: number | null; sPoints: number | null }> =>
  getPurse(addr).catch(() => ({ balance: null, sPoints: null }));

export function isInsufficient(e: unknown): boolean {
  return e instanceof PointsError && e.code === "insufficient_balance";
}
