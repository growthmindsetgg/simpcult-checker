import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/server/session";
import { isStorageUnconfigured } from "@/lib/points";
import { TableError } from "./server";

/** Shared plumbing for the 21 routes: session, JSON-only bodies, no caching, error mapping. */

export const noStore = { "cache-control": "no-store" };

export function unauthorized() {
  return NextResponse.json({ code: "unauthorized", error: "sign in with your wallet to play" }, { status: 401, headers: noStore });
}

/** POST body as an object, or a ready error response when it isn’t JSON */
export async function readBody(req: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  if (!req.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ code: "bad-request", error: "send JSON" }, { status: 415, headers: noStore });
  }
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 4096) return NextResponse.json({ code: "bad-request", error: "request too large" }, { status: 413, headers: noStore });
  try {
    const body = (await req.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    return body as Record<string, unknown>;
  } catch {
    return NextResponse.json({ code: "bad-request", error: "invalid JSON" }, { status: 400, headers: noStore });
  }
}

export function fail(e: unknown, what: string) {
  if (e instanceof TableError) {
    const headers: Record<string, string> = { ...noStore };
    if (e.body.retryAfterMs) headers["retry-after"] = String(Math.ceil(e.body.retryAfterMs / 1000));
    return NextResponse.json(e.body, { status: e.status, headers });
  }
  if (isStorageUnconfigured(e)) {
    return NextResponse.json({ code: "server", error: "the table is warming up" }, { status: 503, headers: noStore });
  }
  console.error(`[blackjack] ${what} failed`, e);
  return NextResponse.json({ code: "server", error: "the dealer fumbled. try again." }, { status: 500, headers: noStore });
}

export { getSession };
