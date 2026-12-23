"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount, useWriteContract, usePublicClient } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { DAO_ADDRESS, explorerAddress, explorerTx, short } from "@/lib/config";
import { dao, useDaoConfig, useProposal, useMyTokens, useReceipt, useUnusedTokens, deriveState, fmtDate, timeLeft } from "@/lib/dao";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { VoteBars, STATE_LABEL, statePill } from "@/components/dao/ProposalCard";
import { WalletButton } from "@/components/wallet/WalletButton";
import { Icon } from "@/components/Icon";
import { Reveal } from "@/components/motion";
import { toast } from "@/components/Toast";

/* each choice is an unlit deck key with a coloured legend. the one you picked
   latches: it stays down, backlit in its own colour, even once voting locks. */
const CHOICES = [
  { v: 1, label: "For", tone: "var(--ok)", rgb: "127 224 176" },
  { v: 0, label: "Against", tone: "var(--bad)", rgb: "255 122 92" },
  { v: 2, label: "Abstain", tone: "var(--gold-hi)", rgb: "217 168 69" },
] as const;

function latched(rgb: string, tone: string): React.CSSProperties {
  // mixed toward a neutral black, not the plum insert: green over plum goes grey
  const lit = `linear-gradient(180deg, color-mix(in oklab, rgb(${rgb}) 34%, #0b0709), color-mix(in oklab, rgb(${rgb}) 16%, #0b0709))`;
  // the tint rides on the backlight layer (::before): --insert must stay a single
  // layer, or the extra one would paint over the brass bezel
  return {
    "--insert": "var(--key-insert-unlit)",
    "--insert-hover": lit,
    "--key-glow": 1,
    "--bezel": "var(--key-bezel)",
    "--legend": tone,
    "--legend-hover": tone,
    "--skirt": "var(--key-skirt)",
    "--key-hi": `rgb(${rgb} / 0.3)`,
    "--key-press": 1,
    "--_spill": `0 0 18px -6px rgb(${rgb} / 0.55)`,
  } as React.CSSProperties;
}

export function ProposalView({ id }: { id: number }) {
  const cfg = useDaoConfig();
  const { data: p, isLoading, error } = useProposal(id);
  const quorum = cfg.data?.quorum ?? 0;
  const mounted = useMounted();
  const [pendingChoice, setPendingChoice] = useState<0 | 1 | 2 | null>(null);
  const [pendingHash, setPendingHash] = useState<string | null>(null);

  if (!mounted || isLoading) return <Wrap><p className="text-sm text-dim" role="status">Loading proposal…</p></Wrap>;
  // the server already 404s ids the DAO says don't exist; this is the chain not answering here
  if (error || !p)
    return (
      <Wrap>
        <Link href="/dao" className="link text-[14px]">All proposals</Link>
        <h1 className="t-h1 mt-3 text-[clamp(28px,4vw,40px)]">Proposal #{id}</h1>
        <p className="mt-3 text-sm text-bad" role="alert">Couldn’t load this proposal from Monad. Try again in a moment.</p>
      </Wrap>
    );

  const s = deriveState(p, quorum);
  return (
    <Wrap>
      <Link href="/dao" className="link text-[14px]">All proposals</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs text-mute">
            #{p.id} · by <a className="link mono" href={explorerAddress(p.proposer)} target="_blank" rel="noreferrer">{short(p.proposer)}</a>
          </div>
          <h1 className="t-h1 mt-2 text-[clamp(28px,4vw,40px)]">{p.title}</h1>
        </div>
        <span className={`pill ${statePill[s]}`}>{STATE_LABEL[s]}</span>
      </div>

      <div className="mt-2 text-xs text-mute">
        {fmtDate(p.start)} to {fmtDate(p.end)}
        {s === "active" && <b className="text-simp-2">, {timeLeft(p.end)}</b>}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-[1fr_340px]">
        <div className="glass whitespace-pre-wrap p-7 text-[16px] leading-[1.75] text-text/90">
          {p.description || <span className="text-mute">No description.</span>}
        </div>
        <div className="space-y-4">
          <div className="glass p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="t-h3 text-[17px]">Results</h3>
              {pendingHash && (
                <span className="pill pill-warn">Pending</span>
              )}
            </div>
            <VoteBars p={p} quorum={quorum} pendingChoice={pendingChoice} />
          </div>
          <VotePanel
            id={id}
            state={s}
            proposer={p.proposer}
            pendingChoice={pendingChoice}
            pendingHash={pendingHash}
            setPendingChoice={setPendingChoice}
            setPendingHash={setPendingHash}
          />
        </div>
      </div>
    </Wrap>
  );
}

