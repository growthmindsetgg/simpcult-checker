import { concat, isAddress, isAddressEqual, isHex, numberToHex, parseUnits, size, slice, zeroAddress, type Address, type Hex } from "viem";

/**
 * Dirol, the exchange behind the ATM's swaps. Its service only answers servers, so the page asks
 * /api/atm/quote for a price and /api/atm/swap for the transaction. Dirol writes that transaction;
 * `readCall` checks everything in it that can be read, on our server and again in the browser, and
 * the server rehearses it on Monad (rehearse.ts) before anybody is asked to sign.
 */
export const COINS = {
  USDC: { address: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", decimals: 6 },
  AUSD: { address: "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a", decimals: 6 },
} as const satisfies Record<string, { address: Address; decimals: number }>;
export type Coin = keyof typeof COINS;
export const isCoin = (v: unknown): v is Coin => typeof v === "string" && Object.hasOwn(COINS, v);

/** Dirol's exchange contract on Monad: the only address the ATM ever asks a permission for, or sends a swap to */
export const EXCHANGE: Address = "0x646462f4d0168A94fE1884c8ae82148a3618A18d";
/** the one function of it the ATM uses */
const SWAP = "0x938bf18e";

const WMON: Address = "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A";
const API = "https://api.dirol.io/api/v1";
/** more than this is no job for a cash machine, and keeps the number on the screen readable */
export const MAX_IN = 10_000;
export const HOW_MUCH = "Enter an amount up to 10,000, like 10 or 12.50.";
/** how far below the price on the screen a swap may end, in hundredths of a percent */
export const SLIP_BPS = 50;
/** a swap that moves the price against you by this much gets a warning, and past the second one the ATM says no */
export const WARN_BPS = 100;
export const STOP_BPS = 500;

/** "12.5" to raw units; null for anything that isn't a plain positive amount the ATM takes */
export function rawAmount(text: string, coin: Coin): bigint | null {
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(text)) return null;
  const raw = parseUnits(text, COINS[coin].decimals);
  return raw > 0n && raw <= parseUnits(String(MAX_IN), COINS[coin].decimals) ? raw : null;
}

const question = (coin: Coin, raw: bigint) => ({ tokenIn: COINS[coin].address, tokenOut: zeroAddress, amount: String(raw), slippageBps: String(SLIP_BPS) });
export const quoteQuery = (coin: Coin, raw: bigint): string => `${API}/quote?${new URLSearchParams(question(coin, raw))}`;
export const swapQuery = (coin: Coin, raw: bigint, to: Address): string => `${API}/swap?${new URLSearchParams({ ...question(coin, raw), recipient: to })}`;

export type Quote = {
  /** wei of MON */
  out: bigint;
  /** how much worse than the market this amount makes the price, in hundredths of a percent */
  impact: number;
};

/** Dirol's price; null when it isn't an answer to this question */
export function readQuote(body: unknown, coin: Coin, raw: bigint): Quote | null {
  const q = body as Record<string, unknown> | null;
  if (!q || typeof q !== "object") return null;
  const same = (v: unknown, ...of: Address[]) => typeof v === "string" && isHex(v) && v.length === 42 && of.some((a) => isAddressEqual(v as Address, a));
  // it names MON's wrapped twin for the output: the amount is the same, one for one
  if (q.chainId !== 143 || !same(q.tokenIn, COINS[coin].address) || !same(q.tokenOut, WMON, zeroAddress) || q.amountIn !== String(raw)) return null;
  if (typeof q.amountOut !== "string" || !/^\d{1,30}$/.test(q.amountOut)) return null;
  // without a word on how far the amount moves the price there is nothing to warn with, so it is no answer
  if (typeof q.priceImpactBps !== "number" || !Number.isFinite(q.priceImpactBps)) return null;
  const out = BigInt(q.amountOut);
  return out > 0n ? { out, impact: Math.max(0, q.priceImpactBps) } : null;
}

/** the least a swap may bring at this price */
export const leastOf = (out: bigint): bigint => (out * BigInt(10_000 - SLIP_BPS)) / 10_000n;

const HEAD = 9;
/** the exchange works through a route: a few thousand bytes. Anything far longer is not a swap */
const MAX_CALL = 40_000;

/**
 * What a swap says it does, read out of its own bytes: which coin and how much of it, that MON itself
 * comes back (not its wrapped twin), to whom, how little it accepts, until when, and that nobody else
 * gets a share of what comes back above the expected amount. Null when any of it is not what was asked for.
 */
export function readCall(data: unknown, want: { coin: Coin; raw: bigint; to: Address }, now: number): { least: bigint; until: number } | null {
  if (typeof data !== "string" || !isHex(data) || data.length % 2 || size(data) < 4 + HEAD * 32 || size(data) > MAX_CALL) return null;
  if (slice(data, 0, 4) !== SWAP) return null;
  const word = (i: number) => BigInt(slice(data, 4 + i * 32, 36 + i * 32));
  const [start, tokenIn, tokenOut, amount, least, route, to, deadline, shareAbove] = Array.from({ length: HEAD }, (_, i) => word(i));
  const until = Number(deadline) * 1000;
  const good =
    start === 32n &&
    route === 256n &&
    tokenIn === BigInt(COINS[want.coin].address) &&
    tokenOut === 0n &&
    amount === want.raw &&
    least > 0n &&
    to === BigInt(want.to) &&
    shareAbove === 0n &&
    until > now &&
    until < now + 3_600_000;
  return good ? { least, until } : null;
}

/** the same swap, but it refuses to happen for less than this. The exchange holds itself to that number. */
export const atLeast = (data: Hex, least: bigint): Hex => concat([slice(data, 0, 4 + 4 * 32), numberToHex(least, { size: 32 }), slice(data, 4 + 5 * 32)]);

/** the transaction in Dirol's answer, once everything readable in it is right */
export function readSwap(body: unknown, want: { coin: Coin; raw: bigint; to: Address }, now: number): (Quote & { data: Hex }) | null {
  const quote = readQuote(body, want.coin, want.raw);
  const tx = (body as { tx?: Record<string, unknown> } | null)?.tx;
  if (!quote || !tx || typeof tx !== "object") return null;
  if (typeof tx.to !== "string" || !isAddress(tx.to, { strict: false }) || !isAddressEqual(tx.to, EXCHANGE)) return null;
  // paid in coins: a swap that also wants MON sent along is not this swap
  if (String(tx.value ?? "0") !== "0") return null;
  const call = readCall(tx.data, want, now);
  return call ? { ...quote, data: tx.data as Hex } : null;
}
