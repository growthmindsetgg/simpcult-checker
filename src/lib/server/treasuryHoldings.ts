import "server-only";
import { erc20Abi, multicall3Abi, parseAbi, type Address } from "viem";
import { CHAIN } from "@/lib/config";
import { eligibleMemes, eligibleNfts } from "@/lib/eligible";
import { background } from "@/lib/points/http";
import { readCapped } from "./capped";
import { erc721Abi, publicClient } from "./chain";
import { kept, type Kept } from "./kept";
import { monPrice, type MonPrice } from "./monPrice";
import { floorPrice } from "./nftFloor";
import { salePrice, type SalePrice } from "./nftSales";
import { otherCoins, type Others } from "./otherCoins";
import { currentLaunch } from "./treasury";
import { pools, soundPrices, valueOf, WMON, type Coin, type Collection, type Held, type Pool, type Valued } from "./treasuryValue";

/**
 * What the Simp Cult treasury holds and what that is worth in MON and dollars, for the DAO page and the
 * treasury's own. Balances come from Monad (at most half a minute old), coin prices from DEX Screener and
 * the dollar price of MON from CoinGecko (a few minutes old). An NFT counts at its collection's floor when
 * the site has an OpenSea key (nftFloor.ts), else at its last sales on Monad (nftSales.ts).
 *
 * Every coin it holds is there. One that nobody checked, or with a small pool, counts for at most a tenth
 * of the MON in its pool (treasuryValue.ts), so a coin somebody sends in can't inflate the total. NFTs
 * count only from the approved collections: Monad has no list of the others.
 */
export type TreasuryHoldings =
  | { treasury: null }
  | (Valued & { treasury: Address; at: number; pricedAt: number | null; dollar: (MonPrice & { at: number }) | null; unread: string[] });

const MIN = 60_000;
const COINS: Coin[] = eligibleMemes().map((m) => ({ name: m.name, ticker: m.ticker, address: m.address!, decimals: m.decimals, url: m.url }));
const COLLECTIONS: Collection[] = eligibleNfts().filter((n) => n.standard === "erc721").map((n) => ({ name: n.name, address: n.address!, url: n.url }));

// ---------------------------------------------------------------- prices

/** DEX Screener answers for at most this many coins at once, and then names one pool for each */
const PER_ASK = 30;
/** that one is often a pool against another coin (USDC's is); this many coins are asked for all of their pools each time */
const PER_LOOK = 8;
/** all the pools of one busy coin are some hundred thousand characters */
const MAX_POOLS = 5_000_000;

