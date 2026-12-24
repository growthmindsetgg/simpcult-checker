import { handle, HttpError, okShared } from "@/lib/points/http";
import { holdings } from "@/lib/server/holders";
import { clientIp, localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/** MON held by the treasury and by every holder, live from Monad (at most half a minute old) */
export const GET = handle(async (req: Request) => {
  if (!localLimit("dao-balances", clientIp(req), 30, 60)) throw new HttpError(429, "Slow down a little.");
  try {
    return okShared(await holdings(), 30);
  } catch {
    throw new HttpError(502, "Monad didn’t answer. Try again in a moment.");
  }
});
