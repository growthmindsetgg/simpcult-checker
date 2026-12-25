"use client";

import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { erc20Abi, formatUnits, isAddressEqual, parseUnits } from "viem";
import { useAccount, useReadContracts } from "wagmi";
import { WalletButton } from "@/components/wallet/WalletButton";
import { COINS, EXCHANGE, HOW_MUCH, MAX_IN, rawAmount, WARN_BPS, type Coin } from "@/lib/atm/dirol";
import type { Swap } from "@/lib/atm/useSwap";
import { CHAIN_ID, explorerAddress, explorerTx, short } from "@/lib/config";
import { toMon } from "@/lib/shop/prices";
import { api, humanError } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { SecondLook } from "./SecondLook";
import { monFloor, monText, SWAP_STEP } from "./words";
import s from "./atm.module.css";

const NAMES = Object.keys(COINS) as Coin[];
type Price = { mon: number; impact: number; open: boolean };

/** coins for reading, rounded down, so the amount is always there */
function coinText(raw: bigint, coin: Coin): string {
  const [whole, part = ""] = formatUnits(raw, COINS[coin].decimals).split(".");
  const cents = part.slice(0, 2).replace(/0+$/, "");
  return cents ? `${whole}.${cents}` : whole;
}
const grouped = (n: string) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 6 });
/** what one MON costs at this price, to hold against any other exchange */
const oneMon = (coins: string, mon: number, coin: Coin) => `${(Number(coins) / mon).toLocaleString("en-US", { maximumSignificantDigits: 3 })} ${coin}`;
const most = (coin: Coin) => parseUnits(String(MAX_IN), COINS[coin].decimals);
const percent = (bps: number) => (bps / 100).toLocaleString("en-US", { maximumFractionDigits: 1 });

