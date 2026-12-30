import { NextResponse, type NextRequest } from "next/server";
import { gamesResting } from "@/lib/server/usage";
import { restingMessage } from "@/lib/server/budget";
import { startRound, startSpin } from "@/lib/server/playlimit";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { onlyReads } from "@/lib/server/redis";
import { decodeSession, SESSION_COOKIE } from "@/lib/server/session";

/**
 * Runs before every page and API request (see `config.matcher`).
 *
 * 0. API addresses are plain text: one with a coded character ("%2d" for "-") is
 *    not found, before any other rule. No page here asks for one.
 * 1. API writes (POST/PUT/PATCH/DELETE under /api) must come from this site:
 *    a cross-site Origin, or a browser's Sec-Fetch-Site saying cross-site, is
 *    refused with 403. Bodies are capped at 64 KB from the declared length, and
 *    a write without a length (chunked) is refused, so no route parses a huge
 *    body. Server-to-server callers are exempt: Telegram's webhook (its own
 *    secret header) and the cron routes (bearer secret, GET only).
 *    Routes keep their own checks too; this is the floor for every route,
 *    including frozen ones. A Vercel preview answers every write, those two too,
 *    with 503: it may be connected to the real database (redis.ts).
 * 2. Calls that cost the database something have a number per visitor address and
 *    ten minutes (PACE), counted in memory.
 * 3. A request that starts a NEW game round is refused while the games rest: the
 *    database's monthly command budget is shared out by day (src/lib/server/budget.ts),
 *    and past the games' share the rest is kept for sign-in, check-ins and payouts.
 *    Rounds already open always finish. Checked here so the frozen slot routes
 *    are covered too, and before a round has cost anything.
 *    Then the same limits for every wallet (playrules.ts): rounds a day, and a slower pace late
 *    in a long session.
 * 4. Pages get a per-request nonce CSP: only scripts Next.js tags with the
 *    nonce (and what they load, via 'strict-dynamic') can run, so an injected
 *    inline <script> or handler is blocked. The rest of the policy matches the
 *    static headers in next.config.ts.
 */

const API_EXEMPT = ["/api/telegram/webhook", "/api/cron/"];
const MAX_BODY = 64 * 1024;
const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const refuse = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });

/** an API address with a coded character in it, wherever the character stands */
function codedApi(path: string): boolean {
  if (!path.includes("%")) return false;
  if (path.startsWith("/api/")) return true;
  try {
    return decodeURIComponent(path).startsWith("/api/");
  } catch {
    return false; // not a valid address at all: the site answers that itself
  }
}

function guardApi(req: NextRequest): NextResponse | null {
  if (!WRITE.has(req.method)) return null;
  if (onlyReads()) return refuse(503, "this is a preview. it doesn't change anything.");
  const path = req.nextUrl.pathname;
  if (API_EXEMPT.some((p) => path === p || path.startsWith(p))) return null;

  // same rule as crossSite() in src/lib/server/http.ts (that file is server-only)
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin) {
    let ok = false;
    try {
      ok = !!host && new URL(origin).host.toLowerCase() === host.toLowerCase();
    } catch {
      ok = false;
    }
    if (!ok) return refuse(403, "cross-site request refused");
  }
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return refuse(403, "cross-site request refused");

  const len = req.headers.get("content-length");
  if (len === null) {
    if (req.headers.get("transfer-encoding")) return refuse(411, "length required");
  } else if (!/^\d{1,9}$/.test(len) || Number(len) > MAX_BODY) {
    return refuse(413, "request too large");
  }
  return null;
}

/**
 * At most this many calls in ten minutes from one visitor address. One address can be a whole venue
 * or a mobile network, so each number is well above what sixty people with three tabs each ask for:
 * in ten minutes a tab asks for its own points about 4 times and for a live round's bets 4 times,
 * and a person places a handful of bets in each of two rounds. Ten minutes, not longer: a table that
 * can't load asks again every 20 seconds, and it has to open soon after the trouble is over.
 * Not listed, because it must always go through: a move in an open blackjack hand, and collecting a
 * paid order.
 */
const PACE_SEC = 600;
const PACE: [name: string, calls: RegExp, max: number][] = [
  ["sign-in", /^POST \/api\/auth\/verify(-tx)?$/, 200],
  ["own", /^GET \/api\/(points\/(me|ledger|proof|follow)|billboard|telegram\/link)$/, 1_000],
  ["change", /^POST \/api\/points\/(x-handle|checkin|submit|follow)$/, 400],
  ["table", /^GET \/api\/games\/(slot|roulette|blackjack|arena\/[^/]+)\/state$/, 600],
  ["live-me", /^GET \/api\/games\/arena\/live\/me$/, 1_500],
  ["live-bet", /^POST \/api\/games\/arena\/live\/(bet|cancel)$/, 1_500],
  ["price", /^POST \/api\/shop\/quote$/, 200],
];

