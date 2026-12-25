import "server-only";
import { parseUnits } from "viem";
import { eligibleNfts } from "@/lib/eligible";
import { readCapped } from "./capped";

/**
 * The floor of a collection: the cheapest one for sale on OpenSea right now. OpenSea only tells it to
 * holders of a key, so this needs OPENSEA_API_KEY in the server's settings. Without one it is null and
 * the treasury counts NFTs at their recent sales (nftSales.ts).
 */
export async function floorPrice(collection: string, key = process.env.OPENSEA_API_KEY): Promise<bigint | null> {
  if (!key) return null;
  const url = eligibleNfts().find((n) => n.address!.toLowerCase() === collection.toLowerCase())?.url;
  const slug = url?.match(/^https:\/\/opensea\.io\/collection\/([a-z0-9-]+)$/)?.[1];
  if (!slug) return null;
  const r = await fetch(`https://api.opensea.io/api/v2/collections/${slug}/stats`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    headers: { accept: "application/json", "x-api-key": key },
  });
  if (!r.ok) throw new Error(`OpenSea ${r.status}`);
  return floorIn(JSON.parse(await readCapped(r, 100_000)));
}

/** the floor in wei out of OpenSea's answer; null when nothing is for sale, or not for MON */
export function floorIn(answer: unknown): bigint | null {
  const total = (answer as { total?: { floor_price?: unknown; floor_price_symbol?: unknown } } | null)?.total;
  const [price, coin] = [total?.floor_price, total?.floor_price_symbol];
  if (typeof price !== "number" || !(price > 0 && price < 1_000_000)) return null;
  if (coin !== "MON" && coin !== "WMON") return null;
  return parseUnits(price.toFixed(18), 18);
}
