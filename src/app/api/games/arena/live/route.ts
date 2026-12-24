import { NextResponse, type NextRequest } from "next/server";
import { livePublic } from "@/games/arena/live/server";
import { featuredGame, isLiveGame } from "@/games/arena/live/schedule";

export const dynamic = "force-dynamic";

/**
 * GET ?game=<chog-fight|molandak-race|moncock-fight> → that game's live round, the one everyone
 * is watching (no game: the show that's on, or the next one): the schedule, the committed lineup and odds, who's
 * betting (real wallets, shortened, and the bots), the reveal once betting has closed, results.
 * Public (no sign-in). The CDN keeps it a few seconds so a busy room costs Redis nothing extra;
 * `now` is corrected by the client with the Age header.
 */
export async function GET(req: NextRequest) {
  // a preview's store isn't production's: show the round, but never settle anything there
  const sweep = process.env.VERCEL_ENV !== "preview";
  const q = req.nextUrl.searchParams.get("game");
  const game = isLiveGame(q) ? q : featuredGame(Date.now());
  try {
    const data = { ...(await livePublic(game, sweep)), now: Date.now() };
    return NextResponse.json(data, {
      headers: {
        "cache-control": "public, max-age=0, must-revalidate",
        "vercel-cdn-cache-control": "max-age=3, stale-while-revalidate=2",
      },
    });
  } catch (e) {
    console.error("[live] public state failed", e);
    return NextResponse.json({ code: "server", error: "the live arena is warming up. back soon." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
