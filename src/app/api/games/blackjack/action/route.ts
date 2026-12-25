import { previewGuard } from "@/lib/server/previewGuard";
import { NextResponse, type NextRequest } from "next/server";
import { takeAction } from "@/games/blackjack/server";
import { fail, getSession, noStore, readBody, unauthorized } from "@/games/blackjack/http";
import { clientIp } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/**
 * POST { handId, seq, action: "hit" | "stand" | "double" | "split" } → the table after the move.
 * `seq` is the number of moves already made; repeating a move (a double click, a retry) answers
 * with the same table and never applies it twice. When the hand ends, the response carries the
 * revealed server seed and every action, so the browser can re-deal and check it.
 */
export async function POST(req: NextRequest) {
  const preview = previewGuard();
  if (preview) return preview;
  const s = await getSession();
  if (!s) return unauthorized();
  const body = await readBody(req);
  if (body instanceof NextResponse) return body;
  try {
    // dev-only crash test: honoured only when the server runs with BJ_TEST_FAULTS=1 outside production
    const fault = req.headers.get("x-bj-test-fault") === "after-debit" ? "after-debit" : null;
    const hand = await takeAction(s.address, { handId: body.handId, seq: body.seq, action: body.action, fault, ip: clientIp(req) });
    return NextResponse.json(hand, { headers: noStore });
  } catch (e) {
    return fail(e, "action");
  }
}
