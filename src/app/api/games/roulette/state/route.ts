import { previewGuard } from "@/lib/server/previewGuard";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/server/session";
import { getState } from "@/games/roulette/server";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/** Balance, the next spin's server-seed hash and nonce, and your last 20 spins (with revealed seeds). */
export async function GET() {
  const preview = previewGuard();
  if (preview) return preview;
  const s = await getSession();
  if (!s) {
    return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to play" }, { status: 401, headers: noStore });
  }
  try {
    return NextResponse.json(await getState(s.address), { headers: noStore });
  } catch (e) {
    if ((e as { code?: string })?.code === "storage-unconfigured") {
      return NextResponse.json({ code: "server", error: "the table is warming up. back soon." }, { status: 503, headers: { ...noStore, "retry-after": "300" } });
    }
    console.error("[roulette] state failed", e);
    return NextResponse.json({ code: "server", error: "couldn't open the table, try again" }, { status: 500, headers: noStore });
  }
}
