import { claimFollow, followState } from "@/lib/points/follow";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";
import { getSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
// the first claim of an X account reads one post per account that was paid before
export const maxDuration = 60;

/** what this wallet can still claim → { signedIn, xLinked, done } */
export const GET = handle(async () => {
  const s = await getSession();
  return ok(s ? { signedIn: true, ...(await followState(s.address)) } : { signedIn: false, xLinked: false, done: [] });
});

/** { target } → { paid } */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const { target } = await readJson<{ target?: unknown }>(req);
  if (typeof target !== "string") throw new HttpError(400, "Unknown account.");
  return ok({ paid: await claimFollow(s.address, target) });
});
