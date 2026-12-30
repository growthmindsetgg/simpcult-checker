import { seasonAt } from "@/lib/points/config";
import { boardView, type BoardKind } from "@/lib/points/shared";
import { closeDueGameWeeks } from "@/lib/points/gameweek";
import { fallback } from "@/lib/points/mirror";
import { isStorageLimit } from "@/lib/points/store";
import { background, handle, okShared } from "@/lib/points/http";
import { cached, throttled } from "@/lib/points/memo";
import { K } from "@/lib/points/keys";
import { gameWeekId } from "@/lib/points/ledger";
import { NextResponse } from "next/server";
import { liveBoard } from "./live";

export const dynamic = "force-dynamic";
const CDN_SECONDS = 3;

/**
 * ?board=games (default, "Combined"): season points + net game result (display only).
 * ?board=season: season-earned points (the settlement basis).
 * ?board=week: this UTC week's net game profit; the top 5 that qualify get
 *   POINTS_CONFIG.gameWeek.prizes once an admin has approved the week's list (also returns last
 *   week's winners, or `checking` while they wait for that).
 * `name` is the wallet's linked username, Telegram's or a verified X one (`nameVia` says which),
 * unless its player shows the wallet address instead. `nameVerified` marks a proven one, and an
 * admin can remove a handle. A name its player hides never appears here. Forfeited wallets are left off every board.
 * When the database refuses requests (its monthly limit), the last daily copy answers, with `copyAt`.
 * A board is at most CHECK_MS (./live.ts) plus CDN_SECONDS old while someone is looking at it.
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const q = Number(params.get("season"));
  const now = Math.max(1, seasonAt());
  const season = Number.isSafeInteger(q) && q >= 1 && q <= now ? q : now; // a season that hasn't started has no board yet
  const b = params.get("board");
  const kind: BoardKind = b === "week" || b === "season" ? b : "games";
  if (kind === "week") background(() => throttled("closeDueGameWeeks", 60_000, () => closeDueGameWeeks()));
  try {
    // every board is the same for everyone: one build per instance (./live.ts), and the CDN keeps the answer a moment
    const rankKey = kind === "week" ? K.gameWeek(gameWeekId()) : kind === "games" ? K.lbTotal(season) : K.lb(season);
    const view = await liveBoard(`board:${season}:${kind}`, rankKey, () => boardView(season, kind));
    return NextResponse.json(view, { headers: { "cache-control": "public, max-age=0, must-revalidate", "vercel-cdn-cache-control": `max-age=${CDN_SECONDS}` } });
  } catch (e) {
    const copy = isStorageLimit(e) ? await cached("mirror", 300_000, fallback) : null;
    if (!copy || season !== Math.max(1, seasonAt(copy.at))) throw e;
    return okShared({ ...(copy.boards[kind] as object), copyAt: copy.at }, 30); // briefly, so live numbers are back soon after the database is
  }
});
