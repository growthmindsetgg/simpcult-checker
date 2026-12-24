"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import type { Address } from "viem";
import { explorerAddress, short } from "@/lib/config";
import { RULES, STATE, useMyTokens, useProposals } from "@/lib/dao";
import { POLL_STATE } from "@/lib/poll-rules";
import { usePolls } from "@/lib/polls";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { PollCard } from "@/components/dao/PollCard";
import { ProposalCard } from "@/components/dao/ProposalCard";
import { WalletButton } from "@/components/wallet/WalletButton";
import { Reveal, Stagger, Item, Spotlight } from "@/components/motion";
import { PageHeader } from "@/components/PageHeader";
import { Balances } from "@/components/dao/Balances";
import { NewProposal } from "./NewProposal";
import type { ArchivedProposal } from "./page";

const TABS = { live: "Live", past: "Closed", archive: "Voting history" } as const;

/** `polls`: the contract for votes with their own answers, which may not be on Monad yet */
export function DaoHome({ dao, polls, archive }: { dao: Address | null | undefined; polls: Address | null; archive: ArchivedProposal[] }) {
  const [limit, setLimit] = useState(30);
  const { data, error } = useProposals(dao ?? null, limit);
  const own = usePolls(polls, limit);
  const { session } = useSession();
  // proposing is a transaction, so it needs a connected wallet that holds an NFT; being signed in is not enough
  const { isConnected } = useAccount();
  const { data: tokens } = useMyTokens();
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<"live" | "past" | "archive">(dao ? "live" : "archive");
  const mounted = useMounted();

  // both kinds in one list, the newest first ("active" is 0 in both contracts)
  const all = [
    ...(data?.list ?? []).map((p) => ({ start: p.start, live: p.state === STATE.active, card: <ProposalCard key={p.id} p={p} /> })),
    ...(own.data?.list ?? []).map((p) => ({ start: p.start, live: p.state === POLL_STATE.active, card: <PollCard key={`poll${p.id}`} p={p} /> })),
  ].sort((a, b) => b.start - a.start);
  const live = all.filter((v) => v.live).map((v) => v.card);
  const past = all.filter((v) => !v.live).map((v) => v.card);
  // two contracts to read: only say there is nothing once both have answered
  const known = !!data && (!polls || own.data !== undefined);
  const failed = !!error || !!own.error;
  const waiting = failed ? "Couldn’t read the proposals from Monad. Trying again by itself." : "Loading proposals…";
  const older = (data?.total ?? 0) > (data?.list.length ?? 0) || (own.data?.total ?? 0) > (own.data?.list.length ?? 0);

  return (
    <section className="page max-w-5xl">
      <PageHeader
        title="Simp DAO"
        lead="One wallet, one vote, for everyone who holds a Simp Cult NFT. Holders open proposals and decide them. Every vote is a Monad transaction, so the record can’t be edited."
        aside={
          // nothing to sign in for until voting opens (a "sign in to vote" key beside "not open yet" contradicts itself)
          !dao ? null : mounted && isConnected && tokens?.length ? (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              New proposal
            </button>
          ) : (
            <WalletButton label="Connect to vote" />
          )
        }
      />
      <Reveal>

      {/* opens by itself once the treasury owns the NFT contract (/treasury/setup) */}
      {!dao && (
        <div className="on-light mt-10 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 rounded-[var(--key-radius-xl)] bg-[var(--lav)] px-6 py-5 shadow-[0_24px_50px_-28px_rgba(14,9,28,0.8)]">
          <span className="t-caps text-[var(--lav-ink-2)]">{dao === null ? "Not open yet" : "Can’t reach Monad"}</span>
          <p className="text-[17px] font-medium leading-snug text-[var(--lav-ink)]">
            {dao === null
              ? "On-chain voting opens once the new treasury owns the NFT contract. Until then, here is every vote held on Telegram."
              : "Monad didn’t answer just now, so the on-chain votes can’t be shown. Reload the page in a moment. Here is every vote held on Telegram."}
          </p>
        </div>
      )}

      {dao && (
        <div className="num mt-8 flex flex-wrap gap-x-7 gap-y-2 text-[14px] text-mute">
          <span>Quorum <b className="text-dim">{RULES.quorum} votes</b></span>
          <span>To pass <b className="text-dim">more than half For</b></span>
          <span>Voting time <b className="text-dim">{RULES.votingDays} days</b></span>
          <span>Contract <a className="link mono" href={explorerAddress(dao)} target="_blank" rel="noreferrer">{short(dao)}</a></span>
          <Link className="link" href="/treasury">Treasury</Link>
        </div>
      )}

      </Reveal>

      <div className="segment mt-12 pointer-coarse:[&>button]:h-11" role="group" aria-label="Votes">
        {(["live", "past", "archive"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} data-active={tab === t} aria-pressed={tab === t}>
            {TABS[t]}
            {/* full strength: 0.7 white on the lit purple segment fell under 4.5:1 */}
            <span className="num opacity-100">{t === "live" ? live.length : t === "past" ? past.length : archive.length}</span>
          </button>
        ))}
      </div>

      {/* it fades in once, so cards that arrive later (the list loads after the page) need a new one or they stay invisible */}
      <Stagger key={[tab, ...(tab === "live" ? live : tab === "past" ? past : []).map((c) => c.key)].join()} className="mt-7 grid gap-5 md:grid-cols-2">
        {tab === "live" && (live.length ? live : <Empty text={dao === null ? "No proposals yet. They will appear here once voting opens." : !dao ? "Couldn’t read the proposals from Monad." : known ? "No live proposals right now." : waiting} />)}
        {tab === "past" && (past.length ? past : <Empty text={!dao || known ? "No proposals have closed yet." : waiting} />)}
        {tab === "archive" && (archive.length ? archive.map((a) => <ArchiveCard key={a.id} a={a} />) : <Empty text="Votes held before the on-chain DAO will be listed here." />)}
      </Stagger>

      {tab !== "archive" && !known && failed && (tab === "live" ? live : past).length > 0 && (
        <p className="mt-5 text-[14px] text-mute">Some proposals couldn’t be read from Monad. Trying again by itself.</p>
      )}

      {tab !== "archive" && older && (
        <button type="button" className="btn btn-ghost mt-7" onClick={() => setLimit(limit + 30)}>Show older proposals</button>
      )}

      <Balances />

      {dao && polls && <NewProposal dao={dao} polls={polls} pollsLive={own.data === undefined ? undefined : own.data !== null} open={creating} onClose={() => setCreating(false)} />}
      {!session && (
        <p className="mt-12 text-[14px] text-mute">
          Not signed in yet?{" "}
          <Link href="/join" className="link tap">
            Sign in and start earning
          </Link>
          .
        </p>
      )}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <Item className="col-span-full"><div className="rounded-[var(--r-lg)] border border-dashed border-line-strong px-6 py-12 text-center text-[16px] text-dim">{text}</div></Item>;
}

