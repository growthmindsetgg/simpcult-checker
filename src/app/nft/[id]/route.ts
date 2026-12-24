import { detailsOf } from "@/lib/nft/details";
import { IDS } from "@/lib/nft/media";

/**
 * GET /nft/<number>: the name, picture and traits of one Simp Cult NFT. The contract's tokenURI leads
 * here, so marketplaces and wallets read it. Made when the site is built: no server work per visit.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export const generateStaticParams = () => IDS.map((id) => ({ id: String(id) }));

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const details = detailsOf(Number((await params).id));
  return details ? Response.json(details) : new Response("No such NFT", { status: 404 });
}
