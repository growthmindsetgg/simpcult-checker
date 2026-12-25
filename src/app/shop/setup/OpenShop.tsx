"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { Address } from "viem";
import { Addr, Note } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WalletButton } from "@/components/wallet/WalletButton";
import { openShopTx } from "@/lib/shop/contract";
import { useMonad, useSigner } from "@/lib/treasury/hooks";
import { useMounted } from "@/lib/useMounted";

/** `treasury`: null before there is one, undefined when Monad couldn't be read */
export function OpenShop({ treasury, shop }: { treasury: Address | null | undefined; shop?: Address }) {
  const mounted = useMounted();
  const client = useMonad();
  const { address } = useSigner();
  const [ask, setAsk] = useState<Ask | null>(null);
  const live = useQuery({
    queryKey: ["shop", "live", shop],
    queryFn: async () => !!(await client.getCode({ address: shop! })),
    enabled: mounted && !!shop,
    refetchInterval: (q) => (q.state.data ? false : 15_000),
  });

  if (treasury === undefined) return <div className="mt-10"><Note tone="bad">Monad didn&apos;t answer just now. Load the page again in a minute.</Note></div>;
  if (!treasury || !shop) {
    return (
      <div className="glass mt-10 space-y-4 rounded-[var(--r-lg)] p-6">
        <p className="t-body">The shop pays the treasury that owns the NFT contract, and there isn&apos;t one yet. Set up the treasury first, up to the step that moves the contract, then come back.</p>
        <Link className="btn btn-primary" href="/treasury/setup">Set up the treasury</Link>
      </div>
    );
  }

  return (
    <div className="glass mt-10 space-y-5 rounded-[var(--r-lg)] p-6">
      <div className="space-y-3">
        <Addr a={treasury} name="Treasury, gets every payment" />
        <Addr a={shop} name="Shop" />
      </div>
      {live.data ? (
        <Note tone="ok">
          The shop is live, and sales are open. Prices and packs are at the <Link className="link" href="/atm">Dirol ATM</Link>, adverts at the <Link className="link" href="/billboard">billboard</Link>.
        </Note>
      ) : live.isError ? (
        <Note tone="bad">Monad didn&apos;t answer just now. Trying again by itself.</Note>
      ) : (
        <>
          <p className="t-body">
            Opening it is one transaction from any wallet, and costs only the network fee. The address above can only ever be this shop, paying this treasury, whoever sends it.
          </p>
          {!mounted || !address ? (
            <WalletButton intent="connect" label="Connect a wallet" />
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!live.isSuccess}
              onClick={() =>
                setAsk({
                  kind: "send",
                  title: "Open the shop",
                  lines: [{ tone: "plain", text: `Put the Simp Shop on Monad at ${shop}.` }, { tone: "plain", text: `Every payment it takes goes straight to the treasury, ${treasury}.` }],
                  toName: "The public contract launcher",
                  tx: openShopTx(treasury),
                  done: "The shop is on Monad",
                  onDone: () => live.refetch(),
                })
              }
            >
              Open the shop
            </button>
          )}
        </>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
