import { crossSite, fail, guard, json, tooMany } from "@/lib/server/http";
import { detailsOpen, nftUpdates, noteUpdate } from "@/lib/server/nftUpdates";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { currentLaunch } from "@/lib/server/treasury";

export const dynamic = "force-dynamic";

/** what the treasury changed about the NFTs so far, and whether the new details can be read from outside */
export const GET = guard(async (req: Request) => {
  if (!(await rateLimit("nft-updates", clientIp(req), 60, 60))) return tooMany();
  const [updates, open] = await Promise.all([nftUpdates(), detailsOpen()]);
  return json({ updates, open });
});

/** { hash }: add a finished treasury transaction to the record */
export const POST = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  if (!(await rateLimit("nft-note", clientIp(req), 10, 60))) return tooMany();
  const b = (await req.json().catch(() => null)) as { hash?: unknown } | null;
  if (typeof b?.hash !== "string" || !/^0x[0-9a-f]{64}$/.test(b.hash)) return fail(400, "that isn’t a transaction hash");
  const launch = await currentLaunch();
  if (!launch) return fail(404, "there is no treasury yet");
  const r = await noteUpdate(launch.treasury, b.hash as `0x${string}`);
  return "error" in r ? fail(r.status, r.error) : json(r);
});
