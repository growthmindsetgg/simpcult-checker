import "server-only";
import { readCapped } from "./capped";
import { kept } from "./kept";

/** what one MON costs in dollars, and who said so */
export type MonPrice = { usd: number; source: "CoinGecko" | "CoinPaprika" };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const at = (x: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), x);
/** outside this range it is a broken answer, not a price */
const sane = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0.000001 && x <= 100_000;

const SOURCES = [
  { source: "CoinGecko", url: "https://api.coingecko.com/api/v3/simple/price?ids=monad&vs_currencies=usd", path: ["monad", "usd"] },
  { source: "CoinPaprika", url: "https://api.coinpaprika.com/v1/tickers/mon-monad", path: ["quotes", "USD", "price"] },
] as const;

/** the first one that gives a price; throws when neither does */
export async function readMonPrice(): Promise<MonPrice> {
  for (const { source, url, path } of SOURCES) {
    try {
      const r = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000), headers: { accept: "application/json" } });
      const usd = r.ok ? at(JSON.parse(await readCapped(r, 100_000)), ...path) : null;
      if (sane(usd)) return { usd, source };
    } catch {
      // the next one
    }
  }
  throw new Error("nobody gave a dollar price for MON");
}

/** at most three minutes old; null once the last good one is half an hour old: no dollars rather than wrong ones */
export const monPrice = kept(readMonPrice, { fresh: 180_000, stale: 1_800_000, retry: 60_000 });