function guardPace(req: NextRequest): NextResponse | null {
  // a route answers HEAD by running its GET
  const call = `${req.method === "HEAD" ? "GET" : req.method} ${req.nextUrl.pathname}`;
  const row = PACE.find(([, calls]) => calls.test(call));
  if (!row || localLimit(`pace-${row[0]}`, clientIp(req), row[2], PACE_SEC)) return null;
  return NextResponse.json(
    { code: "rate_limited", error: "too many requests from your network. wait a few minutes and try again." },
    { status: 429, headers: { "cache-control": "no-store", "retry-after": String(PACE_SEC - (Math.floor(Date.now() / 1000) % PACE_SEC)) } },
  );
}

const NEW_ROUND = /^\/api\/games\/(slot\/spin|roulette\/spin|blackjack\/deal|arena\/live\/(bet|boost)|arena\/[a-z-]+\/play)$/;

/** rounds that run on the site's own clock: counted, but the clock already sets their pace */
const LIVE = "/api/games/arena/live/";

/** loading a table: refused only while the database answers nothing, so the game says so instead of retrying */
const TABLE = /^\/api\/games\/(slot|roulette|blackjack)\/state$/;

async function guardGames(req: NextRequest): Promise<NextResponse | null> {
  const starts = req.method === "POST" && NEW_ROUND.test(req.nextUrl.pathname);
  if (!starts && !TABLE.test(req.nextUrl.pathname)) return null;
  const rest = await gamesResting();
  if (!rest) return starts ? guardPlayer(req) : null;
  if (!starts && rest.why !== "paused") return null;
  // 409, not 5xx: the games retry a 5xx and show a 4xx's message
  return NextResponse.json({ code: "resting", error: restingMessage(rest) }, { status: 409, headers: { "cache-control": "no-store" } });
}

async function guardPlayer(req: NextRequest): Promise<NextResponse | null> {
  const path = req.nextUrl.pathname;
  const who = decodeSession(req.cookies.get(SESSION_COOKIE)?.value);
  // signed out: the route answers 401. Live rounds have no limit per wallet
  if (!who || path.startsWith(LIVE)) return null;
  if (path === "/api/games/slot/spin") {
    const r = await startSpin(who.address);
    if (r.ok) return NextResponse.next({ headers: { "x-spins-left": `${r.left.hour},${r.left.day}${r.left.extra === undefined ? "" : `,${r.left.extra}`}` } });
    return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
  }
  const r = await startRound(who.address);
  if (r.ok) return NextResponse.next({ headers: { "x-rounds-left": String(r.left) } });
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (r.status === 429) headers["retry-after"] = String(Math.ceil(r.body.retryAfterMs / 1000));
  return NextResponse.json(r.body, { status: r.status, headers });
}

function pageCsp(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    // dev only: React's dev tooling (stack reconstruction) uses eval
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self'",
    "font-src 'self' data:",
    // dev only: a copy of the chain on this computer (anvil), to rehearse with
    `connect-src 'self'${dev ? " http://127.0.0.1:8545" : ""} https://*.monad.xyz https://rpc-mainnet.monadinfra.com https://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.com wss://*.walletconnect.org https://*.reown.com wss://*.reown.com https://api.web3modal.org`,
    "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org https://verify.reown.com https://open.spotify.com https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (codedApi(path)) return refuse(404, "not found");
  if (path.startsWith("/api/")) return guardApi(req) ?? guardPace(req) ?? (await guardGames(req)) ?? NextResponse.next();

  const headers = new Headers(req.headers);
  // page view counts go on to PostHog (rewrites in next.config.ts): never with a visitor's cookies
  if (path === "/ingest" || path.startsWith("/ingest/")) {
    headers.delete("cookie");
    headers.delete("authorization");
    return NextResponse.next({ request: { headers } });
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = pageCsp(nonce);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = {
  matcher: [
    "/api/:path*",
    // all of it, whatever the file ending: its cookies are taken off above
    "/ingest/:path*",
    {
      // pages only: not static files, images and icons, nor what Next's own links fetch ahead (data, not a page).
      // A page that the browser fetches ahead is a page like any other: without the number its scripts don't run
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg|apple-icon|.*\\.(?:png|jpg|jpeg|webp|gif|svg|ico|woff2?|glb|gltf|ktx2|mp3|ogg|wav|json|txt|xml)$).*)",
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
