import { SUPPLY } from "@/lib/nftValue";

/**
 * Where the NFT contract reads every name, trait and picture from, once the treasury has signed the
 * update: it answers `NFT_BASE + number`. This is what goes on the chain, so it is the live site's
 * address everywhere, on a preview or a developer's computer too.
 */
export const NFT_HOST = "https://simpcult.com";
export const NFT_BASE = `${NFT_HOST}/nft/`;

/** where the contract read them from before, to be able to go back */
export const FIRST_BASE = "ipfs://QmZUHb1pQQR3KwdPa44BkACG65yKVM2XM9aVGbpVK5CfQd/";

/** the pictures' folder. New pictures need a new one: these are kept by browsers and marketplaces for a year */
export const MEDIA = "/nft/v1";

export const IDS = Array.from({ length: SUPPLY }, (_, i) => i + 1);

/** the three one-of-ones, a gift to the founders they were made for */
export const FOUNDERS = [1, 2, 3] as const;

/** the founders' cream and gold suit, on the NFTs the main wallet kept */
export const FOUNDER_STYLE = "Founder Style";

/**
 * A picture's file name. The founders' three were a closed curtain at first, so their portraits have a name
 * of their own that has never shown anything else: what a browser kept under another one can't come back.
 */
const file = (id: number) => ((FOUNDERS as readonly number[]).includes(id) ? `founder-${id}` : String(id).padStart(3, "0"));
export const paths = (id: number, covered: boolean) =>
  covered
    ? { still: `${MEDIA}/cover-${id}.webp`, small: `${MEDIA}/s/cover-${id}.webp`, move: null }
    : { still: `${MEDIA}/${file(id)}.webp`, small: `${MEDIA}/s/${file(id)}.webp`, move: `${MEDIA}/${file(id)}.mp4` };

/** one NFT's details, the way marketplaces and wallets read them */
export type NftDetails = {
  name: string;
  description: string;
  image: string;
  animation_url?: string;
  external_url: string;
  background_color: string;
  attributes: { trait_type: string; value: string }[];
};

/** the small picture of an NFT, for a grid */
export const smallOf = (d: NftDetails) => d.image.slice(NFT_HOST.length).replace(`${MEDIA}/`, `${MEDIA}/s/`);

export const traitOf = (d: NftDetails, name: string) => d.attributes.find((a) => a.trait_type === name)?.value;
