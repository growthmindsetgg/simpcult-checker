import { handle, HttpError, okShared } from "@/lib/points/http";
import { monadSize } from "@/lib/server/monadSize";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { shopIncome } from "@/lib/server/shopIncome";

export const dynamic = "force-dynamic";

/** Monad's TVL and MON's market cap in dollars, and what the shop sold for: the value of one NFT on the DAO page */
export const GET = handle(async (req: Request) => {
  // an open page asks once a minute, and a whole office can sit behind one address
  if (!localLimit("dao-chain", clientIp(req), 180, 60)) throw new HttpError(429, "Slow down a little.");
  const [size, income] = await Promise.all([monadSize(), shopIncome()]);
  // a missing part is asked for again soon, a whole answer may stand for a while
  return okShared({ ...size, income }, size.tvl && size.cap && income ? 120 : 15);
});
