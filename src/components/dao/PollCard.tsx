"use client";

import Link from "next/link";
import { Item, Spotlight } from "@/components/motion";
import { short } from "@/lib/config";
import { fmtDate, timeLeft } from "@/lib/dao";
import { POLL_RULES, POLL_STATE, ranked, top, whyNoResult, type Poll } from "@/lib/poll-rules";
import { Row } from "./ProposalCard";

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

export function QuorumBar({ total }: { total: number }) {
  const reached = total >= POLL_RULES.quorum;
  return (
    <Row
      label={reached ? "Enough votes" : "Votes needed"}
      value={`${total} of ${POLL_RULES.quorum}`}
      pct={Math.min(100, (total / POLL_RULES.quorum) * 100)}
      color={reached ? "var(--gold)" : "var(--lav)"}
    />
  );
}

/** answers a card has room for */
const SHOWN = 4;

function timing(p: Poll): string {
  if (p.state === POLL_STATE.active) return timeLeft(p.end);
  if (p.state === POLL_STATE.canceled) return "Canceled before anyone voted";
  return p.state === POLL_STATE.noResult ? whyNoResult(p) : `Ended ${fmtDate(p.end)}`;
}

/** a vote with its own answers, in the list on /dao */
export function PollCard({ p }: { p: Poll }) {
  const list = ranked(p);
  const shown = list.length > SHOWN ? list.slice(0, SHOWN - 1) : list;
  return (
    <Item className="h-full">
      <Spotlight className="h-full">
        <Link href={`/dao/poll/${p.id}`} className="glass glass-hover flex h-full flex-col p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="mono text-mute">
                Poll #{p.id} · by {short(p.proposer)}
              </div>
              <h3 className="t-h3 mt-2 text-[17px] [overflow-wrap:anywhere]">{p.title}</h3>
            </div>
            <PollPill state={p.state} />
          </div>
          <p className="mt-3 line-clamp-2 text-[15px] leading-relaxed text-dim [overflow-wrap:anywhere]">{p.description}</p>
          <div className="mt-6 flex-1 space-y-3 text-xs">
            {shown.map((a) => (
              <AnswerBar key={a.i} p={p} i={a.i} />
            ))}
            {shown.length < list.length && <p className="text-mute">and {list.length - shown.length} more answers</p>}
            <QuorumBar total={p.total} />
          </div>
          <div className="mt-4 text-xs text-mute">{timing(p)}</div>
        </Link>
      </Spotlight>
    </Item>
  );
}
