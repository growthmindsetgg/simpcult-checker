"use client";

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { isAddressEqual, type Address } from "viem";
import { useAccount } from "wagmi";
import { ActionDetails } from "@/components/dao/Action";
import { StatePill, VoteBars } from "@/components/dao/ProposalCard";
import { VoteColumns, VoteHead, VotePage, VoteText, VoteWaiting, When, WhoVoted } from "@/components/dao/VoteFrame";
import { useStanding, useSteps, VoteTerms } from "@/components/dao/voting";
import { Icon } from "@/components/Icon";
import { toast } from "@/components/Toast";
import { RULES, STATE, useDaoTx, useMyVote, useProposal, useVoters, whyDefeated, type Proposal } from "@/lib/dao";
import { KIND } from "@/lib/treasury/actions";
import { useMounted } from "@/lib/useMounted";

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

/** what stands over the action: what a vote asks for is not what it did */
const ACTION: Record<number, string> = {
  [STATE.active]: "If it passes",
  [STATE.passed]: "What happens now",
  [STATE.executed]: "What it did",
};

/** `first`: the proposal as the server read it, so the page is there at once; from then on the browser asks Monad itself */
export function ProposalView({ dao, id, first }: { dao: Address | null; id: number; first?: Parameters<typeof useProposal>[2] }) {
  const { data: p, errorUpdateCount, refetch } = useProposal(dao, id, first);
  const [pending, setPending] = useState<boolean | null>(null);

  // the server already 404s ids the DAO says don't exist; this is the chain not answering. The query forgets
  // its error at every new try, the count stays, so the message doesn't blink
  if (!dao || !p) return <VoteWaiting name={`Proposal #${id}`} failed={!dao || errorUpdateCount > 0} again={dao && refetch} />;

  return (
    <VotePage>
      <VoteHead name={`#${p.id}`} title={p.title} pill={<StatePill state={p.state} />} by={p.proposer} start={p.start} end={p.end} live={p.state === STATE.active} />
      <VoteColumns
        left={
          <>
            <VoteText text={p.description} />
            <div className="glass min-w-0 p-6 max-md:order-3">
              <h2 className="t-h3 mb-4 text-[17px]">{ACTION[p.state] ?? "What it asked for"}</h2>
              <ActionDetails a={p.action} />
            </div>
          </>
        }
        right={
          <>
            <div className="glass min-w-0 p-6 max-md:order-1">
              <h2 className="t-h3 mb-4 text-[17px]">Result</h2>
              <VoteBars p={p} pending={pending} />
              <p className="mt-4 text-[14px] leading-relaxed text-dim"><Outcome p={p} /></p>
            </div>
            <VotePanel dao={dao} p={p} pending={pending} setPending={setPending} />
          </>
        }
        below={<Voters dao={dao} p={p} />}
      />
    </VotePage>
  );
}

/** what the result means, and what comes next */
function Outcome({ p }: { p: Proposal }) {
  const treasury = <Link className="link" href="/treasury">treasury</Link>;
  if (p.state === STATE.active) return <>Passes with at least {RULES.quorum} votes and more For than Against when voting ends.</>;
  if (p.state === STATE.defeated) return <>{whyDefeated(p)}</>;
  if (p.state === STATE.canceled) return <>Its author took it back before anyone voted.</>;
  if (p.state === STATE.executed) return <>It passed, and the {treasury} marked it as carried out on <When t={p.executedAt} />.</>;
  if (p.state === STATE.expired) return <>It passed, but nobody carried it out within {RULES.carryOutDays} days, so it no longer counts.</>;
  return (
    <>
      It passed. {p.action.kind === KIND.decision ? "The signers mark it as done" : "The signers carry it out"} from the {treasury}, with two signatures, by{" "}
      <When t={p.end + RULES.carryOutDays * 86400} />.
    </>
  );
}

function Voters({ dao, p }: { dao: Address; p: Proposal }) {
  const total = p.forVotes + p.againstVotes;
  const { data, errorUpdateCount } = useVoters(dao, p.id, total);
  const votes = data?.map((v) => ({ voter: v.voter, said: <span className={v.support ? "text-ok" : "text-bad"}>{v.support ? "For" : "Against"}</span> }));
  return <WhoVoted total={total} votes={votes} failed={errorUpdateCount > 0} />;
}

function VotePanel({ dao, p, pending, setPending }: { dao: Address; p: Proposal; pending: boolean | null; setPending: (v: boolean | null) => void }) {
  const { address } = useAccount();
  const mounted = useMounted();
  const { data: me, error } = useMyVote(dao, p);
  const send = useDaoTx(dao);
  const { run, status } = useSteps();
  const [canceling, setCanceling] = useState(false);

  const open = p.state === STATE.active;
  const voted = me?.voted ? me.voted === 2 : null;
  const busy = pending !== null || canceling;
  const standing = useStanding({ open, me, error, picked: voted === null ? null : voted ? "For" : "Against" });

  const vote = async (yes: boolean, token: number) => {
    setPending(yes);
    await run(async (onHash) => {
      await send("castVote", [BigInt(p.id), yes, BigInt(token)], onHash);
      toast.ok("Vote counted", `You voted ${yes ? "For" : "Against"} on proposal #${p.id}.`);
    }, "Vote not counted");
    setPending(null);
  };
  const cancel = async () => {
    setCanceling(true);
    await run(async (onHash) => {
      await send("cancel", [BigInt(p.id)], onHash);
      toast.ok("Proposal canceled", `Proposal #${p.id} is now closed.`);
    }, "Proposal not canceled");
    setCanceling(false);
  };

  // once voting is over there is only something to say to somebody who voted
  if (!open && voted === null && !busy) return null;

  return (
    // whose vote it is only the browser knows: until then the card only keeps its place
    <div className={`glass min-w-0 p-6 max-md:order-4 ${mounted ? "" : "invisible"}`}>
      <h2 className="t-h3 mb-4 text-[17px]">Your vote</h2>
      {standing ?? (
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
                  onClick={() => vote(c.yes, me!.token!)}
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
            {voted === null ? <VoteTerms contract={dao} /> : `You voted ${voted ? "For" : "Against"}. Votes can’t be changed.`}
          </p>
        </>
      )}

      {status}

      {mounted && address && open && isAddressEqual(address, p.proposer) && p.forVotes + p.againstVotes === 0 && (
        <button type="button" className="btn btn-danger mt-4 w-full" onClick={cancel} disabled={busy}>
          {canceling ? <Icon name="spinner" /> : "Cancel proposal"}
        </button>
      )}
    </div>
  );
}
