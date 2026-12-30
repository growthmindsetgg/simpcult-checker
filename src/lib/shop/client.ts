"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddressEqual, type Address, type Hex } from "viem";
import { StillGoing, useSigner } from "@/lib/treasury/hooks";
import { mon as inMon } from "@/lib/treasury/check";
import { api, humanError, useSession } from "@/lib/useSession";
import type { Purse } from "@/games/shared/purse";
import { asGoodAs, payIsFor, type Deal, type ShopProduct } from "./pay";
import { NO_PERKS, toMon, type Perks, type Worth } from "./prices";
import { collect, forget, remember, unclaimed, type ClaimAnswer, type Done, type Unclaimed } from "./settle";

/**
 * Paying in MON, from the browser. One hook says whether the shop is open, the other runs a purchase:
 * quote from the server, payment signed by the buyer in their own wallet, then the server reads the
 * receipt from the chain and hands the goods over.
 */
export type BuyStep = "idle" | "quoting" | "wallet" | "confirming" | "delivering" | "done" | "error";
export type BuyOrder = {
  product: ShopProduct;
  /** spoints: the pack, before any discount; spins: 99 */
  mon: number;
  /** billboard: the saved advert's id */
  ref?: string;
  /** what the button promised, in wei, sPoints and Points on top: a worse quote is never sent to the wallet */
  shown: Deal;
  /** the shop the page said the payment goes to: no other address is ever put to the wallet */
  shop: Address;
};
export type ShopState = {
  loading: boolean;
  open: boolean;
  /** plain words for a closed shop */
  note: string;
  /** while it is open: the contract that is paid, and the treasury it hands the payment to */
  paysTo?: { address: Address; treasury: Address };
  /** what this wallet gets on top; null while Monad hasn't said */
  perks: Perks | null;
  /** what the signed-in wallet has to play with; null signed out or while points are resting */
  purse: Purse | null;
};

type Quote = { to: Address; data: Hex; value: string; mon: number; worth?: Worth };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ask = (tx: Hex) => api<ClaimAnswer>("/api/shop/claim", { method: "POST", body: JSON.stringify({ tx }) });
/** a payment only the buyer's own page is allowed to talk about while it runs */
const running = new Set<Hex>();

export function useShop(): ShopState {
  const { session } = useSession();
  const q = useQuery({
    queryKey: ["shop", session?.address.toLowerCase() ?? null],
    queryFn: () => api<Omit<ShopState, "loading">>("/api/shop"),
    staleTime: 60_000,
    retry: 1,
  });
  if (q.data) return { loading: false, ...q.data };
  return { loading: q.isPending, open: false, note: q.isPending ? "" : "Couldn’t check whether sales are open. Try again in a minute.", perks: session ? null : NO_PERKS, purse: null };
}