/** Stablecoins to MON through Dirol, start to finish on this screen, from the visitor's own wallet */
export function MonDesk({ swap, onHaveMon }: { swap: Swap; onHaveMon: () => void }) {
  const id = useId();
  const mounted = useMounted();
  const { address } = useAccount();
  const [coin, setCoin] = useState<Coin>(swap.offer?.coin ?? "USDC");
  const [text, setText] = useState(() => (swap.offer ? formatUnits(BigInt(swap.offer.raw), COINS[swap.offer.coin].decimals) : "10"));
  const typed = text.trim();
  const raw = rawAmount(typed, coin);
  // Dirol is asked once the typing has paused
  const [asked, setAsked] = useState(typed);
  useEffect(() => {
    const t = setTimeout(() => setAsked(typed), 300);
    return () => clearTimeout(t);
  }, [typed]);
  const { step, offer } = swap;
  const printed = offer !== null;
  const busy = step in SWAP_STEP;

  const held = useReadContracts({
    contracts: [
      ...NAMES.map((c) => ({ chainId: CHAIN_ID, address: COINS[c].address, abi: erc20Abi, functionName: "balanceOf" as const, args: [address!] as const })),
      ...NAMES.map((c) => ({ chainId: CHAIN_ID, address: COINS[c].address, abi: erc20Abi, functionName: "allowance" as const, args: [address!, EXCHANGE] as const })),
    ],
    // read again at every opening: a permission can have been given in the wallet just after the ATM was closed
    query: { enabled: mounted && !!address, staleTime: 30_000, refetchOnMount: "always" },
  });
  const read = (i: number): bigint | null => {
    const got = held.data?.[i];
    return got?.status === "success" ? got.result : null;
  };
  const balance = (c: Coin) => read(NAMES.indexOf(c));
  const mine = balance(coin);
  const tooFew = raw !== null && mine !== null && mine < raw;
  /** coins Dirol's contract may still take, from an earlier swap that wasn't finished */
  const open = busy ? [] : NAMES.filter((c, i) => (read(NAMES.length + i) ?? 0n) > 0n);

  const price = useQuery({
    queryKey: ["atm", coin, asked],
    queryFn: async () => ({ ...(await api<Price>(`/api/atm/quote?${new URLSearchParams({ coin, amount: asked })}`)), amount: asked }),
    enabled: rawAmount(asked, coin) !== null && !printed,
    // the old price stays on screen, dimmed, until the new one is in; never one of the other coin
    placeholderData: (before, query) => (query?.queryKey[1] === coin ? before : undefined),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: 1,
  });
  /** the price on screen is not yet the one for the amount in the field */
  const behind = raw !== null && (asked !== typed || price.isPlaceholderData);
  const bad = text !== "" && raw === null;

  const pays = printed ? `${grouped(formatUnits(BigInt(offer.raw), COINS[offer.coin].decimals))} ${offer.coin}` : "";
  const otherWallet = printed && step !== "done" && (!address || !isAddressEqual(address, offer.to));

  return (
    <div className={s.split}>
      <div className={s.controls}>
        <fieldset className={s.set} disabled={busy || printed}>
          <legend className="t-label">You have</legend>
          <div className={s.coins}>
            {NAMES.map((c) => (
              <label key={c} className={s.coin}>
                <input type="radio" name={`${id}-coin`} value={c} checked={coin === c} onChange={() => setCoin(c)} />
                <b>{c}</b>
                {balance(c) !== null && <small>{grouped(coinText(balance(c)!, c))} in your wallet</small>}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className={s.set} disabled={busy || printed}>
          <label className="t-label" htmlFor={`${id}-amount`}>
            Amount in {coin}
          </label>
          <div className={s.amount}>
            <input
              id={`${id}-amount`}
              className="input"
              inputMode="decimal"
              autoComplete="off"
              maxLength={14}
              value={text}
              aria-invalid={text !== "" && raw === null}
              onChange={(e) => setText(e.target.value.replace(",", "."))}
            />
            {mine !== null && mine > 0n && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setText(coinText(mine > most(coin) ? most(coin) : mine, coin))}>
                {mine > most(coin) ? "Most" : "All"}
              </button>
            )}
          </div>
        </fieldset>
        {open.map((c) => (
          <p key={c} className={s.small}>
            {/* the ATM only ever asks for the amount typed: a permission past its limit was given somewhere else */}
            {read(NAMES.length + NAMES.indexOf(c))! > most(c)
              ? `Dirol’s contract may take any amount of ${c} from this wallet. That wasn’t asked for here.`
              : `Dirol’s contract may still take up to ${grouped(coinText(read(NAMES.length + NAMES.indexOf(c))!, c))} ${c} from this wallet.`}{" "}
            <button type="button" className="link" onClick={() => void swap.revoke(c)}>
              Take the permission back
            </button>
          </p>
        ))}
        <div className={s.rules}>
          <p>The swap happens on Dirol, an exchange on Monad. Your coins go from your wallet to its contract and the MON comes straight back. Simp Cult never holds either and takes no fee.</p>
          <p>Dirol’s contract isn’t ours. Its code isn’t published and Dirol can change it at any time, so your wallet is only ever asked to allow the exact amount you type. Swap only what you could afford to lose.</p>
          <p>To prepare it, our server tells Dirol the amount and your wallet’s address. By its own terms Dirol is for adults and isn’t open in every country.</p>
          <SecondLook />
        </div>
      </div>

      {printed ? (
        <div className={s.printer}>
          <div className={s.slot} aria-hidden />
          <div className={s.receipt} key={offer.data}>
            <dl>
              <div>
                <dt>You pay</dt>
                <dd>{pays}</dd>
              </div>
              <div className={s.total}>
                <dt>{step === "done" && swap.got !== null ? "You got" : "You get about"}</dt>
                <dd>{monText(toMon(step === "done" && swap.got !== null ? swap.got : BigInt(offer.out)))} MON</dd>
              </div>
              {step !== "done" && (
                <div>
                  <dt>At least</dt>
                  <dd>{monFloor(BigInt(offer.least))} MON</dd>
                </div>
              )}
              <div>
                <dt>1 MON costs</dt>
                <dd>{oneMon(formatUnits(BigInt(offer.raw), COINS[offer.coin].decimals), toMon(step === "done" && swap.got !== null ? swap.got : BigInt(offer.out)), offer.coin)}</dd>
              </div>
              <div>
                <dt>To your wallet</dt>
                <dd>{short(offer.to)}</dd>
              </div>
              <div>
                <dt>Dirol’s contract</dt>
                <dd>
                  <a className="tap" href={explorerAddress(EXCHANGE)} target="_blank" rel="noopener noreferrer">
                    {short(EXCHANGE)}
                  </a>
                </dd>
              </div>
              {step !== "done" && (
                <div>
                  <dt>Network fee</dt>
                  <dd>up to {monText(toMon(BigInt(offer.fee)))} MON</dd>
                </div>
              )}
            </dl>
          </div>

          {step === "done" ? (
            <div className={s.actions}>
              <button type="button" className="btn btn-primary btn-lg" onClick={onHaveMon}>
                Buy sPoints
              </button>
              <button type="button" className="btn btn-ghost btn-lg" onClick={swap.reset}>
                Swap more
              </button>
            </div>
          ) : (
            <div className={s.actions}>
              {/* once a swap was sent, a second press could send a second one: only the way back is left */}
              {!(step === "error" && swap.tx) && (
                <button type="button" className="btn btn-primary btn-lg" disabled={busy || otherWallet} onClick={() => void swap.confirm()}>
                  {SWAP_STEP[step] ?? (step === "error" ? "Try again" : `Swap ${pays}`)}
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-lg" disabled={busy} onClick={swap.reset}>
                Back
              </button>
            </div>
          )}

          <p className={s.small} role="status" data-tone={step === "error" ? "bad" : step === "done" ? "ok" : undefined}>
            {step === "error" && swap.error}
            {step === "done" && "Done. The MON is in your wallet."}
            {step === "allow" && `Your wallet asks to let Dirol’s contract take ${pays}. If it shows another amount or another address, refuse.`}
            {step === "swap" && "Now the swap itself. Your wallet should show the coins going out and MON coming in."}
            {otherWallet && !busy && `Connect ${short(offer.to)} again to go on, or go back and start over.`}
            {swap.tx && (
              <>
                {" "}
                <a className="link" href={explorerTx(swap.tx)} target="_blank" rel="noopener noreferrer">
                  See the swap
                </a>
              </>
            )}
          </p>
          {step === "review" && !otherWallet && (
            <>
              {offer.impact >= WARN_BPS && (
                <p className={s.small} data-tone="bad">
                  An amount this big pushes the price {percent(offer.impact)}% against you. Smaller swaps get a better price.
                </p>
              )}
              {!!offer.worse && (
                <p className={s.small} data-tone="bad">
                  The exchange pays {percent(offer.worse)}% less MON than the market price right now. You can wait, or swap anyway.
                </p>
              )}
              <ol className={s.steps}>
                {!swap.allowed && (
                  <li>
                    Your wallet first asks to let Dirol’s contract take <b>exactly this amount</b>, nothing more.
                  </li>
                )}
                <li>{swap.allowed ? "Your wallet asks once, for the swap." : "Then it asks for the swap."} If less than the “at least” line would arrive, nothing is swapped.</li>
              </ol>
              <p className={s.small}>We played this swap through on Monad with your wallet’s balance, without moving anything, and it worked.</p>
            </>
          )}
        </div>
      ) : (
        <div className={s.out}>
          <p className="t-label">You get about</p>
          <p className={s.big} data-dim={price.isFetching || behind || undefined}>
            {raw === null || price.isError ? "–" : price.data ? monText(price.data.mon) : "…"} <small>MON</small>
          </p>
          <p className={`${s.small} ${s.note}`} data-tone={bad ? "bad" : undefined}>
            {raw === null ? HOW_MUCH : price.isError ? humanError(price.error) : price.data ? `Dirol’s price now: 1 MON costs ${oneMon(price.data.amount, price.data.mon, coin)}. It moves until you swap.` : "Asking Dirol for its price…"}
          </p>
          {!mounted || !address ? (
            <WalletButton className="btn-lg" intent="connect" label="Connect a wallet to swap" />
          ) : (
            <button type="button" className="btn btn-primary btn-lg" disabled={raw === null || behind || tooFew || busy || price.data?.open === false} onClick={() => void swap.prepare(coin, typed)}>
              {SWAP_STEP[step] ?? (raw === null ? "Swap" : `Swap ${grouped(typed)} ${coin}`)}
            </button>
          )}
          {price.data && price.data.impact >= WARN_BPS && raw !== null && !behind && (
            <p className={s.small} data-tone="bad">
              An amount this big pushes the price {percent(price.data.impact)}% against you.
            </p>
          )}
          <p className={s.small} role="status" data-tone={step === "error" ? "bad" : undefined}>
            {step === "error" && swap.error}
            {step === "idle" && price.data?.open === false && "Swaps are paused for now. Prices still work."}
            {step === "idle" && price.data?.open !== false && tooFew && `This wallet has ${grouped(coinText(mine!, coin))} ${coin}.`}
          </p>
          <p className={s.small}>
            You see every amount and address before your wallet opens. Keep a little MON for network fees.{" "}
            <button type="button" className="link" onClick={onHaveMon}>
              Already have MON?
            </button>
          </p>
        </div>
      )}
    </div>
  );
}
