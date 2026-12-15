import { NextResponse } from "next/server";
import { getSession } from "@/lib/server/session";
import { isArenaGameId } from "@/games/arena/config";
import { arenaFor } from "@/games/arena/server";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/** Balance, the next round's commitment, lineup and odds, and your last 20 rounds (seeds revealed). */
export async function GET(_req: Request, ctx: { params: Promise<{ game: string }> }) {
  const { game } = await ctx.params;
  if (!isArenaGameId(game)) return NextResponse.json({ code: "bad-request", error: "no such game" }, { status: 404, headers: noStore });
  // a Vercel preview shares production's points database: arena rounds never run there
  if (process.env.VERCEL_ENV === "preview") {
    return NextResponse.json({ code: "server", error: "this is a preview. add ?demo=1 to the address to play with pretend points." }, { status: 503, headers: noStore });
  }
  const s = await getSession();
  if (!s) {
    return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to play" }, { status: 401, headers: noStore });
  }
  try {
    return NextResponse.json(await arenaFor(game).getState(s.address), { headers: noStore });
  } catch (e) {
    if ((e as { code?: string })?.code === "storage-unconfigured") {
      return NextResponse.json({ code: "server", error: "the arena is warming up. back soon." }, { status: 503, headers: { ...noStore, "retry-after": "300" } });
    }
    console.error(`[arena:${game}] state failed`, e);
    return NextResponse.json({ code: "server", error: "couldn't open the arena, try again" }, { status: 500, headers: noStore });
  }
}
