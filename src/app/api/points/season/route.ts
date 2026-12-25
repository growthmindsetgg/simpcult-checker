import { seasonAt } from "@/lib/points/config";
import { seasonView } from "@/lib/points/shared";
import { maybeSnapshot } from "@/lib/points/snapshots";
import { closeDueDays } from "@/lib/points/pace";
import { cached, throttled } from "@/lib/points/memo";
import { fallback } from "@/lib/points/mirror";
import { isStorageLimit } from "@/lib/points/store";
import { background, handle, okShared } from "@/lib/points/http";

export const dynamic = "force-dynamic";
// room for the after-response work (snapshot, closing yesterday's daily split)
export const maxDuration = 60;

/** The season meters. When the database refuses requests, the last daily copy answers, with `copyAt`. */
export const GET = handle(async (req: Request) => {
  background(() => maybeSnapshot());
  background(() => throttled("closeDueDays", 60_000, () => closeDueDays()));
  const q = Number(new URL(req.url).searchParams.get("season"));
  // a season that hasn't started has no meters of its own yet
  const s = Number.isSafeInteger(q) && q >= 1 && q <= Math.max(1, seasonAt()) ? q : seasonAt();
  try {
    // the same for everyone: one read per instance for 2 minutes (and the CDN keeps the answer)
    return okShared(await cached(`season:${s}`, 120_000, () => seasonView(s)));
  } catch (e) {
    const copy = isStorageLimit(e) ? await cached("mirror", 300_000, fallback) : null;
    if (!copy || s !== Math.max(1, seasonAt(copy.at))) throw e;
    return okShared({ ...(copy.season as object), copyAt: copy.at }, 30); // briefly, so live numbers are back soon after the database is
  }
});
