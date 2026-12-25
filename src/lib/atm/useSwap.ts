"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { encodeFunctionData, erc20Abi, isAddressEqual, type Address, type Hex } from "viem";
import { useSigner } from "@/lib/treasury/hooks";
import { mon as inMon } from "@/lib/treasury/check";
import { api, CANCELLED_MSG, humanError } from "@/lib/useSession";
import { COINS, EXCHANGE, HOW_MUCH, rawAmount, type Coin } from "./dirol";
import { offerIsFor, type Offer } from "./swap";

/**
 * A swap from stablecoins to MON, signed in the visitor's own wallet: an offer that was rehearsed on
 * Monad, a permission for exactly the amount typed, a fresh offer that keeps the promised minimum,
 * and the swap. The MON goes straight from the exchange to the same wallet; the site never holds it.
 */
export type SwapStep = "idle" | "checking" | "review" | "allow" | "allowing" | "swap" | "swapping" | "taking" | "done" | "error";
export type Swap = {
  step: SwapStep;
  error: string | null;
  /** what the visitor is looking at before they agree */
  offer: Offer | null;
  /** true when the exchange already may take that much, so the wallet asks once */
  allowed: boolean;
  /** the swap's transaction */
  tx: Hex | null;
  /** wei of MON that arrived; null when Monad didn't say */
  got: bigint | null;
  prepare(coin: Coin, amount: string): Promise<void>;
  confirm(): Promise<void>;
  /** take the permission for a coin back */
  revoke(coin: Coin): Promise<void>;
  reset(): void;
};

const IDLE = { step: "idle", error: null, offer: null, allowed: false, tx: null, got: null } satisfies Partial<Swap>;
/** an error that ends this swap for good: whatever comes next starts with a new offer */
class StartOver extends Error {}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Monad's public servers can be a block apart: what one just confirmed, the next may not know yet */
async function again<T>(ask: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await ask();
    } catch (e) {
      if (i === tries) throw e;
      await wait(900);
    }
  }
}

export function useSwap(): Swap {
  const signer = useSigner();
  const qc = useQueryClient();
  const busy = useRef(false);
  const amountOf = useRef("");
  // the ATM was closed halfway: whatever was signed stands, but no new question pops up in the wallet
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const [state, setState] = useState<Pick<Swap, keyof typeof IDLE>>(IDLE);
  const put = (part: Partial<typeof state>) => setState((s) => ({ ...s, ...part }));
  const refresh = () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "readContracts" || q.queryKey[0] === "balance" });

  const run = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await work();
    } catch (e) {
      // at a new price there is something new to agree to: back to the start, with the reason
      const over = e instanceof StartOver || (e as { code?: unknown }).code === "moved";
      put({ step: "error", error: humanError(e), ...(over && { offer: null }) });
      void refresh();
    } finally {
      busy.current = false;
    }
  };

  const wallet = (): Address => {
    if (!signer.address) throw new Error("Connect a wallet first.");
    return signer.address;
  };
  const allowance = (owner: Address, coin: Coin, blockNumber?: bigint) =>
    signer.client.readContract({ address: COINS[coin].address, abi: erc20Abi, functionName: "allowance", args: [owner, EXCHANGE], blockNumber });

  const offerFor = async (want: { coin: Coin; raw: bigint; to: Address; least?: bigint }, amount: string): Promise<Offer> => {
    const o = await api<Offer>("/api/atm/swap", { method: "POST", body: JSON.stringify({ coin: want.coin, amount, to: want.to, least: want.least === undefined ? undefined : String(want.least) }) });
    if (!offerIsFor(o, want, Date.now())) throw new Error("The swap that came back isn’t the one you asked for, or this device’s clock is wrong, so it stops here. Your coins are still in your wallet.");
    return o;
  };

  /** let the exchange take exactly this much, or nothing */
  const allow = async (owner: Address, coin: Coin, raw: bigint, onHash?: () => void) => {
    const tx = { to: COINS[coin].address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [EXCHANGE, raw] }), value: 0n };
    const gas = await signer.client.estimateGas({ account: owner, ...tx });
    return signer.send(tx, (gas * 115n) / 100n, onHash);
  };

  return {
    ...state,
    prepare: (coin, amount) =>
      run(async () => {
        setState({ ...IDLE, step: "checking" });
        const to = wallet();
        const raw = rawAmount(amount, coin);
        if (raw === null) throw new Error(HOW_MUCH);
        const [offer, may] = await Promise.all([offerFor({ coin, raw, to }, amount), allowance(to, coin)]);
        amountOf.current = amount;
        put({ step: "review", offer, allowed: may >= raw });
      }),

    confirm: () =>
      run(async () => {
        const { offer } = state;
        if (!offer) return;
        const to = wallet();
        if (!isAddressEqual(to, offer.to)) throw new Error("Your wallet is on another account now. Start the swap again.");
        const { coin } = offer;
        const raw = BigInt(offer.raw);
        const least = BigInt(offer.least);

        // one: a permission for exactly this amount, unless there is one already
        put({ error: null, step: "checking" });
        if ((await allowance(to, coin)) < raw) {
          if (!here.current) return;
          put({ step: "allow" });
          const done = await allow(to, coin, raw, () => put({ step: "allowing" }));
          if ((await again(() => allowance(to, coin, done.blockNumber))) < raw) throw new Error("The permission you signed is for less than this swap needs, so nothing was swapped.");
          put({ allowed: true });
        }

        // two: the swap, at a price from now that still keeps the promised minimum
        put({ step: "checking" });
        const fresh = await offerFor({ coin, raw, to, least }, amountOf.current);
        const call = { to: EXCHANGE, data: fresh.data, value: 0n };
        const gas = await again(() => signer.client.estimateGas({ account: to, ...call })).catch(() => {
          throw new Error("Monad would turn this swap down right now, most likely because the price moved. Nothing was swapped. Try again.");
        });
        const [before, price] = await Promise.all([signer.client.getBalance({ address: to }), signer.client.getGasPrice()]);
        const limit = (gas * 120n) / 100n;
        if (before < limit * price) throw new Error(`Monad’s network fee for this is up to ${inMon(limit * price)} MON, and this wallet has ${inMon(before)}.`);
        if (!here.current) return;
        put({ step: "swap" });
        let sent = false;
        const receipt = await signer
          .send(call, limit, (tx) => {
            sent = true;
            put({ step: "swapping", tx });
          })
          .catch((e: unknown) => {
            // a wallet can fail after it sent: without a plain no from the visitor, one press must never send a second swap
            const why = humanError(e);
            throw sent || why === CANCELLED_MSG ? e : new StartOver(`${/[.!?]$/.test(why) ? why : `${why}.`} Look at your wallet’s activity before you swap again.`);
          });

        // counted from the wallet itself, before and after, with the fee put back
        const got = await again(() => signer.client.getBalance({ address: to, blockNumber: receipt.blockNumber }))
          .then((after) => after - before + receipt.gasUsed * receipt.effectiveGasPrice)
          .catch(() => null);
        put({ step: "done", got: got !== null && got >= least ? got : null, tx: receipt.transactionHash });
        void refresh();
      }),

    revoke: (coin) =>
      run(async () => {
        setState({ ...IDLE, step: "taking" });
        const to = wallet();
        const done = await allow(to, coin, 0n);
        await again(() => allowance(to, coin, done.blockNumber));
        await refresh();
        setState(IDLE);
      }),

    reset: () => {
      if (!busy.current) setState(IDLE);
    },
  };
}
