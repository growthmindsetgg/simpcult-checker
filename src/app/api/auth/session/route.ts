import { getSession } from "@/lib/server/session";
import { nftBalance } from "@/lib/server/chain";
import { json } from "@/lib/server/http";
import { localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/** a slow Monad RPC must not hold the header: past this, the balance stored at sign-in stands in */
const BALANCE_TIMEOUT_MS = 1500;

export async function GET() {
  const s = await getSession();
  if (!s) return json({ session: null });
  // one wallet asking all the time gets the balance from its sign-in, and the chain isn't asked again
  if (!localLimit("session-balance", s.address, 60, 60)) return json({ session: { address: s.address, method: s.method, balance: s.balance, exp: s.exp } });
  // live balance so the UI never shows stale holder status (when the chain answers in time)
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<number>((resolve) => {
    timer = setTimeout(() => resolve(s.balance), BALANCE_TIMEOUT_MS);
  });
  const balance = await Promise.race([nftBalance(s.address).catch(() => s.balance), late]);
  clearTimeout(timer);
  return json({ session: { address: s.address, method: s.method, balance, exp: s.exp } });
}
