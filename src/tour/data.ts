/**
 * Everything the tour links to, in one place: the two offices over the road, the ecosystem board, the
 * NFT wall, the museum's cards, the founders, and the site's own games. The 3D rooms and the plain
 * "Everything in here" list are both made from these lists, so they can't drift apart.
 *
 * Where it comes from (checked 2026-12-24):
 *  - Monad's and Category Labs' links: https://monad.xyz/about.md ("Official channels") and the links
 *    on https://www.category.xyz. x.com/categorylabs is somebody else's account: don't "fix" it to that.
 *  - The ecosystem board: Monad's own app hub, https://app.monad.xyz/app-hub (name, site and X per app).
 *    Dirol's X is the one linked from dirol.io, which is newer than the hub's.
 *  - NFT collections: src/lib/eligible.ts (addresses read on the chain); pictures are each
 *    collection's own OpenSea picture.
 *  - Monad Cards: contract 0x0000CA12D5c07085022eBC74867157449919Fd67, tokenURI(1..8) → `image`.
 *  - Founders: TEAM in src/lib/config.ts.
 *
 * None of these pictures is in the repo. They belong to their owners, so they are only fetched while
 * somebody looks (src/app/api/tour/img), each has a drawn stand-in, and each links back to its owner.
 * An app's logo is the picture of its own X account, by the handle listed here, fetched the same way;
 * where none comes, its tile and its line keep the name alone.
 */
import { LINKS, TEAM } from "@/lib/config";
import { ELIGIBLE_NFTS } from "@/lib/eligible";

export type OutLink = { label: string; url: string };
export type Reward = { target: string; points: number };

/** something with a card of its own: what it is, and where it leads */
export type Thing = {
  id: string;
  name: string;
  /** one plain line */
  what: string;
  links: readonly OutLink[];
  /** a picture id for /api/tour/img */
  img?: string;
  /** points for "I followed" (the server checks nothing on X and the page never says it does) */
  reward?: Reward;
};

/** a door to another page of this site */
export type Place = { id: string; name: string; what: string; href: string; cta: string };

const onX = (handle: string): OutLink => ({ label: "Open on X", url: `https://x.com/${handle}` });
const site = (url: string, label = "Open site"): OutLink => ({ label, url });

/* ── over the road ───────────────────────────────────────────────────────────────────── */

export const OFFICES: readonly Thing[] = [
  {
    id: "monad",
    name: "Monad",
    what: "The chain this casino runs on.",
    links: [onX("monad"), site("https://monad.xyz")],
    reward: { target: "monad", points: 500 },
  },
  {
    id: "categorylabs",
    name: "Category Labs",
    what: "The team that builds the Monad client.",
    links: [onX("category_xyz"), site("https://www.category.xyz")],
    reward: { target: "categorylabs", points: 500 },
  },
];

/* ── the ecosystem board ─────────────────────────────────────────────────────────────── */

