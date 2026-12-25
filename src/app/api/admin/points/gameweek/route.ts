import { approveGameWeek, GameWeekError, previousWeek, skipGameWeek, weekStartMs } from "@/lib/points/gameweek";
import { requireAdmin } from "@/lib/points/admin";
import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";
import { K } from "@/lib/points/keys";
import { gameWeekId } from "@/lib/points/ledger";
import { store } from "@/lib/points/store";
import { prizeWeeks } from "@/lib/server/prizeWeeks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET → last week's list (made now if it's due, from Monday 06:00 UTC), older ones still waiting, and the running week, each with the live rounds its wallets shared and what's known about them */
export const GET = handle(async () => {
  await requireAdmin();
  return ok(await prizeWeeks());
});

/**
 * For an admin wallet.
 * { week, action: "skip" | "unskip", address } → leave a wallet out of the week's prizes, or put it back
 * { week, action: "approve", winners } → pay the week. `winners` is who the admin saw, in order: a list
 *   that has changed since isn't paid. Once approved, the same call only pays what's still unpaid.
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const by = (await requireAdmin({ wallet: true })).address.toLowerCase();
  const b = await readJson<{ week?: unknown; action?: unknown; address?: unknown; winners?: unknown }>(req);
  const week = typeof b.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.week) ? b.week : "";
  if (!week || !Number.isFinite(weekStartMs(week)) || gameWeekId(weekStartMs(week)) !== week) throw new HttpError(400, "bad week");
  // only last week's list is made on demand; an older week has to be on record
  if (week !== previousWeek(gameWeekId()) && !(await store().get(K.gameWeekClose(week)))) throw new HttpError(404, "no list for that week");
  try {
    if (b.action === "approve") {
      if (!Array.isArray(b.winners) || !b.winners.every((x) => typeof x === "string")) throw new HttpError(400, "send the winners you saw");
      const plan = await approveGameWeek(week, b.winners as string[], by);
      return ok({ paid: plan.paid.length, unpaid: plan.failed.length, done: plan.done });
    }
    if (b.action === "skip" || b.action === "unskip") {
      if (typeof b.address !== "string") throw new HttpError(400, "which wallet?");
      await skipGameWeek(week, b.address, b.action === "skip", by);
      return ok({ skipped: b.action === "skip" });
    }
  } catch (e) {
    if (e instanceof GameWeekError) throw new HttpError(e.code === "not_listed" ? 404 : 409, e.message, e.code);
    throw e;
  }
  throw new HttpError(400, "bad action");
});
