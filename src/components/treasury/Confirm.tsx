"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddressEqual, type Address, type Hex, type TransactionReceipt } from "viem";
import { Icon } from "@/components/Icon";
import { ModalShell } from "@/components/motion";
import { toast } from "@/components/Toast";
import { explorerTx, NFT_ADDRESS } from "@/lib/config";
import { useVoteLines } from "@/lib/dao";
import { splitBatch, describe, worst, type Line } from "@/lib/treasury/actions";
import { checkCalls, checkTx, mon, type Tx } from "@/lib/treasury/check";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { StillGoing, useSigner } from "@/lib/treasury/hooks";
import { safeTxHash, type SafeTx } from "@/lib/treasury/safe";
import type { Token } from "@/lib/treasury/tokens";
import { humanError } from "@/lib/useSession";
import { Lines, Note } from "./Bits";

/** something the connected wallet is about to be asked for, shown in full first */
export type Ask =
  | {
      kind: "send";
      title: string;
      lines: Line[];
      /** the contract or wallet it goes to, in words */
      toName: string;
      tx: Tx;
      /** only this wallet can send it */
      from?: Address;
      done?: string;
      onDone?: (receipt: TransactionReceipt) => unknown;
    }
  | {
      kind: "sign";
      title: string;
      launch: Launch;
      state: TreasuryState;
      tx: SafeTx;
      tokens?: Token[];
      onDone?: () => unknown;
    };

