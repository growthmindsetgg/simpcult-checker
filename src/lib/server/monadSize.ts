import "server-only";
import { kept } from "./kept";

/** one figure about Monad in dollars, who said so, and when it was read */
export type Figure<S extends string = string> = { usd: number; source: S; at: number };
export type MonadSize = {
  /** the money deposited in apps on Monad */
  tvl: Figure<"DefiLlama"> | null;
  /** what all circulating MON is worth */
  cap: Figure<"CoinGecko" | "CoinPaprika"> | null;
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const at = (x: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), x);
/** outside this range it is a broken answer: under $100,000 or over $10 trillion */
const sane = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 1e5 && x <= 1e13;

/** the first source whose answer holds a figure; throws when none does */
async function first<S extends string>(sources: readonly { source: S; url: string; pick: (answer: unknown) => unknown }[]): Promise<{ usd: number; source: S }> {
  for (const { source, url, pick } of sources) {
    try {
      const r = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000), headers: { accept: "application/json" } });
      const usd = r.ok ? pick(await r.json()) : null;
      if (sane(usd)) return { usd, source };
    } catch {
      // the next one
    }
  }
  throw new Error(`no figure from ${sources.map((s) => s.source).join(" or ")}`);
}

export const readTvl = () =>
  first([
    // every chain as of now; the second one is Monad's own list, a day old at most
    { source: "DefiLlama", url: "https://api.llama.fi/v2/chains", pick: (a) => (Array.isArray(a) ? at(a.find((c) => at(c, "chainId") === 143 && at(c, "name") === "Monad"), "tvl") : null) },
    { source: "DefiLlama", url: "https://api.llama.fi/v2/historicalChainTvl/Monad", pick: (a) => (Array.isArray(a) ? at(a.at(-1), "tvl") : null) },
  ] as const);

export const readCap = () =>
  first([
    { source: "CoinGecko", url: "https://api.coingecko.com/api/v3/simple/price?ids=monad&vs_currencies=usd&include_market_cap=true", pick: (a) => at(a, "monad", "usd_market_cap") },
    { source: "CoinPaprika", url: "https://api.coinpaprika.com/v1/tickers/mon-monad", pick: (a) => at(a, "quotes", "USD", "market_cap") },
  ] as const);

// both move slowly, so a figure from earlier today still says the right thing; the page shows its time
const LIFE = { fresh: 5 * 60_000, stale: 24 * 3_600_000, retry: 60_000 };
const tvlNow = kept(readTvl, LIFE);
const capNow = kept(readCap, LIFE);

/** how big Monad is right now; a part is null when nobody has said for a day */
export async function monadSize(): Promise<MonadSize> {
  const [tvl, cap] = await Promise.all([tvlNow(), capNow()]);
  return { tvl: tvl && { ...tvl.value, at: tvl.at }, cap: cap && { ...cap.value, at: cap.at } };
}
