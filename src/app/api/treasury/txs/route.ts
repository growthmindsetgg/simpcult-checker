import { isAddress, type Address } from "viem";
import { crossSite, fail, guard, json, tooMany } from "@/lib/server/http";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { addSignature, provedLaunch, removeWaiting, treasuryState, waiting } from "@/lib/server/treasury";
import { fromWire, isSignature } from "@/lib/treasury/wire";

export const dynamic = "force-dynamic";

const NOT_OURS = "that is not a simp cult treasury";

/** treasury transactions waiting for signatures. ?launcher= */
export const GET = guard(async (req: Request) => {
  const launcher = new URL(req.url).searchParams.get("launcher") ?? "";
  if (!isAddress(launcher, { strict: false })) return fail(400, "bad address");
  if (!(await rateLimit("treasury-txs", clientIp(req), 90, 60))) return tooMany();
  const launch = await provedLaunch(launcher);
  if (!launch) return fail(404, NOT_OURS);
  return json({ waiting: await waiting(launch.treasury) });
});

/**
 * { launcher, tx, signature }: add a signer's signature (and the transaction, if it is new)
 * { launcher, remove: hash, signature }: take one off the list
 */
export const POST = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  if (!(await rateLimit("treasury-sign", clientIp(req), 20, 60))) return tooMany();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b.launcher !== "string" || !isAddress(b.launcher, { strict: false }) || !isSignature(b.signature)) return fail(400, "bad request");
  const removing = b.remove !== undefined;
  const tx = removing ? null : fromWire(b.tx);
  if (removing ? typeof b.remove !== "string" || !/^0x[0-9a-f]{64}$/.test(b.remove) : !tx) return fail(400, "bad transaction");

  const launch = await provedLaunch(b.launcher as Address);
  if (!launch) return fail(404, NOT_OURS);
  const state = await treasuryState(launch);
  const r = tx
    ? await addSignature(launch.treasury, state, tx, b.signature)
    : await removeWaiting(launch.treasury, state, b.remove as `0x${string}`, b.signature);
  return "error" in r ? fail(r.status, r.error) : json(r);
});