function VotePanel({
  id,
  state,
  proposer,
  pendingChoice,
  pendingHash,
  setPendingChoice,
  setPendingHash,
}: {
  id: number;
  state: string;
  proposer: string;
  pendingChoice: 0 | 1 | 2 | null;
  pendingHash: string | null;
  setPendingChoice: (v: 0 | 1 | 2 | null) => void;
  setPendingHash: (h: string | null) => void;
}) {
  const { address, isConnected } = useAccount();
  const { session, isHolder } = useSession();
  const tokens = useMyTokens();
  const receipt = useReceipt(id);
  const unused = useUnusedTokens(id, tokens.data);
  const { writeContractAsync } = useWriteContract();
  const client = usePublicClient();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<number | "cancel" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const myChoice = receipt.data ? receipt.data - 1 : null; // 0 against, 1 for, 2 abstain
  const free = unused.data ?? [];
  const canVote = state === "active" && isHolder && free.length > 0;

  async function vote(v: 0 | 1 | 2) {
    setErr(null);
    setBusy(v);
    setPendingChoice(v);
    const label = ["against", "for", "abstain"][v];
    try {
      const hash = await writeContractAsync({
        ...dao,
        functionName: "castVote",
        args: [BigInt(id), v, free.map(BigInt)],
      });
      setPendingHash(hash);
      toast.info("Vote sent", `Your vote: ${label}. Waiting for confirmation.`);
      await client!.waitForTransactionReceipt({ hash });
      qc.invalidateQueries();
      toast.ok("Vote counted", `You voted ${label} on proposal #${id}.`);
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0];
      setErr(msg);
      toast.bad("Vote not counted", msg);
      setPendingChoice(null);
    } finally {
      setBusy(null);
      setPendingHash(null);
    }
  }

  async function cancel() {
    setErr(null);
    setBusy("cancel");
    try {
      const hash = await writeContractAsync({ ...dao, functionName: "cancel", args: [BigInt(id)] });
      toast.info("Cancellation sent", "Waiting for confirmation.");
      await client!.waitForTransactionReceipt({ hash });
      qc.invalidateQueries();
      toast.ok("Proposal canceled", `Proposal #${id} is now closed.`);
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0];
      setErr(msg);
      toast.bad("Proposal not canceled", msg);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="glass p-6">
      <h3 className="t-h3 mb-4 text-[17px]">Your vote</h3>

      {!isConnected || !session ? (
        <>
          <p className="mb-3 text-xs text-dim">Sign in with the wallet that holds your NFT to vote.</p>
          <WalletButton className="w-full" label="Sign in to vote" />
        </>
      ) : !isHolder ? (
        <p className="text-xs text-dim">This wallet holds no Simp Cult NFT.</p>
      ) : state !== "active" ? (
        <p className="text-xs text-dim">
          Voting is {state === "pending" ? "not open yet" : "closed"}.
          {myChoice !== null && (
            <> You voted <b className="text-text">{["against", "for", "abstain"][myChoice]}</b>.</>
          )}
        </p>
      ) : (
        <>
          <div className="mb-3 text-xs text-dim">
            You hold <b className="text-text">{tokens.data?.length ?? "…"}</b> NFT
            {(tokens.data?.length ?? 0) === 1 ? "" : "s"}
            {tokens.data && free.length !== tokens.data.length && (
              <> · {tokens.data.length - free.length} already voted</>
            )}
            {myChoice !== null && (
              <> · locked to <b className="text-text">{["against", "for", "abstain"][myChoice]}</b></>
            )}
          </div>
          <div className="grid gap-2.5">
            {CHOICES.map((c) => {
              const disabled = !canVote || busy !== null || (myChoice !== null && myChoice !== c.v);
              const isBusy = busy === c.v;
              const picked = myChoice === c.v || pendingChoice === c.v;
              return (
                <button
                  key={c.v}
                  disabled={disabled}
                  onClick={() => vote(c.v as 0 | 1 | 2)}
                  className="btn btn-ghost w-full"
                  style={picked ? latched(c.rgb, c.tone) : disabled ? undefined : ({ "--legend": c.tone } as React.CSSProperties)}
                  aria-label={`Vote ${c.label.toLowerCase()}`}
                  aria-pressed={picked}
                  aria-busy={isBusy}
                >
                  {isBusy ? (
                    <Icon name="spinner" />
                  ) : (
                    <>
                      {c.label}
                      {free.length > 0 && <span className="mono opacity-70">{free.length}</span>}
                    </>
                  )}
                </button>
              );
            })}
          </div>
          {free.length === 0 && tokens.data && tokens.data.length > 0 && (
            <p className="mt-3 text-xs text-ok">All your NFTs have voted on this proposal.</p>
          )}
          <p className="mt-3 text-[13px] text-mute">
            One transaction to <span className="mono">{short(DAO_ADDRESS)}</span>: castVote({id}, choice, your NFT ids). No approvals.
          </p>
        </>
      )}

      {pendingHash && (
        <a className="link mt-3 block text-xs" href={explorerTx(pendingHash)} target="_blank" rel="noreferrer">
          View transaction
        </a>
      )}
      {err && <p className="mt-3 text-xs text-bad">{err}</p>}

      {address && address.toLowerCase() === proposer.toLowerCase() && (state === "active" || state === "pending") && (
        <button className="btn btn-danger mt-4 w-full" onClick={cancel} disabled={busy !== null}>
          {busy === "cancel" ? <Icon name="spinner" /> : "Cancel proposal"}
        </button>
      )}
    </div>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return (
    <section className="page max-w-5xl">
      <Reveal>{children}</Reveal>
    </section>
  );
}