export type App = Thing & { short?: string };
/** [name, what it is, X handle, site, a shorter name for the board] */
const APPS: readonly (readonly [string, string, string, string, string?])[] = [
  ["Kuru", "Order book exchange and swap aggregator.", "KuruExchange", "https://www.kuru.io"],
  ["Nad.fun", "Launchpad for tokens on Monad.", "naddotfun", "https://nad.fun"],
  ["Dirol", "Swap aggregator on Monad.", "DirolLabsX", "https://dex.dirol.io"],
  ["Uniswap", "Decentralised exchange.", "Uniswap", "https://app.uniswap.org/swap?chain=monad"],
  ["PancakeSwap", "Decentralised exchange.", "PancakeFi", "https://pancake.xyz/swap?chain=monad"],
  ["LFJ", "Exchange with liquidity in price bins.", "LFJ_gg", "https://lfj.gg"],
  ["Clober", "Order book exchange.", "CloberDEX", "https://app.clober.io"],
  ["Monday Trade", "Spot and perpetuals exchange.", "MondayTrade_", "https://app.monday.trade/#/spot"],
  ["Monorail", "Swap aggregator.", "monorail_xyz", "https://monorail.xyz"],
  ["Jumper", "Bridge and swap between chains.", "jumperapp", "https://jumper.xyz/?toChain=143"],
  ["Relay", "Bridge and swap between chains.", "RelayProtocol", "https://relay.link/bridge/monad"],
  ["Magma", "Liquid staking for MON.", "MagmaStaking", "https://magmastaking.xyz"],
  ["Kintsu", "Liquid staking for MON.", "Kintsu", "https://kintsu.xyz"],
  ["FastLane", "Liquid staking for MON.", "0xFastLane", "https://shmonad.xyz"],
  ["Aave", "Lending and borrowing.", "aave", "https://app.aave.com/markets?marketName=proto_monad_v3"],
  ["Morpho", "Lending network.", "morpho", "https://app.morpho.org/vaults?chains=143"],
  ["Euler", "Lending and borrowing.", "eulerfinance", "https://app.euler.finance/?network=monad"],
  ["Curvance", "Lending and borrowing.", "Curvance", "https://app.curvance.com"],
  ["Neverland", "Lending with loans that repay themselves.", "neverland_money", "https://app.neverland.money"],
  ["TownSquare", "Lending across chains.", "TownSquarexyz", "https://app.townsq.xyz"],
  ["OpenSea", "NFT and token marketplace.", "opensea", "https://opensea.io/collections/chain/monad"],
  ["CRSH Market", "Prediction market on live streams.", "crshmarket", "https://crshmarket.com"],
  ["Oripa", "Trading card packs.", "OripaOnChain", "https://oripa.cards"],
  ["PlayKami", "Collectibles marketplace.", "PlayKamiApp", "https://playkami.io"],
  ["Lumiterra", "Open world online game.", "LumiterraGame", "https://lumiterra.net"],
  ["Breath of Estova", "Pixel art online game.", "BreathOfEstova", "https://play.breathofestova.com", "Estova"],
  ["LootGO", "Walking app.", "lootgo_official", "https://lootgo.app/app/"],
  ["fomo", "Social trading app.", "fomo", "https://fomo.family"],
  ["Farcaster", "Social network with a wallet.", "farcaster_xyz", "https://farcaster.xyz"],
  ["The Arena", "Social app for creators.", "TheArenaApp", "https://arena.social"],
];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const ECOSYSTEM: readonly App[] = APPS.map(([name, what, x, url, short]) => ({
  id: `app-${slug(name)}`,
  name,
  what,
  short,
  links: [onX(x), site(url)],
  img: `app-${slug(name)}`,
}));
/** the board is two slides of five by three */
export const BOARD_COLS = 5;
export const BOARD_ROWS = 3;
export const BOARD_PAGE = BOARD_COLS * BOARD_ROWS;
export const BOARD_SLIDES = Math.ceil(ECOSYSTEM.length / BOARD_PAGE);

/* ── the NFT wall ────────────────────────────────────────────────────────────────────── */

