import type { Address } from "viem";
import { seasonAt } from "@/lib/points/config";
import { ARENA_GAME_IDS, type ArenaGameId } from "@/games/arena/config";

/**
 * Staking (Season 2+). Nothing here is live yet: every reader must check
 * `stakingLive()` first.
 *
 * The collection and token addresses below were checked on Monad mainnet
 * (chain 143) and against each project's official site before going in here.
 * Lookalikes that must never be used are listed under `NOT_THESE`.
 *
 * The site's own staking contracts (SimpNftStaking / SimpTokenStaking) are
 * not deployed. Their addresses stay at zero until they are, and setting
 * them is an env change: NEXT_PUBLIC_STAKING_NFT_CONTRACT /
 * NEXT_PUBLIC_STAKING_TOKEN_CONTRACT_<SYMBOL>.
 */

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export type StakeAssetId = "chog" | "chogToken" | "moncock" | "molandak" | "skrumpeys" | "r3tards" | "squad";
/** the stakes held as tokens, each in a contract of its own */
export type TokenAssetId = "chogToken" | "moncock" | "molandak";

export type StakeAsset = {
  id: StakeAssetId;
  /** name shown in the UI */
  name: string;
  kind: "erc721" | "erc20";
  address: Address;
  /** ERC-20 only */
  decimals?: number;
  /**
   * What staking this asset does:
   *  - fighter: puts an animal in `game` that plays by itself (a Chog NFT, or
   *    1M CHOG, MONCOCK or MOLANDAK)
   *  - spins: `EXTRA_SPINS` more slot spins a day for the wallet, and no hourly limit
   */
  role: "fighter" | "spins";
  /** fighter assets: the game their fighter enters */
  game?: ArenaGameId;
  /**
   * The contract is an EIP-1167 minimal-proxy clone. Read transfer
   * behaviour (hooks, fees) through to the implementation before go-live.
   */
  proxy: boolean;
  /**
   * The collection only lets contracts its own team has listed move its NFTs (an ERC721-C transfer
   * validator), so a stake is refused until they list ours. Remove this once they have:
   * `test_fork_squadNeedsItsTeamsApproval` fails on the day it's true.
   */
  needsListing?: boolean;
};

export const STAKE_ASSETS: Record<StakeAssetId, StakeAsset> = {
  chog: {
    id: "chog",
    name: "Chog Genesis",
    kind: "erc721",
    address: "0xc96d31f8626c6d03fae5dcd3d61e3fb9f4a73763",
    role: "fighter",
    game: "chog-fight",
    proxy: false,
  },
  chogToken: {
    id: "chogToken",
    name: "CHOG",
    kind: "erc20",
    address: "0x350035555e10d9afaf1566aaebfced5ba6c27777",
    decimals: 18,
    role: "fighter",
    game: "chog-fight",
    proxy: true,
  },
  moncock: {
    id: "moncock",
    name: "MONCOCK",
    kind: "erc20",
    address: "0x405b6330e213DED490240CbcDD64790806827777",
    decimals: 18,
    role: "fighter",
    game: "moncock-fight",
    proxy: true,
  },
  molandak: {
    id: "molandak",
    name: "MOLANDAK",
    kind: "erc20",
    address: "0x7B2728c04aD436153285702e969e6EfAc3a97777",
    decimals: 18,
    role: "fighter",
    game: "molandak-race",
    proxy: true,
  },
  skrumpeys: {
    id: "skrumpeys",
    name: "skrumpeys",
    kind: "erc721",
    address: "0xb0dad798c80e40dd6b8e8545074c6a5b7b97d2c0",
    role: "spins",
    proxy: true,
  },
  r3tards: {
    id: "r3tards",
    name: "r3tards",
    kind: "erc721",
    address: "0x200723A706de0013316E5cd8EBa2b3f53DD90c29",
    role: "spins",
    proxy: true,
  },
  squad: {
    id: "squad",
    name: "The 10k Squad",
    kind: "erc721",
    address: "0x818030837e8350ba63e64d7dc01a547fa73c8279",
    role: "spins",
    proxy: true,
    needsListing: true,
  },
};

/** Lookalike contracts. Never stake, index or credit these. */
export const NOT_THESE: Record<string, string> = {
  "0xa0525ac20c372c8ea328db790191a2f16f3e2969": "lookalike 'MONcock' token, not MONCOCK",
  "0xd32e9ddd968b18e8429f2d1da7efb2cc1f01d42d": "'monfunimals' (CoinGecko molandak-2), not MOLANDAK",
};

/** 1,000,000 whole tokens (18 decimals) enters one fighter or racer. */
export const FIGHTER_TOKEN_STAKE = 1_000_000n * 10n ** 18n;

/** more slot spins a day: for a staked r3tard, skrumpey or 10k Squad NFT, and for each payment of `SPINS` */
export const EXTRA_SPINS = 40;

/** what the page says about staking until the audits are done (the owner's words) */
export const STAKING_STATUS = "under audit and control check – coming soon";

/** the variables are written out in full below: only then do they reach the browser's copy */
function envAddress(v: string | undefined): Address {
  return v && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as Address) : ZERO;
}

export const STAKING_CONFIG = {
  /** first season staking counts in (confirmed: Season 2) */
  startSeason: 2,
  /**
   * Community pool split once staking is live, in basis points of the whole
   * supply: card 4.5% / amu 1% / stake 4.5% (confirmed). Paid at season end
   * by entry-seconds from the staking contracts.
   */
  communityBps: { card: 450, amu: 100, stake: 450 },
  games: ARENA_GAME_IDS,
  /** the site's own staking contracts, zero until deployed */
  contracts: {
    nft: envAddress(process.env.NEXT_PUBLIC_STAKING_NFT_CONTRACT),
    chogToken: envAddress(process.env.NEXT_PUBLIC_STAKING_TOKEN_CONTRACT_CHOG),
    moncock: envAddress(process.env.NEXT_PUBLIC_STAKING_TOKEN_CONTRACT_MONCOCK),
    molandak: envAddress(process.env.NEXT_PUBLIC_STAKING_TOKEN_CONTRACT_MOLANDAK),
  },
} as const;

/**
 * Staking is live only when all of these hold: the env flag is on, the
 * current season is Season 2 or later, and the site's contracts are set.
 */
export function stakingLive(ts: number = Date.now()): boolean {
  if (process.env.NEXT_PUBLIC_STAKING_ENABLED !== "1") return false;
  if (seasonAt(ts) < STAKING_CONFIG.startSeason) return false;
  return Object.values(STAKING_CONFIG.contracts).every((a) => a !== ZERO);
}

export const isTokenAsset = (id: StakeAssetId): id is TokenAssetId => STAKE_ASSETS[id].kind === "erc20";
/** the site's contract that holds this asset */
export const stakingContractOf = (id: StakeAssetId): Address => STAKING_CONFIG.contracts[isTokenAsset(id) ? id : "nft"];
