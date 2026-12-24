import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, after } from "next/server";
import { getSession, type Session } from "@/lib/server/session";
import { hasPass } from "@/lib/server/adminpass";
import { PointsError } from "./ledger";
import { isStorageLimit, isStorageUnconfigured } from "./store";

/** route-handler helpers shared by /api/points/* and /api/admin/* */

export class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NO_STORE = { "cache-control": "no-store" };

export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

/**
 * Data that's the same for everyone (season meters, boards): the CDN keeps it five minutes, so
 * any number of open tabs costs at most one build per five minutes, not one each. Your own balance,
 * streak and rank come from /me and are never cached. Errors never go through here.
 */
export function okShared(data: unknown, seconds = 300) {
  return NextResponse.json(data, {
    headers: {
      "cache-control": "public, max-age=0, must-revalidate",
      "vercel-cdn-cache-control": `max-age=${seconds}, stale-while-revalidate=${seconds}`,
    },
  });
}

/**
 * Production without Upstash (or without SESSION_SECRET, e.g. a Vercel preview
 * with no env vars): refuse cleanly with a 503 the portal and games can show
 * as "the machine is warming up", never a crash.
 */
export function warmingUp(code: "storage-unconfigured" | "session-unconfigured" | "storage-limit") {
  return NextResponse.json(
    { error: "Points are paused for now. Your balance and streak are saved.", code },
    { status: 503, headers: { ...NO_STORE, "retry-after": "300" } },
  );
}

export function fail(e: unknown) {
  if (isStorageUnconfigured(e)) return warmingUp("storage-unconfigured");
  if (isStorageLimit(e)) {
    // every request will be refused until the plan is raised or its month resets: name the cause in the log
    console.error("[points] DATABASE COMMAND LIMIT REACHED: raise the Upstash plan (Vercel → Storage)", (e as Error).message.slice(0, 200));
    return warmingUp("storage-limit");
  }
  if (e instanceof HttpError && e.code === "session-unconfigured") return warmingUp("session-unconfigured");
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message, code: e.code }, { status: e.status, headers: NO_STORE });
  }
  if (e instanceof PointsError) {
    const status =
      e.code === "insufficient_balance" || e.code === "pool_exhausted" || e.code === "season_closed" || e.code === "not_earned" || e.code === "forfeited"
        ? 409
        : 400;
    return NextResponse.json({ error: e.message, code: e.code }, { status, headers: NO_STORE });
  }
  console.error("[points]", e);
  return NextResponse.json({ error: "something broke on our side — try again" }, { status: 500, headers: NO_STORE });
}

/**
 * Run `fn` after the response is sent (Next's `after`). Outside a request
 * scope (scripts, tests) it's skipped instead of throwing.
 */
export function background(fn: () => Promise<unknown>) {
  try {
    after(() => fn().catch((e) => console.error("[points] background", e)));
  } catch {
    /* no request scope */
  }
}

/** wraps a handler so thrown HttpError / PointsError become JSON responses */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      return fail(e);
    }
  };
}

/**
 * Same-origin check for state-changing requests. The session cookie is
 * SameSite=Lax already; this also rejects cross-site POSTs that carry it.
 */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (curl, cron) send none
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (host && new URL(origin).host === host) return;
  } catch {
    /* fallthrough */
  }
  throw new HttpError(403, "cross-site request refused");
}

export async function readJson<T>(req: Request): Promise<T> {
  const body = (await req.json().catch(() => null)) as T | null;
  if (!body || typeof body !== "object") throw new HttpError(400, "bad request");
  return body;
}

/** mirrors the check in src/lib/server/session.ts, which throws a plain Error */
function sessionConfigured(): boolean {
  return process.env.NODE_ENV !== "production" || (process.env.SESSION_SECRET ?? "").length >= 32;
}

export async function requireSession(): Promise<Session> {
  if (!sessionConfigured()) throw new HttpError(503, "sign-in is warming up", "session-unconfigured");
  const s = await getSession();
  if (!s) throw new HttpError(401, "connect and verify your wallet first", "no_session");
  return s;
}

function adminList(): Set<string> {
  return new Set(
    (process.env.POINTS_ADMINS ?? "")
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAdmin(addr?: string | null): boolean {
  return !!addr && adminList().has(addr.toLowerCase());
}

/**
 * Admin routes only accept a signature (SIWE) session. A self-transaction
 * session proves less — its nonce is public calldata — so it never unlocks
 * admin powers.
 */
export function isAdminSession(s: Session | null): boolean {
  return !!s && s.method === "siwe" && isAdmin(s.address);
}

/** who did it, for the records: a wallet address, or "password" (the shared one names nobody) */
export type Admin = { address: string; via: "wallet" | "password" };

export async function requireAdmin(): Promise<Admin> {
  if (await hasPass()) return { address: "password", via: "password" };
  const s = await requireSession();
  if (!isAdmin(s.address)) throw new HttpError(403, "admins only", "not_admin");
  if (s.method !== "siwe") {
    throw new HttpError(403, "admin needs a signature sign-in — sign out and verify by signing", "siwe_required");
  }
  return { address: s.address, via: "wallet" };
}

/**
 * Vercel cron sends `Authorization: Bearer <CRON_SECRET>`. No secret set = nobody is cron.
 * Compared as SHA-256 digests with timingSafeEqual, so the time taken says nothing about how
 * much of the secret a guess got right (and unequal lengths need no early exit).
 */
export function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization");
  if (!secret || !got) return false;
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(got), digest(`Bearer ${secret}`));
}
