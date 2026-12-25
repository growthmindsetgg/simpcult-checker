import { isAddress, type Address } from "viem";
import { crossSite, fail, guard, json, tooMany } from "@/lib/server/http";
import { clientIp, localLimit, rateLimit } from "@/lib/server/ratelimit";
import { addSignature, isProved, provedLaunch, removeWaiting, treasuryState, waitingShown } from "@/lib/server/treasury";
import { fromWire, isSignature } from "@/lib/treasury/wire";

export const dynamic = "force-dynamic";

const NOT_OURS = "that is not a simp cult treasury";

/**
 * Treasury transactions waiting for signatures. ?launcher=
 * Every open treasury page asks ten times a minute, so this is answered and limited from memory, with
 * room for a full venue behind one address; only a launcher nobody has looked up here yet costs a
 * read from the chain, and has a limit of its own.
 */
export const GET = guard(async (req: Request) => {
  const launcher = new URL(req.url).searchParams.get("launcher") ?? "";
  if (!isAddress(launcher, { strict: false })) return fail(400, "bad address");
  const ip = clientIp(req);
  if (!localLimit("treasury-txs", ip, 1_800, 60)) return tooMany();
  if (!isProved(launcher) && !localLimit("treasury-look", ip, 90, 60)) return tooMany();
  const launch = await provedLaunch(launcher);
  if (!launch) return fail(404, NOT_OURS);
  return json({ waiting: await waitingShown(launch.treasury) });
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

  const launch = await provedLaunch(b.launcher as Address, { fresh: true });
  if (!launch) return fail(404, NOT_OURS);
  const state = await treasuryState(launch);
  const r = tx
    ? await addSignature(launch.treasury, state, tx, b.signature)
    : await removeWaiting(launch.treasury, state, b.remove as `0x${string}`, b.signature);
  return "error" in r ? fail(r.status, r.error) : json(r);
});
