import { formatUnits, parseUnits, type Address } from "viem";

/**
 * What a set of holdings is worth in MON. Only arithmetic and checks live here, no reading, so all of
 * it can be tested. Sums are whole wei. Anything without a price we trust says so (`null`) and stays
 * out of the total: it never counts as 0.
 */
export type Coin = { name: string; ticker: string; address: Address; decimals: number; url?: string; /** nobody checked this one: neither approved nor on Monad's own token list */ other?: boolean };
export type Collection = { name: string; address: Address; url?: string };

export type Held = {
  mon: bigint;
  wmon: bigint;
  coins: { coin: Coin; amount: bigint }[];
  nfts: { collection: Collection; count: bigint; ids: string[] }[];
};

/** wei of MON for one whole coin or one NFT, by lowercase address */
export type Prices = ReadonlyMap<string, bigint>;

/** amounts are wei as text; `price` and `value` are null when there is no price */
export type CoinRow = Coin & { amount: string; price: string | null; value: string | null };
export type NftRow = Collection & { count: number; ids: string[]; price: string | null; value: string | null; basis?: "floor" | "sales"; soldAt?: number };
/** `split` is the total in two parts: MON and coins, and NFTs */
export type Valued = { mon: string; wmon: string; coins: CoinRow[]; nfts: NftRow[]; total: string; split: { coins: string; nfts: string }; unpriced: { coins: number; nfts: number } };

const byValue = (a: { value: string | null }, b: { value: string | null }) => {
  const [x, y] = [BigInt(a.value ?? -1), BigInt(b.value ?? -1)];
  return x === y ? 0 : x < y ? 1 : -1;
};
const text = (n: bigint | null) => (n === null ? null : String(n));

export function valueOf(held: Held, prices: Prices): Valued {
  const price = (a: Address) => prices.get(a.toLowerCase()) ?? null;
  let inCoins = held.mon + held.wmon;
  let inNfts = 0n;
  const unpriced = { coins: 0, nfts: 0 };

  const coins = held.coins.filter((h) => h.amount > 0n).map(({ coin, amount }): CoinRow => {
    const each = price(coin.address);
    const value = each === null ? null : (amount * each) / 10n ** BigInt(coin.decimals);
    if (value === null) unpriced.coins += 1;
    else inCoins += value;
    return { ...coin, amount: String(amount), price: text(each), value: text(value) };
  });
  const nfts = held.nfts.filter((h) => h.count > 0n).map(({ collection, count, ids }): NftRow => {
    const each = price(collection.address);
    const value = each === null ? null : count * each;
    if (value === null) unpriced.nfts += Number(count);
    else inNfts += value;
    return { ...collection, count: Number(count), ids, price: text(each), value: text(value) };
  });
  return { mon: String(held.mon), wmon: String(held.wmon), coins: coins.sort(byValue), nfts: nfts.sort(byValue), total: String(inCoins + inNfts), split: { coins: String(inCoins), nfts: String(inNfts) }, unpriced };
}

// ---------------------------------------------------------------- coin prices from DEX Screener

export const WMON: Address = "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A";
/**
 * MON a pool must hold before its price counts. Measured in the MON really in it, not in the dollar
 * figure: a pool stuffed with one side of a worthless coin looks deep in dollars. The thinnest
 * listed coin had about 573,000 MON in its pool on 2026-12-24.
 */
export const MIN_POOL_MON = 200_000;
/**
 * A coin off the approved list may have a smaller pool, but it never counts for more than a tenth of
 * the MON in it. Anybody can make a coin, give it a price and send a pile of it in; this way that adds
 * next to nothing to the total.
 */
export const MIN_OTHER_POOL_MON = 50_000;
const MOST_OF_POOL = 0.1;
/** nothing on the list is near this; a "price" above it is a mistake or a trick */
const MAX_PRICE = parseUnits("1000000", 18);

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const address = (x: unknown) => (isObject(x) && typeof x.address === "string" ? x.address.toLowerCase() : null);
const positive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

export type Pool = { price: bigint; depth: number };

/**
 * Prices out of DEX Screener's answer to /tokens/v1/monad/…: for each of these coins, the price in its
 * deepest MON pool, and how much MON is in it. The answer is outside data, so a pool counts only when every part of it is the
 * type and size it should be, and the price agrees (within ten times) with what is in the pool.
 */
export function pools(answer: unknown, coins: readonly Coin[]): Map<string, Pool> {
  const least = new Map(coins.map((c) => [c.address.toLowerCase(), c.other ? MIN_OTHER_POOL_MON : MIN_POOL_MON]));
  const best = new Map<string, Pool>();
  for (const pair of Array.isArray(answer) ? answer : []) {
    if (!isObject(pair) || pair.chainId !== "monad" || address(pair.quoteToken) !== WMON.toLowerCase()) continue;
    const coin = address(pair.baseToken);
    if (!coin || !least.has(coin) || !isObject(pair.liquidity)) continue;
    const { base, quote } = pair.liquidity;
    if (!positive(base) || !positive(quote) || quote < least.get(coin)!) continue;
    // plain digits only: no sign, no exponent, no "NaN"
    if (typeof pair.priceNative !== "string" || !/^\d{1,9}(\.\d{1,40})?$/.test(pair.priceNative)) continue;
    const price = parseUnits(pair.priceNative, 18);
    if (price <= 0n || price > MAX_PRICE) continue;
    const ratio = (base * Number(pair.priceNative)) / quote;
    if (!(ratio > 0.1 && ratio < 10)) continue;
    if (quote > (best.get(coin)?.depth ?? 0)) best.set(coin, { price, depth: quote });
  }
  return best;
}

/** the prices that count for what is held: all of the approved coins, the others within what their pool can bear */
export function soundPrices(found: ReadonlyMap<string, Pool>, coins: Held["coins"]): Map<string, bigint> {
  return new Map(
    coins.flatMap(({ coin, amount }) => {
      const pool = found.get(coin.address.toLowerCase());
      if (!pool) return [];
      const worth = Number(formatUnits(amount * pool.price, coin.decimals + 18));
      return coin.other && worth > pool.depth * MOST_OF_POOL ? [] : [[coin.address.toLowerCase(), pool.price] as const];
    }),
  );
}
