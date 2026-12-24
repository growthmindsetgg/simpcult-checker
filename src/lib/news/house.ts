import { liveGames } from "@/games/registry";
import { BOARD_DAYS, PRICE_MON } from "@/lib/billboard/rules";
import { POINTS_CONFIG, seasonAt } from "@/lib/points/config";
import type { NewsItem } from "./types";

const n = (v: number) => v.toLocaleString("en-US");

/**
 * The owner asked for "Crashmarket" on the board. CRSH Market, the livestream prediction market on
 * Monad, is our best reading of that name, not a confirmed one. To mean something else, change it
 * here; without `volume` the line simply carries no figure.
 */
export const CRASHMARKET = {
  name: "CRSH Market",
  about: "livestream prediction market on Monad",
  url: "https://crshmarket.com/",
  volume: "https://api.llama.fi/summary/dexs/crshmarket?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true",
};

/** with what was bet there when DefiLlama says, and who it is when it doesn't */
export function crashmarketLine(now: number, volume?: string | null): NewsItem {
  const { name, about, url } = CRASHMARKET;
  return { id: "market-crashmarket", kind: "market", title: volume ? `${name} on Monad: ${volume}` : `${name}: ${about}`, source: volume ? "DefiLlama" : new URL(url).hostname, url, ...(volume ? { at: new Date(now).toISOString() } : {}) };
}

/**
 * The site's own lines. Every number comes from the settings the site runs on, so a line can't go on
 * saying something that has since changed.
 */
export function houseLines(now: number): NewsItem[] {
  const games = liveGames().length;
  const c = POINTS_CONFIG.rewards.checkin;
  const line = (id: string, title: string, url: string): NewsItem => ({ id: `house-${id}`, kind: "house", title, source: "Simp Cult", url });
  const out = [line("games", `${games} games are open, all played with SIMP Points`, "/games")];
  // earning is closed before the first season opens
  if (seasonAt(now) >= 1) {
    out.push(line("week", `First place on the weekly game board: ${n(POINTS_CONFIG.gameWeek.prizes[0])} SIMP Points`, "/portal"));
    const days = Math.round(c.maxStreakBonus / c.streakBonusPerDay) + 1;
    out.push(line("streak", `Check in ${days} days in a row and each check-in counts ${1 + c.maxStreakBonus}×`, "/portal"));
  }
  out.push(line("board", `Your line on this board: ${BOARD_DAYS} days for ${n(PRICE_MON)} MON`, "/billboard"));
  return out;
}
