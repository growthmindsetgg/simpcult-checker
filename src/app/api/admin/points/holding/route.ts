import { lastHoldingRun, runHoldingAccrual } from "@/lib/points/holding";
import { mirror } from "@/lib/points/mirror";
import { saveUsageConfig } from "@/lib/server/usage";
import { requireAdmin } from "@/lib/points/admin";
import { assertSameOrigin, handle, HttpError, isCron, ok } from "@/lib/points/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily holding count (NFT-days) + any random snapshot that's due.
 *   GET  — Vercel cron (Authorization: Bearer CRON_SECRET), see vercel.json.
 *   POST — an admin pressing "count holding" in /portal/admin.
 * Idempotent per tokenId per UTC day, so extra runs never double-count.
 * Nothing is paid here: the holding drop pays once at season end.
 * When the chain can't name every owner, nothing is counted at all: the check of the Telegram group
 * (/api/cron/recheck, three hours later) counts then, or an admin presses the button.
 */
export const GET = handle(async (req: Request) => {
  if (!isCron(req)) {
    await requireAdmin();
    return ok({ last: await lastHoldingRun() });
  }
  const run = await runHoldingAccrual().catch((e: Error) => {
    console.error("[points] nightly count: nothing counted:", e.message);
    return null;
  });
  // then the day's backup copy, whatever became of the count; a failed copy never fails the count
  const copy = await mirror().catch((e) => ({ ok: false, why: (e as Error).message.slice(0, 160) }));
  // the Usage tab shows when the last copy was made, or why it wasn't
  await saveUsageConfig({ copy: { at: Date.now(), ok: copy.ok, ...(copy.why ? { why: copy.why } : {}) } }).catch(() => {});
  if (!copy.ok) console.error("[mirror] no copy today:", copy.why);
  if (!run) throw new HttpError(503, "the nightly count failed: nothing was counted. it can be started again.", "count_failed");
  return ok({ ...run, copy });
});

export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireAdmin();
  console.log("[points] holding count by", s.address.toLowerCase());
  return ok(await runHoldingAccrual());
});
