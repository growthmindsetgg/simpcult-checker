import { NextResponse } from "next/server";
import { isCron } from "@/lib/points/http";
import { live } from "@/games/arena/live/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily (vercel.json). The backstop for live-arena payouts: any viewer, the bettor's next visit
 * or their next bet normally settles a round within seconds of its show ending; this settles every
 * round that took a real bet and is still open (the list the bets write), plus each game's last
 * two hours as a net. Idempotent; counts only in the response.
 */
export async function GET(req: Request) {
  if (!isCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await live().sweepRecent(24));
  } catch (e) {
    console.error("[cron/live-settle]", e);
    return NextResponse.json({ error: "sweep failed" }, { status: 500 });
  }
}