/** a vote held on Telegram before the on-chain DAO: the count, what won, and what is on record about it */
function ArchiveCard({ a }: { a: ArchivedProposal }) {
  const total = a.options.reduce((s, o) => s + o.votes, 0);
  const top = Math.max(...a.options.map((o) => o.votes));
  const facts = [
    `${total} votes`,
    a.open ? "still open when recorded" : a.until ? `live until ${a.until}` : null,
    a.by ? `posted by ${a.by}` : null,
    a.anonymous ? "anonymous poll" : null,
  ].filter(Boolean);
  return (
    <Item><Spotlight className="h-full"><article className="glass glass-hover h-full p-6" data-vote={a.id}>
      <p className="mono text-mute">{a.no ? `DAO vote ${a.no}` : "DAO vote"} · {archiveDate(a)}</p>
      <h3 className="t-h3 mt-2 text-[17px]">{a.title}</h3>
      <p className="mt-3"><span className="pill">{a.open ? "Leading" : "Result"}: {a.result}</span></p>
      <ul className="mt-5 space-y-3 text-[13px]">
        {a.options.map((o) => {
          const pct = total ? Math.round((o.votes / total) * 100) : 0;
          const won = o.votes === top;
          return (
            <li key={o.label}>
              <div className="mb-1 flex justify-between gap-4">
                <span className={won ? "font-semibold" : "text-dim"}>{o.label}</span>
                <span className={`num shrink-0 ${won ? "font-semibold" : "text-dim"}`}>{o.votes} · {pct}%</span>
              </div>
              <div className="bar"><span style={{ width: `${pct}%`, background: won ? "var(--gold)" : "var(--lav)" }} /></div>
            </li>
          );
        })}
      </ul>
      <p className="mt-5 text-[13px] leading-relaxed text-mute">{facts.join(" · ")}</p>
      {a.note && <p className="mt-2 text-[13px] leading-relaxed text-dim">{a.note}</p>}
      {a.link && <a className="link mt-4 inline-block text-xs" href={a.link} target="_blank" rel="noreferrer">Source</a>}
    </article></Spotlight></Item>
  );
}

/** the day it was posted as far as it's on record; a missing date is said, never guessed */
function archiveDate(a: ArchivedProposal): string {
  if (a.date) return new Date(`${a.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return a.dateText ?? "date not on record";
}
