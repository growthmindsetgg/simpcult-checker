"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import type { Address } from "viem";
import { explorerAddress, short } from "@/lib/config";
import { fmtDate, timeLeft } from "@/lib/dao";
import { useMounted } from "@/lib/useMounted";
import { Blank } from "./Waiting";
import { phoneLines } from "./words";

/* What the page of a proposal and the page of a poll have in common. */

export function VotePage({ children }: { children: ReactNode }) {
  return (
    <section className="page max-w-5xl">
      <Link href="/dao" className="link tap relative z-10 text-[14px]">All proposals</Link>
      {children}
    </section>
  );
}

const TITLE = "t-h1 mt-2 text-[clamp(28px,4vw,40px)] [overflow-wrap:anywhere]";

export function VoteHead({ name, title, pill, by, start, end, live }: { name: string; title: string; pill: ReactNode; by: Address; start: number; end: number; live: boolean }) {
  const mounted = useMounted();
  return (
    <header>
      <div className="mt-3 flex min-h-[26px] flex-wrap items-center justify-between gap-3 text-xs text-mute">
        <span>
          {name} · by <a className="link mono tap" href={explorerAddress(by)} target="_blank" rel="noreferrer">{short(by)}</a>
        </span>
        {pill}
      </div>
      <h1 className={TITLE}>{title}</h1>
      {/* in the reader's own time, which the server doesn't know: until the browser takes over, the line keeps its place in UTC, unseen */}
      <p className={`num mt-2 text-xs text-mute ${mounted ? "" : "invisible"}`}>
        {mounted ? `${fmtDate(start)} to ${fmtDate(end, true)}` : `${fmtDate(start, false, "UTC")} to ${fmtDate(end, true, "UTC")}`}
        {live && <span className="font-semibold text-simp-2 max-sm:block sm:ml-3">{mounted ? timeLeft(end) : "\u00a0"}</span>}
      </p>
    </header>
  );
}

/** one moment in a sentence, in the reader's own time (see VoteHead) */
export function When({ t }: { t: number }) {
  const mounted = useMounted();
  return <span className={mounted ? undefined : "invisible"}>{fmtDate(t, false, mounted ? undefined : "UTC")}</span>;
}

/**
 * Two columns and what comes below the left one; the right one stays in view where the screen is tall enough.
 * On a phone all their cards are one list, in the order each card says (max-md:order-…).
 */
export function VoteColumns({ left, right, below }: { left: ReactNode; right: ReactNode; below?: ReactNode }) {
  return (
    <div className="mt-10 grid gap-5 max-md:grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-[auto_1fr]">
      <div className="max-md:contents md:space-y-5">{left}</div>
      <div className="max-md:contents md:row-span-2 md:space-y-5 md:self-start [@media(min-width:768px)_and_(min-height:800px)]:sticky [@media(min-width:768px)_and_(min-height:800px)]:top-[calc(6rem_+_var(--offer-strip,0px))]">
        {right}
      </div>
      {below}
    </div>
  );
}

/* a text is cut when it would take more than about ten lines there: on any phone, or only on a narrow one */
const CUT = {
  wide: { text: "max-md:max-h-56 max-md:overflow-hidden max-md:[mask-image:linear-gradient(#000_50%,transparent)]", key: "md:hidden" },
  narrow: { text: "max-sm:max-h-56 max-sm:overflow-hidden max-sm:[mask-image:linear-gradient(#000_50%,transparent)]", key: "sm:hidden" },
};

/** what the author wrote. A long text is cut on phones, by its height only: all of it stays in the page */
export function VoteText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const fold = (key: HTMLElement) => {
    flushSync(() => setAll(!all));
    // the text above it is gone, and the reader would be left far down the page
    if (all) key.scrollIntoView({ block: "center", behavior: "instant" });
  };
  const cut = phoneLines(text, 75) > 10 ? CUT.wide : phoneLines(text) > 10 ? CUT.narrow : null;
  return (
    <div className="glass min-w-0 p-6 max-md:order-2">
      <div className={`whitespace-pre-wrap text-[16px] leading-[1.75] text-text/90 [overflow-wrap:anywhere] ${cut && !all ? cut.text : ""}`}>
        {text || <span className="text-mute">No description.</span>}
      </div>
      {cut && (
        <button type="button" className={`btn btn-ghost btn-sm mt-4 pointer-coarse:h-11 ${cut.key}`} aria-expanded={all} onClick={(e) => fold(e.currentTarget)}>
          {all ? "Show less" : "Read all"}
        </button>
      )}
    </div>
  );
}

/**
 * The page before Monad has said anything about this vote, in the shape it will have. `again` reads the vote
 * once more; null when the server couldn't even say where the votes are, so the page itself has to be asked again.
 */
export function VoteWaiting({ name, failed, again }: { name: string; failed: boolean; again: (() => void) | null }) {
  const { refresh } = useRouter();
  useEffect(() => {
    if (again) return;
    const t = setInterval(refresh, 10_000);
    return () => clearInterval(t);
  }, [again, refresh]);
  return (
    <VotePage>
      <div className="mt-3 flex min-h-[26px] items-center"><Blank className="h-3 w-40" /></div>
      <h1 className={TITLE}>{name}</h1>
      <div className="mt-2 flex h-[1lh] items-center text-xs"><Blank className="h-3 w-72 max-w-full" /></div>
      <VoteColumns
        left={
          <>
            <div className="glass space-y-4 p-6 max-md:order-2">
              <Blank className="h-3.5 w-full" />
              <Blank className="h-3.5 w-11/12" />
              <Blank className="h-3.5 w-2/3" />
            </div>
            <div className="glass space-y-5 p-6 max-md:order-3">
              <Blank className="h-4 w-32" />
              <Blank className="h-3.5 w-3/4" />
            </div>
          </>
        }
        right={
          <div className="glass flex min-h-[272px] flex-col items-start p-6 max-md:order-1">
            <h2 className="t-h3 text-[17px]">Result</h2>
            <p className={`mt-4 text-[14px] leading-relaxed ${failed ? "text-bad" : "text-dim"}`} role="status">
              {failed ? "Couldn’t read this vote from Monad. Trying again by itself." : "Reading the vote from Monad…"}
            </p>
            {failed && <button type="button" className="btn btn-ghost mt-5" onClick={() => (again ?? refresh)()}>Try again</button>}
          </div>
        }
      />
    </VotePage>
  );
}

/** who voted what. `votes`: undefined while they are being read */
export function WhoVoted({ total, votes, failed }: { total: number; votes: { voter: Address; said: ReactNode }[] | undefined; failed: boolean }) {
  if (!total) return null;
  return (
    <details className="glass min-w-0 p-6 text-[14px] max-md:order-5 md:self-start">
      <summary className="tap cursor-pointer">Who voted <span className="num text-mute">{total}</span></summary>
      {votes ? (
        <ul className="mt-2 divide-y divide-line">
          {votes.map((v) => (
            <li key={v.voter} className="flex items-center justify-between gap-3">
              <a className="link mono min-w-0 flex-1 truncate py-3 text-[13px]" href={explorerAddress(v.voter)} target="_blank" rel="noreferrer">{v.voter}</a>
              {v.said}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-dim" role="status">{failed ? "Couldn’t read who voted. Trying again by itself." : "Reading the votes…"}</p>
      )}
    </details>
  );
}
