import { requireAdmin } from "@/lib/points/admin";
import { POINTS_CONFIG, seasonAt, seasonBudget } from "@/lib/points/config";
import { seasonOverview } from "@/lib/points/season";
import { lastHoldingRun } from "@/lib/points/holding";
import { takenSnapshots } from "@/lib/points/snapshots";
import { store } from "@/lib/points/store";
import { handle, ok } from "@/lib/points/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  await requireAdmin();
  const season = Math.max(1, seasonAt());
  return ok({
    overview: await seasonOverview(season),
    seasonBudget: seasonBudget(season),
    lastHoldingRun: await lastHoldingRun(),
    /** taken snapshots only (times, counts); upcoming times are never exposed */
    snapshots: await takenSnapshots(season),
    /** how many NFTs there are: a snapshot with fewer `tokens` didn't see every holder */
    nftSupply: POINTS_CONFIG.holding.nftSupply,
    persistent: store().persistent,
  });
});
