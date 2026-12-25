"use client";

import { short } from "@/lib/config";
import { fmtDate, timeLeft } from "@/lib/dao";
import { POLL_RULES, POLL_STATE, ranked, top, whyNoResult, type Poll } from "@/lib/poll-rules";
import { QuorumBar, Row } from "./ProposalCard";
import { VoteCard } from "./VoteCard";

const LOOK: Record<number, { pill: string; label: string }> = {
  [POLL_STATE.active]: { pill: "pill-simp", label: "Voting" },
  [POLL_STATE.decided]: { pill: "pill-ok", label: "Decided" },
  [POLL_STATE.noResult]: { pill: "pill-bad", label: "Not decided" },
  [POLL_STATE.canceled]: { pill: "", label: "Canceled" },
};

export function PollPill({ state }: { state: number }) {
  return <span className={`pill shrink-0 ${LOOK[state].pill}`}>{LOOK[state].label}</span>;
}

/** one answer with its bar; gold for the one that is ahead, or that won */
export function AnswerBar({ p, i, flash }: { p: Poll; i: number; flash?: boolean }) {
  const { name, votes } = p.answers[i];
  const pct = p.total ? Math.round((votes / p.total) * 100) : 0;
  const ahead = votes > 0 && (p.winner === null ? votes === top(p) : p.winner === i);
  return <Row label={ahead ? <b className="text-text">{name}</b> : name} value={`${votes} · ${pct}%`} pct={pct} color={ahead ? "var(--gold)" : "var(--lav)"} flash={flash} />;
}

/** answers a card has room for */
const SHOWN = 4;

function timing(p: Poll): string {
  if (p.state === POLL_STATE.active) return timeLeft(p.end);
  if (p.state === POLL_STATE.canceled) return "Canceled before anyone voted";
  return p.state === POLL_STATE.noResult ? whyNoResult(p) : `Ended ${fmtDate(p.end)}`;
}

/** a vote with its own answers, in the list on /dao */
export function PollCard({ p, wide }: { p: Poll; wide?: boolean }) {
  const list = ranked(p);
  const shown = list.length > SHOWN ? list.slice(0, SHOWN - 1) : list;
  return (
    <VoteCard href={`/dao/poll/${p.id}`} label={`Poll #${p.id} · by ${short(p.proposer)}`} pill={<PollPill state={p.state} />} title={p.title} text={p.description} foot={timing(p)} wide={wide}>
      {shown.map((a) => (
        <AnswerBar key={a.i} p={p} i={a.i} />
      ))}
      {shown.length < list.length && <p className="text-mute">and {list.length - shown.length} more answers</p>}
      <QuorumBar total={p.total} needed={POLL_RULES.quorum} />
    </VoteCard>
  );
}
