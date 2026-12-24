import { isAddressEqual, isHex, parseUnits, zeroAddress, type Address } from "viem";

/**
 * Dirol, the exchange behind the ATM's swaps. Its quote service only answers servers, so the page
 * asks /api/atm/quote. The swap itself happens on Dirol's own site: nothing here builds or signs one.
 */
export const COINS = {
  USDC: { address: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", decimals: 6 },
  AUSD: { address: "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a", decimals: 6 },
} as const satisfies Record<string, { address: Address; decimals: number }>;
export type Coin = keyof typeof COINS;
export const isCoin = (v: unknown): v is Coin => typeof v === "string" && Object.hasOwn(COINS, v);

const WMON: Address = "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A";
export const QUOTE_URL = "https://api.dirol.io/api/v1/quote";
/** more than this is no job for a cash machine, and keeps the number on the screen readable */
export const MAX_IN = 1_000_000;

/** "12.5" to raw units; null for anything that isn't a plain positive amount the ATM takes */
export function rawAmount(text: string, coin: Coin): bigint | null {
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(text)) return null;
  const raw = parseUnits(text, COINS[coin].decimals);
  return raw > 0n && raw <= parseUnits(String(MAX_IN), COINS[coin].decimals) ? raw : null;
}

/** Dirol's swap page with the pair filled in. The zero address stands for MON itself. */
export const swapUrl = (coin: Coin): string => `https://dex.dirol.io/swap?fromToken=${COINS[coin].address}&toToken=${zeroAddress}`;

export const quoteQuery = (coin: Coin, raw: bigint): string =>
  `${QUOTE_URL}?${new URLSearchParams({ tokenIn: COINS[coin].address, tokenOut: zeroAddress, amount: String(raw), slippageBps: "50" })}`;

/** the wei of MON in Dirol's answer; null when it isn't an answer to this question */
export function readQuote(body: unknown, coin: Coin, raw: bigint): bigint | null {
  const q = body as Record<string, unknown> | null;
  if (!q || typeof q !== "object") return null;
  const same = (v: unknown, ...of: Address[]) => typeof v === "string" && isHex(v) && v.length === 42 && of.some((a) => isAddressEqual(v as Address, a));
  // it names MON's wrapped twin for the output: the amount is the same, one for one
  if (q.chainId !== 143 || !same(q.tokenIn, COINS[coin].address) || !same(q.tokenOut, WMON, zeroAddress) || q.amountIn !== String(raw)) return null;
  if (typeof q.amountOut !== "string" || !/^\d{1,30}$/.test(q.amountOut)) return null;
  const out = BigInt(q.amountOut);
  return out > 0n ? out : null;
}
