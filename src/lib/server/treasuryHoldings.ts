import "server-only";
import { erc20Abi, multicall3Abi, parseAbi, type Address } from "viem";
import { CHAIN } from "@/lib/config";
import { eligibleMemes, eligibleNfts } from "@/lib/eligible";
import { background } from "@/lib/points/http";
import { erc721Abi, publicClient } from "./chain";
import { kept, type Kept } from "./kept";
import { salePrice, type SalePrice } from "./nftSales";
import { currentLaunch } from "./treasury";
import { poolPrices, valueOf, WMON, type Coin, type Collection, type Held, type Prices, type Valued } from "./treasuryValue";

/**
 * What the Simp Cult treasury holds and what that is worth in MON, for the DAO page. Balances come
 * from Monad (at most half a minute old), coin prices from DEX Screener (a few minutes old), NFT prices
 * from the last sales on Monad (nftSales.ts, at most about an hour old). Only MON and the approved coins
 * and collections (src/lib/eligible.ts) count, so a token somebody sends in to inflate the total does
 * nothing.
 */
export type TreasuryHoldings =
  | { treasury: null }
  | (Valued & { treasury: Address; at: number; pricedAt: number | null; unread: string[] });

const MIN = 60_000;
const COINS: Coin[] = eligibleMemes().map((m) => ({ name: m.name, ticker: m.ticker, address: m.address!, decimals: m.decimals, url: m.url }));
const COLLECTIONS: Collection[] = eligibleNfts().filter((n) => n.standard === "erc721").map((n) => ({ name: n.name, address: n.address!, url: n.url }));

// ---------------------------------------------------------------- prices

async function askPrices(): Promise<Prices> {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/monad/${COINS.map((c) => c.address).join(",")}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: { accept: "application/json" },
  });
  if (!r.ok) throw new Error(`DEX Screener ${r.status}`);
  const prices = poolPrices(await r.json(), COINS);
  if (!prices.size) throw new Error("DEX Screener gave no usable price");
  return prices;
}

// ---------------------------------------------------------------- which NFTs

/** most of the listed contracts can list a wallet's ids; for the rest, every id's owner is read */
const listAbi = parseAbi(["function tokensOfOwner(address owner) view returns (uint256[])"]);
const MAX_ID = 10_000;
const CHUNK = 1000;
/** ids sent to the page for one collection; the count and the value always cover all of them */
const MAX_NAMES = 300;

const names = new Map<string, { count: bigint; ids: string[]; at: number }>();
/** searches under way, by when they began: one that was cut short may start again after two minutes */
const looking = new Map<string, number>();
const keep = (key: string, count: bigint, ids: readonly bigint[]) =>
  names.set(key, { count, at: Date.now(), ids: [...ids].sort((a, b) => (a < b ? -1 : 1)).slice(0, MAX_NAMES).map(String) });

/** the ids a wallet holds in a contract that can't list them, a thousand per call, until all are found */
export async function scanIds(collection: Address, wallet: Address, count: bigint): Promise<bigint[]> {
  const mine: bigint[] = [];
  for (let from = 0; from <= MAX_ID && BigInt(mine.length) < count; from += CHUNK) {
    const ids = Array.from({ length: CHUNK }, (_, i) => BigInt(from + i));
    const owners = await publicClient.multicall({
      batchSize: 1_000_000, // one request: Monad's public endpoint refuses many at once
      contracts: ids.map((id) => ({ address: collection, abi: erc721Abi, functionName: "ownerOf", args: [id] }) as const),
    });
    // an id that doesn't exist fails; when all do, that is the endpoint failing or a gap, and both only leave names out
    owners.forEach((o, i) => o.status === "success" && o.result.toLowerCase() === wallet.toLowerCase() && mine.push(ids[i]));
  }
  return mine;
}

