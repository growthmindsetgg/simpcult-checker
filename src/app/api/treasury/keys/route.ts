import { getAddress, isAddress } from "viem";
import { crossSite, fail, guard, json, tooMany } from "@/lib/server/http";
import { clientIp, localLimit, rateLimit } from "@/lib/server/ratelimit";
import { addKeyProof, keyProofs } from "@/lib/server/treasury";
import { isPairCode, isSignature } from "@/lib/treasury/wire";

export const dynamic = "force-dynamic";

/** the keys that signed for this pairing code. ?code= */
export const GET = guard(async (req: Request) => {
  const code = new URL(req.url).searchParams.get("code");
  if (!isPairCode(code)) return fail(400, "bad code");
  if (!localLimit("treasury-keys", clientIp(req), 120, 60)) return tooMany(); // the page asks every few seconds: counted in memory
  return json({ keys: await keyProofs(code) });
});

/** { code, main, address, signature }: a new key proves that its holder can sign with it */
export const POST = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  if (!(await rateLimit("treasury-key-add", clientIp(req), 10, 60))) return tooMany();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || !isPairCode(b.code) || !isSignature(b.signature)) return fail(400, "bad request");
  if (typeof b.main !== "string" || !isAddress(b.main) || typeof b.address !== "string" || !isAddress(b.address)) return fail(400, "bad address");
  const r = await addKeyProof(b.code, getAddress(b.main), getAddress(b.address), b.signature);
  return "error" in r ? fail(r.status, r.error) : json(r);
});
