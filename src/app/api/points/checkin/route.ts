import { checkin } from "@/lib/points/checkin";
import { maybeSnapshot } from "@/lib/points/snapshots";
import { closeDueDays } from "@/lib/points/pace";
import { throttled } from "@/lib/points/memo";
import { background, assertSameOrigin, handle, ok, requireSession } from "@/lib/points/http";

export const dynamic = "force-dynamic";
// room for the after-response work (snapshot, closing yesterday's daily split)
export const maxDuration = 60;

export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  background(() => maybeSnapshot());
  background(() => throttled("closeDueDays", 60_000, () => closeDueDays()));
  const r = await checkin(s.address);
  return ok({
    balance: r.balance,
    amount: r.entry.amount,
    multiplier: r.multiplier,
    units: r.units,
    /** the simp-day factor this check-in counted at (2 on the wallet's simp day, else 1) */
    simpDay: r.simpDay,
    /** the holders' 2× (1 for everyone else); with a simp day it is still 2×, not 4× */
    bonus: r.bonus,
    streak: r.streak,
    duplicate: r.duplicate,
  });
});
