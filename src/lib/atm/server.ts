import "server-only";
import { erc20Abi, formatUnits, getAddress, isAddress, type Address } from "viem";
import { HttpError } from "@/lib/points/http";
import { readCapped } from "@/lib/server/capped";
import { publicClient } from "@/lib/server/chain";
import { monPrice } from "@/lib/server/monPrice";
import { switchedOn } from "@/lib/server/redis";
import { mon } from "@/lib/treasury/check";
import { atLeast, COINS, HOW_MUCH, isCoin, leastOf, rawAmount, readCall, readSwap, STOP_BPS, swapQuery, type Coin } from "./dirol";
import { rehearse } from "./rehearse";
import type { Offer } from "./swap";

/** SWAP_PAUSED=1 stops the ATM's swaps: nobody is given a transaction to sign. Prices stay on the screen. */
export const paused = () => switchedOn(process.env.SWAP_PAUSED);

/** a swap is a few thousand bytes */
const MAX_ANSWER = 1_000_000;

/** one question to Dirol's service; null when it doesn't answer or says no */
export const askDirol = (url: string): Promise<unknown> =>
  fetch(url, { signal: AbortSignal.timeout(6_000), cache: "no-store", redirect: "error" })
    .then(async (r) => (r.ok ? (JSON.parse(await readCapped(r, MAX_ANSWER)) as unknown) : null))
    .catch((e: unknown) => {
      console.warn("[atm] no answer from Dirol:", String(e).slice(0, 200));
      return null;
    });

const BAD = (message: string, code: string) => new HttpError(409, message, code);
const NOTHING = "Your coins are still in your wallet.";

/** a price this much worse than the market's gets a warning, and from the second one on the ATM says no; in hundredths of a percent */
const WORSE_WARN = 400;
const WORSE_STOP = 1_000;
/** a market price older than this still warns, but it stops nothing: the real one can have moved since */
const MARKET_MS = 5 * 60_000;

/** how much less MON arrives than these coins buy at the market's price, one coin counted as one dollar */
const worseBy = (got: bigint, raw: bigint, coin: Coin, usd: number): number =>
  Math.round((1 - (Number(formatUnits(got, 18)) * usd) / Number(formatUnits(raw, COINS[coin].decimals))) * 10_000);

type Tools = { ask?: typeof askDirol; market?: typeof monPrice; client?: typeof publicClient; now?: number };
/** `worse` is only there from WORSE_WARN on: so much less MON than the market's price would bring, in hundredths of a percent */
export type PricedOffer = Offer & { worse?: number };

/**
 * A swap ready to sign for one wallet, or a plain reason why not. The transaction is Dirol's; what
 * leaves here has been read (dirol.ts), held to a minimum, and played through on Monad with this
 * wallet's real balances: exactly the typed amount left, at least the minimum arrived, and Dirol's
 * contract could take nothing more afterwards. The minimum follows what arrived in that rehearsal, not
 * only the price Dirol names. `least` is the minimum the visitor already agreed to.
 *
 * What arrives is also held against the market's price (monPrice.ts). Without one the swap goes on.
 */
export async function prepareSwap(input: { coin?: unknown; amount?: unknown; to?: unknown; least?: unknown }, { ask = askDirol, market = monPrice, client = publicClient, now = Date.now() }: Tools = {}): Promise<PricedOffer> {
  if (paused()) throw new HttpError(503, "Swaps are paused for now.", "paused");
  const { coin, amount, to: who, least: agreed = "0" } = input;
  const raw = isCoin(coin) && typeof amount === "string" ? rawAmount(amount, coin) : null;
  if (!isCoin(coin) || raw === null) throw new HttpError(400, HOW_MUCH, "bad_amount");
  if (typeof who !== "string" || !isAddress(who, { strict: false })) throw new HttpError(400, "Connect a wallet first.", "bad_wallet");
  if (typeof agreed !== "string" || !/^\d{1,30}$/.test(agreed)) throw new HttpError(400, "bad request");
  const to = getAddress(who);
  const want = { coin, raw, to };

  const [coins, gasMoney, price] = await purse(client, coin, to);
  if (coins < raw) throw BAD(`This wallet has ${formatUnits(coins, COINS[coin].decimals)} ${coin}.`, "too_little");
  const [answer, dollar] = await Promise.all([ask(swapQuery(coin, raw, to)), market().catch(() => null)]);
  const swap = readSwap(answer, want, now);
  if (!swap) throw new HttpError(502, `Dirol didn’t offer a swap just now. ${NOTHING} Try again in a minute.`, "no_swap");
  if (swap.impact >= STOP_BPS) throw BAD(`That much at once would push the price ${(swap.impact / 100).toFixed(0)}% against you. Swap a smaller amount.`, "too_big");

  const promised = BigInt(agreed);
  let least = promised > 0n ? promised : leastOf(swap.out);
  const moved = () => BAD(`The price moved below the least you agreed to. ${NOTHING} Look at the new price, then swap again.`, "moved");
  if (swap.out < least) throw moved();
  let data = atLeast(swap.data, least);
  const call = readCall(data, want, now);
  if (!call || call.least !== least) throw new HttpError(502, `Dirol didn’t offer a swap just now. ${NOTHING} Try again in a minute.`, "no_swap");

  const played = await rehearse(client, to, coin, raw, data).catch(() => {
    throw unread();
  });
  if (!played) throw promised > 0n ? moved() : BAD(`Monad would turn this swap down right now. ${NOTHING} Try again in a minute, or another amount.`, "refused");
  if (played.got < least || played.spent !== raw || played.left !== 0n) {
    console.error("[atm] a rehearsal didn’t do what the swap says", { coin, raw: String(raw), got: String(played.got), spent: String(played.spent), left: String(played.left) });
    throw BAD(`We played this swap through first and it didn’t do what it should. ${NOTHING}`, "wrong");
  }
  const worse = dollar ? worseBy(played.got, raw, coin, dollar.value.usd) : 0;
  if (dollar && worse >= WORSE_STOP && now - dollar.at <= MARKET_MS) {
    console.warn("[atm] the exchange is far below the market", { coin, raw: String(raw), got: String(played.got), market: dollar.value.usd, worse });
    throw BAD(`The exchange pays ${(worse / 100).toFixed(0)}% less MON than the market price right now, so the ATM doesn’t swap. ${NOTHING} Try again in a few minutes.`, "bad_price");
  }
  if (promised === 0n && leastOf(played.got) > least) {
    least = leastOf(played.got);
    data = atLeast(data, least);
  }
  // Monad charges for the gas limit: what the rehearsal used and a fifth more, as the wallet will be asked for
  const fee = ((played.gas * 120n) / 100n) * price;
  if (gasMoney < fee) throw BAD(`Monad’s network fee for this is up to ${mon(fee)} MON, and this wallet has ${mon(gasMoney)}. Send it a little MON first.`, "no_gas");
  return { coin, raw: String(raw), to, data, out: String(played.got), least: String(least), impact: swap.impact, fee: String(fee), until: call.until, ...(worse >= WORSE_WARN ? { worse } : {}) };
}

const unread = () => new HttpError(503, "Couldn’t read Monad just now. Try again in a minute.", "chain_unavailable");

/** the coins, the MON and the going gas price, read together */
const purse = (client: typeof publicClient, coin: Coin, who: Address): Promise<[bigint, bigint, bigint]> =>
  Promise.all([
    client.readContract({ address: COINS[coin].address, abi: erc20Abi, functionName: "balanceOf", args: [who] }),
    client.getBalance({ address: who }),
    client.getGasPrice(),
  ]).catch(() => {
    throw unread();
  });
