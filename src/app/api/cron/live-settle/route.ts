import { NextResponse } from "next/server";
import { isCron } from "@/lib/points/http";
import { live } from "@/games/arena/live/server";
import { scanSharedRounds } from "@/games/arena/live/sharedRounds";
import { previousWeek } from "@/lib/points/gameweek";
import { gameWeekId } from "@/lib/points/ledger";
import { kv } from "@/lib/server/store";
import { settleStables } from "@/lib/staking/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily (vercel.json). The backstop for live-arena payouts: any viewer, the bettor's next visit
 * or their next bet normally settles a round within seconds of its show ending; this settles every
 * round that took a real bet and is still open (the list the bets write), plus each game's last
 * two hours as a net. Idempotent; counts only in the response.
 *
 * Then it adds the day's rounds to the week's count of shared rounds (sharedRounds.ts), before their
 * stakes leave the store: last week's too, so a week's last rounds are in.
 *
 * Last, the staked animals' rounds (lib/staking/stable.ts), once staking is live.
 */
export async function GET(req: Request) {
  if (!isCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const swept = await live().sweepRecent(24);
    const week = gameWeekId();
    const shared: Record<string, boolean> = {};
    for (const w of [previousWeek(week), week])
      shared[w] = await scanSharedRounds(kv(), w, { budgetMs: 12_000 }).then(
        (r) => r.upToDate,
        (e) => (console.error("[cron/live-settle] shared rounds", e), false),
      );
    const staked = await settleStables();
    return NextResponse.json({ ...swept, shared, staked });
  } catch (e) {
    console.error("[cron/live-settle]", e);
    return NextResponse.json({ error: "sweep failed" }, { status: 500 });
  }
}
