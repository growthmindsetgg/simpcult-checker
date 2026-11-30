/**
 * Every legal bet on the single-zero table, built once at module load. A layout is validated by
 * lookup: a spot key the table doesn't hold (a "split" of 1 and 5, a corner across the zero) is
 * refused, so the server never has to reason about geometry.
 *
 * Spot keys: `${kind}:${numbers ascending, joined by "-"}` for inside bets ("split:17-20"),
 * and a plain name for outside bets ("dozen:2", "column:1", "red", "low").
 *
 * The zero bets are the standard European set: 0-1, 0-2, 0-3 splits (17:1), the trios 0-1-2 and
 * 0-2-3 (11:1, like a street), and the first four 0-1-2-3 (8:1, like a corner). 157 spots in all.
 *
 * Pure and isomorphic: the client builds its board from this same table.
 */
import { MAX_SPOTS, MAX_TOTAL, MIN_BET, MIN_TOTAL, RED_NUMBERS } from "./config";

export type BetKind =
  | "straight"
  | "split"
  | "street"
  | "trio"
  | "corner"
  | "four"
  | "line"
  | "dozen"
  | "column"
  | "red"
  | "black"
  | "odd"
  | "even"
  | "low"
  | "high";

/** "N to 1": a win returns the stake plus stake × payout */
export const PAYOUT: Record<BetKind, number> = {
  straight: 35,
  split: 17,
  street: 11,
  trio: 11,
  corner: 8,
  four: 8,
  line: 5,
  dozen: 2,
  column: 2,
  red: 1,
  black: 1,
  odd: 1,
  even: 1,
  low: 1,
  high: 1,
};

/** the families the RTP report groups by (the brief's bet types) */
export const FAMILY: Record<BetKind, string> = {
  straight: "straight",
  split: "split",
  street: "street",
  trio: "street",
  corner: "corner",
  four: "corner",
  line: "six line",
  dozen: "dozen",
  column: "column",
  red: "red / black",
  black: "red / black",
  odd: "odd / even",
  even: "odd / even",
  low: "1–18 / 19–36",
  high: "1–18 / 19–36",
};

export type BetSpec = {
  key: string;
  kind: BetKind;
  /** the pockets this spot covers, ascending */
  numbers: readonly number[];
  payout: number;
  /** short human label, e.g. "split 17 / 20" */
  label: string;
};

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ORD = ["1st", "2nd", "3rd"];

function build(): Map<string, BetSpec> {
  const m = new Map<string, BetSpec>();
  const add = (kind: BetKind, nums: number[], label: string, name?: string) => {
    const numbers = [...nums].sort((a, b) => a - b);
    const key = name ?? `${kind}:${numbers.join("-")}`;
    if (m.has(key)) throw new Error(`duplicate spot ${key}`);
    m.set(key, { key, kind, numbers, payout: PAYOUT[kind], label });
  };

  for (let n = 0; n <= 36; n++) add("straight", [n], `${n}`);
  // splits: up the column (n, n+1) and along the row (n, n+3), plus the zero's three
  for (let n = 1; n <= 36; n++) {
    if (n % 3 !== 0) add("split", [n, n + 1], `split ${n} / ${n + 1}`);
    if (n <= 33) add("split", [n, n + 3], `split ${n} / ${n + 3}`);
  }
  for (const n of [1, 2, 3]) add("split", [0, n], `split 0 / ${n}`);
  for (let n = 1; n <= 34; n += 3) add("street", [n, n + 1, n + 2], `street ${n}–${n + 2}`);
  add("trio", [0, 1, 2], "trio 0 / 1 / 2");
  add("trio", [0, 2, 3], "trio 0 / 2 / 3");
  for (let n = 1; n <= 32; n++) if (n % 3 !== 0) add("corner", [n, n + 1, n + 3, n + 4], `corner ${n} / ${n + 1} / ${n + 3} / ${n + 4}`);
  add("four", [0, 1, 2, 3], "first four 0–3");
  for (let n = 1; n <= 31; n += 3) add("line", range(n, n + 5), `six line ${n}–${n + 5}`);
  for (let d = 1; d <= 3; d++) add("dozen", range(12 * d - 11, 12 * d), `${ORD[d - 1]} dozen`, `dozen:${d}`);
  for (let c = 1; c <= 3; c++) add("column", range(1, 36).filter((n) => (n - c) % 3 === 0), `column ${c}`, `column:${c}`);
  const all = range(1, 36);
  add("red", all.filter((n) => RED_NUMBERS.has(n)), "red", "red");
  add("black", all.filter((n) => !RED_NUMBERS.has(n)), "black", "black");
  add("odd", all.filter((n) => n % 2 === 1), "odd", "odd");
  add("even", all.filter((n) => n % 2 === 0), "even", "even");
  add("low", range(1, 18), "1 to 18", "low");
  add("high", range(19, 36), "19 to 36", "high");
  return m;
}

export const SPOTS: ReadonlyMap<string, BetSpec> = build();
export const SPOT_COUNT = SPOTS.size; // 157

export const straightKey = (n: number) => `straight:${n}`;

/** one placed bet as it travels over the wire */
export type Bet = { spot: string; amount: number };
/** a validated layout: one entry per spot, sorted by spot key, plus its total */
export type Layout = { bets: Bet[]; total: number };

export type LayoutError = { error: string };

/**
 * Strict validation for a layout from the wire. Every spot must be a legal bet, every amount a
 * whole number of at least MIN_BET, and the total must sit inside the table limits. Repeats of
 * one spot are merged, and the result is sorted, so the same chips in any order (a retried
 * request, a different click order) give the identical canonical layout.
 */
export function canonicalLayout(input: unknown): Layout | LayoutError {
  if (!Array.isArray(input)) return { error: "send your bets as a list" };
  if (input.length === 0) return { error: "place at least one chip" };
  if (input.length > MAX_SPOTS) return { error: "too many bets in one spin" };
  const sums = new Map<string, number>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return { error: "a bet is malformed" };
    const { spot, amount } = raw as Record<string, unknown>;
    if (typeof spot !== "string" || !SPOTS.has(spot)) return { error: `that spot isn't on the table: ${String(spot).slice(0, 40)}` };
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < MIN_BET)
      return { error: `each bet needs at least ${MIN_BET} points, in whole points` };
    sums.set(spot, (sums.get(spot) ?? 0) + amount);
    if (sums.get(spot)! > MAX_TOTAL) return { error: `one spin can't stake more than ${MAX_TOTAL.toLocaleString("en-US")} points` };
  }
  const bets = [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([spot, amount]) => ({ spot, amount }));
  const total = bets.reduce((a, b) => a + b.amount, 0);
  if (total < MIN_TOTAL) return { error: `the table minimum is ${MIN_TOTAL} points a spin` };
  if (total > MAX_TOTAL) return { error: `one spin can't stake more than ${MAX_TOTAL.toLocaleString("en-US")} points` };
  return { bets, total };
}

export const isLayoutError = (v: Layout | LayoutError): v is LayoutError => "error" in v;

/** a stable string for comparing two canonical layouts */
export const layoutSignature = (bets: readonly Bet[]) => bets.map((b) => `${b.spot}=${b.amount}`).join(",");
