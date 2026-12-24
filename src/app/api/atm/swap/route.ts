import { prepareSwap } from "@/lib/atm/server";
import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";
import { clientIp, localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * { coin, amount, to, least? }: a swap to MON for that wallet, checked and rehearsed, for the wallet to
 * sign. It is a POST so the address stays out of web addresses and logs. Dirol is told the coin, the
 * amount and the receiving wallet, because they are part of the transaction it writes.
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const body = await readJson<{ coin?: unknown; amount?: unknown; to?: unknown; least?: unknown }>(req);
  if (!localLimit("atm-swap", clientIp(req), 20, 60)) throw new HttpError(429, "That was a lot of swaps. Try again in a minute.", "too_many");
  return ok(await prepareSwap(body));
});
