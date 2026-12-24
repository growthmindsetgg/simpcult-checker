import "server-only";
import { NextResponse } from "next/server";

/**
 * A Vercel preview shares production's points database, so no game round may
 * run there. Returns a 503 response on previews, otherwise null.
 */
export function previewGuard(): NextResponse | null {
  if (process.env.VERCEL_ENV !== "preview") return null;
  return NextResponse.json(
    { code: "server", error: "this is a preview. games don't run on previews because they share the real points." },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}
