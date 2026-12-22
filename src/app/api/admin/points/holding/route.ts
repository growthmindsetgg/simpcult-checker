import { lastHoldingRun, runHoldingAccrual } from "@/lib/points/holding";
import { mirror } from "@/lib/points/mirror";
import { saveUsageConfig } from "@/lib/server/usage";
import { assertSameOrigin, handle, isCron, ok, requireAdmin } from "@/lib/points/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily holding count (NFT-days) + any random snapshot that's due.
 *   GET  — Vercel cron (Authorization: Bearer CRON_SECRET), see vercel.json.
 *   POST — an admin pressing "count holding" in /portal/admin.
 * Idempotent per tokenId per UTC day, so extra runs never double-count.
 * Nothing is paid here: the holding drop pays once at season end.
 */
export const GET = handle(async (req: Request) => {
  if (!isCron(req)) {
    await requireAdmin();
    return ok({ last: await lastHoldingRun() });
  }
  const run = await runHoldingAccrual();
  // then the day's backup copy; a failed copy never fails the count
  const copy = await mirror().catch((e) => ({ ok: false, why: (e as Error).message.slice(0, 160) }));
  // the Usage tab shows when the last copy was made, or why it wasn't
  await saveUsageConfig({ copy: { at: Date.now(), ok: copy.ok, ...(copy.why ? { why: copy.why } : {}) } }).catch(() => {});
  if (!copy.ok) console.error("[mirror] no copy today:", copy.why);
  return ok({ ...run, copy });
});

export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  await requireAdmin();
  return ok(await runHoldingAccrual());
});
