import { previewGuard } from "@/lib/server/previewGuard";
import { NextResponse, type NextRequest } from "next/server";
import { dealHand } from "@/games/blackjack/server";
import { fail, getSession, noStore, readBody, unauthorized } from "@/games/blackjack/http";

export const dynamic = "force-dynamic";

/**
 * POST { bet, clientSeed, serverSeedHash, nonce } → the opening cards (dealer's hole card hidden),
 * or the whole settled hand with the revealed seed when it ends on the deal (a blackjack).
 * Requires the SIWE session cookie. JSON-only, so cross-site form posts can't reach it.
 */
export async function POST(req: NextRequest) {
  const preview = previewGuard();
  if (preview) return preview;
  const s = await getSession();
  if (!s) return unauthorized();
  const body = await readBody(req);
  if (body instanceof NextResponse) return body;
  try {
    const hand = await dealHand(s.address, { bet: body.bet, clientSeed: body.clientSeed, serverSeedHash: body.serverSeedHash, nonce: body.nonce, sp: body.sp });
    return NextResponse.json(hand, { headers: noStore });
  } catch (e) {
    return fail(e, "deal");
  }
}
