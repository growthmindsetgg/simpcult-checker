import { adminPile, recentlyReviewed, rewardBounds, defaultReward, SUBMISSION_KINDS } from "@/lib/points/submissions";
import { requireAdmin } from "@/lib/points/admin";
import { handle, ok } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/**
 * The review pile: alpha only. X posts are checked and paid by the machine;
 * `legacy` lists X slips still pending from before that (2026-11-28).
 */
export const GET = handle(async () => {
  const { via } = await requireAdmin();
  const [pile, reviewed] = await Promise.all([adminPile(200), recentlyReviewed(50)]);
  const rewards = Object.fromEntries(SUBMISSION_KINDS.map((k) => [k, { default: defaultReward(k), ...rewardBounds(k) }]));
  return ok({
    pending: pile.alpha,
    legacy: pile.legacy,
    reviewed,
    rewards,
    via,
  });
});
