import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/server/session";
import { live } from "@/games/arena/live/server";
import { LiveBetError } from "@/games/arena/live/core";
import { localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";
/**
 * A backstop under the wallet's boost lock (LIVE_BETS.lockSec = 10 s), as on the bet route: the
 * function is stopped before the lock can expire, so nothing still running here can act after
 * another request took the lock over (the core also stops itself at LIVE_BETS.lockBudgetMs, and its
 * writes are fenced by the lock in the store).
 */
export const maxDuration = 8;

const noStore = { "cache-control": "no-store" };
const MAX_BODY = 1_024;

/**
 * POST { game, slot, pick, requestId, cost? } → a power boost for the fighter you back in that
 * live fight (chog-fight, moncock-fight), while it's on: from the bell until 5 s before the show
 * ends. Cost: the higher of half the round's real pot and twice your stake on that fighter (`cost`
 * is the price you were shown: if it has gone up you're told the new one, never charged it).
 * At most 3 a wallet a fight; a retry with the same requestId never charges twice.
 *
 * A boost powers up the show for everyone watching; it never changes the result (fixed by the
 * fairness seed before the fight) or anyone else's payout. For its buyer it comes back in full on a
 * win, or on a loss with a random second chance of up to 5% (live/boost.ts BOOST_BACK). Signed in;
 * JSON; same-origin.
 */
export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV === "preview") {
    return NextResponse.json({ code: "server", error: "this is a preview. add ?demo=1 to boost with pretend points." }, { status: 503, headers: noStore });
  }
  const s = await getSession();
  if (!s) return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to boost" }, { status: 401, headers: noStore });
  // three boosts a fight: a loop of repeats would only burn Redis commands
  if (!localLimit("live-boost", s.address.toLowerCase(), 20, 60)) {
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
    const r = await live().boost(s.address, { game: body.game, slot: body.slot, pick: body.pick, requestId: body.requestId, cost: body.cost, sp: body.sp });
    return NextResponse.json(r, { headers: noStore });
  } catch (e) {
    if (e instanceof LiveBetError) return NextResponse.json(e.body, { status: e.status, headers: noStore });
    if ((e as { code?: string })?.code === "storage-unconfigured") {
      return NextResponse.json({ code: "server", error: "the live arena is warming up. back soon." }, { status: 503, headers: noStore });
    }
    console.error("[live] boost failed", e);
    return NextResponse.json({ code: "server", error: "the arena stalled, try again" }, { status: 500, headers: noStore });
  }
}
