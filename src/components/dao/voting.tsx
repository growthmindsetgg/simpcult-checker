"use client";

import { useState } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { toast } from "@/components/Toast";
import { WalletButton } from "@/components/wallet/WalletButton";
import { explorerAddress, explorerTx, short } from "@/lib/config";
import { StillGoing } from "@/lib/treasury/hooks";
import { humanError } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";

/** what a vote is and what the wallet is about to ask, said before it opens. `contract`: the one the vote goes to */
export function VoteTerms({ contract }: { contract: Address }) {
  return (
    <>
      One wallet, one vote, however many NFTs you hold. It can’t be changed later. Your NFT stays where it is, and there is nothing to approve. Your wallet will ask for one transaction to the contract{" "}
      <a className="link mono" href={explorerAddress(contract)} target="_blank" rel="noreferrer">{short(contract)}</a>, which costs only the network fee.
    </>
  );
}

/** one transaction at a time on a vote's page: the link to it while it is on its way, and what went wrong */
export function useSteps() {
  const [hash, setHash] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function run(work: (onHash: (hash: string) => void) => Promise<unknown>, failed: string) {
    setErr(null);
    try {
      await work(setHash);
    } catch (e) {
      const why = humanError(e);
      setErr(why);
      if (e instanceof StillGoing) toast.info("Not confirmed yet", why);
      else toast.bad(failed, why);
    } finally {
      setHash(null);
    }
  }
  const status = (
    <>
      {hash && (
        <a className="link mt-3 block text-xs" href={explorerTx(hash)} target="_blank" rel="noreferrer">
          View transaction
        </a>
      )}
      {err && <p className="mt-3 text-[14px] text-bad" role="alert">{err}</p>}
    </>
  );
  return { run, status };
}

type Me = { voted: number; holds: number; token: number | null };

/** where the connected wallet stands in a vote it can't vote in (any more), or null. `picked`: what it voted. */
export function useStanding({ open, me, error, picked }: { open: boolean; me: Me | undefined; error: unknown; picked: string | null }) {
  const wallet = useAccount().address;
  // the server and the browser's first look must agree, so a wallet counts from the second on
  const address = useMounted() ? wallet : undefined;
  if (!open) return picked === null ? null : <p className="text-[14px] text-dim [overflow-wrap:anywhere]">You voted <b className="text-text">{picked}</b>.</p>;
  if (!address)
    return (
      <>
        <p className="mb-3 text-[14px] text-dim">Connect the wallet that holds your NFT to vote.</p>
        <WalletButton className="w-full" label="Connect to vote" />
      </>
    );
  if (!me) return <p className="text-[14px] text-dim" role="status">{error ? "Couldn’t look up your NFTs. Reload the page to try again." : "Looking up your NFTs…"}</p>;
  if (picked === null && me.token === null)
    return (
      <p className="text-[14px] leading-relaxed text-dim">
        {me.holds ? "Your NFT arrived after this vote opened, so it counts from the next proposal on." : "This wallet holds no Simp Cult NFT. NFTs that are staked can’t vote."}
      </p>
    );
  return null;
}
