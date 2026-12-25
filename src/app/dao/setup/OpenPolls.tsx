"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { Address } from "viem";
import { Addr, Note } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WalletButton } from "@/components/wallet/WalletButton";
import { openPollsTx } from "@/lib/polls-contract";
import { useMonad, useSigner } from "@/lib/treasury/hooks";
import { useMounted } from "@/lib/useMounted";

/** `dao`: null before there is one, undefined when Monad couldn't be read */
export function OpenPolls({ dao, polls }: { dao: Address | null | undefined; polls?: Address }) {
  const mounted = useMounted();
  const client = useMonad();
  const { address } = useSigner();
  const [ask, setAsk] = useState<Ask | null>(null);
  const live = useQuery({
    queryKey: ["dao", polls, "live"],
    queryFn: async () => !!(await client.getCode({ address: polls! })),
    enabled: mounted && !!polls,
    refetchInterval: (q) => (q.state.data ? false : 15_000),
  });

  if (dao === undefined) return <div className="mt-10"><Note tone="bad">Monad didn&apos;t answer just now. Load the page again in a minute.</Note></div>;
  if (!dao || !polls) return <div className="mt-10"><Note tone="warn">There is no DAO yet. It opens with the treasury.</Note></div>;

  return (
    <div className="glass mt-10 space-y-5 rounded-[var(--r-lg)] p-6">
      <div className="space-y-3">
        <Addr a={dao} name="DAO it belongs to" />
        <Addr a={polls} name="Votes with your own answers" />
      </div>
      {live.data ? (
        <Note tone="ok">
          It is live. Any holder can now open a vote with their own answers on the <Link className="link" href="/dao">DAO page</Link>.
        </Note>
      ) : live.isError ? (
        <Note tone="bad">Monad didn&apos;t answer just now. Trying again by itself.</Note>
      ) : (
        <>
          <p className="t-body">
            Switching it on is one transaction from any wallet, and costs only the network fee. The contract has no owner, holds nothing and can&apos;t touch the treasury. The address above can only ever be this contract, whoever sends it.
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
                  title: "Switch on your own answers",
                  lines: [{ tone: "plain", text: `Put the contract for votes with your own answers on Monad at ${polls}.` }, { tone: "plain", text: "It sends no MON and moves nothing out of any wallet." }],
                  toName: "The public contract launcher",
                  tx: openPollsTx(dao),
                  done: "Votes with your own answers are on",
                  onDone: () => live.refetch(),
                })
              }
            >
              Switch it on
            </button>
          )}
        </>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
