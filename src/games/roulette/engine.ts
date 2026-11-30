/**
 * Roulette engine: hash bytes → a pocket, a pocket + layout → what the table pays.
 *
 * Pure and isomorphic (no server-only, no node:crypto, no `@/` imports), so the spin route, the
 * browser verifier and the RTP sim all run this exact code.
 */
import { POCKETS } from "./config";
import { SPOTS, type Bet } from "./bets";

/**
 * Largest multiple of 37 that fits in 2^32. A uint32 below it, mod 37, is exactly uniform on
 * 0–36; the 7 values at or above it are rejected (a 1.6e-9 chance each).
 */
export const LIMIT = Math.floor(2 ** 32 / POCKETS) * POCKETS; // 4,294,967,289

/**
 * The pocket from one 32-byte digest: read it as eight big-endian uint32s and take the first one
 * below LIMIT, mod 37. The result is the pocket NUMBER (0–36), not a position on the wheel.
 * Null when all eight are rejected: the caller then hashes the next round (see fair.ts).
 */
export function pocketFromDigest(bytes: Uint8Array): number | null {
  for (let i = 0; i + 4 <= bytes.length; i += 4) {
    const x = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3];
    if (x < LIMIT) return x % POCKETS;
  }
  return null;
}

export type BetResult = {
  spot: string;
  amount: number;
  /** the "N to 1" this spot pays */
  payout: number;
  /** points returned: stake × (payout + 1) on a win, else 0 */
  win: number;
};

export type Settlement = {
  pocket: number;
  results: BetResult[];
  /** sum of the stakes */
  total: number;
  /** points returned to the player (stakes on winning spots included) */
  totalWin: number;
};

/** Pay a canonical layout against a pocket. Unknown spots throw: validate first (canonicalLayout). */
export function settle(bets: readonly Bet[], pocket: number): Settlement {
  if (!Number.isInteger(pocket) || pocket < 0 || pocket >= POCKETS) throw new Error(`bad pocket ${pocket}`);
  let total = 0;
  let totalWin = 0;
  const results = bets.map((b) => {
    const spec = SPOTS.get(b.spot);
    if (!spec) throw new Error(`unknown spot ${b.spot}`);
    const hit = spec.numbers.includes(pocket);
    const win = hit ? b.amount * (spec.payout + 1) : 0;
    total += b.amount;
    totalWin += win;
    return { spot: b.spot, amount: b.amount, payout: spec.payout, win };
  });
  return { pocket, results, total, totalWin };
}