async function dex(path: string, coins: readonly Coin[]): Promise<Map<string, Pool>> {
  const r = await fetch(`https://api.dexscreener.com/${path}/v1/monad/${coins.map((c) => c.address).join(",")}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: { accept: "application/json" },
  });
  if (!r.ok) throw new Error(`DEX Screener ${r.status}`);
  return pools(JSON.parse(await readCapped(r, MAX_POOLS)), coins);
}

/** `sure`: the coins whose pools were read, those without one we trust included */
export type Priced = { pools: Map<string, Pool>; sure: Set<string> };

/**
 * Reads the pools of these coins, and remembers each coin's for twenty minutes: a request that fails costs
 * no other coin its price. Only the approved coins (they come first) have to answer.
 */
export function poolReader(now: () => number = Date.now) {
  /** `at`: when its pools were last read (0: never); `again`: when all of them may be asked for next */
  const known = new Map<string, { at: number; pool: Pool | null; again: number }>();
  const key = (c: Coin) => c.address.toLowerCase();
  return async (coins: readonly Coin[]): Promise<Priced> => {
    const parts = Array.from({ length: Math.ceil(coins.length / PER_ASK) }, (_, i) => coins.slice(i * PER_ASK, (i + 1) * PER_ASK));
    const answers = await Promise.allSettled(parts.map((part) => dex("tokens", part)));
    if (answers[0]?.status === "rejected") throw answers[0].reason;
    const none: Coin[] = [];
    answers.forEach((answer, i) => {
      if (answer.status === "rejected") return;
      for (const c of parts[i]) {
        const pool = answer.value.get(key(c));
        if (pool) known.set(key(c), { at: now(), pool, again: 0 });
        else none.push(c);
      }
    });
    // the longest due first, and among those never asked the ones on Monad's own list
    const due = (c: Coin) => known.get(key(c))?.again ?? (c.other ? 1 : 0);
    const look = none.filter((c) => due(c) <= now()).sort((a, b) => due(a) - due(b)).slice(0, PER_LOOK);
    await Promise.all(
      look.map(async (c) => {
        const k = key(c);
        try {
          const pool = (await dex("token-pairs", [c])).get(k) ?? null;
          known.set(k, { at: now(), pool, again: now() + (pool ? 9 : 60) * MIN });
        } catch {
          known.set(k, { at: 0, pool: null, ...known.get(k), again: now() + 2 * MIN });
        }
      }),
    );
    const priced: Priced = { pools: new Map(), sure: new Set() };
    for (const k of coins.map(key)) {
      const { at, pool } = known.get(k) ?? { at: 0, pool: null };
      if (!at || (pool && now() - at > 20 * MIN)) continue;
      priced.sure.add(k);
      if (pool) priced.pools.set(k, pool);
    }
    return priced;
  };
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

/** the coins off the approved list, and the names of those that didn't answer; null when none can be read now */
async function readOther(wallet: Address, others: Promise<Others | null>): Promise<{ coins: Held["coins"]; unread: string[] } | null> {
  const list = await others;
  if (!list) return null;
  const more = list.more ? ["some other coins"] : [];
  if (!list.coins.length) return { coins: [], unread: more };
  const amounts = new Map<Coin, bigint>();
  const ask = async (coins: readonly Coin[]) => {
    const said = await publicClient.multicall({
      batchSize: 1_000_000,
      contracts: coins.map((c) => ({ address: c.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }) as const),
    });
    said.forEach((s, i) => s.status === "success" && amounts.set(coins[i], s.result));
  };
  const silent = () => list.coins.filter((c) => !amounts.has(c));
  await ask(list.coins);
  if (!amounts.size) return null;
  // once more for those that didn't answer, last one first: one that uses up the call takes the ones after it down too
  if (silent().length) await ask(silent().reverse()).catch(() => {});
  const left = silent();
  return {
    coins: list.coins.flatMap((coin) => (amounts.has(coin) ? [{ coin, amount: amounts.get(coin)! }] : [])),
    unread: [...(left.length > 3 ? [`${left.length} other coins`] : left.map((c) => c.ticker)), ...more],
  };
}

/** everything the wallet holds, in a few calls; `unread` names what didn't answer */
async function readHeld(wallet: Address, others: Promise<Others | null>): Promise<{ held: Held; unread: string[] }> {
  const [[mon], tokens, counts, more] = await Promise.all([
    publicClient.multicall({ allowFailure: false, contracts: [{ address: CHAIN.contracts.multicall3.address, abi: multicall3Abi, functionName: "getEthBalance", args: [wallet] }] }),
    publicClient.multicall({ contracts: [WMON, ...COINS.map((c) => c.address)].map((address) => ({ address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }) as const) }),
    publicClient.multicall({ contracts: COLLECTIONS.map((c) => ({ address: c.address, abi: erc721Abi, functionName: "balanceOf", args: [wallet] }) as const) }),
    readOther(wallet, others).catch(() => null),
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
  unread.push(...(more?.unread ?? ["other coins"]));
  return { held: { mon, wmon, coins: [...COINS.map((coin, i) => ({ coin, amount: amounts[i] })), ...(more?.coins ?? [])], nfts }, unread };
}

type Sources = {
  priceOfNft: (collection: Address) => Promise<SalePrice | null>;
  floorOf: (collection: Address) => Promise<bigint | null>;
  coinsOf: (wallet: Address) => Promise<Others>;
  dollar: () => Promise<Kept<MonPrice> | null>;
};
/** the first search for a wallet's coins can take a while; the page doesn't wait longer than this for it */
const SEARCH = 6000;
const within = <T,>(ms: number, p: Promise<T | null>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<null>((r) => (timer = setTimeout(r, ms, null)))]).finally(() => clearTimeout(timer));
};

/** the reader for one treasury; `treasuryOf` says which wallet that is, null while there is none */
export function holdingsOf(
  treasuryOf: () => Promise<Address | null>,
  { priceOfNft = salePrice, floorOf = floorPrice, coinsOf = otherCoins, dollar = monPrice }: Partial<Sources> = {},
) {
  let whose: Address;
  const othersNow = kept(() => coinsOf(whose), { fresh: 10 * MIN, stale: 24 * 60 * MIN, retry: MIN });
  const heldNow = kept(
    async () => {
      const treasury = await treasuryOf();
      if (!treasury) return null;
      whose = treasury;
      const others = othersNow().then((o) => o?.value ?? null);
      background(() => others);
      return { treasury, ...(await readHeld(treasury, within(SEARCH, others))) };
    },
    { fresh: MIN / 2, stale: 30 * MIN, retry: 5000 },
  );
  let wanted: Coin[] = [];
  const askPools = poolReader();
  const poolsNow = kept(() => askPools(wanted), { fresh: 3 * MIN, stale: 30 * MIN, retry: MIN });
  const perCollection = <T,>(read: (collection: Address) => Promise<T>, stale: number) =>
    new Map<Address, () => Promise<Kept<T> | null>>(COLLECTIONS.map(({ address }) => [address, kept(() => read(address), { fresh: 10 * MIN, stale, retry: MIN })]));
  const sales = perCollection(priceOfNft, 24 * 60 * MIN);
  const floors = perCollection(floorOf, 60 * MIN);
  /** the floor when there is one, else what the last ones sold for */
  const nftPrice = async (address: Address): Promise<{ price: bigint; basis: "floor" | "sales"; soldAt?: number } | null> => {
    const floor = (await floors.get(address)?.())?.value;
    if (floor) return { price: floor, basis: "floor" };
    const sold = (await sales.get(address)?.())?.value;
    return sold ? { price: sold.price, basis: "sales", soldAt: sold.soldAt } : null;
  };

  return async (): Promise<TreasuryHoldings> => {
    const now = await heldNow();
    if (!now) throw new Error("Monad hasn't answered");
    if (!now.value) return { treasury: null };
    const { treasury, held, unread } = now.value;
    const have = held.coins.filter((c) => c.amount > 0n).map((c) => c.coin);
    wanted = have; // the approved ones come first
    const [found, priced, usd] = await Promise.all([
      have.length ? poolsNow() : null,
      Promise.all(held.nfts.map(async ({ collection: { address } }) => [address.toLowerCase(), await nftPrice(address)] as const)),
      dollar().catch(() => null),
    ]);
    const perNft = new Map(priced.flatMap(([address, p]) => (p ? [[address, p] as const] : [])));
    const { prices, most } = soundPrices(found?.value.pools ?? new Map(), have);
    for (const [address, p] of perNft) prices.set(address, p.price);
    const value = valueOf(held, prices, most);
    const unasked = have.filter((c) => !found?.value.sure.has(c.address.toLowerCase())).length;
    const missing = unasked ? [unasked === have.length ? "coin prices" : "some coin prices"] : [];
    const nfts = value.nfts.map((n) => {
      const p = perNft.get(n.address.toLowerCase());
      return { ...n, basis: p?.basis, soldAt: p?.soldAt };
    });
    return { treasury, at: now.at, pricedAt: found?.at ?? null, dollar: usd && { ...usd.value, at: usd.at }, unread: [...unread, ...missing], ...value, nfts };
  };
}

/** `treasury` is null until it owns the NFT contract; throws when Monad hasn't answered for half an hour */
export const treasuryHoldings = holdingsOf(async () => (await currentLaunch())?.treasury ?? null);
