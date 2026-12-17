import { monad, monadTestnet } from "viem/chains";
import type { Address } from "viem";

/**
 * Single source of truth for addresses & links.
 * Everything here is PUBLIC (NEXT_PUBLIC_*). Secrets live only in server code.
 */
/**
 * NEXT_PUBLIC_CHAIN=testnet runs the whole site on Monad testnet (10143);
 * anything else (or unset) is Monad mainnet (143). Baked in at build time.
 * A testnet deploy needs its own Upstash database and testnet addresses.
 */
export const IS_TESTNET = process.env.NEXT_PUBLIC_CHAIN === "testnet";
export const CHAIN = IS_TESTNET ? monadTestnet : monad;
export const CHAIN_ID = CHAIN.id;
export const CHAIN_LABEL = IS_TESTNET ? "Monad testnet" : "Monad mainnet";

export const RPC_URL =
  process.env.NEXT_PUBLIC_MONAD_RPC ?? CHAIN.rpcUrls.default.http[0];

const ZERO = "0x0000000000000000000000000000000000000000";

/**
 * Monad Simp Cult NFT (ERC-721). The default is the mainnet collection; on
 * testnet set NEXT_PUBLIC_NFT_ADDRESS to a testnet copy (no default there).
 */
export const NFT_ADDRESS = (process.env.NEXT_PUBLIC_NFT_ADDRESS ??
  (IS_TESTNET ? ZERO : "0xd8830709f8527033e03f44217ad093624997e60f")) as Address;

/** SimpDAO governor (set after `forge script` deploy). */
export const DAO_ADDRESS = (process.env.NEXT_PUBLIC_DAO_ADDRESS ??
  "0x0000000000000000000000000000000000000000") as Address;

export const DAO_DEPLOYED =
  DAO_ADDRESS !== "0x0000000000000000000000000000000000000000";

export const SITE = {
  name: "simp cult",
  domain: process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "simpcult.com",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "https://simpcult.com",
  description:
    "simping for what truly matters, until you actually get it. the simp cult nft collection on monad.",
};

export const LINKS = {
  x: "https://x.com/monadsimpcult",
  opensea: "https://opensea.io/collection/monad-simp-cult",
  github: "https://github.com/growthmindsetgg/simpcult-checker",
  telegramBot: process.env.NEXT_PUBLIC_TELEGRAM_BOT
    ? `https://t.me/${process.env.NEXT_PUBLIC_TELEGRAM_BOT}`
    : "",
  explorer: IS_TESTNET ? "https://testnet.monadexplorer.com" : "https://monadvision.com",
  pocketUniverse: "https://www.pocketuniverse.app/",
};

export const TEAM = [
  { role: "founder", handle: "cryptodurgesh" },
  { role: "co-founder", handle: "jani_shanu" },
  { role: "simp artist", handle: "lambe1981" },
  { role: "hr & commander", handle: "DexDev33" },
];

export const explorerAddress = (a: string) => `${LINKS.explorer}/address/${a}`;
export const explorerTx = (h: string) => `${LINKS.explorer}/tx/${h}`;
export const short = (a?: string) =>
  a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
