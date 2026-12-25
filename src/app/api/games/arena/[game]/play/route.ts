import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/server/session";
import { isArenaGameId } from "@/games/arena/config";
import { arenaFor, ArenaPlayError } from "@/games/arena/server";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const MAX_BODY = 2_048;

/**
 * POST { pick, stake, clientSeed, serverSeedHash } → the winner, what your pick paid, the show
 * script and the revealed seed. Requires the SIWE session cookie; JSON only; same-origin only.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ game: string }> }) {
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
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ code: "bad-request", error: "send JSON" }, { status: 415, headers: noStore });
  }
  const origin = req.headers.get("origin");
  if (origin) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    let same = false;
    try {
      same = !!host && new URL(origin).host === host;
    } catch {}
    if (!same) return NextResponse.json({ code: "bad-request", error: "cross-site request refused" }, { status: 403, headers: noStore });
  }
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return NextResponse.json({ code: "bad-request", error: "request too large" }, { status: 413, headers: noStore });
    body = JSON.parse(text) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
  } catch {
    return NextResponse.json({ code: "bad-request", error: "invalid JSON" }, { status: 400, headers: noStore });
  }
  try {
    const result = await arenaFor(game).play(s.address, {
      pick: body.pick,
      stake: body.stake,
      clientSeed: body.clientSeed,
      serverSeedHash: body.serverSeedHash,
      sp: body.sp,
    });
    return NextResponse.json(result, { headers: noStore });
  } catch (e) {
    if (e instanceof ArenaPlayError) {
      const headers: Record<string, string> = { ...noStore };
      if (e.body.retryAfterMs) headers["retry-after"] = String(Math.ceil(e.body.retryAfterMs / 1000));
      return NextResponse.json(e.body, { status: e.status, headers });
    }
    if ((e as { code?: string })?.code === "storage-unconfigured") {
      return NextResponse.json({ code: "server", error: "the arena is warming up. back soon." }, { status: 503, headers: { ...noStore, "retry-after": "300" } });
    }
    console.error(`[arena:${game}] play failed`, e);
    return NextResponse.json({ code: "server", error: "the arena stalled, try again" }, { status: 500, headers: noStore });
  }
}