const SEADN = "https://i2c.seadn.io/";
/** collections by name as in ELIGIBLE_NFTS → their own picture. Ordered as they hang: top row, then bottom row. */
const WALL: readonly (readonly [string, string])[] = [
  ["Simp Cult", ""], // ours: the picture is token 7, from the collection's own IPFS folder
  ["Chog Genesis", "collection/chog-genesis/image_type_logo/1f9be227f9f9cc9feab02a554a368c/081f9be227f9f9cc9feab02a554a368c.png"],
  ["r3tards", "collection/r3tardsnft/image_type_logo/db3d248d9defc1fdbcfce5a53f978c/b4db3d248d9defc1fdbcfce5a53f978c.png"],
  ["Skrumpeys", "collection/skrumpeys/image_type_logo/5708bb85f2de0b67246c80db74baca/535708bb85f2de0b67246c80db74baca.gif"],
  ["The 10k Squad", "collection/the-10k-squad-350905768/image_type_logo/f0445dba861d81408c44294a0c55e7/62f0445dba861d81408c44294a0c55e7.jpeg"],
  ["Sealuminati", "admin-uploads/48b36495ee4715f0eaad10088fead3/0748b36495ee4715f0eaad10088fead3.png"],
  ["LilStars", "collection/lilstarrrs/image_type_logo/1ba5a77e174f3f65580819c5a7041e/e41ba5a77e174f3f65580819c5a7041e.png"],
  ["The Daks", "collection/the-daks-663099383/image_type_logo/8d51ff57b0e226ad7977d961695995/758d51ff57b0e226ad7977d961695995.png"],
  ["Monafuku Cafe", "admin-uploads/59cf06e4fbc741ba447cfaaf3f933e/f659cf06e4fbc741ba447cfaaf3f933e.jpeg"],
  ["Molandaks", "admin-uploads/c47375b43f75b96fb851fca36bce61/66c47375b43f75b96fb851fca36bce61.jpeg"],
];
export const GALLERY_COLS = 5;
export const GALLERY: readonly Thing[] = WALL.flatMap(([name]) => {
  const nft = ELIGIBLE_NFTS.find((n) => n.name === name);
  if (!nft?.url) return []; // renamed or taken off the list: no frame rather than a dead one (data.test.ts notices)
  return [
    {
      id: `nft-${slug(name)}`,
      name,
      what: name === "Simp Cult" ? "The house collection." : "NFT collection on Monad.",
      links: [site(nft.url, "Open on OpenSea")],
      img: `nft-${slug(name)}`,
    },
  ];
});

/* ── the museum ──────────────────────────────────────────────────────────────────────── */

/** the Monad Cards contract, on Monad */
export const CARD_CONTRACT = "0x0000CA12D5c07085022eBC74867157449919Fd67";
/** the pictures behind tokenURI(1) to tokenURI(8) of the Monad Cards contract */
export const CARD_CIDS = [
  "Qmf1UBudoHL6GjUvG2SPpJ15M474CT5wmXxhsYsz8TtTZo",
  "QmTBSfi8RkfxFauEEr973qsCPgUrJe1652Yawn27LZV3iT",
  "QmRa37y8AtzDdZBroNJYs6uzgeaStGk4WGWpL8i3nkyfNi",
  "QmPWw6KCaVnGKdZq3V81jNTA29hVfvK61Tf7BvDQxHDede",
  "QmcXXwyR1u3oWz4U7TM3YacUtToptKsYKKgcyesz7n3BCJ",
  "QmVYjkiMYtLmQA2N3xCjVUiEqgmufWqwQbs4bkmtrgFw2W",
  "QmSnN6VEi58jxyytkQ3UNv7qZgpYfF6EEnJm3CwHK3SRFu",
  "QmUfybQwyybEP1ReGar8msfKtHX3uhQhWB31X8B8NVm4wr",
] as const;
/**
 * The cards' pictures show people's public names and X pictures, and Monad's terms ask for written
 * permission to display its content. Set this to false and the plinths carry our own drawn cards
 * (a number and nothing else) while the links stay.
 */
export const SHOW_CARD_PICTURES = true;
export const MUSEUM_CARDS: readonly Thing[] = CARD_CIDS.map((_, i) => ({
  id: `card-${i + 1}`,
  name: `Monad Card #${i + 1}`,
  what: "A thank-you card from Monad. It can't be sold or sent.",
  links: [site("https://cards.monad.xyz", "Open Monad Cards")],
  img: SHOW_CARD_PICTURES ? `card-${i + 1}` : undefined,
}));

/* ── the founders ────────────────────────────────────────────────────────────────────── */

