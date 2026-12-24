import "server-only";
import { erc20Abi, formatUnits, getAddress, isAddress, type Address } from "viem";
import { HttpError } from "@/lib/points/http";
import { publicClient } from "@/lib/server/chain";
import { mon } from "@/lib/treasury/check";
import { atLeast, COINS, HOW_MUCH, isCoin, leastOf, rawAmount, readCall, readSwap, STOP_BPS, swapQuery, type Coin } from "./dirol";
import { rehearse } from "./rehearse";
import type { Offer } from "./swap";

/** SWAP_PAUSED=1 stops the ATM's swaps: nobody is given a transaction to sign. Prices stay on the screen. */
export const paused = () => process.env.SWAP_PAUSED === "1";

/** one question to Dirol's service; null when it doesn't answer or says no */
export const askDirol = (url: string): Promise<unknown> =>
  fetch(url, { signal: AbortSignal.timeout(6_000), cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
    .catch(() => null);

const BAD = (message: string, code: string) => new HttpError(409, message, code);
const NOTHING = "Your coins are still in your wallet.";

type Tools = { ask?: typeof askDirol; client?: typeof publicClient; now?: number };

/**
 * A swap ready to sign for one wallet, or a plain reason why not. The transaction is Dirol's; what
 * leaves here has been read (dirol.ts), held to a minimum, and played through on Monad with this
 * wallet's real balances: exactly the typed amount left, at least the minimum arrived, and Dirol's
 * contract could take nothing more afterwards. The minimum follows what arrived in that rehearsal, not
 * only the price Dirol names. `least` is the minimum the visitor already agreed to.
 */
export async function prepareSwap(input: { coin?: unknown; amount?: unknown; to?: unknown; least?: unknown }, { ask = askDirol, client = publicClient, now = Date.now() }: Tools = {}): Promise<Offer> {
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
  const swap = readSwap(await ask(swapQuery(coin, raw, to)), want, now);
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
  if (promised === 0n && leastOf(played.got) > least) {
    least = leastOf(played.got);
    data = atLeast(data, least);
  }
  // Monad charges for the gas limit: what the rehearsal used and a fifth more, as the wallet will be asked for
  const fee = ((played.gas * 120n) / 100n) * price;
  if (gasMoney < fee) throw BAD(`Monad’s network fee for this is up to ${mon(fee)} MON, and this wallet has ${mon(gasMoney)}. Send it a little MON first.`, "no_gas");
  return { coin, raw: String(raw), to, data, out: String(played.got), least: String(least), impact: swap.impact, fee: String(fee), until: call.until };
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
