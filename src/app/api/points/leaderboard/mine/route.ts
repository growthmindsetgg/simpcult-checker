import { seasonAt } from "@/lib/points/config";
import { gameWeekId } from "@/lib/points/ledger";
import { myRank } from "@/lib/points/season";
import { K } from "@/lib/points/keys";
import { store } from "@/lib/points/store";
import { handle, ok, requireSession } from "@/lib/points/http";
import { cached } from "@/lib/points/memo";

export const dynamic = "force-dynamic";

/**
 * The signed-in wallet's own line on a board (?board=games|season|week), read fresh, so your result
 * shows at once while the shared board (../route.ts) catches up. Asked when a board comes into view,
 * never on a timer.
 */
export const GET = handle(async (req: Request) => {
  const { address } = await requireSession();
  const a = address.toLowerCase();
  const board = new URL(req.url).searchParams.get("board");
  return ok(
    await cached(`mine:${board === "week" ? "week" : "season"}:${a}`, 3_000, async () => {
      if (board !== "week") return { address: a, ...(await myRank(a, Math.max(1, seasonAt()))) };
      const week = gameWeekId();
      const [net, rounds] = await Promise.all([store().zscore(K.gameWeek(week), a), store().zscore(K.gameWeekRounds(week), a)]);
      return { address: a, week, net: net ?? 0, rounds: rounds ?? 0 };
    }),
  );
});
