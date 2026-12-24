import "server-only";
import { erc20Abi, parseAbi, type Address } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { eligibleMemes } from "@/lib/eligible";
import { clean } from "@/lib/text";
import { findTokens } from "@/lib/treasury/sweep";
import { listed, TOKENS } from "@/lib/treasury/tokens";
import { publicClient } from "./chain";
import { kv } from "./store";
import { WMON, type Coin } from "./treasuryValue";

/**
 * The coins a wallet holds besides MON and the approved ones. Anybody can send a coin in and call it
 * what they like (somebody sent the treasury one called "MON"), so a coin off the approved list only
 * keeps its own name when that name is plain letters and isn't taken. Otherwise it goes by its address.
 */
const lower = (a: string) => a.toLowerCase();
const OURS = new Set([WMON, NFT_ADDRESS, ...eligibleMemes().map((m) => m.address!)].map(lower));
const TAKEN = new Set(["mon", "monad", "simp", "simpcult", ...TOKENS.map((t) => lower(t.symbol)), ...eligibleMemes().flatMap((m) => [lower(m.ticker), lower(m.name)])]);
/** names we don't put on our own page, whatever they are worth */
const RUDE = /n[i1]gg|f[a4]gg|k[i1]ke|cunt/i;
/** a coin nobody can price is only counted, so a flood of them does no more than fill this */
const MOST = 150;

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** what to call a coin that isn't on our list */
export function coinName(address: Address, symbol: string | null): string {
  const known = listed(address);
  if (known) return known.symbol;
  const said = clean(symbol ?? "").trim();
  return /^[A-Za-z0-9$_-]{1,16}$/.test(said) && !TAKEN.has(lower(said).replace(/^\$/, "")) && !RUDE.test(said) ? said : short(address);
}

const nftAbi = parseAbi(["function supportsInterface(bytes4) view returns (bool)"]);

export async function readOthers(wallet: Address, find: typeof findTokens = findTokens): Promise<{ coins: Coin[]; all: boolean }> {
  const { found, all } = await find(wallet);
  if (!all && !found.length) throw new Error("Monad's list of coins didn't answer");
  const rest = found.filter((a) => !OURS.has(lower(a))).slice(0, MOST);
  if (!rest.length) return { coins: [], all };
  const said = await publicClient.multicall({
    batchSize: 1_000_000, // one request: Monad's public endpoint refuses many at once
    contracts: rest.flatMap((address) => [
      { address, abi: erc20Abi, functionName: "symbol" } as const,
      { address, abi: erc20Abi, functionName: "decimals" } as const,
      { address, abi: nftAbi, functionName: "supportsInterface", args: ["0x80ac58cd"] } as const,
    ]),
  });
  if (said.every((s) => s.status !== "success")) throw new Error("Couldn't read the coins' names");
  const coins = rest.flatMap((address, i): Coin[] => {
    const [symbol, decimals, nfts] = said.slice(3 * i, 3 * i + 3);
    // a collection of NFTs, or nothing that works like a coin
    if (nfts.result === true || decimals.status !== "success" || Number(decimals.result) > 36) return [];
    const name = coinName(address, symbol.status === "success" ? String(symbol.result) : null);
    return [{ name, ticker: name, address, decimals: Number(decimals.result), other: !listed(address) }];
  });
  return { coins, all };
}

const FRESH = 3_600_000;
type Saved = { at: number; coins: Coin[] };

/** kept in the site's own store and looked up again once an hour; the balances are always read anew */
export async function otherCoins(wallet: Address, read: typeof readOthers = readOthers): Promise<Coin[]> {
  const key = `treasury:other-coins:${lower(wallet)}`;
  const saved = await kv().get<Saved>(key).catch(() => null);
  if (saved && Date.now() - saved.at < FRESH) return saved.coins;
  try {
    const { coins, all } = await read(wallet);
    if (all) await kv().set(key, { at: Date.now(), coins } satisfies Saved, (30 * 24 * FRESH) / 1000).catch(() => {});
    return coins;
  } catch (e) {
    if (!saved) throw e;
    console.warn("[other coins]", String(e).slice(0, 200));
    return saved.coins;
  }
}
