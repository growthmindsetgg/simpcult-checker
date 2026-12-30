import { assertSameOrigin, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";
import { rateLimit } from "@/lib/server/ratelimit";
import { quote } from "@/lib/shop/server";

export const dynamic = "force-dynamic";

/** { product: "spoints", mon }, { product: "spins" } or { product: "billboard", ref: <advert id> }: a price for half an hour, and the transaction to sign */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const body = await readJson<{ product?: unknown; mon?: unknown; ref?: unknown }>(req);
  if (!(await rateLimit("shop-quote", s.address.toLowerCase(), 40, 3600))) throw new HttpError(429, "That was a lot of prices. Try again in an hour.", "too_many");
  return ok(await quote(s.address, body));
});
