import { previewGuard } from "@/lib/server/previewGuard";
import { NextResponse } from "next/server";
import { getState } from "@/games/blackjack/server";
import { fail, getSession, noStore, unauthorized } from "@/games/blackjack/http";

export const dynamic = "force-dynamic";

/** Balance, the next hand's server-seed hash, the hand in progress (hole card hidden), recent hands (seeds revealed). */
export async function GET() {
  const preview = previewGuard();
  if (preview) return preview;
  const s = await getSession();
  if (!s) return unauthorized();
  try {
    return NextResponse.json(await getState(s.address), { headers: noStore });
  } catch (e) {
    return fail(e, "state");
  }
}
