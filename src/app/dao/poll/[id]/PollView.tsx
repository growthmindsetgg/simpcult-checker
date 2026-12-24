"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { isAddressEqual, type Address } from "viem";
import { useAccount } from "wagmi";
import { AnswerBar, PollPill, QuorumBar } from "@/components/dao/PollCard";
import { useStanding, useSteps, VoteTerms } from "@/components/dao/voting";
import { Icon } from "@/components/Icon";
import { Reveal } from "@/components/motion";
import { toast } from "@/components/Toast";
import { explorerAddress, short } from "@/lib/config";
import { fmtDate, timeLeft, useMyVote } from "@/lib/dao";
import { POLL_RULES, POLL_STATE, ranked, whyNoResult, type Poll } from "@/lib/poll-rules";
import { usePoll, usePollTx, usePollVoters } from "@/lib/polls";
import { useMounted } from "@/lib/useMounted";

/** `polls`: the polls contract, null when Monad couldn't say which DAO there is */
export function PollView({ polls, id }: { polls: Address | null; id: number }) {
  const { data: p, error } = usePoll(polls, id);
  const mounted = useMounted();
  const back = <Link href="/dao" className="link text-[14px]">All proposals</Link>;

  // the server already 404s ids the contract says don't exist; this is the chain not answering here
  if (!polls || (error && !p))
    return (
      <Wrap>
        {back}
        <h1 className="t-h1 mt-3 text-[clamp(28px,4vw,40px)]">Poll #{id}</h1>
        <p className="mt-3 text-sm text-bad" role="alert">Couldn’t load this poll from Monad. Try again in a moment.</p>
      </Wrap>
    );
  if (!mounted || !p) return <Wrap><p className="text-sm text-dim" role="status">Loading poll…</p></Wrap>;

  return (
    <Wrap>
      {back}
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-mute">
            Poll #{p.id} · by <a className="link mono" href={explorerAddress(p.proposer)} target="_blank" rel="noreferrer">{short(p.proposer)}</a>
          </div>
          <h1 className="t-h1 mt-2 text-[clamp(28px,4vw,40px)] [overflow-wrap:anywhere]">{p.title}</h1>
        </div>
        <PollPill state={p.state} />
      </div>

      <div className="mt-2 text-xs text-mute">
        {fmtDate(p.start)} to {fmtDate(p.end)}
        {p.state === POLL_STATE.active && <b className="text-simp-2">, {timeLeft(p.end)}</b>}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          {p.description && <div className="glass whitespace-pre-wrap p-7 text-[16px] leading-[1.75] text-text/90 [overflow-wrap:anywhere]">{p.description}</div>}
          <Answers polls={polls} p={p} />
          <Voters polls={polls} p={p} />
        </div>
        <div className="glass self-start p-6 text-xs">
          <h2 className="t-h3 mb-4 text-[17px]">Result</h2>
          <QuorumBar total={p.total} />
          <p className="mt-4 text-[14px] leading-relaxed text-dim [overflow-wrap:anywhere]"><Outcome p={p} /></p>
        </div>
      </div>
    </Wrap>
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
  const { data: me, error } = useMyVote(polls, p);
  const send = usePollTx(polls);
  const { run, status } = useSteps();
  const [pick, setPick] = useState<number | null>(null);
  const [doing, setDoing] = useState<"vote" | "cancel" | null>(null);

  const open = p.state === POLL_STATE.active;
  const voted = me?.voted ? me.voted - 1 : null;
  const standing = useStanding({ open, me, error, picked: voted === null ? null : (p.answers[voted]?.name ?? null) });
  const mayVote = !standing && voted === null;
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
    <div className="glass p-6 sm:p-7">
      <h2 className="t-h3 mb-4 text-[17px]">{p.answers.length} answers</h2>
      <div className="mb-5">
        {standing ?? (
          <p className="text-[14px] leading-relaxed text-dim [overflow-wrap:anywhere]">
            {voted === null ? <>Pick one answer. <VoteTerms contract={polls} /></> : <>You voted <b className="text-text">{p.answers[voted]?.name}</b>. Votes can’t be changed.</>}
          </p>
        )}
        {status}
      </div>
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
      {address && open && isAddressEqual(address, p.proposer) && p.total === 0 && (
        <button type="button" className="btn btn-danger mt-5 w-full" onClick={cancel} disabled={doing !== null}>
          {doing === "cancel" ? <Icon name="spinner" /> : "Cancel poll"}
        </button>
      )}
    </div>
  );
}

function Voters({ polls, p }: { polls: Address; p: Poll }) {
  const { data } = usePollVoters(polls, p.id, p.total);
  if (!p.total) return null;
  return (
    <details className="glass p-7 text-[14px]">
      <summary className="tap cursor-pointer">Who voted <span className="num text-mute">{p.total}</span></summary>
      <ul className="mt-4 divide-y divide-line">
        {data?.map((v) => (
          <li key={v.voter} className="flex items-center justify-between gap-3 py-2">
            <a className="link mono min-w-0 flex-1 truncate text-[13px]" href={explorerAddress(v.voter)} target="_blank" rel="noreferrer">{v.voter}</a>
            <span className="max-w-[55%] text-right [overflow-wrap:anywhere]">{p.answers[v.answer]?.name}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <section className="page max-w-5xl">
      <Reveal>{children}</Reveal>
    </section>
  );
}
