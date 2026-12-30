/**
 * Roulette: the table's fixed facts. Pure and isomorphic (no `@/` imports, no three), so the
 * server, the browser verifier, the registry and the RTP sim all read the same numbers.
 *
 * Single-zero (European) wheel: 37 pockets, 0–36. Every bet pays so that 36 of the 37 pockets
 * would make it break even: a straight returns stake × 36 on 1 pocket in 37, a red bet stake × 2
 * on 18 in 37, and so on. RTP is therefore exactly 36/37 = 97.297% for every bet on the table.
 * Proof: `node src/games/roulette/sim/run.mjs` (exact enumeration + a million HMAC spins).
 */

/** pockets clockwise around the wheel, starting at 0 (the standard European order) */
export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const;

export const POCKETS = 37;

/** the red numbers on a standard single-zero wheel and layout */
export const RED_NUMBERS: ReadonlySet<number> = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export type PocketColor = "red" | "black" | "green";
export const colorOf = (n: number): PocketColor => (n === 0 ? "green" : RED_NUMBERS.has(n) ? "red" : "black");

/** index of a number on the wheel (WHEEL_ORDER position) */
export const wheelIndexOf = (n: number): number => WHEEL_ORDER.indexOf(n as (typeof WHEEL_ORDER)[number]);

/** smallest chip a single spot takes, and the table limits on one spin's total stake */
export const MIN_BET = 10;
export const MIN_TOTAL = 10;
export const MAX_TOTAL = 10_000;
/** a layout can't hold more spots than the table has (157); this caps request size */
export const MAX_SPOTS = 160;

/** chip denominations on the rack */
export const CHIPS = [10, 25, 100, 500, 1000, 5000] as const;
export const DEFAULT_CHIP = 25;

/** 36/37: every bet's exact return */
export const TARGET_RTP = 36 / 37;
export const HOUSE_EDGE = 1 - TARGET_RTP;

/** domain separation for the HMAC message; bump if the outcome mapping ever changes */
export const FAIRNESS_VERSION = "simp-roulette:v1";
