import { seasonAt } from "@/lib/points/config";
import { leaderboard } from "@/lib/points/season";
import { publicNames } from "@/lib/points/telegram";
import { handle, ok } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/**
 * ?board=season (default): ranked by season-earned points (the settlement basis).
 * ?board=games: ranked by season points + net game result (display only).
 * `name` is a wallet's @handle only when it chose to show a bot-verified
 * Telegram (live once the bot runs); everyone else is shown by address, and a
 * hidden wallet's handle never appears here.
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = Number(params.get("season"));
  const season = Number.isSafeInteger(q) && q >= 1 ? q : Math.max(1, seasonAt());
  const board = params.get("board") === "games" ? "games" : "season";
  const rows = await leaderboard(season, undefined, board);
  const names = await publicNames(rows.map((r) => r.address));
  return ok({ season, board, rows: rows.map((r, i) => (names[i] ? { ...r, name: names[i] } : r)) });
});
