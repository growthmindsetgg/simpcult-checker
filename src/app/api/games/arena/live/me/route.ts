import { NextResponse } from "next/server";
import { getSession } from "@/lib/server/session";
import { live } from "@/games/arena/live/server";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/** GET → your balance and your latest live bets (settling any that are due). Signed in. */
export async function GET() {
  if (process.env.VERCEL_ENV === "preview") {
    return NextResponse.json({ code: "server", error: "this is a preview. add ?demo=1 to bet with pretend points." }, { status: 503, headers: noStore });
  }
  const s = await getSession();
  if (!s) return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to bet" }, { status: 401, headers: noStore });
  try {
    return NextResponse.json(await live().mine(s.address), { headers: noStore });
  } catch (e) {
    console.error("[live] mine failed", e);
    return NextResponse.json({ code: "server", error: "couldn't load your bets, try again" }, { status: 500, headers: noStore });
  }
}
