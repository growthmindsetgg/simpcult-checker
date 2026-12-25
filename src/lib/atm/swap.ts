import type { Address, Hex } from "viem";
import { leastOf, readCall, type Coin } from "./dirol";

/** what /api/atm/swap sends: the amounts are whole wei or raw coin units, as text */
export type Offer = {
  coin: Coin;
  /** coins that leave the wallet */
  raw: string;
  /** the wallet that pays and gets the MON */
  to: Address;
  /** the transaction for the exchange */
  data: Hex;
  /** MON that arrived when we played it through */
  out: string;
  /** the exchange gives everything back rather than pay less than this */
  least: string;
  impact: number;
  /** so much less MON than the market's price brings, in hundredths of a percent; only there from 400 on */
  worse?: number;
  /** the most Monad's network fee can be, for both steps together */
  fee: string;
  /** milliseconds: after this the exchange refuses it */
  until: number;
};

/**
 * Is this offer what the visitor asked for? Asked again in the browser: the server's word counts for
 * nothing. A first offer has to promise the full minimum for the amount it shows.
 */
export function offerIsFor(o: Offer, want: { coin: Coin; raw: bigint; to: Address; least?: bigint }, now: number): boolean {
  const call = readCall(o.data, want, now);
  return !!call && o.coin === want.coin && o.raw === String(want.raw) && String(call.least) === o.least && call.least >= (want.least ?? leastOf(BigInt(o.out))) && BigInt(o.out) >= call.least;
}
