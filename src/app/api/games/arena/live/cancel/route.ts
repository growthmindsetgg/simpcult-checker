import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/server/session";
import { live } from "@/games/arena/live/server";
import { LiveBetError } from "@/games/arena/live/core";
import { localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";
/**
 * A backstop under the wallet's bet lock (LIVE_BETS.lockSec = 10 s): the function is stopped before
 * the lock can expire, so nothing still running here can act after another request took the lock
 * over. Keep it below lockSec (the core also stops itself at LIVE_BETS.lockBudgetMs, and its stake
 * writes are fenced by the lock in the store).
 */
export const maxDuration = 8;

const noStore = { "cache-control": "no-store" };
const MAX_BODY = 1_024;

/**
 * POST { game, slot, n } → cancel your stake number n on that game's open round: allowed for 5 s
 * after you placed it, and never in the last 5 s before the off. The stake comes back in full.
 * Signed in; JSON; same-origin.
 */
export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV === "preview") {
    return NextResponse.json({ code: "server", error: "this is a preview. add ?demo=1 to bet with pretend points." }, { status: 503, headers: noStore });
  }
  const s = await getSession();
  if (!s) return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to bet" }, { status: 401, headers: noStore });
  if (!localLimit("live-cancel", s.address.toLowerCase(), 30, 60)) {
    return NextResponse.json({ code: "server", error: "too many tries. wait a minute." }, { status: 429, headers: { ...noStore, "retry-after": "60" } });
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
    const r = await live().cancelBet(s.address, { game: body.game, slot: body.slot, n: body.n });
    return NextResponse.json(r, { headers: noStore });
  } catch (e) {
    if (e instanceof LiveBetError) return NextResponse.json(e.body, { status: e.status, headers: noStore });
    if ((e as { code?: string })?.code === "storage-unconfigured") {
      return NextResponse.json({ code: "server", error: "the live arena is warming up. back soon." }, { status: 503, headers: noStore });
    }
    console.error("[live] cancel failed", e);
    return NextResponse.json({ code: "server", error: "the arena stalled, try again" }, { status: 500, headers: noStore });
  }
}
