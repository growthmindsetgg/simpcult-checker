"use client";

import { useDeferredValue, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { erc20Abi, formatUnits } from "viem";
import { useAccount, useReadContracts } from "wagmi";
import { CHAIN_ID } from "@/lib/config";
import { COINS, rawAmount, swapUrl, type Coin } from "@/lib/atm/dirol";
import { api, humanError } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { monText } from "./words";
import s from "./atm.module.css";

const NAMES = Object.keys(COINS) as Coin[];

/** Stablecoins to MON: Dirol's price here, the swap on Dirol's own page */
export function MonDesk({ onHaveMon }: { onHaveMon: () => void }) {
  const id = useId();
  const mounted = useMounted();
  const { address } = useAccount();
  const [coin, setCoin] = useState<Coin>("USDC");
  const [text, setText] = useState("10");
  const typed = useDeferredValue(text.trim());
  const good = rawAmount(typed, coin) !== null;

  const held = useReadContracts({
    contracts: NAMES.map((c) => ({ chainId: CHAIN_ID, address: COINS[c].address, abi: erc20Abi, functionName: "balanceOf" as const, args: [address!] as const })),
    query: { enabled: mounted && !!address, staleTime: 30_000 },
  });
  const balance = (c: Coin): string | null => {
    const got = held.data?.[NAMES.indexOf(c)];
    if (got?.status !== "success") return null;
    // rounded down, so the amount is always there
    const [whole, part = ""] = formatUnits(got.result, COINS[c].decimals).split(".");
    const cents = part.slice(0, 2).replace(/0+$/, "");
    return cents ? `${whole}.${cents}` : whole;
  };
  const mine = balance(coin);

  const price = useQuery({
    queryKey: ["atm", coin, typed],
    queryFn: () => api<{ mon: number }>(`/api/atm/quote?${new URLSearchParams({ coin, amount: typed })}`),
    enabled: good,
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: 1,
  });

  return (
    <div className={s.split}>
      <div className={s.controls}>
        <fieldset className={s.set}>
          <legend className="t-label">You have</legend>
          <div className={s.coins}>
            {NAMES.map((c) => (
              <label key={c} className={s.coin}>
                <input type="radio" name={`${id}-coin`} value={c} checked={coin === c} onChange={() => setCoin(c)} />
                <b>{c}</b>
                {balance(c) !== null && <small>{Number(balance(c)).toLocaleString("en-US")} in your wallet</small>}
              </label>
            ))}
          </div>
        </fieldset>
        <div className={s.set}>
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
              aria-invalid={text !== "" && !good}
              onChange={(e) => setText(e.target.value.replace(",", "."))}
            />
            {mine !== null && Number(mine) > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setText(mine)}>
                All
              </button>
            )}
          </div>
        </div>
      </div>
      <div className={s.out}>
        <p className="t-label">You get about</p>
        <p className={s.big} data-dim={price.isFetching || undefined}>
          {!good ? "–" : price.data ? monText(price.data.mon) : price.isError ? "–" : "…"} <small>MON</small>
        </p>
        <p className={s.small} role="status">
          {!good ? "Enter an amount, like 10 or 12.50." : price.isError ? humanError(price.error) : "Dirol’s price now. It moves until you swap."}
        </p>
        <a className="btn btn-primary btn-lg" href={swapUrl(coin)} target="_blank" rel="noopener noreferrer">
          Swap on Dirol
        </a>
        <ol className={s.steps}>
          <li>Dirol opens in a new tab. Connect the same wallet there and type the amount again.</li>
          <li>
            Check that “You receive” says <b>MON</b>. If it says WMON, pick MON from the list: the ATM can’t take WMON.
          </li>
          <li>
            Come back and{" "}
            <button type="button" className="link" onClick={onHaveMon}>
              buy sPoints
            </button>
            .
          </li>
        </ol>
        <p className={s.small}>Keep a little MON for network fees. By its own terms Dirol is for adults, works on a computer, and isn’t open in every country.</p>
      </div>
    </div>
  );
}
