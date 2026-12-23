"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { isAddressEqual, type Address } from "viem";
import { useAccount } from "wagmi";
import { ActionDetails } from "@/components/dao/Action";
import { StatePill, VoteBars } from "@/components/dao/ProposalCard";
import { WalletButton } from "@/components/wallet/WalletButton";
import { Icon } from "@/components/Icon";
import { Reveal } from "@/components/motion";
import { toast } from "@/components/Toast";
import { explorerAddress, explorerTx, short } from "@/lib/config";
import { fmtDate, RULES, STATE, timeLeft, useDaoTx, useMyVote, useProposal, useVoters, whyDefeated, type Proposal } from "@/lib/dao";
import { KIND } from "@/lib/treasury/actions";
import { StillGoing } from "@/lib/treasury/hooks";
import { useMounted } from "@/lib/useMounted";
import { humanError } from "@/lib/useSession";

/* each choice is an unlit deck key with a coloured legend. the one you picked
   latches: it stays down, backlit in its own colour, even once voting locks. */
const CHOICES = [
  { yes: true, label: "For", tone: "var(--ok)", rgb: "127 224 176" },
  { yes: false, label: "Against", tone: "var(--bad)", rgb: "255 122 92" },
] as const;

function latched(rgb: string, tone: string): CSSProperties {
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
  } as CSSProperties;
}

export function ProposalView({ dao, id }: { dao: Address | null; id: number }) {
  const { data: p, error } = useProposal(dao, id);
  const mounted = useMounted();
  const [pending, setPending] = useState<boolean | null>(null);

  // the server already 404s ids the DAO says don't exist; this is the chain not answering here
  if (!dao || (error && !p))
    return (
      <Wrap>
        <Link href="/dao" className="link text-[14px]">All proposals</Link>
        <h1 className="t-h1 mt-3 text-[clamp(28px,4vw,40px)]">Proposal #{id}</h1>
        <p className="mt-3 text-sm text-bad" role="alert">Couldn’t load this proposal from Monad. Try again in a moment.</p>
      </Wrap>
    );
  if (!mounted || !p) return <Wrap><p className="text-sm text-dim" role="status">Loading proposal…</p></Wrap>;

  return (
    <Wrap>
      <Link href="/dao" className="link text-[14px]">All proposals</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-mute">
            #{p.id} · by <a className="link mono" href={explorerAddress(p.proposer)} target="_blank" rel="noreferrer">{short(p.proposer)}</a>
          </div>
          <h1 className="t-h1 mt-2 text-[clamp(28px,4vw,40px)] [overflow-wrap:anywhere]">{p.title}</h1>
        </div>
        <StatePill state={p.state} />
      </div>

      <div className="mt-2 text-xs text-mute">
        {fmtDate(p.start)} to {fmtDate(p.end)}
        {p.state === STATE.active && <b className="text-simp-2">, {timeLeft(p.end)}</b>}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <div className="glass whitespace-pre-wrap p-7 text-[16px] leading-[1.75] text-text/90 [overflow-wrap:anywhere]">
            {p.description || <span className="text-mute">No description.</span>}
          </div>
          <div className="glass p-7">
            <h2 className="t-h3 mb-4 text-[17px]">If it passes</h2>
            <ActionDetails a={p.action} />
          </div>
          <Voters dao={dao} p={p} />
        </div>
        <div className="space-y-4">
          <div className="glass p-6">
            <h2 className="t-h3 mb-4 text-[17px]">Results</h2>
            <VoteBars p={p} pending={pending} />
            <p className="mt-4 text-[14px] leading-relaxed text-dim"><Outcome p={p} /></p>
          </div>
          <VotePanel dao={dao} p={p} pending={pending} setPending={setPending} />
        </div>
      </div>
    </Wrap>
  );
}

/** what the result means, and what comes next */
function Outcome({ p }: { p: Proposal }) {
  const treasury = <Link className="link" href="/treasury">treasury</Link>;
  if (p.state === STATE.active) return <>Passes with at least {RULES.quorum} votes and more For than Against when voting ends.</>;
  if (p.state === STATE.defeated) return <>{whyDefeated(p)}</>;
  if (p.state === STATE.canceled) return <>Its author took it back before anyone voted.</>;
  if (p.state === STATE.executed) return <>It passed, and the {treasury} marked it as carried out on {fmtDate(p.executedAt)}.</>;
  if (p.state === STATE.expired) return <>It passed, but nobody carried it out within {RULES.carryOutDays} days, so it no longer counts.</>;
  return (
    <>
      It passed. {p.action.kind === KIND.decision ? "The signers mark it as done" : "The signers carry it out"} from the {treasury}, with two signatures, by{" "}
      {fmtDate(p.end + RULES.carryOutDays * 86400)}.
    </>
  );
}

