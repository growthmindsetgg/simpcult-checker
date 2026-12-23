"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { DAO_ADDRESS, DAO_DEPLOYED, explorerAddress, short } from "@/lib/config";
import { useDaoConfig, useProposals, deriveState } from "@/lib/dao";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { ProposalCard } from "@/components/dao/ProposalCard";
import { WalletButton } from "@/components/wallet/WalletButton";
import { Reveal, Stagger, Item, Spotlight } from "@/components/motion";
import { PageHeader } from "@/components/PageHeader";
import { NewProposal } from "./NewProposal";
import type { ArchivedProposal } from "./page";

const TABS = { live: "Live", past: "Closed", archive: "Voting history" } as const;

export function DaoHome({ archive }: { archive: ArchivedProposal[] }) {
  const cfg = useDaoConfig();
  const props = useProposals(cfg.data?.count);
  const { session, isHolder } = useSession();
  // a server session alone (the walletless "send a transaction" sign-in) cannot propose: that needs a connected wallet
  const { isConnected } = useAccount();
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<"live" | "past" | "archive">(DAO_DEPLOYED ? "live" : "archive");
  const mounted = useMounted();

  const quorum = cfg.data?.quorum ?? 0;
  const all = props.data ?? [];
  const live = all.filter((p) => ["active", "pending"].includes(deriveState(p, quorum)));
  const past = all.filter((p) => !["active", "pending"].includes(deriveState(p, quorum)));

  return (
    <section className="page max-w-5xl">
      <PageHeader
        title="Simp DAO"
        lead="One NFT, one vote. Holders open proposals, holders decide. Every vote is a Monad transaction, so nobody edits history."
        aside={
          // nothing to sign in for until voting opens (a "sign in to vote" key beside "not open yet" contradicts itself)
          !DAO_DEPLOYED ? null : mounted && session && isHolder && isConnected ? (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              New proposal
            </button>
          ) : (
            <WalletButton label="Sign in to vote" />
          )
        }
      />
      <Reveal>

      {/* not live yet. to go live: deploy contracts/SimpDAO.sol and set NEXT_PUBLIC_DAO_ADDRESS;
          proposals then show up here on their own. */}
      {!DAO_DEPLOYED && (
        <div className="on-light mt-10 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 rounded-[var(--key-radius-xl)] bg-[var(--lav)] px-6 py-5 shadow-[0_24px_50px_-28px_rgba(14,9,28,0.8)]">
          <span className="t-caps text-[var(--lav-ink-2)]">Not open yet</span>
          <p className="font-serif text-[19px] italic leading-snug text-[var(--lav-ink)]">
            On-chain voting opens when the DAO contract goes live on Monad. Until then, here is every vote held on Telegram.
          </p>
        </div>
      )}

      {DAO_DEPLOYED && cfg.data && cfg.data.period > 0 && (
        <div className="mono mt-8 flex flex-wrap gap-x-7 gap-y-2 text-[12.5px] text-mute">
          <span>Quorum <b className="text-dim">{cfg.data.quorum} votes</b></span>
          <span>Voting period <b className="text-dim">{Math.round(cfg.data.period / 3600)}h</b></span>
          <span>To propose <b className="text-dim">≥ {cfg.data.threshold} nft</b></span>
          <span>Contract <a className="link mono" href={explorerAddress(DAO_ADDRESS)} target="_blank" rel="noreferrer">{short(DAO_ADDRESS)}</a></span>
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

      <Stagger key={tab} className="mt-7 grid gap-5 md:grid-cols-2">
        {tab === "live" && (live.length ? live.map((p) => <ProposalCard key={p.id} p={p} quorum={quorum} />) : <Empty text={!DAO_DEPLOYED ? "No proposals yet. They’ll show here once voting opens." : !mounted || props.isLoading ? "Loading proposals…" : "No live proposals right now."} />)}
        {tab === "past" && (past.length ? past.map((p) => <ProposalCard key={p.id} p={p} quorum={quorum} />) : <Empty text="Nothing has closed yet." />)}
        {tab === "archive" && (archive.length ? archive.map((a) => <ArchiveCard key={a.id} a={a} />) : <Empty text="Votes held before the on-chain DAO will be listed here." />)}
      </Stagger>

      <NewProposal open={creating} onClose={() => setCreating(false)} />
      {!session && (
        <p className="mt-12 text-[13px] text-mute">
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
  return <Item className="col-span-full"><div className="rounded-[var(--r-lg)] border border-dashed border-line-strong px-6 py-12 text-center font-serif text-[19px] italic text-dim">{text}</div></Item>;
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
      {a.link && <a className="link mt-4 inline-block text-xs" href={a.link} target="_blank" rel="noreferrer">source</a>}
    </article></Spotlight></Item>
  );
}

/** the day it was posted as far as it's on record; a missing date is said, never guessed */
function archiveDate(a: ArchivedProposal): string {
  if (a.date) return new Date(`${a.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return a.dateText ?? "date not on record";
}