export function Confirm({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  // the last one stays on screen while the window closes
  const [last, setLast] = useState<{ ask: Ask; n: number } | null>(null);
  if (ask && ask !== last?.ask) setLast({ ask, n: (last?.n ?? 0) + 1 });
  return (
    <ModalShell open={!!ask} onClose={onClose} className="max-w-lg" label={ask?.title ?? "Confirm"} sheet>
      {last && (last.ask.kind === "send" ? <Send key={last.n} ask={last.ask} onClose={onClose} /> : <Sign key={last.n} ask={last.ask} onClose={onClose} />)}
    </ModalShell>
  );
}

/** closes the window, unless this one is gone already and another has taken its place */
function useCloseMine(onClose: () => void) {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return () => {
    if (here.current) onClose();
  };
}

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-line py-2.5 text-[14px]">
      <dt className="text-mute">{name}</dt>
      <dd className="min-w-0 text-right text-text [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Send({ ask, onClose }: { ask: Extract<Ask, { kind: "send" }>; onClose: () => void }) {
  const { address, client, send, refresh } = useSigner();
  const close = useCloseMine(onClose);
  const [stage, setStage] = useState<"idle" | "wallet" | "mining">("idle");
  const [hash, setHash] = useState<Hex | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const wrong = !address || (ask.from && !isAddressEqual(ask.from, address));
  const { data: check, isFetching } = useQuery({
    queryKey: ["check", address, ask.tx.to, ask.tx.data, String(ask.tx.value ?? 0n)],
    queryFn: () => checkTx(client, address!, ask.tx),
    enabled: !wrong && stage === "idle",
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
  });

  async function go() {
    setErr(null);
    setStage("wallet");
    try {
      // once more at the last moment: the chain may have moved on while this was open
      const now = await checkTx(client, address!, ask.tx);
      if (!now.ok) throw new Error(now.why);
      const receipt = await send(ask.tx, now.gas, (h) => {
        setHash(h);
        setStage("mining");
      });
      toast.ok(ask.done ?? "Done", "It is on Monad now.");
      await ask.onDone?.(receipt);
      await refresh();
      close();
    } catch (e) {
      setErr(humanError(e));
      // still on its way: the button stays off, so nobody sends it twice
      if (!(e instanceof StillGoing)) setStage("idle");
      void refresh();
    }
  }

  return (
    <div>
      <h2 className="t-h2 pr-8 text-[24px]">{ask.title}</h2>
      <div className="mt-4">
        <Lines lines={ask.lines} />
      </div>
      <dl className="mt-5">
        <Row name="Goes to">
          {ask.toName}
          <span className="mono block break-all text-[12.5px] text-dim">{getAddress(ask.tx.to)}</span>
        </Row>
        <Row name="MON sent with it">{mon(ask.tx.value ?? 0n)} MON</Row>
        <Row name="Network fee">{check?.ok ? `about ${mon(check.fee)} MON` : "…"}</Row>
      </dl>
      <div className="mt-2 min-h-6" aria-live="polite">
        {wrong ? (
          <Note>{address ? "Switch to this wallet in your wallet app: " : "Connect this wallet: "}{ask.from ? <span className="mono break-all">{getAddress(ask.from)}</span> : "any wallet with a little MON"}</Note>
        ) : stage === "mining" ? (
          <p className="text-[14px] text-dim">
            Sent. Waiting for Monad…{" "}
            {hash && <a className="link" href={explorerTx(hash)} target="_blank" rel="noreferrer">See it on the explorer</a>}
          </p>
        ) : check === undefined ? (
          <p className="text-[14px] text-mute">Trying it on the live chain first…</p>
        ) : check.ok ? (
          <Note tone="ok">Tried on the live chain just now: it would go through.</Note>
        ) : (
          <Note tone="bad">{check.why}</Note>
        )}
        {err && <div className="mt-2"><Note tone={stage === "mining" ? "warn" : "bad"}>{err}</Note></div>}
      </div>
      <div className="mt-5 flex gap-3">
        <button type="button" className="btn btn-primary flex-1" disabled={wrong || !check?.ok || stage !== "idle" || (isFetching && !check)} onClick={go}>
          {stage !== "idle" && <Icon name="spinner" className="h-4 w-4 animate-spin" />}
          {stage === "wallet" ? "Confirm in your wallet" : stage === "mining" ? "Waiting for Monad" : "Continue in wallet"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{stage === "mining" ? "Close" : "Cancel"}</button>
      </div>
    </div>
  );
}

function Sign({ ask, onClose }: { ask: Extract<Ask, { kind: "sign" }>; onClose: () => void }) {
  const { launch, state, tx } = ask;
  const { address, client, signTreasuryTx } = useSigner();
  const close = useCloseMine(onClose);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hash = safeTxHash(launch.treasury, tx);
  const about = { ...launch, nft: NFT_ADDRESS, mainWallet: state.mainWallet, tokens: ask.tokens };
  const votes = useVoteLines(tx, about);
  const lines = [...describe(tx, about), ...votes.lines];
  const bad = worst(lines) === "danger";
  const isSigner = !!address && state.owners.some((o) => isAddressEqual(o, address));
  // later ones may rest on the ones before them, so only the next one has to work already
  const next = tx.nonce === state.nonce;
  const { data: why } = useQuery({
    queryKey: ["checkCalls", hash],
    queryFn: async () => {
      const calls = tx.operation ? splitBatch(tx.data) : [tx];
      return calls ? checkCalls(client, launch, calls) : "This is not a list of plain calls.";
    },
    staleTime: 0,
    gcTime: 0,
  });

  async function go() {
    setErr(null);
    setBusy(true);
    try {
      await signTreasuryTx(launch, tx);
      toast.ok("Signed", "Nothing moves until the other signature is there too and someone sends it.");
      await ask.onDone?.();
      close();
    } catch (e) {
      setErr(humanError(e));
      setBusy(false);
    }
  }

  return (
    <div>
      <h2 className="t-h2 pr-8 text-[24px]">{ask.title}</h2>
      <p className="mt-2 text-[14px] text-mute">Treasury transaction #{String(tx.nonce)}. Signing is free and moves nothing yet.</p>
      <div className="mt-4">
        <Lines lines={lines} />
      </div>
      <dl className="mt-5">
        <Row name="Treasury"><span className="mono break-all text-[12.5px]">{getAddress(launch.treasury)}</span></Row>
        <Row name="Transaction hash"><span className="mono break-all text-[12.5px]">{hash}</span></Row>
      </dl>
      <p className="text-[13px] text-mute">Your wallet should show the same treasury address. A hardware wallet shows the hash too.</p>
      <div className="mt-3 min-h-6" aria-live="polite">
        {!isSigner ? (
          <Note>Switch to one of the treasury&apos;s signers in your wallet app.</Note>
        ) : why === undefined || votes.checking ? (
          <p className="text-[14px] text-mute">{votes.checking ? "Comparing it with the vote…" : "Trying it on the live chain first…"}</p>
        ) : why === null ? (
          <Note tone="ok">Tried on the live chain just now: it would work.</Note>
        ) : (
          <Note tone={next ? "bad" : "warn"}>{why}{!next && " It may work once the ones before it are done."}</Note>
        )}
        {err && <div className="mt-2"><Note tone="bad">{err}</Note></div>}
      </div>
      {bad && (
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-[14px] text-bad">
          <input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          I read the red lines, I know what they do, and I want this.
        </label>
      )}
      <div className="mt-5 flex gap-3">
        <button type="button" className="btn btn-primary flex-1" disabled={busy || !isSigner || why === undefined || votes.checking || (next && why !== null) || (bad && !sure)} onClick={go}>
          {busy && <Icon name="spinner" className="h-4 w-4 animate-spin" />}
          {busy ? "Sign in your wallet" : "Sign"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
