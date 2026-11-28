import { claimHandle, releaseHandle, verifyHandle } from "@/lib/points/xhandle";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";

export const dynamic = "force-dynamic";

/**
 * The profile's X handle:
 *   { handle }        → claim (returns a one-time code to post from it)
 *   { url }           → verify: the post must be by that handle and contain the code
 *   { release: true } → let the handle go (another wallet can verify it after a cooldown)
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const body = await readJson<{ handle?: string; url?: string; release?: boolean }>(req);
  if (body.release === true) {
    await releaseHandle(s.address);
    return ok({ released: true });
  }
  const x =
    typeof body.url === "string" && body.url
      ? await verifyHandle(s.address, body.url)
      : typeof body.handle === "string" && body.handle
        ? await claimHandle(s.address, body.handle)
        : null;
  if (!x) throw new HttpError(400, "Send a handle, a post link, or release.");
  return ok({ handle: x.handle, verified: x.verified, code: x.verified ? undefined : x.code });
});
