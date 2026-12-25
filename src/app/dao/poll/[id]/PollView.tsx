"use client";

import { useState } from "react";
import { isAddressEqual, type Address } from "viem";
import { useAccount } from "wagmi";
import { AnswerBar, PollPill } from "@/components/dao/PollCard";
import { QuorumBar } from "@/components/dao/ProposalCard";
import { VoteColumns, VoteHead, VotePage, VoteText, VoteWaiting, WhoVoted } from "@/components/dao/VoteFrame";
import { useStanding, useSteps, VoteTerms } from "@/components/dao/voting";
import { leader } from "@/components/dao/words";
import { Icon } from "@/components/Icon";
import { toast } from "@/components/Toast";
import { useMyVote } from "@/lib/dao";
import { POLL_RULES, POLL_STATE, ranked, whyNoResult, type Poll } from "@/lib/poll-rules";
import { usePoll, usePollTx, usePollVoters } from "@/lib/polls";
import { useMounted } from "@/lib/useMounted";

/** `polls`: the polls contract, null when Monad couldn't say which DAO there is. `first`: the poll as the server read it */
export function PollView({ polls, id, first }: { polls: Address | null; id: number; first?: Parameters<typeof usePoll>[2] }) {
  const { data: p, errorUpdateCount, refetch } = usePoll(polls, id, first);

  // the server already 404s ids the contract says don't exist; this is the chain not answering (see ProposalView)
  if (!polls || !p) return <VoteWaiting name={`Poll #${id}`} failed={!polls || errorUpdateCount > 0} again={polls && refetch} />;

  const open = p.state === POLL_STATE.active;
  const ahead = open && leader(p);
  return (
    <VotePage>
      <VoteHead name={`Poll #${p.id}`} title={p.title} pill={<PollPill state={p.state} />} by={p.proposer} start={p.start} end={p.end} live={open} />
      <VoteColumns
        left={
          <>
            {p.description && <VoteText text={p.description} />}
            <Answers polls={polls} p={p} />
          </>
        }
        right={
          <div className="glass min-w-0 p-6 text-xs max-md:order-1">
            <h2 className="t-h3 mb-4 text-[17px]">Result</h2>
            {ahead && <p className="mb-4 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{ahead}</p>}
            <QuorumBar total={p.total} needed={POLL_RULES.quorum} />
            <p className="mt-4 text-[14px] leading-relaxed text-dim [overflow-wrap:anywhere]"><Outcome p={p} /></p>
          </div>
        }
        below={<Voters polls={polls} p={p} />}
      />
    </VotePage>
  );
}

function Outcome({ p }: { p: Poll }) {
  if (p.state === POLL_STATE.active)
    return <>The answer with the most votes wins when voting ends, if at least {POLL_RULES.quorum} votes are in. A tie at the top decides nothing.</>;
  if (p.state === POLL_STATE.canceled) return <>Its author took it back before anyone voted.</>;
  if (p.winner === null) return <>{whyNoResult(p)}</>;
  return <>Decided: <b className="text-text">{p.answers[p.winner].name}</b>, with {p.answers[p.winner].votes} of {p.total} votes.</>;
}

/** the answers with their votes; pick one and its key appears right under it, because a vote can't be taken back */
function Answers({ polls, p }: { polls: Address; p: Poll }) {
  const { address } = useAccount();
  const mounted = useMounted();
  const { data: me, error } = useMyVote(polls, p);
  const send = usePollTx(polls);
  const { run, status } = useSteps();
  const [pick, setPick] = useState<number | null>(null);
  const [doing, setDoing] = useState<"vote" | "cancel" | null>(null);

  const open = p.state === POLL_STATE.active;
  const voted = me?.voted ? me.voted - 1 : null;
  const standing = useStanding({ open, me, error, picked: voted === null ? null : (p.answers[voted]?.name ?? null) });
  const mayVote = open && !standing && voted === null;
  // in the order they were written while people choose, so no answer moves away under a finger
  const list = open ? p.answers.map((a, i) => ({ ...a, i })) : ranked(p);

  const vote = async (i: number) => {
    setDoing("vote");
    await run(async (onHash) => {
      await send("vote", [BigInt(p.id), BigInt(i), BigInt(me!.token!)], onHash);
      toast.ok("Vote counted", `You voted “${p.answers[i].name}” in poll #${p.id}.`);
    }, "Vote not counted");
    setDoing(null);
  };
  const cancel = async () => {
    setDoing("cancel");
    await run(async (onHash) => {
      await send("cancel", [BigInt(p.id)], onHash);
      toast.ok("Poll canceled", `Poll #${p.id} is now closed.`);
    }, "Poll not canceled");
    setDoing(null);
  };

  return (
    <div className="glass min-w-0 p-6 max-md:order-3">
      <h2 className="t-h3 mb-4 text-[17px]">{p.answers.length} answers</h2>
      {(open || voted !== null) && (
        // whose vote it is only the browser knows: until then this only keeps its place
        <div className={`mb-5 ${mounted ? "" : "invisible"}`}>
          {standing ?? (
            <p className="text-[14px] leading-relaxed text-dim [overflow-wrap:anywhere]">
              {voted === null ? <>Pick one answer. <VoteTerms contract={polls} /></> : <>You voted <b className="text-text">{p.answers[voted]?.name}</b>. Votes can’t be changed.</>}
            </p>
          )}
          {status}
        </div>
      )}
      <ul className="space-y-2.5 text-[14px]">
        {list.map(({ i, name }) => {
          const on = mayVote && pick === i;
          return (
            <li key={i} data-on={on || voted === i} className="rounded-lg border border-line data-[on=true]:border-[var(--gold-hi)]">
              {mayVote ? (
                <label className="flex cursor-pointer items-center gap-3.5 px-4 py-3">
                  <input type="radio" name="answer" className="size-4 shrink-0 accent-[var(--gold-hi)]" checked={on} disabled={doing !== null} onChange={() => setPick(i)} aria-label={name} />
                  <span className="min-w-0 flex-1"><AnswerBar p={p} i={i} flash={on && doing === "vote"} /></span>
                </label>
              ) : (
                <div className="px-4 py-3"><AnswerBar p={p} i={i} /></div>
              )}
              {on && (
                <div className="px-4 pb-4">
                  <button type="button" className="btn btn-primary w-full" disabled={doing !== null} aria-busy={doing === "vote"} onClick={() => vote(i)}>
                    {doing === "vote" ? <Icon name="spinner" /> : "Vote for this answer"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {mounted && address && open && isAddressEqual(address, p.proposer) && p.total === 0 && (
        <button type="button" className="btn btn-danger mt-5 w-full" onClick={cancel} disabled={doing !== null}>
          {doing === "cancel" ? <Icon name="spinner" /> : "Cancel poll"}
        </button>
      )}
    </div>
  );
}

function Voters({ polls, p }: { polls: Address; p: Poll }) {
  const { data, errorUpdateCount } = usePollVoters(polls, p.id, p.total);
  const votes = data?.map((v) => ({ voter: v.voter, said: <span className="max-w-[55%] py-2 text-right [overflow-wrap:anywhere]">{p.answers[v.answer]?.name}</span> }));
  return <WhoVoted total={p.total} votes={votes} failed={errorUpdateCount > 0} />;
}
