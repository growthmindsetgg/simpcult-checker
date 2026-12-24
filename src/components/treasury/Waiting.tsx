"use client";

import { useState } from "react";
import { encodeFunctionData, isAddressEqual, zeroAddress, type Address } from "viem";
import { Icon } from "@/components/Icon";
import { toast } from "@/components/Toast";
import { NFT_ADDRESS } from "@/lib/config";
import { useVoteLines } from "@/lib/dao";
import { useNoteNfts } from "@/lib/nft/hooks";
import { readUpdate } from "@/lib/nft/update";
import { describe, isTest } from "@/lib/treasury/actions";
import { safeAbi } from "@/lib/treasury/abi";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { partners, useSigner, useWaiting, type Waiting } from "@/lib/treasury/hooks";
import { packSignatures } from "@/lib/treasury/safe";
import type { Token } from "@/lib/treasury/tokens";
import { removeMessage } from "@/lib/treasury/wire";
import { api, humanError } from "@/lib/useSession";
import { Lines, roleOf } from "./Bits";
import { Confirm, type Ask } from "./Confirm";

/** treasury transactions on their way: what each one does, who signed, and what is still missing */
export function WaitingList({ launch, state, tokens, empty }: { launch: Launch; state: TreasuryState; tokens?: Token[]; empty?: string }) {
  const { data, error } = useWaiting(launch);
  const [ask, setAsk] = useState<Ask | null>(null);
  const list = (data ?? []).filter((w) => w.tx.nonce >= state.nonce);
  return (
    <div>
      {error ? (
        <p className="text-[14px] text-bad" role="alert">Couldn&apos;t load the waiting transactions. Trying again…</p>
      ) : !data ? (
        <p className="text-[14px] text-mute">Loading…</p>
      ) : list.length === 0 ? (
        empty && <p className="text-[14px] text-mute">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {list.map((w) => (
            <Item key={w.hash} w={w} launch={launch} state={state} tokens={tokens} rivals={list.filter((x) => x.tx.nonce === w.tx.nonce).length - 1} ask={setAsk} />
          ))}
        </ul>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

function Item({ w, launch, state, tokens, rivals, ask }: { w: Waiting; launch: Launch; state: TreasuryState; tokens?: Token[]; rivals: number; ask: (a: Ask) => void }) {
  const { address, signText, refresh } = useSigner();
  const noteNfts = useNoteNfts();
  const [busy, setBusy] = useState(false);
  const has = (a: Address) => w.signed.some((s) => isAddressEqual(s.signer, a));
  const able = partners(w.tx, launch, state);
  const untested = able.filter((a) => has(a) && !state.tested.some((t) => isAddressEqual(t, a)));
  const sigs = packSignatures(state, w.signed, untested.length ? untested : able);
  const about = { ...launch, nft: NFT_ADDRESS, mainWallet: state.mainWallet, tokens };
  const votes = useVoteLines(w.tx, about);
  const lines = [...describe(w.tx, about), ...votes.lines];
  const next = w.tx.nonce === state.nonce;
  const isMain = !!address && isAddressEqual(address, state.mainWallet);
  const mine = !!address && !has(address) && (isMain || able.some((a) => isAddressEqual(a, address)));
  const isSigner = !!address && state.owners.some((o) => isAddressEqual(o, address));
  const test = isTest(w.tx, launch.treasury);

  async function remove() {
    setBusy(true);
    try {
      const signature = await signText(removeMessage(w.hash));
      await api("/api/treasury/txs", { method: "POST", body: JSON.stringify({ launcher: launch.launcher, remove: w.hash, signature }) });
      toast.info("Taken off the list", `Whoever kept both signatures could still send it, until another transaction with number ${w.tx.nonce} has gone through.`, 9000);
      await refresh();
    } catch (e) {
      toast.bad("Still on the list", humanError(e));
    }
    setBusy(false);
  }

  return (
    <li className="rounded-[var(--r-lg)] border border-line bg-bg-2 p-4">
      <p className="t-caps mb-2">
        #{String(w.tx.nonce)}
        {test && " · test"}
        {!next && ` · runs after #${w.tx.nonce - 1n}`}
      </p>
      <Lines lines={lines} />
      {votes.checking && <p className="mt-2 text-[13px] text-mute">Comparing it with the vote…</p>}
      {rivals > 0 && <p className="mt-2 text-[13px] text-warn">Another transaction has this number too. Only one of them can run.</p>}
      <ul className="mt-3 space-y-1 text-[13.5px]">
        <Signature ok={has(state.mainWallet)} who="Main wallet" />
        {able.length === 0 ? (
          <li className="text-bad">No signer can sign this next to the main wallet. Take it off the list.</li>
        ) : able.some(has) ? (
          able.filter(has).map((a) => <Signature key={a} ok who={roleOf(a, launch, state)} />)
        ) : (
          <Signature ok={false} who={able.map((a) => roleOf(a, launch, state).toLowerCase()).join(" or ")} />
        )}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        {mine && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => ask({ kind: "sign", title: test ? "Sign the test" : "Sign for the treasury", launch, state, tx: w.tx, tokens })}>
            Sign
          </button>
        )}
        {sigs && next && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={votes.checking}
            onClick={() =>
              ask({
                kind: "send",
                title: test ? "Send the test" : `Send transaction #${w.tx.nonce}`,
                lines: [...lines, { tone: "plain", text: "Both signatures are there. Any wallet can send it and pays only the fee." }],
                toName: "The treasury",
                tx: {
                  to: launch.treasury,
                  data: encodeFunctionData({
                    abi: safeAbi,
                    functionName: "execTransaction",
                    args: [w.tx.to, w.tx.value, w.tx.data, w.tx.operation, 0n, 0n, 0n, zeroAddress, zeroAddress, sigs],
                  }),
                },
                done: test ? "The test went through" : "The treasury did it",
                onDone: readUpdate(w.tx, launch.treasury) ? (r) => noteNfts(r.transactionHash) : undefined,
              })
            }
          >
            Send
          </button>
        )}
        {isSigner && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={remove}>
            {busy ? "Sign in your wallet" : "Take off the list"}
          </button>
        )}
      </div>
      {mine && !isMain && <p className="mt-2 text-[13px] text-mute">Signing is free. This wallet needs no MON.</p>}
      {sigs && next && (
        <p className="mt-2 text-[13px] text-mute">Send costs a small fee, paid by the wallet that presses it. {isSigner && !isMain && "Leave it to the main wallet, then this key needs no MON."}</p>
      )}
      {sigs && !next && <p className="mt-2 text-[13px] text-mute">Fully signed. It can be sent once #{String(w.tx.nonce - 1n)} is done.</p>}
    </li>
  );
}

function Signature({ ok, who }: { ok: boolean; who: string }) {
  return (
    <li className={`flex items-center gap-2 ${ok ? "text-ok" : "text-mute"}`}>
      {ok ? <Icon name="check" className="h-3.5 w-3.5" /> : <span className="mx-[3px] h-2 w-2 rounded-full ring-1 ring-line-strong" aria-hidden />}
      {ok ? `${who} signed` : `Waiting for the ${who.charAt(0).toLowerCase()}${who.slice(1)}`}
    </li>
  );
}
