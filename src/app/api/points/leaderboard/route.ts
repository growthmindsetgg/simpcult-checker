import { POINTS_CONFIG, seasonAt } from "@/lib/points/config";
import { leaderboard } from "@/lib/points/season";
import { publicNameInfo, type PublicName } from "@/lib/points/telegram";
import { forfeitedSet } from "@/lib/points/forfeit";
import { closeDueGameWeeks, previousWeek, weekBoard, weekEndMs, type WeekClose } from "@/lib/points/gameweek";
import { gameWeekId } from "@/lib/points/ledger";
import { store } from "@/lib/points/store";
import { K } from "@/lib/points/keys";
import { background, handle, okShared } from "@/lib/points/http";
import { cached, throttled } from "@/lib/points/memo";

export const dynamic = "force-dynamic";

/** a row's public name fields: `name` + `nameVerified` (bot or admin-confirmed) */
const nameOf = (n: PublicName | null) => (n ? { name: n.name, nameVerified: n.verified } : {});

/**
 * ?board=games (default, "Combined"): season points + net game result (display only).
 * ?board=season: season-earned points (the settlement basis).
 * ?board=week: this UTC week's net game profit; the top 5 that qualify get
 *   POINTS_CONFIG.gameWeek.prizes at the weekly close (also returns last week's winners).
 * `name` is a wallet's @handle only when it chose to show it (typed handles
 * show right away; `nameVerified` marks bot-verified or admin-confirmed ones;
 * an admin can remove a handle). A hidden wallet's handle never appears here. Forfeited wallets are left off every board.
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = Number(params.get("season"));
  const season = Number.isSafeInteger(q) && q >= 1 ? q : Math.max(1, seasonAt());
  const kind = params.get("board");
  if (kind === "week") background(() => throttled("closeDueGameWeeks", 60_000, () => closeDueGameWeeks()));
  // every board is the same for everyone: share one build per instance for 30s
  return okShared(await cached(`board:${season}:${kind === "week" ? "week" : kind === "season" ? "season" : "games"}`, 30_000, () => build(season, kind)));
});

async function build(season: number, kind: string | null) {
  if (kind === "week") {
    const week = gameWeekId();
    const last = previousWeek(week);
    const [rows, plan] = await Promise.all([weekBoard(week, 20), store().get<WeekClose>(K.gameWeekClose(last))]);
    const winners = plan?.winners ?? [];
    const names = await publicNameInfo([...rows.map((r) => r.address), ...winners.map((w) => w.address)]);
    const { prizes, minRounds } = POINTS_CONFIG.gameWeek;
    let paidPlace = 0;
    return {
      season,
      board: "week",
      week,
      endsAt: weekEndMs(week),
      prizes,
      minRounds,
      rows: rows.map((r, i) => {
        const prize = r.qualifies && paidPlace < prizes.length ? prizes[paidPlace++] : 0;
        return { ...r, ...nameOf(names[i]), ...(prize ? { prize } : {}) };
      }),
      lastWeek: plan
        ? {
            week: last,
            winners: winners.map((w, i) => ({ ...w, ...nameOf(names[rows.length + i]) })),
          }
        : null,
    };
  }

  const board = kind === "season" ? "season" : "games";
  const [all, banned] = await Promise.all([leaderboard(season, undefined, board), forfeitedSet()]);
  const rows = all.filter((r) => !banned.has(r.address)).map((r, i) => ({ ...r, rank: i + 1 }));
  const names = await publicNameInfo(rows.map((r) => r.address));
  return { season, board, rows: rows.map((r, i) => ({ ...r, ...nameOf(names[i]) })) };
}