export type Founder = Thing & { handle: string; role: string };
export const FOUNDERS: readonly Founder[] = TEAM.map((t) => ({
  id: `team-${t.handle.toLowerCase()}`,
  name: `@${t.handle}`,
  handle: t.handle,
  role: t.role,
  what: `${t.role} at Simp Cult.`,
  links: [onX(t.handle)],
  img: `x-${t.handle.toLowerCase()}`,
  reward: { target: t.handle.toLowerCase(), points: 1000 },
}));

/* ── the site's own rooms ────────────────────────────────────────────────────────────── */

export const PLACES: readonly Place[] = [
  { id: "roulette", name: "Roulette", what: "One wheel, one zero.", href: "/games/roulette", cta: "Play roulette" },
  { id: "table21", name: "21", what: "Beat the dealer to 21.", href: "/games/blackjack", cta: "Play 21" },
  { id: "slots", name: "The Simp Machine", what: "The house slot.", href: "/games/slot", cta: "Play the slot" },
  { id: "arena", name: "Live arena", what: "Chog Fight, Moncock Fight and the Molandak Derby.", href: "/games/live", cta: "Go to the arena" },
];

export const FOLLOW_US: OutLink = { label: "Simp Cult on X", url: LINKS.x };

/* ── pictures ────────────────────────────────────────────────────────────────────────── */

export type Picture = {
  /** where to ask, in order */
  urls: readonly string[];
  /** the largest file worth reading, in bytes */
  max: number;
  /** what the visitor gets: this wide at most */
  width: number;
};
const MB = 1024 * 1024;
/** the same three gateways as the slot's faces (src/app/api/face): one of them always answers */
const ipfs = (path: string) => ["https://gateway.pinata.cloud/ipfs/", "https://ipfs.filebase.io/ipfs/", "https://ipfs.io/ipfs/"].map((g) => g + path);

/** the only pictures the image route will ever fetch: an id in, one of these fixed addresses out */
export const PICTURES: Readonly<Record<string, Picture>> = Object.fromEntries([
  ...WALL.map(([name, path]): [string, Picture] => [
    `nft-${slug(name)}`,
    { urls: path ? [SEADN + path] : ipfs("QmfDxcd31o5fNtev9uBcx7wRtasAvKcmu3Ar24RRTos5Kw/7.png"), max: 4 * MB, width: 400 },
  ]),
  ...CARD_CIDS.map((cid, i): [string, Picture] => [`card-${i + 1}`, { urls: ipfs(cid), max: 9 * MB, width: 720 }]),
  // the apps' logos: each one's own X picture, small, since it is only ever a mark on a tile
  // an app's own site icon; its X picture only when the site has none (that source answers 25 requests a day)
  ...APPS.map(([name, , x, url]): [string, Picture] => [
    `app-${slug(name)}`,
    { urls: [`https://www.google.com/s2/favicons?domain=${new URL(url).hostname}&sz=128`, `https://unavatar.io/x/${x}?fallback=false`], max: 2 * MB, width: 128 },
  ]),
  // the same public source the account page already uses for X pictures (src/app/api/points/me)
  ...TEAM.map((t): [string, Picture] => [
    `x-${t.handle.toLowerCase()}`,
    { urls: [`https://unavatar.io/x/${t.handle}?fallback=false`], max: 2 * MB, width: 256 },
  ]),
]);

/** a picture by id, or null for anything that isn't exactly one of ours */
export function picture(id: string | null): Picture | null {
  return id && /^[a-z0-9_-]{2,40}$/.test(id) && Object.hasOwn(PICTURES, id) ? PICTURES[id] : null;
}
export const pictureSrc = (id: string) => `/api/tour/img?id=${encodeURIComponent(id)}`;

/** every card by id, for a click in the room */
export const THINGS: ReadonlyMap<string, Thing> = new Map([...OFFICES, ...ECOSYSTEM, ...GALLERY, ...MUSEUM_CARDS, ...FOUNDERS].map((t) => [t.id, t]));