function Voters({ dao, p }: { dao: Address; p: Proposal }) {
  const total = p.forVotes + p.againstVotes;
  const { data } = useVoters(dao, p.id, total);
  if (!total) return null;
  return (
    <details className="glass p-7 text-[14px]">
      <summary className="tap cursor-pointer">Who voted <span className="num text-mute">{total}</span></summary>
      <ul className="mt-4 divide-y divide-line">
        {data?.map((v) => (
          <li key={v.voter} className="flex items-center justify-between gap-3 py-2">
            <a className="link mono min-w-0 truncate text-[13px]" href={explorerAddress(v.voter)} target="_blank" rel="noreferrer">{v.voter}</a>
            <span className={`shrink-0 ${v.support ? "text-ok" : "text-bad"}`}>{v.support ? "For" : "Against"}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function VotePanel({ dao, p, pending, setPending }: { dao: Address; p: Proposal; pending: boolean | null; setPending: (v: boolean | null) => void }) {
  const { address } = useAccount();
  const { data: me, error } = useMyVote(dao, p);
  const send = useDaoTx(dao);
  const [hash, setHash] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const open = p.state === STATE.active;
  const voted = me?.voted ? me.voted === 2 : null;
  const busy = pending !== null || canceling;

  async function run(work: () => Promise<unknown>, failed: string) {
    setErr(null);
    try {
      await work();
    } catch (e) {
      const why = humanError(e);
      setErr(why);
      if (e instanceof StillGoing) toast.info("Not confirmed yet", why);
      else toast.bad(failed, why);
    } finally {
      setPending(null);
      setCanceling(false);
      setHash(null);
    }
  }

  const vote = (yes: boolean, token: number) => {
    setPending(yes);
    return run(async () => {
      await send("castVote", [BigInt(p.id), yes, BigInt(token)], setHash);
      toast.ok("Vote counted", `You voted ${yes ? "For" : "Against"} on proposal #${p.id}.`);
    }, "Vote not counted");
  };
  const cancel = () => {
    setCanceling(true);
    return run(async () => {
      await send("cancel", [BigInt(p.id)], setHash);
      toast.ok("Proposal canceled", `Proposal #${p.id} is now closed.`);
    }, "Proposal not canceled");
  };

  return (
    <div className="glass p-6">
      <h2 className="t-h3 mb-4 text-[17px]">Your vote</h2>
      {!address ? (
        open ? (
          <>
            <p className="mb-3 text-[14px] text-dim">Connect the wallet that holds your NFT to vote.</p>
            <WalletButton className="w-full" label="Connect to vote" />
          </>
        ) : (
          <p className="text-[14px] text-dim">Voting is over.</p>
        )
      ) : !me ? (
        <p className="text-[14px] text-dim" role="status">{error ? "Couldn’t look up your NFTs. Reload the page to try again." : "Looking up your NFTs…"}</p>
      ) : !open ? (
        <p className="text-[14px] text-dim">Voting is over. {voted === null ? "This wallet didn’t vote." : <>You voted <b className="text-text">{voted ? "For" : "Against"}</b>.</>}</p>
      ) : voted === null && me.token === null ? (
        <p className="text-[14px] leading-relaxed text-dim">
          {me.holds ? "Your NFT arrived after this vote opened, so it counts from the next proposal on." : "This wallet holds no Simp Cult NFT. NFTs that are staked can’t vote."}
        </p>
      ) : (
        <>
          <div className="grid gap-2.5">
            {CHOICES.map((c) => {
              const picked = voted === c.yes || pending === c.yes;
              const disabled = busy || voted !== null;
              return (
                <button
                  key={c.label}
                  type="button"
                  disabled={disabled}
                  onClick={() => vote(c.yes, me.token!)}
                  className="btn btn-ghost w-full"
                  style={picked ? latched(c.rgb, c.tone) : disabled ? undefined : ({ "--legend": c.tone } as CSSProperties)}
                  aria-label={`Vote ${c.label.toLowerCase()}`}
                  aria-pressed={picked}
                  aria-busy={pending === c.yes}
                >
                  {pending === c.yes ? <Icon name="spinner" /> : c.label}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-mute">
            {voted === null
              ? "One wallet, one vote, however many NFTs you hold. It can’t be changed later. Your NFT stays where it is, and there is nothing to approve."
              : `You voted ${voted ? "For" : "Against"}. Votes can’t be changed.`}
          </p>
        </>
      )}

      {hash && (
        <a className="link mt-3 block text-xs" href={explorerTx(hash)} target="_blank" rel="noreferrer">
          View transaction
        </a>
      )}
      {err && <p className="mt-3 text-[14px] text-bad" role="alert">{err}</p>}

      {address && open && isAddressEqual(address, p.proposer) && p.forVotes + p.againstVotes === 0 && (
        <button type="button" className="btn btn-danger mt-4 w-full" onClick={cancel} disabled={busy}>
          {canceling ? <Icon name="spinner" /> : "Cancel proposal"}
        </button>
      )}
    </div>
  );
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <section className="page max-w-5xl">
      <Reveal>{children}</Reveal>
    </section>
  );
}
