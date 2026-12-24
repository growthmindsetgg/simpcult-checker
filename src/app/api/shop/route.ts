import { fail, ok } from "@/lib/points/http";
import { getPurse } from "@/lib/points";
import { getSession } from "@/lib/server/session";
import { perksOf, shopState } from "@/lib/shop/server";
import { NO_PERKS } from "@/lib/shop/prices";

export const dynamic = "force-dynamic";

/** Is the shop open, what does the signed-in wallet get on top, and what is in its purse? */
export async function GET() {
  try {
    const session = await getSession().catch(() => null);
    const [state, perks, purse] = await Promise.all([
      shopState(),
      session ? perksOf(session.address).catch(() => null) : NO_PERKS,
      session ? getPurse(session.address).catch(() => null) : null,
    ]);
    // null: Monad didn't say what the wallet holds. The quote asks again before any payment.
    return ok({ ...state, perks, purse });
  } catch (e) {
    return fail(e);
  }
}
