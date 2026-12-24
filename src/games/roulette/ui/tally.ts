import { colorOf } from "../config";

/**
 * What the last spins on this page add up to, for the tote board beside the wheel. It only counts
 * what the page already holds (the last 20 spins): nothing is fetched for it. There is no "cold"
 * list on purpose: twenty spins can't cover thirty-seven numbers, so most of the wheel would be on it.
 */
export type Tally = {
  spins: number;
  red: number;
  black: number;
  green: number;
  /** numbers that came up more than once, most often first; a tie goes to the one seen last */
  hot: { n: number; times: number }[];
};

const HOT_MAX = 3;

/** `recent` is newest first */
export function tally(recent: readonly { pocket: number }[]): Tally {
  const out: Tally = { spins: recent.length, red: 0, black: 0, green: 0, hot: [] };
  // a Map keeps the order numbers are first met in, and the list is newest first: ties sort themselves
  const times = new Map<number, number>();
  for (const { pocket } of recent) {
    out[colorOf(pocket)]++;
    times.set(pocket, (times.get(pocket) ?? 0) + 1);
  }
  out.hot = [...times]
    .filter(([, t]) => t > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, HOT_MAX)
    .map(([n, t]) => ({ n, times: t }));
  return out;
}
