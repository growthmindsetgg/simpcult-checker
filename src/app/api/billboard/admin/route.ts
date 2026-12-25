import { approve, listForReview, markReturned, refuse } from "@/lib/billboard/ads";
import { requireAdmin } from "@/lib/points/admin";
import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/** Every advert that was paid for: waiting, on the board, and done, with the admins who decided (approvedBy, refusedBy, returnedBy). */
export const GET = handle(async () => {
  await requireAdmin();
  return ok(await listForReview());
});

/** { id, action: "approve" | "refuse" | "returned", reason? }: refuse also takes a running advert down; returned notes that the MON was sent back by hand */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const { address: by } = await requireAdmin();
  const b = await readJson<{ id?: unknown; action?: unknown; reason?: unknown }>(req);
  if (typeof b.id !== "string") throw new HttpError(400, "missing id");
  if (b.action === "approve") return ok({ ad: await approve(b.id, by) });
  if (b.action === "refuse") return ok({ ad: await refuse(b.id, typeof b.reason === "string" ? b.reason.slice(0, 1_000) : "", by) });
  if (b.action === "returned") return ok({ ad: await markReturned(b.id, by) });
  throw new HttpError(400, "action must be approve, refuse or returned");
});
