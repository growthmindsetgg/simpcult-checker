import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { ownerMap } from "@/lib/points/chain";
import { cached } from "@/lib/points/memo";
import { clientIp, localLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * tokenIds owned by an address — needed because a SimpDAO vote names an NFT the wallet holds. Read
 * from the list of all owners (points/chain.ts), which every visitor of this server shares for half a minute.
 */
export async function GET(req: Request) {
  const address = new URL(req.url).searchParams.get("address") ?? "";
  if (!isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400, headers: NO_STORE });
  if (!localLimit("dao-tokens", clientIp(req), 120, 60)) {
    return NextResponse.json({ error: "slow down" }, { status: 429, headers: NO_STORE });
  }
  try {
    const map = await cached("dao-owners", 30_000, ownerMap);
    return NextResponse.json({ address, tokenIds: map[address.toLowerCase()] ?? [] }, { headers: NO_STORE });
  } catch (e) {
    console.error("dao/tokens", e);
    return NextResponse.json({ error: "couldn't read the chain, try again" }, { status: 503, headers: NO_STORE });
  }
}
