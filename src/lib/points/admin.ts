import "server-only";
import { hasPass } from "@/lib/server/adminpass";
import { getSession, type Session } from "@/lib/server/session";
import { HttpError, isAdmin, isAdminSession, requireSession, type Admin } from "./http";

/** a sign-in opens the admin side for 12 hours, as long as the password does; elsewhere it lasts its 7 days */
const FRESH_SEC = 12 * 60 * 60;

/** an admin wallet, signed in (with a signature) within the last 12 hours */
export function isFreshAdmin(s: Session | null, now = Date.now()): s is Session {
  return isAdminSession(s) && now / 1000 - s!.iat <= FRESH_SEC;
}

/** is there a wallet that could sign in as admin? Half an address is nobody's */
const walletsListed = () => (process.env.POINTS_ADMINS ?? "").split(",").some((a) => /^0x[0-9a-f]{40}$/i.test(a.trim()));

/**
 * Who is asking, or a refusal. `wallet: true` is for what can't be taken back (paying out, granting,
 * closing a season): it asks for an admin wallet, where one is listed in POINTS_ADMINS. With none
 * listed the password does everything, as nobody could sign in any other way.
 */
export async function requireAdmin({ wallet = false } = {}): Promise<Admin> {
  const s = await getSession();
  if (isFreshAdmin(s)) return { address: s.address, via: "wallet" };
  if (await hasPass()) {
    if (wallet && walletsListed()) {
      // an admin wallet that is signed in, only too long ago, is told just that
      const why = isAdminSession(s) ? "your sign-in is more than 12 hours old. sign out and sign in with your wallet again" : "sign in with an admin wallet to do this";
      throw new HttpError(403, why, "wallet_admin_required");
    }
    return { address: "password", via: "password" };
  }
  const own = await requireSession();
  if (!isAdmin(own.address)) throw new HttpError(403, "admins only", "not_admin");
  throw new HttpError(
    403,
    own.method === "siwe"
      ? "your sign-in is more than 12 hours old — sign out and verify by signing again"
      : "admin needs a signature sign-in — sign out and verify by signing",
    "siwe_required",
  );
}
