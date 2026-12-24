import { myAds, removeDraft, saveDraft } from "@/lib/billboard/ads";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";
import { rateLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/** Your own adverts, unpaid drafts included, and how many spots are free. */
export const GET = handle(async () => {
  const s = await requireSession();
  return ok(await myAds(s.address));
});

const writes = async (address: string) => {
  if (!(await rateLimit("billboard", address.toLowerCase(), 30, 3600))) throw new HttpError(429, "That was a lot of changes. Try again in an hour.", "too_many");
};

/** { text, link, id? }: a new draft, or a change to one of yours that isn't paid for yet */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const b = await readJson<{ id?: unknown; text?: unknown; link?: unknown }>(req);
  await writes(s.address);
  return ok({ ad: await saveDraft(s.address, b) });
});

/** { id }: throws an unpaid draft away */
export const DELETE = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const b = await readJson<{ id?: unknown }>(req);
  await writes(s.address);
  await removeDraft(s.address, b.id);
  return ok({ removed: true });
});
