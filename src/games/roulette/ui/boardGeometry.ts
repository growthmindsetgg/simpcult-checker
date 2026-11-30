/**
 * Where every legal spot sits on the felt, in two orientations:
 *
 *  - "wide" (desktop, tablets): the classic layout. Zero on the left, twelve columns of three,
 *    the 2-to-1 column bets on the right, dozens and the even-money bets underneath.
 *  - "tall" (phones in portrait): the same table turned a quarter. Zero on top, rows of 1-2-3
 *    going down, column bets at the bottom, dozens and even-money as two strips on the right.
 *
 * Geometry is defined once in canonical units (c along the twelve columns, 0–14; r across,
 * 0–5: rows of numbers 0–3 with 3·6·9… on top, dozens 3–4, even-money 4–5) and mapped to each
 * orientation, so the two can never disagree about which chip covers what.
 */
import { SPOTS, type BetKind } from "../bets";

export type Orientation = "wide" | "tall";

/** a spot drawn as a cell (numbers, outside bets) or as a point on a line or corner (inside bets) */
export type SpotShape =
  | { type: "cell"; c0: number; c1: number; r0: number; r1: number }
  | { type: "point"; c: number; r: number; /** which way the line runs, for the hit zone */ along: "c" | "r" | "corner" };

export type BoardSpot = { key: string; kind: BetKind; shape: SpotShape };

const col = (n: number) => Math.ceil(n / 3); // 1..12
const row = (n: number) => 2 - ((n - 1) % 3); // top edge r of number n: 3 → 0, 1 → 2

function shapeFor(key: string, kind: BetKind, nums: readonly number[]): SpotShape {
  switch (kind) {
    case "straight": {
      const n = nums[0];
      if (n === 0) return { type: "cell", c0: 0, c1: 1, r0: 0, r1: 3 };
      return { type: "cell", c0: col(n), c1: col(n) + 1, r0: row(n), r1: row(n) + 1 };
    }
    case "split": {
      const [a, b] = nums;
      if (a === 0) return { type: "point", c: 1, r: row(b) + 0.5, along: "r" };
      if (b === a + 1) return { type: "point", c: col(a) + 0.5, r: row(a), along: "c" };
      return { type: "point", c: col(a) + 1, r: row(a) + 0.5, along: "r" };
    }
    case "street":
      return { type: "point", c: col(nums[0]) + 0.5, r: 3, along: "c" };
    case "trio":
      return { type: "point", c: 1, r: nums.includes(1) ? 2 : 1, along: "corner" };
    case "corner":
      return { type: "point", c: col(nums[0]) + 1, r: row(nums[0]), along: "corner" };
    case "four":
      return { type: "point", c: 1, r: 3, along: "corner" };
    case "line":
      return { type: "point", c: col(nums[0]) + 1, r: 3, along: "corner" };
    case "dozen": {
      const d = Number(key.split(":")[1]);
      return { type: "cell", c0: 1 + 4 * (d - 1), c1: 5 + 4 * (d - 1), r0: 3, r1: 4 };
    }
    case "column": {
      const k = Number(key.split(":")[1]); // column 1 holds 1, 4 … (bottom row)
      return { type: "cell", c0: 13, c1: 14, r0: 3 - k, r1: 4 - k };
    }
    default: {
      const order: BetKind[] = ["low", "even", "red", "black", "odd", "high"];
      const i = order.indexOf(kind);
      return { type: "cell", c0: 1 + 2 * i, c1: 3 + 2 * i, r0: 4, r1: 5 };
    }
  }
}

export const BOARD_SPOTS: readonly BoardSpot[] = [...SPOTS.values()].map((s) => ({ key: s.key, kind: s.kind, shape: shapeFor(s.key, s.kind, s.numbers) }));

/** canonical extents */
const C_MAX = 14;
const R_MAX = 5;

/**
 * Canonical → board fractions (0–1 of the board's width and height). Tall: the numbers' rows run
 * left to right 1·2·3 (x = 3 − r), the dozen and even-money strips sit on the right (x = r).
 * `pad` leaves a margin for the street / line chips on the board's outer edge.
 */
export function project(o: Orientation, c: number, r: number, strip = r > 3): { x: number; y: number } {
  if (o === "wide") return { x: c / C_MAX, y: r / R_MAX };
  const x = strip ? r : 3 - r;
  return { x: x / R_MAX, y: c / C_MAX };
}

export type Rect = { x: number; y: number; w: number; h: number };

export function cellRect(o: Orientation, s: Extract<SpotShape, { type: "cell" }>): Rect {
  // the dozen and even-money cells (r ≥ 3) live on the strips: both corners map the strip way
  const strip = s.r0 >= 3;
  const a = project(o, s.c0, s.r0, strip);
  const b = project(o, s.c1, s.r1, strip);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** board aspect (width / height) per orientation, in canonical units */
export const ASPECT: Record<Orientation, number> = { wide: C_MAX / R_MAX, tall: R_MAX / C_MAX };

/** the centre of any spot, in board fractions */
export function spotCenter(o: Orientation, s: SpotShape): { x: number; y: number } {
  if (s.type === "point") return project(o, s.c, s.r);
  const r = cellRect(o, s);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * Does a point spot's line run horizontally on screen? "c" lines run along the twelve columns
 * (horizontal in wide, vertical in tall); "r" lines the other way.
 */
export function lineIsHorizontal(o: Orientation, along: "c" | "r"): boolean {
  return o === "wide" ? along === "c" : along === "r";
}
