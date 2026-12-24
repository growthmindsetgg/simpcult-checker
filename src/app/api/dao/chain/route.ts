import { handle, HttpError, okShared } from "@/lib/points/http";
import { monadSize } from "@/lib/server/monadSize";
import { clientIp, localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/** Monad's TVL and MON's market cap in dollars, for the value of one NFT on the DAO page */
export const GET = handle(async (req: Request) => {
  if (!localLimit("dao-chain", clientIp(req), 30, 60)) throw new HttpError(429, "Slow down a little.");
  const size = await monadSize();
  // a missing part is asked for again soon, a whole answer may stand for a while
  return okShared(size, size.tvl && size.cap ? 120 : 15);
});
