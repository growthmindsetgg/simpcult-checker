import { isFreshAdmin } from "@/lib/points/admin";
import { handle, ok } from "@/lib/points/http";
import { hasPass } from "@/lib/server/adminpass";
import { getSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";

/**
 * Is this browser the site's admin? Never an error for those who aren't: the DAO page asks, to know which
 * kinds of proposal to offer. It lives under /api/admin because the password's cookie is only sent there.
 */
export const GET = handle(async () => ok({ admin: (await hasPass()) || isFreshAdmin(await getSession()) }));
