"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { short } from "@/lib/config";
import { fmtDate, fmtDay, RULES, STATE, timeLeft, whyDefeated, type Proposal } from "@/lib/dao";
import { useActionLine } from "./Action";
import { VoteCard } from "./VoteCard";

const LOOK: Record<number, { pill: string; label: string }> = {
  [STATE.active]: { pill: "pill-simp", label: "Voting" },
  [STATE.passed]: { pill: "pill-ok", label: "Passed" },
  [STATE.defeated]: { pill: "pill-bad", label: "Not passed" },
  [STATE.canceled]: { pill: "", label: "Canceled" },
  [STATE.executed]: { pill: "pill-ok", label: "Carried out" },
  [STATE.expired]: { pill: "pill-warn", label: "Ran out of time" },
};

export function StatePill({ state }: { state: number }) {
  return <span className={`pill shrink-0 ${LOOK[state].pill}`}>{LOOK[state].label}</span>;
}

export function VoteBars({
  p,
  pending,
}: {
  p: Proposal;
  /** the vote on its way: its bar grows by one before the chain has it */
  pending?: boolean | null;
}) {
  const yes = p.forVotes + (pending === true ? 1 : 0);
  const no = p.againstVotes + (pending === false ? 1 : 0);
  const total = yes + no;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <div className="space-y-3 text-xs">
      <Row label="For" value={`${yes} · ${pct(yes)}%`} pct={pct(yes)} color="var(--ok)" flash={pending === true} />
      <Row label="Against" value={`${no} · ${pct(no)}%`} pct={pct(no)} color="var(--bad)" flash={pending === false} />
      <QuorumBar total={total} needed={RULES.quorum} />
    </div>
  );
}

/** how far a vote is from counting; past that point "20 of 11" would only puzzle */
export function QuorumBar({ total, needed }: { total: number; needed: number }) {
  const reached = total >= needed;
  return (
    <Row
      label={reached ? "Enough votes" : "Votes needed"}
      value={reached ? `${total} votes, ${needed} needed` : `${total} of ${needed}`}
      pct={Math.min(100, (total / needed) * 100)}
      color={reached ? "var(--gold)" : "var(--lav)"}
    />
  );
}

/** bar rendered at 0% first, then animates to target pct via CSS transition */
export function Row({ label, value, pct, color, flash }: { label: ReactNode; value: string; pct: number; color: string; flash?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            io.disconnect();
            break;
          }
        }
      },
      { rootMargin: "0px 0px -5% 0px", threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref}>
      <div className="mb-1 flex justify-between gap-4">
        <span className="min-w-0 text-dim [overflow-wrap:anywhere]">
          {label}
          {flash && <span className="ml-2 text-simp-2">· voting…</span>}
        </span>
        <span className="num shrink-0 text-text">{value}</span>
      </div>
      <div className="bar">
        <span style={{ width: visible ? `${pct}%` : "0%", background: color }} />
      </div>
    </div>
  );
}

function timing(p: Proposal): string {
  if (p.state === STATE.active) return timeLeft(p.end);
  if (p.state === STATE.passed) return `Passed, the signers have until ${fmtDay(p.end + RULES.carryOutDays * 86400)}`;
  if (p.state === STATE.executed) return `Carried out ${fmtDate(p.executedAt)}`;
  if (p.state === STATE.defeated) return whyDefeated(p);
  return p.state === STATE.canceled ? "Canceled before anyone voted" : `Ended ${fmtDate(p.end)}`;
}

export function ProposalCard({ p, wide }: { p: Proposal; wide?: boolean }) {
  const line = useActionLine(p.action);
  return (
    <VoteCard href={`/dao/${p.id}`} label={`#${p.id} · by ${short(p.proposer)}`} pill={<StatePill state={p.state} />} title={p.title} text={p.description} line={line} foot={timing(p)} wide={wide}>
      <VoteBars p={p} />
    </VoteCard>
  );
}
