import "server-only";

/**
 * SIMP Points — shared server API (games and everything else call only these).
 *
 *   getBalance(addr)                         → number
 *   getPurse(addr)                           → { balance, sPoints } (one command)
 *   credit(addr, amount, reason, refId)      → Receipt   (house → user, idempotent)
 *   debit(addr, amount, reason, refId, opts?) → Receipt  (atomic; throws PointsError "insufficient_balance")
 *   countGameRound(addr, refId, at?)         → boolean   (weekly board: one round played, once per refId)
 *   ledger(addr, limit = 50)                 → LedgerEntry[] (newest first)
 *
 * sPoints (bought points): `debit(…, { sp: true })` takes a stake from them, `credit(…, { sp: "stake" })`
 * hands it back, `credit(…, { sp: "win" })` pays its win in Points. None of it moves a board.
 *
 * Amounts are positive whole numbers. Addresses are case-insensitive.
 * refIds are scoped per address and per direction (credit vs debit).
 * Client-safe config + season maths: import from "@/lib/points/config".
 */
export { getBalance, getPurse, credit, creditSPoints, debit, countGameRound, ledger, PointsError } from "./ledger";
export type { LedgerEntry, Receipt, PointsErrorCode, Purse, SpSide } from "./ledger";
/**
 * Production with no Upstash credentials throws an error with
 * `code: "storage-unconfigured"` from any of the calls above. Answer it with
 * a 503 (`{ code: "storage-unconfigured" }`) so the UI can show its
 * "warming up" state instead of a crash.
 */
export { isStorageUnconfigured } from "./store";
