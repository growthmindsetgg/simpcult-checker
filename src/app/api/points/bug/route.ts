import { reportBug } from "@/lib/points/bugs";
import { markLater } from "@/lib/points/users";
import { assertSameOrigin, handle, ok, readJson, requireSession } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/** { what, where, link? }: a bug report for the admin queue (lib/points/bugs.ts) */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const body = await readJson<{ what?: unknown; where?: unknown; link?: unknown }>(req);
  const submission = await reportBug(s.address, body);
  markLater(s.address, "active");
  return ok({ submission }, 201);
});
