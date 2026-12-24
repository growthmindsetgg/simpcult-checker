import type { Hex } from "viem";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";
import { localLimit } from "@/lib/server/ratelimit";
import { claim } from "@/lib/shop/server";

export const dynamic = "force-dynamic";

/** { tx }: hand over what this transaction paid for. "pending" (202) until Monad has made it final. */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  const { tx } = await readJson<{ tx?: unknown }>(req);
  if (typeof tx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(tx)) throw new HttpError(400, "Paste the whole transaction hash: 0x and 64 more characters.", "bad_tx");
  if (!localLimit("shop-claim", s.address.toLowerCase(), 60, 300)) throw new HttpError(429, "Too many tries. Wait five minutes.", "too_many");
  const out = await claim(s.address, tx.toLowerCase() as Hex);
  return ok(out, out.status === "pending" ? 202 : 200);
});
