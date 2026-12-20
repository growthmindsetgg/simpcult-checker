import { NFT_ADDRESS } from "@/lib/config";

/**
 * What a wallet must hold to play the games for REAL SIMP Points (rather than as a guest with
 * pretend points). ONE list, read by both the server's on-chain check and every piece of copy that
 * names it, so what the page promises is what the server enforces.
 *
 * A wallet qualifies when it holds at least one item:
 *  - an NFT: balanceOf(wallet) ≥ 1 (ERC-1155: ≥ 1 of any listed token id);
 *  - a memecoin: balanceOf(wallet) ≥ `minHolding` whole tokens (a dust amount doesn't count).
 *
 * Order matters for display: Simp Cult first, then the community collections the team named, then
 * the researched high-volume ones. An entry with `address: null` is shown nowhere and checked
 * nowhere (kept here so it isn't forgotten); every listed address must be verified on Monad mainnet
 * (chain 143) against an official source AND on-chain before it goes in. Copycat tickers are common
 * on launchpads: a wrong address here would send people to buy the wrong token.
 *
 * Every address below was read on-chain on 2026-12-20 (name, symbol, decimals, ERC-721 interface)
 * and matched to its marketplace collection page or the project's own site. Research notes,
 * sources and what was left out and why: docs/eligibility.md.
 */

export type EligibleNft = {
  kind: "nft";
  name: string;
  address: `0x${string}` | null;
  standard: "erc721" | "erc1155";
  /** ERC-1155 only: the token ids that count */
  tokenIds?: readonly string[];
  /** where to see or buy it (marketplace or the project's own page) */
  url?: string;
};

export type EligibleMeme = {
  kind: "meme";
  name: string;
  ticker: string;
  address: `0x${string}` | null;
  decimals: number;
  /** whole tokens a wallet must hold to count (worth roughly US$5 when it was set) */
  minHolding: number;
  url?: string;
};

export type EligibleItem = EligibleNft | EligibleMeme;

export const ELIGIBLE_AS_OF = "2026-12-20";

export const ELIGIBLE_NFTS: readonly EligibleNft[] = [
  { kind: "nft", name: "Simp Cult", address: NFT_ADDRESS, standard: "erc721", url: "https://opensea.io/collection/monad-simp-cult" },
  // the community collections the team named ("Skrumpers" is the collection skrumpeys)
  { kind: "nft", name: "Skrumpeys", address: "0xb0dad798c80e40dd6b8e8545074c6a5b7b97d2c0", standard: "erc721", url: "https://opensea.io/collection/skrumpeys" },
  { kind: "nft", name: "r3tards", address: "0x200723a706de0013316e5cd8eba2b3f53dd90c29", standard: "erc721", url: "https://opensea.io/collection/r3tardsnft" },
  { kind: "nft", name: "Chog Genesis", address: "0xc96d31f8626c6d03fae5dcd3d61e3fb9f4a73763", standard: "erc721", url: "https://opensea.io/collection/chog-genesis" },
  // the top Monad collections by 30-day volume (OpenSea, 2026-12-20; the market is thin: only 10
  // collections traded at all in the last 7 days). Llamao ranked here but is left out: its site is
  // gone and it traded under $100 in 30 days.
  { kind: "nft", name: "The 10k Squad", address: "0x818030837e8350ba63e64d7dc01a547fa73c8279", standard: "erc721", url: "https://opensea.io/collection/the-10k-squad-350905768" },
  { kind: "nft", name: "Sealuminati", address: "0xaeaa920165fd7ce58a0e0772ffc97f06626572cd", standard: "erc721", url: "https://opensea.io/collection/sealuminati" },
  { kind: "nft", name: "LilStars", address: "0xcabf3c04b90f4fe1b521fcaf4acb25d5df478e52", standard: "erc721", url: "https://opensea.io/collection/lilstarrrs" },
  { kind: "nft", name: "The Bobs", address: "0x890f24bdc5e7338ba544aa2001ddcd6fcdaaaf31", standard: "erc721", url: "https://opensea.io/collection/bobmonad" },
  { kind: "nft", name: "LootGO Compass Genesis", address: "0xa3522ea57c0bc48e602e2fe9f3929309d9618d96", standard: "erc721", url: "https://opensea.io/collection/lootgo-compass-genesis" },
  { kind: "nft", name: "The Daks", address: "0x9f8514cebee138b61806d4651f51d26c8098b463", standard: "erc721", url: "https://opensea.io/collection/the-daks-663099383" },
  { kind: "nft", name: "Monafuku Cafe", address: "0xb6f9ba0511edced7491b06f33201b494575017eb", standard: "erc721", url: "https://opensea.io/collection/monafuku-cafe-monad" },
  { kind: "nft", name: "Molandaks", address: "0x36982448e77658b8f58f4665696e3173d1e696c2", standard: "erc721", url: "https://opensea.io/collection/molandaks-monad" },
  { kind: "nft", name: "Overnads", address: "0xfb5ba4061f5c50b1daa6c067bb2dfb0a8ebf6a8d", standard: "erc721", url: "https://opensea.io/collection/overnads-348402649" },
];

