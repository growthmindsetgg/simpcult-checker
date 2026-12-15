import { seasonAt } from "@/lib/points/config";
import { leaderboard } from "@/lib/points/season";
import { handle, ok } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/**
 * ?board=season (default): ranked by season-earned points (the settlement basis).
 * ?board=games: ranked by season points + net game result (display only).
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = Number(params.get("season"));
  const season = Number.isSafeInteger(q) && q >= 1 ? q : Math.max(1, seasonAt());
  const board = params.get("board") === "games" ? "games" : "season";
  return ok({ season, board, rows: await leaderboard(season, undefined, board) });
});
