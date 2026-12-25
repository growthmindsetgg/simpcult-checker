import { handle, HttpError, okShared } from "@/lib/points/http";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { treasuryHoldings } from "@/lib/server/treasuryHoldings";

export const dynamic = "force-dynamic";
/** the names of some NFTs are looked up after the answer is sent, which can take 20 seconds */
export const maxDuration = 60;

/** what the Simp Cult treasury holds and what that is worth in MON (at most half a minute old) */
export const GET = handle(async (req: Request) => {
  // an open page asks twice a minute, and a whole office can sit behind one address
  if (!localLimit("dao-balances", clientIp(req), 300, 60)) throw new HttpError(429, "Slow down a little.");
  try {
    return okShared(await treasuryHoldings(), 30);
  } catch {
    throw new HttpError(502, "Monad didn’t answer. Try again in a moment.");
  }
});
