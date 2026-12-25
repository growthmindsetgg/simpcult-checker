import { clearPassCookie } from "@/lib/server/adminpass";
import { clearSessionCookie } from "@/lib/server/session";
import { crossSite, fail, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** signs this browser out of everything: the wallet, and the admin password if it was entered here */
export async function POST(req: Request) {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  await clearSessionCookie();
  await clearPassCookie();
  return json({ ok: true });
}
