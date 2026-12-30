/** Your own line put into a shared board that may be a few seconds older. Pure, so node can test it. */
import type { LeaderRow, WeekRow } from "./lib";

export type MineSeason = { address: string; points: number; games: number; rank: number | null; gamesRank: number | null };
export type MineWeek = { address: string; week: string; net: number; rounds: number };

/** a line already on the board gets the fresh numbers, and the board is put back in order */
export function mergeSeason(rows: LeaderRow[], board: "games" | "season", mine: MineSeason): LeaderRow[] {
  if (!rows.some((r) => r.address === mine.address)) return rows; // off the list: the "your rank" line shows it
  const value = (r: LeaderRow) => (board === "games" ? (r.total ?? r.points) : r.points);
  return rows
    .map((r) => (r.address === mine.address ? { ...r, points: mine.points, games: mine.games, total: mine.points + mine.games } : r))
    .sort((a, b) => value(b) - value(a) || a.rank - b.rank)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** the week's order: qualifying lines first, by net. Prizes shown stay with their place. */
export function mergeWeek(rows: WeekRow[], min: number, mine: MineWeek): WeekRow[] {
  if (!rows.some((r) => r.address === mine.address)) return rows;
  const prizes = rows.map((r) => r.prize);
  return rows
    .map((r) => (r.address === mine.address ? { ...r, net: mine.net, rounds: mine.rounds, qualifies: mine.net > 0 && mine.rounds >= min } : r))
    .sort((a, b) => Number(b.qualifies) - Number(a.qualifies) || b.net - a.net || b.rounds - a.rounds || a.rank - b.rank)
    .map(({ prize: _old, ...r }, i) => ({ ...r, rank: i + 1, ...(r.qualifies && prizes[i] ? { prize: prizes[i] } : {}) }));
}