/**
 * The top Monad memecoins by 7-day volume (2026-12-20), all nad.fun launches with 18 decimals.
 * minHolding ≈ US$5 at that day's price; re-price before each season (these move fast).
 * Lookalikes that must never be listed: src/lib/staking/config.ts NOT_THESE.
 */
export const ELIGIBLE_MEMES: readonly EligibleMeme[] = [
  { kind: "meme", name: "Chog", ticker: "CHOG", address: "0x350035555e10d9afaf1566aaebfced5ba6c27777", decimals: 18, minHolding: 10_000, url: "https://www.chog.xyz/" },
  { kind: "meme", name: "emonad", ticker: "EMO", address: "0x81a224f8a62f52bde942dbf23a56df77a10b7777", decimals: 18, minHolding: 12_000, url: "https://emonad.lol/emo.html" },
  { kind: "meme", name: "moncock", ticker: "MONCOCK", address: "0x405b6330e213ded490240cbcdd64790806827777", decimals: 18, minHolding: 70_000, url: "https://moncock.wtf/" },
  { kind: "meme", name: "Bob", ticker: "BOB", address: "0x21e325b059cd83d4037c82f0f5998ba2df3d7777", decimals: 18, minHolding: 180_000, url: "https://bobmonad.com/" },
  { kind: "meme", name: "Molandak", ticker: "MOLANDAK", address: "0x7b2728c04ad436153285702e969e6efac3a97777", decimals: 18, minHolding: 40_000, url: "https://molandakcto.xyz/" },
  { kind: "meme", name: "shramp", ticker: "SHRAMP", address: "0x42a4aa89864a794de135b23c6a8d2e05513d7777", decimals: 18, minHolding: 40_000, url: "https://www.shramp.me/" },
  { kind: "meme", name: "Moe", ticker: "MOE", address: "0xd8e004acba279417c04c0633cb5a21ceca207777", decimals: 18, minHolding: 75_000, url: "https://monadmoe.com/" },
  // named by the team; the only JAMES on Monad, though it has no project site
  { kind: "meme", name: "The Busy Bull of Monad", ticker: "JAMES", address: "0x43cf5407bda1400498b8064d50a7e17528d87777", decimals: 18, minHolding: 11_000, url: "https://nad.fun/tokens/0x43cF5407BDA1400498b8064d50A7e17528d87777" },
];

/** the entries that are live: checked by the server and named in the copy */
export const eligibleNfts = (): EligibleNft[] => ELIGIBLE_NFTS.filter((n) => n.address !== null);
export const eligibleMemes = (): EligibleMeme[] => ELIGIBLE_MEMES.filter((m) => m.address !== null && m.minHolding > 0);

/** "Simp Cult, Skrumpers, …" for one line of copy */
export const eligibleNftNames = (): string[] => eligibleNfts().map((n) => n.name);
/** "$JAMES (1,000+)", … */
export const eligibleMemeLabels = (): string[] =>
  eligibleMemes().map((m) => `$${m.ticker} (${m.minHolding.toLocaleString("en-US")}+)`);

/** one sentence naming what unlocks real points, for guest and sign-in copy */
export function eligibleSentence(): string {
  const nfts = eligibleNftNames();
  const memes = eligibleMemeLabels();
  const nftPart = nfts.length ? `an NFT from ${listOf(nfts)}` : "";
  const memePart = memes.length ? `${listOf(memes)} tokens` : "";
  const what = [nftPart, memePart].filter(Boolean).join(", or ");
  return `Real points need a signed-in wallet holding ${what}.`;
}

/** the same rule in one short line (for tight spots; show the full list nearby where there's room) */
export function eligibleShort(): string {
  const others = eligibleNfts().filter((n) => n.address?.toLowerCase() !== NFT_ADDRESS.toLowerCase()).length;
  const memes = eligibleMemes().length;
  const parts = ["a Simp Cult NFT", others ? `one of ${others} other listed NFTs` : "", memes ? `one of ${memes} listed memecoins` : ""].filter(Boolean);
  return `Real points need a signed-in wallet holding ${listOf(parts)}.`;
}

const listOf = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
