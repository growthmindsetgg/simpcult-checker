import { detailsOf } from "@/lib/nft/details";
import { IDS } from "@/lib/nft/media";

/** GET /nft/all: every NFT's details in one answer, for the update page's preview and checks */
export const dynamic = "force-static";

export const GET = () => Response.json(IDS.map(detailsOf));
