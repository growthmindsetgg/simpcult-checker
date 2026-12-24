import { NextResponse, type NextRequest } from "next/server";
import { LiveBetError } from "@/games/arena/live/core";
import { live } from "@/games/arena/live/server";
import { isLiveGame, slotAt } from "@/games/arena/live/schedule";

export const dynamic = "force-dynamic";

/**
 * GET ?game=<live game>&slot=<round> → the form guide for that round: what sets its odds (rating,
 * condition) and the contestants' history in the game's last 48 rounds (records, recent results,
 * rest, knockdowns or pace, head-to-head). Computed from the round seeds alone: no storage reads.
 * A round's guide only reads earlier, already revealed rounds and never changes, so the CDN keeps
 * it; asking about a round that hasn't opened yet is refused.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const game = q.get("game");
  if (!isLiveGame(game)) return NextResponse.json({ code: "bad-request", error: "which game?" }, { status: 400 });
  const now = Date.now();
  const current = slotAt(game, now);
  const raw = q.get("slot");
  const slot = raw === null ? current : Number(raw);
  if (!Number.isInteger(slot) || slot < current - 12 || slot > current)
    return NextResponse.json({ code: "bad-request", error: "that round's guide isn't available" }, { status: 400, headers: { "cache-control": "no-store" } });
  try {
    const guide = await live().form(game, slot);
    // a named round's guide is final; the "current round" form changes with every cycle
    const cdn = raw === null ? "max-age=5" : "max-age=86400";
    return NextResponse.json(guide, { headers: { "cache-control": raw === null ? "public, max-age=0, must-revalidate" : "public, max-age=600", "vercel-cdn-cache-control": cdn } });
  } catch (e) {
    if (e instanceof LiveBetError) return NextResponse.json(e.body, { status: e.status, headers: { "cache-control": "no-store" } });
    console.error("[live] form guide failed", e);
    return NextResponse.json({ code: "server", error: "the form guide is warming up. try again in a moment." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