/** read everything a purchase changes again */
function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(["points", "shop", "billboard", "spins"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export type Buy = {
  step: BuyStep;
  error: string | null;
  tx: Hex | null;
  got: Done | null;
  /** what it brought, or null when it didn't work out (yet) */
  buy(order: BuyOrder): Promise<Done | null>;
  /** collect a payment by its transaction hash, for one this browser doesn't know about */
  claim(tx: Hex): Promise<Done | null>;
  reset(): void;
};

const LATE = "Your payment was sent, but Monad hasn’t confirmed it yet. Nothing is lost: this page keeps it and collects it when you come back.";

export function useBuy(): Buy {
  const { session } = useSession();
  const signer = useSigner();
  const refresh = useRefresh();
  const busy = useRef(false);
  const [state, setState] = useState<Pick<Buy, "step" | "error" | "tx" | "got">>({ step: "idle", error: null, tx: null, got: null });
  const to = (step: BuyStep) => setState((s) => ({ ...s, step }));

  const run = async (work: () => Promise<Done | null>): Promise<Done | null> => {
    if (busy.current) return null;
    busy.current = true;
    setState({ step: "quoting", error: null, tx: null, got: null });
    try {
      const got = await work();
      setState((s) => (got ? { ...s, step: "done", got } : { ...s, step: "error", error: LATE }));
      if (got) void refresh();
      return got;
    } catch (e) {
      setState((s) => ({ ...s, step: "error", error: humanError(e) }));
      return null;
    } finally {
      busy.current = false;
    }
  };

  const deliver = async (tx: Hex) => {
    setState((s) => ({ ...s, step: "delivering", tx }));
    running.add(tx);
    try {
      return await collect(tx, { ask, wait });
    } finally {
      running.delete(tx);
    }
  };

  return {
    ...state,
    buy: (order) =>
      run(async () => {
        const wallet = signer.address;
        if (!session) throw new Error("Sign in first, so we know who to give it to.");
        if (!wallet || !isAddressEqual(wallet, session.address)) throw new Error("Connect the wallet you signed in with. The one that pays gets what it buys.");
        const quote = await api<Quote>("/api/shop/quote", { method: "POST", body: JSON.stringify({ product: order.product, mon: order.mon, ref: order.ref }) });
        const value = BigInt(quote.value);
        const total = quote.worth?.total ?? 0;
        const points = quote.worth?.points ?? 0;
        if (!payIsFor(quote, order)) {
          void refresh();
          throw new Error("The payment that came back isn’t the one this page showed, so it stops here. Nothing was paid. Load the page again.");
        }
        if (!asGoodAs({ price: value, total, points }, order.shown)) {
          void refresh();
          throw new Error(order.product === "spins" ? `Spins cost ${toMon(value).toLocaleString("en-US")} MON now. Load the page again, then buy.` : `For this wallet it’s ${total.toLocaleString("en-US")} sPoints${order.shown.points > 0 ? ` and ${points.toLocaleString("en-US")} Points` : ""} for ${toMon(value).toLocaleString("en-US")} MON now. Load the page again, then buy.`);
        }
        // Monad charges for the gas limit, not for what is used: the limit is the estimate and a little more
        const balance = await signer.client.getBalance({ address: wallet });
        if (balance < value) throw new Error(`This costs ${inMon(value)} MON and the wallet has ${inMon(balance)}.`);
        const call = { account: wallet, to: quote.to, data: quote.data, value };
        const [gas, fee] = await Promise.all([signer.client.estimateGas(call).then((g) => (g * 115n) / 100n), signer.client.getGasPrice()]);
        if (balance < value + gas * fee) throw new Error(`The wallet needs about ${inMon(gas * fee)} MON more, for Monad’s network fee.`);
        to("wallet");
        let hash: Hex | null = null;
        try {
          await signer.send({ to: quote.to, data: quote.data, value }, gas, (h) => {
            // a sped-up payment gets a new number, and the old one will never arrive
            if (hash) forget(hash);
            hash = h;
            remember(h, wallet, Date.now(), order.product === "billboard" ? order.ref : undefined);
            setState((s) => ({ ...s, step: "confirming", tx: h }));
          });
        } catch (e) {
          if (!hash) throw e;
          // not seen yet is not a failure; anything else means nothing was paid
          if (!(e instanceof StillGoing)) {
            forget(hash);
            throw e;
          }
        }
        return deliver(hash!);
      }),
    claim: (tx) =>
      run(async () => {
        if (!session) throw new Error("Sign in with the wallet that paid first.");
        return deliver(tx.toLowerCase() as Hex);
      }),
    reset: () => {
      if (!busy.current) setState({ step: "idle", error: null, tx: null, got: null });
    },
  };
}

export type Leftovers = {
  /** payments of this wallet that the shop hasn't handed over yet */
  left: Unclaimed[];
  /** still asking about them */
  checking: boolean;
  again(): void;
};

/** Collect what this wallet paid for on an earlier visit and never got. `onGot` hears about each one. */
export function useLeftovers(onGot: (got: Done) => void): Leftovers {
  const { session } = useSession();
  const refresh = useRefresh();
  const wallet = session?.address.toLowerCase();
  const [round, setRound] = useState(0);
  const [state, setState] = useState<{ wallet: string; left: Unclaimed[]; checking: boolean } | null>(null);
  const tell = useRef({ onGot, refresh });
  useEffect(() => {
    tell.current = { onGot, refresh };
  });
  useEffect(() => {
    if (!wallet) return;
    let gone = false;
    const mine = () => unclaimed().filter((u) => u.wallet === wallet && !running.has(u.tx));
    const show = (checking: boolean) => !gone && setState({ wallet, left: mine(), checking });
    void (async () => {
      const list = mine();
      show(list.length > 0);
      for (const u of list) {
        if (gone) return;
        const got = await collect(u.tx, { ask, wait, tries: 5 }).catch(() => null);
        if (got && !gone) {
          tell.current.onGot(got);
          void tell.current.refresh();
          show(true);
        }
      }
      show(false);
    })();
    return () => {
      gone = true;
    };
  }, [wallet, round]);
  const now = state?.wallet === wallet ? state : null;
  return { left: now?.left ?? [], checking: now?.checking ?? false, again: () => setRound((n) => n + 1) };
}
