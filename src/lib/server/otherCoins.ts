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
/** a name as it reads at a glance: "$M0N" and "mon" are the same */
const glance = (name: string) => lower(name).replace(/[^a-z0-9]/g, "").replace(/[01345]/g, (d) => "oi_eas"[Number(d)]);
const OURS = new Set([WMON, NFT_ADDRESS, ...eligibleMemes().map((m) => m.address!)].map(lower));
const TAKEN = new Set(["mon", "monad", "simp", "simpcult", ...TOKENS.map((t) => t.symbol), ...eligibleMemes().flatMap((m) => [m.ticker, m.name])].map(glance));
/** names we don't put on our own page, whatever they are worth */
const RUDE = /nigg|fag|kike|cunt/;
/** a flood of worthless coins can fill this, but never push out one on Monad's own list */
const MOST = 150;

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** what to call a coin that isn't on our list */
export function coinName(address: Address, symbol: string | null): string {
  const known = listed(address);
  if (known) return known.symbol;
  const said = clean(symbol ?? "").trim();
  return /^\$?[A-Za-z0-9]{1,16}$/.test(said) && !TAKEN.has(glance(said)) && !RUDE.test(glance(said)) ? said : short(address);
}

const nftAbi = parseAbi(["function supportsInterface(bytes4) view returns (bool)"]);

type Said = { symbol: string | null; decimals: number | null; nfts: boolean };

async function ask(coins: readonly Address[]): Promise<Map<Address, Said>> {
  const said = await publicClient.multicall({
    batchSize: 1_000_000, // one request: Monad's public endpoint refuses many at once
    contracts: coins.flatMap((address) => [
      { address, abi: erc20Abi, functionName: "symbol" } as const,
      { address, abi: erc20Abi, functionName: "decimals" } as const,
      { address, abi: nftAbi, functionName: "supportsInterface", args: ["0x80ac58cd"] } as const,
    ]),
  });
  if (said.every((s) => s.status !== "success")) throw new Error("Couldn't read the coins' names");
  return new Map(
    coins.map((address, i) => {
      const [symbol, decimals, nfts] = said.slice(3 * i, 3 * i + 3);
      return [address, { symbol: symbol.status === "success" ? String(symbol.result) : null, decimals: decimals.status === "success" ? Number(decimals.result) : null, nfts: nfts.result === true }];
    }),
  );
}

/** `all`: every coin found was read, so the list may be saved. `more`: the wallet holds others that aren't in it. */
export async function readOthers(wallet: Address, find: typeof findTokens = findTokens): Promise<{ coins: Coin[]; all: boolean; more: boolean }> {
  const { found, all } = await find(wallet);
  if (!all && !found.length) throw new Error("Monad's list of coins didn't answer");
  const others = found.filter((a) => !OURS.has(lower(a)));
  const rest = [...others.filter(listed), ...others.filter((a) => !listed(a))].slice(0, MOST);
  const more = !all || others.length > MOST;
  // what the coins on Monad's own list are called and how they count is known
  const unknown = rest.filter((a) => !listed(a));
  const said = unknown.length ? await ask(unknown) : new Map<Address, Said>();
  const silent = (a: Address) => !said.get(a)?.nfts && said.get(a)?.decimals === null;
  // once more for those that didn't answer, last one first: one that uses up the call takes the ones after it down too
  const again = unknown.filter(silent).reverse();
  if (again.length) for (const [a, s] of await ask(again).catch(() => new Map<Address, Said>())) said.set(a, s);
  const coins = rest.flatMap((address): Coin[] => {
    const known = listed(address);
    if (known) return [{ name: known.symbol, ticker: known.symbol, address, decimals: known.decimals, other: false }];
    const { symbol, decimals, nfts } = said.get(address)!;
    // a collection of NFTs, or nothing that works like a coin
    if (nfts || decimals === null || decimals > 36) return [];
    const name = coinName(address, symbol);
    return [{ name, ticker: name, address, decimals, other: true }];
  });
  return { coins, all: all && !unknown.some(silent), more };
}

const FRESH = 3_600_000;
export type Others = { coins: Coin[]; more: boolean };
type Saved = { at: number; coins: Coin[]; more?: boolean };

/** kept in the site's own store and looked up again once an hour; the balances are always read anew */
export async function otherCoins(wallet: Address, read: typeof readOthers = readOthers): Promise<Others> {
  const key = `treasury:other-coins:${lower(wallet)}`;
  const saved = await kv().get<Saved>(key).catch(() => null);
  const old = saved && { coins: saved.coins, more: !!saved.more };
  if (old && Date.now() - saved.at < FRESH) return old;
  try {
    const { coins, all, more } = await read(wallet);
    if (all) await kv().set(key, { at: Date.now(), coins, more } satisfies Saved, (30 * 24 * FRESH) / 1000).catch(() => {});
    // one that didn't answer this time stays as it was
    const missed = all ? [] : (old?.coins ?? []).filter((c) => !coins.some((x) => x.address === c.address));
    return { coins: [...coins, ...missed], more };
  } catch (e) {
    if (!old) throw e;
    console.warn("[other coins]", String(e).slice(0, 200));
    return old;
  }
}
