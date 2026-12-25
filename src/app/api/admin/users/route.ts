import { requireAdmin } from "@/lib/points/admin";
import { handle, HttpError, ok } from "@/lib/points/http";
import { usersIn } from "@/lib/points/users";
import { isDay } from "@/lib/points/usermath";

export const dynamic = "force-dynamic";

/** GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (UTC, both included; default the last 7 days) → counts only, never wallets */
export const GET = handle(async (req: Request) => {
  await requireAdmin();
  const q = new URL(req.url).searchParams;
  const from = q.get("from") ?? undefined;
  const to = q.get("to") ?? undefined;
  for (const d of [from, to]) if (d !== undefined && !isDay(d)) throw new HttpError(400, "Dates look like 2026-12-22.");
  if (from && to && from > to) throw new HttpError(400, "The first day must come before the last.");
  return ok(await usersIn({ from, to }));
});
