import { NextResponse } from "next/server";
import { handle, requireAdmin } from "@/lib/points/http";
import { fullCopy } from "@/lib/points/mirror";

export const dynamic = "force-dynamic";

/** Every wallet's balance, streak and season points right now, as a file to keep. Admins only. */
export const GET = handle(async () => {
  await requireAdmin();
  const copy = await fullCopy();
  return new NextResponse(JSON.stringify(copy, null, 1), {
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="simp-points-${new Date(copy.at).toISOString().slice(0, 10)}.json"`,
    },
  });
});
