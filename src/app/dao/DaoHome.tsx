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
import { Reveal, Stagger, Item } from "@/components/motion";
import { PageHeader } from "@/components/PageHeader";
import { Balances } from "@/components/dao/Balances";
import { CardWaiting } from "@/components/dao/Waiting";
import { NewProposal } from "./NewProposal";
import type { ArchivedProposal } from "./page";

const TABS = { live: "Live", past: "Closed", archive: "Voting history" } as const;

/** `polls`: the contract for votes with their own answers, which may not be on Monad yet */
export function DaoHome({ dao, polls, archive }: { dao: Address | null | undefined; polls: Address | null; archive: ArchivedProposal[] }) {
  const [limit, setLimit] = useState(30);
  const { data, errorUpdateCount } = useProposals(dao ?? null, limit);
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
    ...(data?.list ?? []).map((p) => ({ start: p.start, live: p.state === STATE.active, card: (wide: boolean) => <ProposalCard key={p.id} p={p} wide={wide} /> })),
    ...(own.data?.list ?? []).map((p) => ({ start: p.start, live: p.state === POLL_STATE.active, card: (wide: boolean) => <PollCard key={`poll${p.id}`} p={p} wide={wide} /> })),
  ].sort((a, b) => b.start - a.start);
  // a card that is alone takes the whole row
  const cards = (isLive: boolean) => all.filter((v) => v.live === isLive).map((v, _, { length }) => v.card(length === 1));
  const [live, past] = [cards(true), cards(false)];
  const here = tab === "live" ? live : tab === "past" ? past : [];
  // two contracts to read: only say there is nothing once both have answered
  const known = !!data && (!polls || own.data !== undefined);
  // a query forgets its error at every new try, so the count of them keeps the message standing
  const failed = (!data && errorUpdateCount > 0) || (!!polls && own.data === undefined && own.errorUpdateCount > 0);
  // no "0" that turns into a "1" a moment later
  const shown = (n: number) => n || (known || !dao ? 0 : "–");
  const waiting = failed ? <Empty text="Couldn’t read the proposals from Monad. Trying again by itself." /> : <Loading />;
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
          <span>Contract <a className="link mono tap" href={explorerAddress(dao)} target="_blank" rel="noreferrer">{short(dao)}</a></span>
          <Link className="link tap" href="/treasury">Treasury</Link>
        </div>
      )}

      </Reveal>

      <div className="segment mt-12 pointer-coarse:[&>button]:h-11" role="group" aria-label="Votes">
        {(["live", "past", "archive"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} data-active={tab === t} aria-pressed={tab === t}>
            {TABS[t]}
            {/* full strength: 0.7 white on the lit purple segment fell under 4.5:1 */}
            <span className="num min-w-[1ch] text-center opacity-100">{t === "archive" ? archive.length : shown((t === "live" ? live : past).length)}</span>
          </button>
        ))}
      </div>

      {/* it fades in once, so whatever arrives later (cards, or the word that there are none) needs a new one or it stays invisible */}
      <Stagger key={[tab, ...(here.length ? here.map((c) => c.key) : [known, failed])].join()} className="mt-7 grid gap-5 md:grid-cols-2">
        {tab === "live" && (live.length ? live : dao && !known ? waiting : <Empty text={dao ? "No live proposals right now." : dao === null ? "No proposals yet. They will appear here once voting opens." : "Couldn’t read the proposals from Monad."} />)}
        {tab === "past" && (past.length ? past : dao && !known ? waiting : <Empty text="No proposals have closed yet." />)}
        {tab === "archive" && (archive.length ? archive.map((a) => <ArchiveCard key={a.id} a={a} />) : <Empty text="Votes held before the on-chain DAO will be listed here." />)}
      </Stagger>

      {!known && failed && here.length > 0 && (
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

/** the cards' own places while the list is being read */
function Loading() {
  return (
    <>
      <p className="sr-only" role="status">Loading proposals…</p>
      <CardWaiting />
      <CardWaiting className="max-md:hidden" />
    </>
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
    <Item><article className="glass flex h-full flex-col p-6" data-vote={a.id}>
      <div className="flex min-h-[26px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="mono text-dim">{a.no ? `DAO vote ${a.no}` : "DAO vote"} · {archiveDate(a)}</span>
        <span className="pill">{a.open ? "Leading" : "Result"}: {a.result}</span>
      </div>
      <h3 className="t-h3 mt-2 text-[17px]">{a.title}</h3>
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
      <p className="mt-auto pt-5 text-[13px] leading-relaxed text-mute">{facts.join(" · ")}</p>
      {a.note && <p className="mt-2 text-[13px] leading-relaxed text-dim">{a.note}</p>}
      {a.link && <a className="link tap mt-4 self-start text-xs" href={a.link} target="_blank" rel="noreferrer">Source</a>}
    </article></Item>
  );
}

/** the day it was posted as far as it's on record; a missing date is said, never guessed */
function archiveDate(a: ArchivedProposal): string {
  if (a.date) return new Date(`${a.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return a.dateText ?? "date not on record";
}
