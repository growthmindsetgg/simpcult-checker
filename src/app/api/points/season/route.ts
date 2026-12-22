import { seasonAt } from "@/lib/points/config";
import { seasonOverview } from "@/lib/points/season";
import { maybeSnapshot } from "@/lib/points/snapshots";
import { closeDueDays } from "@/lib/points/pace";
import { cached, throttled } from "@/lib/points/memo";
import { background, handle, okShared } from "@/lib/points/http";

export const dynamic = "force-dynamic";
// room for the after-response work (snapshot, closing yesterday's daily split)
export const maxDuration = 60;

export const GET = handle(async (req: Request) => {
  background(() => maybeSnapshot());
  background(() => throttled("closeDueDays", 60_000, () => closeDueDays()));
  const q = Number(new URL(req.url).searchParams.get("season"));
  const s = Number.isSafeInteger(q) && q >= 1 ? q : seasonAt();
  // the same for everyone: share one read per instance for 30s
  const o = await cached(`season:${s}`, 30_000, () => seasonOverview(s));
  // house (game) flow stays admin-only; snapshot times are never revealed, only how many were taken
  return okShared({
    season: o.season,
    live: o.live,
    start: o.start,
    end: o.end,
    pools: o.pools,
    buckets: o.buckets,
    finalWindow: o.finalWindow,
    snapshots: o.snapshots,
    today: o.today,
    telegramMultiplier: o.telegramMultiplier,
    simps: o.simps,
    current: seasonAt(),
    now: Date.now(),
  });
});
