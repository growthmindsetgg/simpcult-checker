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

/** amounts are wei as text; `price` and `value` are null when there is no price; `capped`: worth more at its price, but only this much counts */
export type CoinRow = Coin & { amount: string; price: string | null; value: string | null; capped?: true };
export type NftRow = Collection & { count: number; ids: string[]; price: string | null; value: string | null; basis?: "floor" | "sales"; soldAt?: number };
/** `split` is the total in two parts: MON and coins, and NFTs */
export type Valued = { mon: string; wmon: string; coins: CoinRow[]; nfts: NftRow[]; total: string; split: { coins: string; nfts: string }; unpriced: { coins: number; nfts: number } };

const byValue = (a: { value: string | null }, b: { value: string | null }) => {
  const [x, y] = [BigInt(a.value ?? -1), BigInt(b.value ?? -1)];
  return x === y ? 0 : x < y ? 1 : -1;
};
const text = (n: bigint | null) => (n === null ? null : String(n));

/** `most`: the most wei of MON a coin may count for, by lowercase address, where there is such a limit */
export function valueOf(held: Held, prices: Prices, most: Prices = new Map()): Valued {
  const price = (a: Address) => prices.get(a.toLowerCase()) ?? null;
  let inCoins = held.mon + held.wmon;
  let inNfts = 0n;
  const unpriced = { coins: 0, nfts: 0 };

  const coins = held.coins.filter((h) => h.amount > 0n).map(({ coin, amount }): CoinRow => {
    const each = price(coin.address);
    const full = each === null ? null : (amount * each) / 10n ** BigInt(coin.decimals);
    const limit = most.get(coin.address.toLowerCase());
    const capped = full !== null && limit !== undefined && full > limit;
    const value = capped ? limit : full;
    if (value === null) unpriced.coins += 1;
    else inCoins += value;
    return { ...coin, amount: String(amount), price: text(each), value: text(value), ...(capped && { capped }) };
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
 * How far a pool's price is trusted, by the MON really in it. Not by the dollar figure: a pool stuffed
 * with one side of a worthless coin looks deep in dollars.
 * - Under 50,000 MON: not at all.
 * - Under 200,000 MON, or a coin nobody checked: the coin counts for at most a tenth of the MON in its
 *   pool. Anybody can make a coin, give it a price and send a pile of it in; this way that adds next to
 *   nothing to the total.
 * - Otherwise in full. The thinnest approved coin had about 573,000 MON in its pool on 2026-12-24.
 */
export const LEAST_POOL_MON = 50_000;
export const FULL_POOL_MON = 200_000;
const PART_OF_POOL = 0.1;
/** a bitcoin was about 5.6 million MON on 2026-12-24; a "price" above this is a mistake or a trick */
const MAX_PRICE = parseUnits("100000000", 18);

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const address = (x: unknown) => (isObject(x) && typeof x.address === "string" ? x.address.toLowerCase() : null);
const positive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

export type Pool = { price: bigint; depth: number };

/**
 * Prices out of DEX Screener's answer: for each of these coins, the price in its deepest MON pool, and
 * how much MON is in it. A pool can be listed either way round (USDC's says what a MON costs in USDC).
 * The answer is outside data, so a pool counts only when every part of it is the type and size it should
 * be, and the price agrees (within ten times) with what is in the pool.
 */
export function pools(answer: unknown, coins: readonly Coin[]): Map<string, Pool> {
  const ours = new Set(coins.map((c) => c.address.toLowerCase()));
  const mon = WMON.toLowerCase();
  const best = new Map<string, Pool>();
  for (const pair of Array.isArray(answer) ? answer : []) {
    if (!isObject(pair) || pair.chainId !== "monad" || !isObject(pair.liquidity)) continue;
    const [one, other] = [address(pair.baseToken), address(pair.quoteToken)];
    const turned = one === mon;
    const coin = turned ? other : other === mon ? one : null;
    if (!coin || !ours.has(coin)) continue;
    const { base, quote } = pair.liquidity;
    if (!positive(base) || !positive(quote)) continue;
    const [inCoin, inMon] = turned ? [quote, base] : [base, quote];
    if (inMon < LEAST_POOL_MON) continue;
    // plain digits only: no sign, no exponent, no "NaN"
    if (typeof pair.priceNative !== "string" || !/^\d{1,9}(\.\d{1,40})?$/.test(pair.priceNative)) continue;
    const said = parseUnits(pair.priceNative, 18);
    const price = turned && said > 0n ? 10n ** 36n / said : said;
    if (price <= 0n || price > MAX_PRICE) continue;
    const ratio = (inCoin * Number(formatUnits(price, 18))) / inMon;
    if (!(ratio > 0.1 && ratio < 10)) continue;
    if (inMon > (best.get(coin)?.depth ?? 0)) best.set(coin, { price, depth: inMon });
  }
  return best;
}

/** what those pools say each coin costs, and the most it may count for where its pool can't bear more */
export function soundPrices(found: ReadonlyMap<string, Pool>, coins: readonly Coin[]): { prices: Map<string, bigint>; most: Map<string, bigint> } {
  const [prices, most] = [new Map<string, bigint>(), new Map<string, bigint>()];
  for (const coin of coins) {
    const key = coin.address.toLowerCase();
    const pool = found.get(key);
    if (!pool) continue;
    prices.set(key, pool.price);
    if (coin.other || pool.depth < FULL_POOL_MON) most.set(key, BigInt(Math.floor(pool.depth * PART_OF_POOL)) * 10n ** 18n);
  }
  return { prices, most };
}