/** fills in `ids`: at once where the contract lists them, else from a search that runs after the answer is sent */
async function addNames(wallet: Address, nfts: Held["nfts"]): Promise<void> {
  const key = (a: Address) => `${wallet}:${a}`.toLowerCase();
  const old = nfts.filter((n) => {
    const known = names.get(key(n.collection.address));
    return known?.count !== n.count || Date.now() - known.at > 10 * MIN;
  });
  if (old.length) {
    const lists = await publicClient.multicall({
      contracts: old.map((n) => ({ address: n.collection.address, abi: listAbi, functionName: "tokensOfOwner", args: [wallet] }) as const),
    });
    old.forEach(({ collection: { address }, count }, i) => {
      const k = key(address);
      const list = lists[i];
      if (list.status === "success") return void keep(k, count, list.result);
      if (Date.now() - (looking.get(k) ?? 0) < 2 * MIN) return;
      looking.set(k, Date.now());
      background(() => scanIds(address, wallet, count).then((ids) => keep(k, count, ids)).finally(() => looking.delete(k)));
    });
  }
  for (const n of nfts) {
    const known = names.get(key(n.collection.address));
    if (known?.count === n.count) n.ids = known.ids;
  }
}

// ---------------------------------------------------------------- balances

/** everything the wallet holds that counts, in one call; `unread` names what didn't answer */
async function readHeld(wallet: Address): Promise<{ held: Held; unread: string[] }> {
  const [[mon], tokens, counts] = await Promise.all([
    publicClient.multicall({ allowFailure: false, contracts: [{ address: CHAIN.contracts.multicall3.address, abi: multicall3Abi, functionName: "getEthBalance", args: [wallet] }] }),
    publicClient.multicall({ contracts: [WMON, ...COINS.map((c) => c.address)].map((address) => ({ address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }) as const) }),
    publicClient.multicall({ contracts: COLLECTIONS.map((c) => ({ address: c.address, abi: erc721Abi, functionName: "balanceOf", args: [wallet] }) as const) }),
  ]);
  const unread: string[] = [];
  const read = (r: { status: string; result?: unknown }, name: string) => {
    if (r.status === "success") return r.result as bigint;
    unread.push(name);
    return 0n;
  };
  const [wmon, ...amounts] = tokens.map((r, i) => read(r, i ? COINS[i - 1].ticker : "WMON"));
  const nfts = COLLECTIONS.map((collection, i) => ({ collection, count: read(counts[i], collection.name), ids: [] })).filter((n) => n.count > 0n);
  await addNames(wallet, nfts).catch(() => {}); // the names can wait, the balances can't
  return { held: { mon, wmon, coins: COINS.map((coin, i) => ({ coin, amount: amounts[i] })), nfts }, unread };
}

/** the reader for one treasury; `treasuryOf` says which wallet that is, null while there is none */
export function holdingsOf(treasuryOf: () => Promise<Address | null>, priceOfNft: (collection: Address) => Promise<SalePrice | null> = salePrice) {
  const heldNow = kept(
    async () => {
      const treasury = await treasuryOf();
      return treasury && { treasury, ...(await readHeld(treasury)) };
    },
    { fresh: MIN / 2, stale: 30 * MIN, retry: 5000 },
  );
  const pricesNow = kept(askPrices, { fresh: 3 * MIN, stale: 30 * MIN, retry: MIN });
  const nftPrices = new Map<Address, () => Promise<Kept<SalePrice | null> | null>>(
    COLLECTIONS.map(({ address }) => [address, kept(() => priceOfNft(address), { fresh: 10 * MIN, stale: 24 * 60 * MIN, retry: MIN })]),
  );

  return async (): Promise<TreasuryHoldings> => {
    const now = await heldNow();
    if (!now) throw new Error("Monad hasn't answered");
    if (!now.value) return { treasury: null };
    const { treasury, held, unread } = now.value;
    const [prices, sold] = await Promise.all([
      held.coins.some((c) => c.amount > 0n) ? pricesNow() : null,
      Promise.all(held.nfts.map(async ({ collection: { address } }) => [address.toLowerCase(), (await nftPrices.get(address)?.())?.value ?? null] as const)),
    ]);
    const sales = new Map(sold.flatMap(([address, s]) => (s ? [[address, s] as const] : [])));
    const all = new Map([...(prices?.value ?? []), ...[...sales].map(([address, s]) => [address, s.price] as const)]);
    const value = valueOf(held, all);
    const nfts = value.nfts.map((n) => ({ ...n, soldAt: sales.get(n.address.toLowerCase())?.soldAt }));
    return { treasury, at: now.at, pricedAt: prices?.at ?? null, unread, ...value, nfts };
  };
}

/** `treasury` is null until it owns the NFT contract; throws when Monad hasn't answered for half an hour */
export const treasuryHoldings = holdingsOf(async () => (await currentLaunch())?.treasury ?? null);
