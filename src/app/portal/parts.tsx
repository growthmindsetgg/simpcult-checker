"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import { LINKS, NFT_ADDRESS, short } from "@/lib/config";
import { ELIGIBLE_AS_OF, eligibleMemes, eligibleNfts } from "@/lib/eligible";
import {
  MONAD_CARD_ENABLED,
  POINTS_CONFIG,
  prizeLimitDay,
  POOLS,
  checkinReward,
  finalWindow,
  nextUtcMidnight,
  poolBudget,
  scaledReward,
  seasonAt,
  seasonBounds,
  utcDay,
  type PoolId,
} from "@/lib/points/config";
import { nameTitle } from "@/lib/points/names";
import { BOARD_POLL_MS, useBoardQuery, useMine, useOnScreen, withMySeason, withMyWeek } from "./liveBoards";
import type { MineSeason, MineWeek } from "./boardMerge";
import {
  api,
  ApiError,
  copyText,
  countdown,
  fmt,
  KIND_LABEL,
  localTime,
  plain,
  POOL_LABEL,
  post,
  reasonLabel,
  REFUSAL_TITLE,
  retryPolicy,
  rovingKeyDown,
  shares,
  sharesLabel,
  signed,
  slipNo,
  stamp,
  useNow,
  type BoardKind,
  type WeekBoard,
  type LeaderRow,
  type LedgerEntry,
  type Me,
  type NameChoice,
  type NameFields,
  type PublicName,
  type SeasonInfo,
  type Submission,
  type SubmissionKind,
} from "./lib";
import s from "./portal.module.css";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const MAX_STREAK_DAYS =
  Math.round(POINTS_CONFIG.rewards.checkin.maxStreakBonus / POINTS_CONFIG.rewards.checkin.streakBonusPerDay) + 1;
const CAP_PCT = Math.round(POINTS_CONFIG.pace.walletCapShare * 100);
const WHO_CAN_EARN = MONAD_CARD_ENABLED
  ? `Simp Cult holders · Monad Card holders · Monad users with ${POINTS_CONFIG.tx.activeUser}+ transactions · holders of a listed NFT or memecoin`
  : `Simp Cult holders · Monad users with ${POINTS_CONFIG.tx.activeUser}+ transactions · holders of a listed NFT or memecoin`;
const HOLDERS_ONLY = MONAD_CARD_ENABLED ? "Holders and Monad Card holders only" : "Holders only";
/** card holders, active Monad users and community holders: they earn with simp posts, not X posts about the cult */
const isCommunity = (me: Me) => me.categories.card || me.categories.activeMonad || !!me.categories.partner;
const SIMP_X = POINTS_CONFIG.simpDaily.multiplier;

function Spin() {
  return <span className={s.spin} aria-hidden />;
}

/**
 * What a wallet can hold to join, from src/lib/eligible.ts (Simp Cult first): each name links to
 * where to see it, memecoins with the amount that counts. On the dark panels (sign-in, "can't earn"),
 * folded, because the list is longer than a phone.
 */
export function WhatCounts() {
  const simp = NFT_ADDRESS.toLowerCase();
  const nfts = eligibleNfts();
  const memes = eligibleMemes();
  if (nfts.length === 0 && memes.length === 0) return null;
  const name = (label: string, url?: string) =>
    url ? (
      <a className={s.countsLink} href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
    ) : (
      label
    );
  const many = (n: number, one: string) => (n > 0 ? `${n} ${one}${n === 1 ? "" : "s"}` : null);
  return (
    <details className={s.countsFold}>
      <summary className={s.countsSum}>
        What counts: {[many(nfts.length, "NFT"), many(memes.length, "memecoin")].filter(Boolean).join(" and ")}
        <span className={s.chev} aria-hidden />
      </summary>
      <div className={s.counts}>
        <p className={s.countsAsOf}>List of {ELIGIBLE_AS_OF}</p>
        {nfts.length > 0 && (
          <div className={s.countsRow}>
            <span className={s.countsK}>NFTs, 1 is enough</span>
            <ul className={s.countsList}>
              {nfts.map((n) => (
                <li key={n.address}>
                  {name(n.name, n.url)}
                  {n.address?.toLowerCase() === simp ? <small> (holders’ pool)</small> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        {memes.length > 0 && (
          <div className={s.countsRow}>
            <span className={s.countsK}>Memecoins, at least</span>
            <ul className={s.countsList}>
              {memes.map((m) => (
                <li key={m.address}>{name(`$${m.ticker} ${m.minHolding.toLocaleString("en-US")}+`, m.url)}</li>
              ))}
            </ul>
          </div>
        )}
        <p className={s.countsNote}>
          A Simp Cult NFT earns in the holders’ pool. Any other item on the list earns in the community pool, like a Monad user
          with {POINTS_CONFIG.tx.activeUser}+ transactions (no welcome bonus for list holders). Sold it? The wallet drops out
          within about 10 minutes.
        </p>
      </div>
    </details>
  );
}

/** "5:30 AM (00:00 UTC)": when today's pot pays, in the viewer's clock */
function potAt(now: number | null): string {
  return now !== null ? `${localTime(nextUtcMidnight(now))} (00:00 UTC)` : "00:00 UTC";
}

/** scroll a section into view (a folded one opens) and move focus there (no smooth scroll under reduced motion) */
export function goTo(id: string, focusId?: string) {
  const el = document.getElementById(id);
  if (!el) return;
  if (el instanceof HTMLDetailsElement) el.open = true;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  // a fold takes the focus on its heading, so the keyboard goes on from there
  const target = (focusId && document.getElementById(focusId)) || (el instanceof HTMLDetailsElement && el.querySelector("summary")) || el;
  (target as HTMLElement).focus({ preventScroll: true });
}

/* ───────────────────────────── masthead ───────────────────────────── */

/** a number that counts up when it grows (a check-in, a paid post); at once under reduced motion */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(to);
  const at = useRef(to);
  useEffect(() => {
    const from = at.current;
    if (from === to) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const ms = to > from && !reduce ? 600 : 0;
    let t0 = 0;
    let raf = requestAnimationFrame(function step(t) {
      t0 ||= t;
      const k = ms ? Math.min(1, (t - t0) / ms) : 1;
      at.current = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
      setShown(at.current);
      if (k < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{fmt(shown)}</>;
}

/** `me`: a member reads the balance here instead of what the page is; `member` keeps its line while it loads */
export function Mast({ info, me, member }: { info?: SeasonInfo; me?: Me; member?: boolean }) {
  const now = useNow();
  // without the API (warming up) the clock still runs off the config
  const n = info?.season ?? Math.max(1, seasonAt(now ?? undefined));
  const live = info ? info.live : now !== null && seasonAt(now) >= 1;
  const { start, end } = info ?? seasonBounds(n);
  const target = now !== null ? (live ? end : start) : null;
  return (
    <header className={s.mast}>
      <div>
        <p className="t-eyebrow">Season rewards</p>
        <h1 className={s.mastTitle}>SIMP Points</h1>
        {me || member ? (
          <>
            {me ? (
              <p className={s.mastBalance}>
                <b>
                  <CountUp to={me.balance} />
                </b>{" "}
                points
                {!!me.sPoints && (
                  <>
                    <i aria-hidden> · </i>
                    {fmt(me.sPoints)} sPoints
                  </>
                )}
                {me.rank.rank ? (
                  <>
                    <i aria-hidden> · </i>#{me.rank.rank}
                    <span className={s.mastRank}> this season</span>
                  </>
                ) : null}
              </p>
            ) : (
              <p className={s.mastBalance} aria-hidden>
                <span className={s.mastWait} />
              </p>
            )}
            <p className={s.mastNote}>
              Play them in{" "}
              <Link className={s.goldLink} href="/games">
                every game
              </Link>
              . sPoints are bought with MON at the{" "}
              <Link className={s.goldLink} href="/atm">
                ATM
              </Link>
              , for games only. Wins come back as Points.
            </p>
          </>
        ) : (
          <p className={s.mastLead}>
            SIMP Points are play points. Earn them here every day, play them in every game, climb the season board.
          </p>
        )}
      </div>
      <div className={s.clock}>
        <span className="t-eyebrow">Season {n}</span>
        <span className={s.clockTime} title={target ? new Date(target).toUTCString() : undefined}>
          {target !== null && now !== null ? `${live ? "Closes in" : "Opens in"} ${countdown(target - now)}` : "—"}
        </span>
      </div>
    </header>
  );
}

/* ───────────────────────────── signed out / signing in ───────────────────────────── */

/** what the points are for, in the order it happens; Earn and Climb jump to their section on this page */
function PointsPath() {
  const steps = [
    { name: "Earn", say: "Check-ins and posts pay right away, alpha after a review.", to: "how-points-work" },
    { name: "Play", say: "Bet them in every game. Play points only, never money.", href: "/games" },
    {
      name: "Climb",
      say: `What you earn moves you up the season board. Post in the last ${POINTS_CONFIG.split.finalWindowHours} hours to share the bonus at the end.`,
      to: "leaderboard",
    },
  ];
  return (
    <div className={s.path}>
      <ol className={s.pathList}>
        {steps.map((st, i) => {
          const body = (
            <>
              <span className={s.pathNo} aria-hidden>
                {i + 1}
              </span>
              <span className={s.pathText}>
                <b>{st.name}</b>
                <span>{st.say}</span>
              </span>
            </>
          );
          return (
            <li key={st.name}>
              {st.href ? (
                <Link className={s.pathLink} href={st.href}>
                  {body}
                </Link>
              ) : (
                <a
                  className={s.pathLink}
                  href={`#${st.to}`}
                  onClick={(e) => {
                    e.preventDefault();
                    goTo(st.to!);
                  }}
                >
                  {body}
                </a>
              )}
            </li>
          );
        })}
      </ol>
      <p className={s.signinNote}>
        sPoints are bought with MON at the{" "}
        <Link className={s.goldLink} href="/atm">
          ATM
        </Link>
        , for games only. Wins come back as Points.
      </p>
    </div>
  );
}

export function SignInCard({
  variant,
  closed,
  pending,
  onSignIn,
  status,
}: {
  variant: "signedout" | "signin";
  closed: boolean;
  pending: boolean;
  onSignIn: () => void;
  /** what the wallet prompt is doing, and the way out when it never answers */
  status?: ReactNode;
}) {
  return (
    <section className={cx(s.velvet, s.signin)} aria-labelledby="signin-title">
      <div className={s.signinMain}>
        <h2 id="signin-title" className={s.panelTitle}>
          Earn points every day
        </h2>
        <p className={s.signinLead}>
          Three ways to earn: <b>check in</b>, <b>post on X</b> and <b>share alpha</b>. Each one pays points and
          a share of the day’s pot.
        </p>
        <div className={s.signinAct}>
          {closed && <p className={s.signinNote}>Season 1 hasn’t started yet. Sign in now to be ready when it opens.</p>}
          <button
            type="button"
            className={cx("btn btn-primary btn-lg", s.wide)}
            disabled={pending}
            aria-busy={pending}
            onClick={onSignIn}
          >
            {pending ? <Spin /> : null} Sign in to start earning
          </button>
          {status}
          {variant === "signin" ? (
            <>
              <p className={s.signinNote}>One free signature proves the wallet is yours. No transaction, and it can’t move anything.</p>
              <Link className={s.textBtn} href="/join">
                Or send a 0 MON check instead
              </Link>
            </>
          ) : (
            <p className={s.signinNote}>Free. Connect a wallet, then sign one message.</p>
          )}
        </div>
        <p className={s.who}>
          <span className={s.whoK}>Who can earn</span>
          <span>{WHO_CAN_EARN}</span>
        </p>
        <WhatCounts />
      </div>
      <PointsPath />
    </section>
  );
}

/* ───────────────────────────── the X unlock step (shared) ───────────────────────────── */

// steps 2 (post the code) and 3 (paste the link) look the same to the server:
// remember "I've posted it" per handle, so step 3 survives a reload
const postedMem = new Map<string, boolean>();
const postedListeners = new Set<() => void>();
const postedKey = (h: string) => `simp:x-code-posted:${h.toLowerCase()}`;
function readPosted(h: string): boolean {
  if (postedMem.has(h)) return postedMem.get(h)!;
  try {
    return localStorage.getItem(postedKey(h)) === "1";
  } catch {
    return false;
  }
}
function setCodePosted(h: string, v: boolean) {
  postedMem.set(h, v);
  try {
    if (v) localStorage.setItem(postedKey(h), "1");
    else localStorage.removeItem(postedKey(h));
  } catch {
    /* private mode: the in-memory flag still works this visit */
  }
  postedListeners.forEach((l) => l());
}
const subscribePosted = (l: () => void) => {
  postedListeners.add(l);
  return () => postedListeners.delete(l);
};

/** which of the 3 unlock steps this wallet is on (3 once verified) */
export function useUnlockStep(me: Me): 1 | 2 | 3 {
  const x = me.profile.x;
  const handle = x && !me.profile.ready ? x.handle : "";
  const posted = useSyncExternalStore(
    subscribePosted,
    () => (handle ? readPosted(handle) : false),
    () => false,
  );
  if (me.profile.ready) return 3;
  if (!x) return 1;
  return posted ? 3 : 2;
}

/* ───────────────────────────── today: the quest board ───────────────────────────── */

type QuestState = "todo" | "done" | "locked";
const STATE_LABEL: Record<QuestState, string> = { todo: "To do", done: "Done", locked: "Locked" };

function Quest({
  id,
  name,
  meta,
  reward,
  state,
  reason,
  note,
  action,
  children,
  className,
}: {
  id: string;
  name: string;
  meta?: string;
  reward: ReactNode;
  state: QuestState;
  reason?: string;
  note?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <article className={cx(s.paper, s.quest, className)} data-state={state} aria-labelledby={`q-${id}`}>
      <div className={s.questTop}>
        <span className={s.questState} data-state={state}>
          {STATE_LABEL[state]}
        </span>
        {meta && <span className={s.questMeta}>{meta}</span>}
      </div>
      <h3 id={`q-${id}`} className={s.questName}>
        {name}
      </h3>
      <p className={s.questReward}>{reward}</p>
      {state === "locked" && reason && <p className={s.questReason}>{reason}</p>}
      {note && <p className={s.questNote}>{note}</p>}
      {children}
      {action && <div className={s.questAct}>{action}</div>}
    </article>
  );
}

/** the board of a wallet that isn't in this season: no locked tickets, but the way in and what works already */
export function OutBoard({ me }: { me: Me }) {
  const now = useNow(30_000);
  return (
    <section className={s.today} aria-labelledby="today-title">
      <div className={s.todayHead}>
        <h2 id="today-title" className={s.panelTitle}>
          Today
        </h2>
        <span className={s.todayDate}>{now !== null ? utcDay(now) : ""}</span>
      </div>
      <div className={s.todayNote}>
        <p className={s.todayNoteP}>
          This wallet can’t earn this season. To join, hold a Simp Cult NFT{MONAD_CARD_ENABLED ? ", a Monad Card" : ""} or
          one of the NFTs or memecoins below, or make {POINTS_CONFIG.tx.activeUser}+ transactions on Monad
          {me.txCount !== null ? ` (you have ${fmt(me.txCount)})` : ""}.{" "}
          <a className={s.goldLink} href={LINKS.opensea} target="_blank" rel="noreferrer">
            Find a Simp
          </a>
        </p>
        <p className={s.todayNoteP}>The games are open to every wallet. sPoints from the ATM work in all of them.</p>
        <div className={s.outActs}>
          <Link className="btn btn-primary" href="/games">
            Play the games
          </Link>
          <Link className="btn btn-ghost" href="/atm">
            Get sPoints
          </Link>
        </div>
        <WhatCounts />
      </div>
    </section>
  );
}

export function TodayBoard({
  me,
  live,
  season,
  onOpen,
}: {
  me: Me;
  live: boolean;
  season: number;
  onOpen: (kind: SubmissionKind) => void;
}) {
  const qc = useQueryClient();
  const now = useNow(30_000);
  const step = useUnlockStep(me);
  const [paidNow, setPaidNow] = useState<number | null>(null);
  const checkin = useMutation({
    mutationFn: () => post<{ amount: number; streak: number; balance: number; simpDay?: number; bonus?: number }>("/api/points/checkin", {}),
    onSuccess: (d) => {
      setPaidNow(d.amount); // the ticket itself says the rest
      qc.invalidateQueries({ queryKey: ["points"] });
    },
    onError: (e) => toast.bad("Check-in didn’t go through", plain((e as Error).message)),
  });

  const t = me.today;
  const ready = me.profile.ready;
  const community = isCommunity(me);
  const postKind: "x_post" | "simp_post" = me.holder || !community ? "x_post" : "simp_post";
  const notYet = !live ? `Opens when Season ${Math.max(1, season)} starts` : null;
  // the simp day (2× on activities until 00:00 UTC): a badge while it's on, a hint by the post quest until then
  const sd = me.simpDay;
  // past 00:00 UTC the day is over even before the next /me says so
  const simpLive = !!sd?.enabled && sd.active && (now === null || sd.endsAt === null || now < sd.endsAt);
  const simpOn = simpLive && live;
  const simpHint = !!sd?.enabled && !simpLive && live;
  const simpLeft = simpOn && now !== null ? timeLeft(sd!.endsAt ?? nextUtcMidnight(now), now) : null;
  const back = now !== null ? `Back at ${localTime(nextUtcMidnight(now))}.` : "Back after 00:00 UTC.";

  // check-in
  const c = me.checkin;
  const streak = c.streak;
  const holder2x = c.holderBonus ?? 1;
  const checkedIn = c.checkedInToday;
  const holes = Math.min(streak, MAX_STREAK_DAYS);
  const checkState: QuestState = notYet ? "locked" : checkedIn ? "done" : "todo";
  // weights never print as points: without a live amount, say it in shares
  const checkReward =
    checkState === "done"
      ? paidNow !== null
        ? `+${fmt(paidNow)} points paid`
        : "Checked in today"
      : t?.checkinNow != null
        ? `+${fmt(t.checkinNow)} points now`
        : `${sharesLabel(checkState === "todo" ? c.nextReward : checkinReward(Math.max(1, season), 1))} in the pot`;
  const yesterday = t?.yesterdayShare ? ` Yesterday you got +${fmt(t.yesterdayShare)}.` : "";
  const checkNote =
    checkState === "todo"
      ? `Plus your share of today’s pot at ${potAt(now)}.${yesterday}`
      : checkState === "done"
        ? `Your share of today’s pot lands at ${potAt(now)}. Next check-in in ${now !== null ? countdown(nextUtcMidnight(now) - now).replace(/ \d+s$/, "") : "—"}.`
        : undefined;

  // post on X
  const postLeft = me.caps[postKind] ?? 0;
  const postState: QuestState = notYet || !ready ? "locked" : postLeft < 1 ? "done" : "todo";
  const postReason = notYet ?? (!ready ? "Verify your X handle first" : undefined);
  const postWeight = scaledReward(
    postKind === "x_post" ? POINTS_CONFIG.rewards.xPost.reward : POINTS_CONFIG.rewards.simpPost.reward,
    Math.max(1, season),
  );

  // alpha
  const alphaAllowed = me.holder || me.categories.card;
  const alphaLeft = me.caps.alpha;
  const alphaState: QuestState = notYet || !alphaAllowed ? "locked" : alphaLeft < 1 ? "done" : "todo";
  const inReview = me.submissions.filter((x) => x.kind === "alpha" && x.status === "pending").length;

  // the claim post, only while the last 48 hours are open
  const sp = me.seasonPost;
  const claimOpen = sp.open;
  const claimState: QuestState = !ready
    ? "locked"
    : sp.state !== "none" || (me.caps.season_post ?? 0) < 1
      ? "done"
      : "todo";

  // one lit key: the first quest still to do
  const order: [string, QuestState][] = [
    ["checkin", checkState],
    ...(claimOpen ? ([["claim", claimState]] as [string, QuestState][]) : []),
    ["post", postState],
    ["alpha", alphaState],
  ];
  const lead = order.find(([, st]) => st === "todo")?.[0];
  const key = (id: string) => (id === lead ? "btn btn-primary" : "btn btn-monad");
  const goStep = (
    <button type="button" className="btn btn-ghost btn-on-paper" onClick={() => goTo("unlock-x")}>
      Go to step {step}
    </button>
  );

  return (
    <section className={s.today} aria-labelledby="today-title">
      <div className={s.todayHead}>
        <h2 id="today-title" className={s.panelTitle}>
          Today
        </h2>
        <span className={s.todayDate}>{now !== null ? utcDay(now) : ""}</span>
      </div>

      {simpOn && (
        <p className={s.simpBadge} role="status">
          <b>Simp {sd!.multiplier}× today</b>
          <span>ends 00:00 UTC{simpLeft ? ` · ${simpLeft} left` : ""}</span>
          <span className={s.simpBadgeNote}>Check-ins, posts and alpha count {sd!.multiplier}×. Games don’t.</span>
        </p>
      )}

      <ul className={s.quests} data-cols={claimOpen ? 4 : 3}>
        <li>
          <Quest
            id="checkin"
            className={s.scallop}
            name="Check in"
            meta="Daily ticket"
            reward={checkReward}
            state={checkState}
            reason={notYet ?? undefined}
            note={checkNote}
            action={
              checkState === "todo" ? (
                <button
                  type="button"
                  className={cx(key("checkin"), s.wide)}
                  disabled={checkin.isPending}
                  aria-busy={checkin.isPending}
                  onClick={() => checkin.mutate()}
                >
                  {checkin.isPending ? <Spin /> : null} Check in today
                </button>
              ) : undefined
            }
          >
            <div className={s.streak}>
              <ol className={s.holes} aria-label={`Streak: ${streak} day${streak === 1 ? "" : "s"}`}>
                {Array.from({ length: MAX_STREAK_DAYS }, (_, i) => (
                  <li key={i} className={s.hole} data-punched={i < holes} data-today={checkState === "todo" && i === holes} />
                ))}
              </ol>
              <span className={s.holesKey}>
                Streak {streak} day{streak === 1 ? "" : "s"}
                {streak >= MAX_STREAK_DAYS ? " · 2× shares" : ` · +10% shares a day, 2× on day ${MAX_STREAK_DAYS}`}
              </span>
            </div>
            {holder2x > 1 && (
              <p className={s.simpHint}>
                <b>Holder {holder2x}×:</b> {checkState === "done" ? "counted in today’s check-in." : "added when you check in, every day."}
              </p>
            )}
            {/* the stamp, for a screen reader */}
            <span className="sr-only" role="status">
              {paidNow !== null ? `Checked in: ${fmt(paidNow)} points paid.` : ""}
            </span>
            {checkState === "done" && (
              <span className={s.stamp} data-fresh={paidNow !== null} aria-hidden>
                <small>paid</small>
                <span className={s.stampBig}>{paidNow !== null ? `+${fmt(paidNow)}` : "in"}</span>
              </span>
            )}
          </Quest>
        </li>

        {/* profile first: right after the check-in on phones, a full-width row on wide screens */}
        {!ready && live && (
          <li className={s.questWide}>
            <UnlockX me={me} step={step} />
          </li>
        )}
        {claimOpen && (
          <li>
            <Quest
              id="claim"
              name="Claim post (last 48h)"
              meta="Season-end bonus"
              reward="Your share of the season-end bonus"
              state={claimState}
              reason={!ready ? "Verify your X handle first" : undefined}
              note={
                sp.state === "approved"
                  ? "Your share is claimed. Nothing else to do."
                  : sp.state === "pending"
                    ? "Your post is in review."
                    : claimState === "done"
                      ? "No tries left."
                      : `Post on X about next season to claim your share${now !== null ? `: ${countdown(sp.windowEnd - now)} left` : ""}.`
              }
              action={
                claimState === "todo" ? (
                  <button type="button" className={cx(key("claim"), s.wide)} onClick={() => onOpen("season_post")}>
                    Submit claim post
                  </button>
                ) : claimState === "locked" ? (
                  goStep
                ) : undefined
              }
            />
          </li>
        )}

        <li>
          <Quest
            id="post"
            name="Post on X"
            meta={postKind === "x_post" ? "Post about Simp Cult" : "Post “simp” on X"}
            reward={t ? `+${fmt(t.postNow)} points now` : `${sharesLabel(postWeight)} per post`}
            state={postState}
            reason={postReason}
            note={
              postState === "todo"
                ? `Plus your share of today’s pot. ${postLeft} left today.`
                : postState === "done"
                  ? `That’s today’s ${postKind === "x_post" ? POINTS_CONFIG.rewards.xPost.dailyCap : POINTS_CONFIG.rewards.simpPost.dailyCap}. ${back}`
                  : !ready && !notYet
                    ? "One-time setup in 3 steps. After that, posts pay on the spot."
                    : undefined
            }
            action={
              postState === "todo" ? (
                <button type="button" className={cx(key("post"), s.wide)} onClick={() => onOpen(postKind)}>
                  Submit a post
                </button>
              ) : postState === "locked" && !ready && !notYet ? (
                goStep
              ) : undefined
            }
          >
            {simpHint && postState !== "done" ? (
              <p className={s.simpHint}>
                <b>Simp day:</b> post “simp” on X today and everything you earn today counts {SIMP_X === 2 ? "double" : `${SIMP_X}×`}{" "}
                until 00:00 UTC, that post included.
              </p>
            ) : null}
          </Quest>
        </li>

        <li>
          <Quest
            id="alpha"
            name="Share alpha"
            meta="Reviewed by the team"
            reward={`Up to ${sharesLabel(scaledReward(POINTS_CONFIG.rewards.alpha.max, Math.max(1, season)))}`}
            state={alphaState}
            reason={notYet ?? (!alphaAllowed ? HOLDERS_ONLY : undefined)}
            note={
              alphaState === "todo"
                ? `Share something useful you found, built or made. Points arrive once it’s approved.${inReview ? ` ${inReview} in review.` : ""}`
                : alphaState === "done"
                  ? `That’s today’s ${POINTS_CONFIG.rewards.alpha.dailyCap}. ${back}`
                  : undefined
            }
            action={
              alphaState === "todo" ? (
                <button type="button" className={cx(key("alpha"), s.wide)} onClick={() => onOpen("alpha")}>
                  Share alpha
                </button>
              ) : undefined
            }
          />
        </li>

      </ul>

      {t && (
        <p className={s.summary}>
          Today’s pot: <b>{fmt(t.allowance)}</b> points, paid at <b>{potAt(now)}</b>. Check-ins, posts and alpha earn shares
          of it: more shares, bigger slice.
        </p>
      )}
    </section>
  );
}

/* ───────────────────────────── unlock X posts (one quest card) ───────────────────────────── */

function UnlockX({ me, step }: { me: Me; step: 1 | 2 | 3 }) {
  const qc = useQueryClient();
  const x = me.profile.x;
  const [handle, setHandle] = useState("");
  const [url, setUrl] = useState("");
  const [switching, setSwitching] = useState(false);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["points", "me"] });
  const claim = useMutation({
    mutationFn: () => post("/api/points/x-handle", { handle }),
    onSuccess: () => {
      setHandle("");
      setSwitching(false);
      refresh();
    },
  });
  const verify = useMutation({
    mutationFn: () => post("/api/points/x-handle", { url }),
    onSuccess: () => {
      if (x) setCodePosted(x.handle, false);
      setUrl("");
      refresh();
    },
  });
  const shown: 1 | 2 | 3 = switching || !x ? 1 : step;
  const copy = () => {
    if (!x?.code) return;
    const done = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    };
    const code = x.code;
    void copyText(code).then((ok) => {
      if (ok) done();
      else toast.info("Couldn’t copy", `Select ${code} and copy it by hand.`);
    });
  };

  return (
    <article
      id="unlock-x"
      className={cx(s.paper, s.quest, s.unlock)}
      data-state="todo"
      aria-labelledby="q-unlock"
      tabIndex={-1}
    >
      <div className={s.questTop}>
        <span className={s.questState} data-state="todo">
          To do
        </span>
        <span className={s.questMeta}>One-time, 3 steps</span>
      </div>
      <h3 id="q-unlock" className={s.questName}>
        Unlock X posts
      </h3>
      <div className={s.stepLine}>
        <span className={s.questReward}>Step {shown} of 3</span>
        <span className={s.stepDots} aria-hidden>
          {[1, 2, 3].map((i) => (
            <span key={i} data-on={i <= shown} />
          ))}
        </span>
      </div>

      {shown === 1 && (
        <form
          className={s.unlockStep}
          onSubmit={(e) => {
            e.preventDefault();
            claim.mutate();
          }}
        >
          <label className={s.slipLabel} htmlFor="x-handle">
            Your X handle
          </label>
          <div className={s.inline}>
            <input
              id="x-handle"
              className={s.field}
              placeholder="@yourhandle"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <button
              className={handle.trim() ? "btn btn-monad" : "btn btn-ghost btn-on-paper"}
              disabled={!handle.trim() || claim.isPending}
              aria-busy={claim.isPending}
            >
              {claim.isPending ? <Spin /> : null} Get my code
            </button>
          </div>
          <span className={s.slipHint}>You’ll get a one-time code to post from that handle. Once verified, your X username is your name on the site; you can switch it in your profile.</span>
          {switching && x && (
            <button type="button" className={s.inkBtn} onClick={() => setSwitching(false)}>
              Keep @{x.handle}
            </button>
          )}
          <Refusal error={claim.error} />
        </form>
      )}

      {shown === 2 && x && (
        <div className={s.unlockStep}>
          <p className={s.questNote}>
            Post this code on X from <b>@{x.handle}</b>. Anything else in the post is fine.
          </p>
          {x.code && (
            <div className={s.codeRow}>
              <code className={s.codeBig}>{x.code}</code>
              <button type="button" className="btn btn-ghost btn-on-paper" aria-label={`Copy code ${x.code}`} onClick={copy}>
                Copy
              </button>
              <span className={s.copied} aria-live="polite" role="status">
                {copied ? "Copied" : ""}
              </span>
            </div>
          )}
          <div className={s.inline}>
            <a
              className="btn btn-monad"
              href={`https://x.com/intent/post?text=${encodeURIComponent(`Verifying my wallet for @monadsimpcult: ${x.code ?? ""}`)}`}
              target="_blank"
              rel="noreferrer"
              onClick={() => setCodePosted(x.handle, true)}
            >
              Post it on X
            </a>
            <button type="button" className={s.inkBtn} onClick={() => setCodePosted(x.handle, true)}>
              I’ve posted it
            </button>
          </div>
          <button type="button" className={s.inkBtn} onClick={() => setSwitching(true)}>
            Use another handle
          </button>
        </div>
      )}

      {shown === 3 && x && (
        <form
          className={s.unlockStep}
          onSubmit={(e) => {
            e.preventDefault();
            verify.mutate();
          }}
        >
          <label className={s.slipLabel} htmlFor="verify-url">
            Link to your code post from @{x.handle}
          </label>
          <div className={s.inline}>
            <input
              id="verify-url"
              className={s.field}
              placeholder="x.com/you/status/…"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (verify.error) verify.reset();
              }}
              inputMode="url"
              autoComplete="off"
            />
            <button
              className={url.trim() ? "btn btn-monad" : "btn btn-ghost btn-on-paper"}
              disabled={!url.trim() || verify.isPending}
              aria-busy={verify.isPending}
            >
              {verify.isPending ? <Spin /> : null} {verify.isPending ? "Checking your post…" : "Verify"}
            </button>
          </div>
          <span className={s.slipHint}>We check the post on X, then lock @{x.handle} to this wallet.</span>
          <Refusal error={verify.error} />
          <button type="button" className={s.inkBtn} onClick={() => setCodePosted(x.handle, false)}>
            Back to the code
          </button>
        </form>
      )}
    </article>
  );
}

/* ───────────────────────────── submit a post ───────────────────────────── */

export function slipTabs(me: Me): { id: Exclude<SubmissionKind, "bug">; label: string }[] {
  const community = isCommunity(me);
  return [
    ...(me.seasonPost.open && me.category !== "none" ? [{ id: "season_post" as const, label: "Claim post" }] : []),
    ...(me.holder || !community ? [{ id: "x_post" as const, label: KIND_LABEL.x_post }] : []),
    ...(community ? [{ id: "simp_post" as const, label: KIND_LABEL.simp_post }] : []),
    ...(me.holder || me.categories.card || !community ? [{ id: "alpha" as const, label: "Share alpha" }] : []),
  ];
}

export function SlipDesk({
  me,
  picked,
  onPick,
}: {
  me: Me;
  picked: SubmissionKind | null;
  onPick: (k: SubmissionKind) => void;
}) {
  const tabs = slipTabs(me);
  const tab = tabs.find((t) => t.id === picked)?.id ?? tabs[0].id;
  const [last, setLast] = useState<Submission | null>(null);
  const step = useUnlockStep(me);
  const ids = tabs.map((t) => t.id);

  return (
    <section id="submit" className={s.velvet} aria-labelledby="slip-title" tabIndex={-1}>
      <div className={s.panelHead}>
        <h2 id="slip-title" className={s.panelTitle}>
          {tab === "alpha" ? "Share alpha" : "Submit a post"}
        </h2>
        <span className="t-label">
          {fmt(me.caps[tab] ?? 0)} {tab === "season_post" ? "tries left" : "left today"}
        </span>
      </div>

      <div className={s.tabs} role="tablist" aria-label="What to submit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="slip-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={s.tab}
            onClick={() => onPick(t.id)}
            onKeyDown={(e) => rovingKeyDown(e, ids, tab, onPick, (id) => `tab-${id}`)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="slip-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className={cx(s.paper, s.slip)}>
        {tab === "alpha" ? (
          <AlphaSlip me={me} onDone={setLast} />
        ) : me.profile.ready ? (
          <PostSlip key={tab} me={me} kind={tab} onDone={setLast} />
        ) : (
          <p className={s.gotoLine}>
            Verify your X handle first{" "}
            <a
              className={s.inkBtn}
              href="#unlock-x"
              onClick={(e) => {
                e.preventDefault();
                goTo("unlock-x");
              }}
            >
              → Go to step {step}
            </a>
          </p>
        )}
      </div>
      {last && <PrintedReceipt sub={last} />}
    </section>
  );
}

/* ───────────────────────────── refusals (inline, on the paper) ───────────────────────────── */

/** a refused try, printed on the slip itself (not just a toast) */
function Refusal({ error }: { error: unknown }) {
  if (!error) return null;
  const code = error instanceof ApiError ? error.code : undefined;
  const title = (code && REFUSAL_TITLE[code]) || "That didn’t go through";
  const message = plain((error as Error).message);
  // don't print the same sentence twice when the message opens with the title
  const lead = message.slice(0, title.length + 1).toLowerCase();
  const body = lead === `${title.toLowerCase()}.` ? message.slice(title.length + 1).trim() : message;
  return (
    <div className={s.refusal} role="alert" data-code={code ?? "error"}>
      <strong className={s.refusalTitle}>{title}</strong>
      {body && <span>{body}</span>}
      {code === "cant_read" && <span className={s.refusalHint}>X’s embed service can be slow. Nothing was used up.</span>}
      {code === "profile_required" && (
        <a className={s.refusalHint} href="#unlock-x">
          Go to Unlock X posts
        </a>
      )}
    </div>
  );
}

function PostSlip({
  me,
  kind,
  onDone,
}: {
  me: Me;
  kind: "x_post" | "simp_post" | "season_post";
  onDone: (s: Submission) => void;
}) {
  const qc = useQueryClient();
  const now = useNow(60_000);
  const [url, setUrl] = useState("");
  const left = me.caps[kind];
  const done = kind === "season_post" && me.seasonPost.state === "approved";
  const eligible =
    kind === "x_post"
      ? me.holder
      : kind === "simp_post"
        ? isCommunity(me)
        : me.category !== "none" && me.seasonPost.open && !done;
  const r = POINTS_CONFIG.rewards;
  const sd = me.simpDay;
  const simpLine =
    kind === "season_post" || !sd?.enabled
      ? ""
      : sd.active
        ? ` Simp day is on: it counts ${sd.multiplier}×.`
        : ` One posted today switches on your simp day: everything you earn today counts ${sd.multiplier}×, this post too.`;
  const m = useMutation({
    mutationFn: () => post<{ submission: Submission }>("/api/points/submit", { kind, url }),
    onSuccess: ({ submission }) => {
      setUrl("");
      onDone(submission);
      qc.invalidateQueries({ queryKey: ["points"] });
    },
  });
  const ready = eligible && me.profile.ready && left > 0;
  const maxAge = kind === "x_post" ? r.xPost.maxAgeDays : r.simpPost.maxAgeDays;
  const pays = me.today
    ? `+${fmt(me.today.postNow)} points now, plus your share of today’s pot`
    : `${sharesLabel(scaledReward(kind === "x_post" ? r.xPost.reward : r.simpPost.reward, Math.max(1, seasonAt())))} in today’s pot`;
  const back = now !== null ? `Back at ${localTime(nextUtcMidnight(now))}.` : "Back after 00:00 UTC.";

  return (
    <form
      className={s.slipRow}
      style={{ gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <div className={s.member}>
        <span>
          <span className={s.slipLabel}>Posting as </span>@{me.profile.x?.handle}
        </span>
        <span className={s.verified}>verified</span>
      </div>
      <p className={s.slipBlurb}>
        {kind === "x_post"
          ? `Post about Simp Cult on X. It has to say “simp” (simp cult, #simpcult and @monadsimpcult all count). It’s checked and paid on the spot: ${pays}. ${r.xPost.dailyCap} a day.${simpLine}`
          : kind === "simp_post"
            ? `Any post that says “simp” counts (simps and simping too; “simple” doesn’t). It’s checked and paid on the spot: ${pays}. ${r.simpPost.dailyCap} a day.${simpLine}`
            : "Claim post (last 48h): post on X about next season (say “simp” and “season”), then submit the link. Posters split the season-end bonus; the fewer who post, the bigger each share. No post, no share."}
      </p>
      <div>
        <label className={s.slipLabel} htmlFor={`url-${kind}`}>
          Post link
        </label>
        <input
          id={`url-${kind}`}
          className={s.field}
          placeholder="https://x.com/you/status/…"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (m.error) m.reset();
          }}
          inputMode="url"
          autoComplete="off"
          disabled={!ready}
          aria-invalid={!!m.error}
          aria-describedby={`hint-${kind}`}
        />
      </div>
      <Refusal error={m.error} />
      <div className={s.slipFoot}>
        <span id={`hint-${kind}`} className={s.slipHint}>
          {done
            ? "Your claim post is in. Your share is locked in."
            : !eligible
              ? kind === "x_post"
                ? "Posts about Simp Cult are for Simp Cult holders."
                : kind === "simp_post"
                  ? `For ${MONAD_CARD_ENABLED ? "Monad Card holders, " : ""}Monad users with ${POINTS_CONFIG.tx.activeUser}+ transactions and holders of a listed NFT or memecoin.`
                  : "The claim post opens in the last 48 hours."
              : left < 1
                ? kind === "season_post"
                  ? "No claim post tries left."
                  : `That’s today’s ${kind === "x_post" ? r.xPost.dailyCap : r.simpPost.dailyCap}. ${back}`
                : kind === "season_post"
                  ? `From @${me.profile.x?.handle}, posted in the last 48 hours.`
                  : `From @${me.profile.x?.handle}, posted in the last ${maxAge} days, never used before. Put “simp” early: only the first 280 characters are read.`}
        </span>
        <button
          className={ready && url.trim() ? "btn btn-monad" : "btn btn-ghost btn-on-paper"}
          disabled={!ready || !url.trim() || m.isPending}
          aria-busy={m.isPending}
        >
          {m.isPending ? <Spin /> : null} {m.isPending ? "Checking your post…" : "Submit link"}
        </button>
      </div>
    </form>
  );
}

function AlphaSlip({ me, onDone }: { me: Me; onDone: (s: Submission) => void }) {
  const qc = useQueryClient();
  const now = useNow(60_000);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [proof, setProof] = useState("");
  const left = me.caps.alpha;
  const m = useMutation({
    mutationFn: () =>
      post<{ submission: Submission }>("/api/points/submit", {
        kind: "alpha",
        title,
        note,
        proof: proof
          .split(/[\s,]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      }),
    onSuccess: ({ submission }) => {
      setTitle("");
      setNote("");
      setProof("");
      onDone(submission);
      qc.invalidateQueries({ queryKey: ["points"] });
    },
    onError: (e) => toast.bad("Alpha didn’t go through", plain((e as Error).message)),
  });
  const allowed = me.holder || me.categories.card;
  const off = !allowed || left < 1;
  const filled = !off && title.trim().length >= 4 && !!proof.trim();

  return (
    <form
      className={s.slipRow}
      style={{ gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <p className={s.slipBlurb}>
        Found something useful, built a tool, made art or hosted a Space? Send it with proof. A person reads every
        one, and good alpha earns up to {sharesLabel(scaledReward(POINTS_CONFIG.rewards.alpha.max, Math.max(1, seasonAt())))} in
        that day’s pot.
      </p>
      <div>
        <label className={s.slipLabel} htmlFor="alpha-title">
          What is it
        </label>
        <input
          id="alpha-title"
          className={s.field}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          disabled={off}
        />
      </div>
      <div>
        <label className={s.slipLabel} htmlFor="alpha-note">
          Details (optional)
        </label>
        <textarea
          id="alpha-note"
          className={s.field}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          disabled={off}
        />
      </div>
      <div>
        <label className={s.slipLabel} htmlFor="alpha-proof">
          Proof links, up to 3
        </label>
        <input
          id="alpha-proof"
          className={s.field}
          placeholder="https://…"
          value={proof}
          onChange={(e) => setProof(e.target.value)}
          inputMode="url"
          autoComplete="off"
          disabled={off}
        />
      </div>
      <div className={s.slipFoot}>
        <span className={s.slipHint}>
          {!allowed
            ? `Alpha is for ${MONAD_CARD_ENABLED ? "holders and Monad Card holders" : "Simp Cult holders"}.`
            : left < 1
              ? `Three a day. ${now !== null ? `Back at ${localTime(nextUtcMidnight(now))}.` : "Back after 00:00 UTC."}`
              : "Reviewed weekly. Three a day."}
        </span>
        <button
          className={filled ? "btn btn-monad" : "btn btn-ghost btn-on-paper"}
          disabled={!filled || m.isPending}
          aria-busy={m.isPending}
        >
          {m.isPending ? <Spin /> : null} Send for review
        </button>
      </div>
    </form>
  );
}

function PrintedReceipt({ sub }: { sub: Submission }) {
  const now = useNow(30_000);
  const paid = sub.status === "approved";
  return (
    <div className={cx(s.paper, s.printed)} role="status" key={sub.id}>
      <div className={s.printedHead}>
        <span>Receipt no. {slipNo(sub.id)}</span>
        <span>{stamp(sub.createdAt)} UTC</span>
      </div>
      <div>{KIND_LABEL[sub.kind]}</div>
      <div className={s.ellipsis}>{sub.url ? sub.url.replace(/^https:\/\//, "") : sub.title}</div>
      <span className={s.printedStatus} data-tone={paid ? "ok" : undefined}>
        {paid ? `Paid +${fmt(sub.reward ?? 0)}` : "In review"}
      </span>
      <div className={s.printedNote}>
        {paid
          ? sub.kind === "season_post"
            ? "X confirmed it. You’re in the season-end bonus split."
            : `X confirmed it. That’s the part paid now; your share of today’s pot lands at ${potAt(now)}.`
          : "The team reviews alpha. Points arrive once it’s approved."}
        {paid && sub.simpDayStarted
          ? ` Simp day on: everything you earn until 00:00 UTC counts ${sub.simpDay ?? SIMP_X}×, this post included.`
          : paid && (sub.simpDay ?? 1) > 1
            ? ` Simp day: it counted ${sub.simpDay}×.`
            : ""}
      </div>
    </div>
  );
}

/* ───────────────────────────── folds (collapsible sections) ───────────────────────────── */

/**
 * A native <details>: keyboard and screen readers get the disclosure for
 * free. Left uncontrolled so a refetch never snaps an open section shut.
 */
export function Fold({ id, title, peek, defaultOpen, children }: { id: string; title: string; peek?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details className={s.fold} id={id} open={defaultOpen}>
      <summary className={s.foldSum}>
        <h2 className={s.foldTitle}>{title}</h2>
        {peek && <span className={s.foldPeek}>{peek}</span>}
        <span className={s.chev} aria-hidden />
      </summary>
      <div className={s.foldBody}>{children}</div>
    </details>
  );
}

/* ───────────────────────────── your profile (verified) ───────────────────────────── */

const CATEGORY_SHORT: Record<Me["category"], string> = {
  holder: "Simp Cult holder",
  card: "Monad Card holder",
  active_monad: "Active Monad user",
  partner: "Community holder",
  none: "Not in this season",
};

function Avatar({ handle, src }: { handle?: string; src: string | null }) {
  const [broken, setBroken] = useState(false);
  const letter = (handle ?? "").replace(/^_+/, "").charAt(0).toUpperCase() || "?";
  return (
    <span className={s.avatar} aria-hidden>
      {src && !broken ? (
        // a remote avatar proxy; next/image would need a next.config change for the host
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          width={72}
          height={72}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        <span className={s.monogram}>{letter}</span>
      )}
    </span>
  );
}

/** the member card once the handle is verified: who this wallet is, plus release */
const mult = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}×`;

/**
 * Whose name everyone sees for this wallet (lib/points/names.ts): its Telegram, its verified X, or
 * the wallet address. One button per name it has; the picked one is pressed.
 */
function NamePicker({ me }: { me: Me }) {
  const qc = useQueryClient();
  const n = me.name;
  const set = useMutation({
    mutationFn: (name: NameChoice) => api("/api/telegram/link", { method: "PATCH", body: JSON.stringify({ name }) }),
    onSuccess: (_d, name) => {
      const now = name === "wallet" ? short(me.address) : `@${name === "x" ? n?.x : n?.telegram}`;
      toast.info("Name saved", `You're ${now} on the site. It can take a minute to show everywhere.`);
      qc.invalidateQueries({ queryKey: ["points"] });
    },
    onError: (e: Error) => toast.info("Not changed", e.message),
  });
  if (!n) return null;
  const rule = me.telegram.rule;
  const picked: NameChoice | null = n.shown ? n.shown.via : n.ask ? null : "wallet";
  const options: { id: NameChoice; label: string; from: string }[] = [
    ...(n.telegram ? [{ id: "telegram" as const, label: `@${n.telegram}`, from: "Telegram" }] : []),
    ...(n.x ? [{ id: "x" as const, label: `@${n.x}`, from: "X" }] : []),
    { id: "wallet", label: short(me.address), from: "Wallet address" },
  ];
  return (
    <>
      <span className={s.nameOpts} role="group" aria-label="Your name on the site">
        {options.map((o) => (
          <button key={o.id} type="button" className={s.nameOpt} aria-pressed={picked === o.id} disabled={set.isPending} onClick={() => picked !== o.id && set.mutate(o.id)}>
            <b>{o.label}</b>
            <span>{o.from}</span>
          </button>
        ))}
      </span>
      <small>
        {options.length === 1
          ? "Link your Telegram or X and that username becomes your name."
          : "This is what everyone sees on the leaderboard and in the live arena. A username there links that account to this wallet."}
        {rule?.live && rule.verified ? ` Showing your Telegram earns ${mult(me.telegram.bonus)}, another name ${mult(me.telegram.bonus * rule.hiddenFactor)}. You can turn it on or off once every ${rule.cooldownHours} hours.` : ""}
      </small>
    </>
  );
}

/** a wallet that linked a name before names showed by default: ask once what everyone should see */
export function NameAsk({ me }: { me: Me }) {
  if (!me.name?.ask) return null;
  return (
    <section className={cx(s.paper, s.nameAsk)} aria-labelledby="name-ask">
      <h2 id="name-ask" className={s.nameAskTitle}>
        Pick your name
      </h2>
      <p>The site can now show your username instead of your wallet address. Yours isn&rsquo;t public yet, so choose what people see.</p>
      <NamePicker me={me} />
    </section>
  );
}

/** the linked Telegram: whether it's proven, the bonus, and what's still to do */
function TelegramState({ me }: { me: Me }) {
  const rule = me.telegram.rule!;
  const live = rule.live !== false;
  const tg = me.profile.telegram;
  const verified = !!rule.verified;
  return (
    <>
      @{tg.handle} · {verified ? "verified ✓" : "not verified yet"} · {mult(me.telegram.multiplier)}
      {rule.showable === false && (
        <>
          <br />
          That&rsquo;s a team handle, so it shows once an admin confirms it.
        </>
      )}
      {live && !verified && (
        <>
          <br />
          <Link href="/join" className={cx(s.inkLink, s.tapLink)}>
            Verify with the bot
          </Link>{" "}
          and show it to earn {mult(me.telegram.bonus)} (otherwise {mult(me.telegram.bonus * rule.hiddenFactor)}).
        </>
      )}
      {!verified && (
        <>
          <br />
          <small>An admin checks handles and removes wrong ones.</small>
        </>
      )}
    </>
  );
}

export function ProfileCard({ me }: { me: Me }) {
  const qc = useQueryClient();
  const p = me.profile;
  const x = p.x;
  const [confirmRelease, setConfirmRelease] = useState(false);
  const release = useMutation({
    mutationFn: () => post("/api/points/x-handle", { release: true }),
    onSuccess: () => {
      setConfirmRelease(false);
      toast.info("Handle released", "Add a handle again any time.");
      qc.invalidateQueries({ queryKey: ["points", "me"] });
    },
  });
  const tg = p.telegram;
  const rule = me.telegram.rule;

  return (
    <div className={cx(s.paper, s.profile)}>
      <div className={s.profileBody}>
        <div className={s.profileId}>
          <Avatar handle={x?.handle} src={x?.avatar ?? null} />
          <div className={s.profileWho}>
            <span className={s.profileHandle}>{x ? `@${x.handle}` : "No X handle yet"}</span>
            {x?.name && <span className={s.profileName}>{x.name}</span>}
            <span>
              <span className={s.verified}>verified</span>
            </span>
          </div>
        </div>

        <dl className={s.profileGrid}>
          {me.name && (
            <div className={s.nameRow}>
              <dt>Your name on the site</dt>
              <dd>
                <NamePicker me={me} />
              </dd>
            </div>
          )}
          <div>
            <dt>Wallet</dt>
            <dd title={me.address}>{short(me.address)}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{CATEGORY_SHORT[me.category]}</dd>
          </div>
          <div>
            <dt>Telegram</dt>
            <dd>
              {rule ? (
                <TelegramState me={me} />
              ) : tg.bound ? (
                `${tg.handle ? `@${tg.handle}` : "Linked"} · ${me.telegram.bonus}× on`
              ) : tg.removed ? (
                <>
                  An admin removed @{tg.removed.handle}: {tg.removed.reason}.{" "}
                  <Link href="/join?tg=1" className={cx(s.inkLink, s.tapLink)}>
                    Add the right handle
                  </Link>
                </>
              ) : (
                <Link href="/join" className={cx(s.inkLink, s.tapLink)}>
                  Not linked ({me.telegram.bonus}× with it)
                </Link>
              )}
            </dd>
          </div>
          <div>
            <dt>Submissions</dt>
            <dd>
              {p.slips.total !== undefined && p.slips.total > 20 ? `${fmt(p.slips.total)} total · latest 20: ` : ""}
              {fmt(p.slips.paid)} paid
              {p.slips.review ? ` · ${fmt(p.slips.review)} in review` : ""}
              {p.slips.void ? ` · ${fmt(p.slips.void)} declined` : ""}
            </dd>
          </div>
        </dl>
      </div>

      <div className={s.profileFoot}>
        <span className={s.slipHint}>
          @{x?.handle} is locked to this wallet{x?.verifiedAt ? ` since ${stamp(x.verifiedAt)} UTC` : ""}. Posts from it that
          say “simp” pay on the spot. Only this wallet sees this card.
        </span>
        {confirmRelease ? (
          <span className={s.inline} style={{ alignItems: "center" }}>
            <span className={s.slipHint}>
              Release @{x?.handle}? No other wallet can verify it for {p.releaseCooldownDays} days.
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-on-paper"
              disabled={release.isPending}
              aria-busy={release.isPending}
              onClick={() => release.mutate()}
            >
              {release.isPending ? <Spin /> : null} Release
            </button>
            <button type="button" className={s.inkBtn} onClick={() => setConfirmRelease(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button type="button" className={cx(s.inkBtn, s.rejectBtn)} onClick={() => setConfirmRelease(true)}>
            Release handle
          </button>
        )}
        <Refusal error={release.error} />
      </div>
    </div>
  );
}

/* ───────────────────────────── your season ───────────────────────────── */

const CATEGORY_POOL: Record<Me["category"], string> = {
  holder: "Active pool, 69%",
  card: "Community: Monad Card holders, 9%",
  active_monad: "Community: active Monad users, 1%",
  partner: "Community: Monad users and list holders, 1%",
  none: "None this season",
};

export function Standing({ me, info }: { me: Me; info?: SeasonInfo }) {
  const now = useNow(30_000);
  const n = me.seasonPost.season;
  const w = info?.finalWindow ?? {
    ...finalWindow(n),
    open: me.seasonPost.open,
  };
  const sp = me.seasonPost;
  const out = me.category === "none";
  const h = me.holding;
  const wl = me.welcome;

  if (out)
    return (
      <p className={s.standNote} style={{ fontSize: 14, margin: 0 }}>
        This wallet can’t earn this season. To join: hold a Simp Cult NFT
        {MONAD_CARD_ENABLED ? ", hold a Monad Card" : ""}, hold one of the listed NFTs or memecoins (see “What counts” under
        Today), or make {POINTS_CONFIG.tx.activeUser}+ transactions on Monad
        {me.txCount !== null ? ` (you have ${fmt(me.txCount)})` : ""}.
      </p>
    );

  return (
    <>
      <div className={s.standGrid}>
        <div>
          <div className={s.standK}>You earn in</div>
          <div className={s.engravedV}>{CATEGORY_POOL[me.category]}</div>
          <p className={s.standNote}>
            {CATEGORY_SHORT[me.category]}
            {me.holder ? ` · ${me.nfts} Simp${me.nfts === 1 ? "" : "s"} held` : ""}
            {me.category === "partner" && me.partnerHoldings?.length ? ` · holds ${me.partnerHoldings.join(", ")}` : ""}
            {me.categories.holder && me.categories.card ? ". Your card also opens “Post “simp” on X” in the 9% pool." : ""}
          </p>
        </div>
        <div>
          <div className={s.standK}>This season</div>
          <div className={s.engravedV}>{fmt(me.rank.points)} points earned</div>
          <p className={s.standNote}>{me.rank.rank ? `Rank #${me.rank.rank} on the leaderboard.` : "Not ranked yet."}</p>
        </div>
        {me.today && (
          <div>
            <div className={s.standK}>Today’s pot, paid at {potAt(now)}</div>
            <div className={s.engravedV}>{fmt(me.today.allowance)} points</div>
            <p className={s.standNote}>
              Shared by {fmt(me.today.participants)} simp{me.today.participants === 1 ? "" : "s"} so far.{" "}
              {me.today.mine.units === 0
                ? "Check in or post to get a share."
                : me.today.mine.roomLeft === 0
                  ? // at the cap the close adds nothing more, so no "~0" share line
                    "You’ve already had your full slice of today’s pot. Check-ins and posts still pay on the spot."
                  : `Your share so far: about ${fmt(me.today.mine.provisional)} points.`}
              {me.today.yesterdayShare ? ` Yesterday you got +${fmt(me.today.yesterdayShare)}.` : ""}
            </p>
          </div>
        )}
        <div>
          <div className={s.standK}>Season-end bonus</div>
          <div className={s.engravedV}>
            {sp.state === "approved" ? "Claimed" : sp.state === "pending" ? "In review" : w.open ? "Open now" : "Last 48 hours"}
          </div>
          <p className={s.standNote}>
            {sp.state === "approved"
              ? "Your claim post is in. You’re in the split."
              : "Season-end bonus: post in the last 48 hours to claim your share."}
            {sp.state === "none" && w.open && now !== null ? ` ${countdown(w.end - now)} left.` : ""}
            {sp.state === "none" && !w.open && now !== null && w.start > now ? ` Opens in ${countdown(w.start - now)}.` : ""}
            {w.open && me.projected.basis === "posters" && me.projected.posters > 0
              ? ` ${fmt(me.projected.posters)} posted so far; fewer posters, bigger shares.`
              : ""}
          </p>
        </div>
        {(me.categories.holder || h.nftDays > 0) && (
          <div>
            <div className={s.standK}>Holding</div>
            <div className={s.engravedV}>
              {fmt(h.nftDays)} day{h.nftDays === 1 ? "" : "s"} held
            </div>
            <p className={s.standNote}>
              Days you’ve held each NFT, added up. Paid once at season end.{" "}
              {h.missedSnapshot
                ? "Missed a check: no holding bonus this season."
                : h.txOk === false
                  ? "Make 1 Monad transaction to get it."
                  : `Surprise checks ${h.snapshots.taken} of ${h.snapshots.total} passed. Hold through all of them.`}
            </p>
          </div>
        )}
        <div>
          <div className={s.standK}>Welcome bonus</div>
          <div className={s.engravedV}>
            {wl.status === "granted" ? `+${fmt(wl.amount)} paid` : wl.status === "pending" ? `${fmt(wl.amount)} points` : "—"}
          </div>
          <p className={s.standNote}>
            {wl.status === "granted"
              ? "One time, done."
              : wl.status === "pending"
                ? wl.reason === "holding_time" && wl.eta && now !== null
                  ? `Lands once you’ve held your Simp ${POINTS_CONFIG.welcome.holdMinutes} min: about ${countdown(wl.eta - now)}.`
                  : "On its way. Check back soon."
                : wl.reason === "tokens_used"
                  ? "Your Simp already brought a welcome bonus to another wallet."
                  : wl.reason === "partner"
                    ? `Not for wallets that join with a listed NFT or memecoin: one token passed from new wallet to new wallet could collect it again and again. ${POINTS_CONFIG.tx.activeUser}+ Monad transactions bring it.`
                    : wl.reason === "forfeited"
                      ? "Not while this wallet’s points are taken away."
                      : "For wallets in the season."}
          </p>
        </div>
      </div>
      {me.simpDay?.enabled && (
        <p className={s.standNote} style={{ marginTop: 14 }}>
          {me.simpDay.active
            ? `Simp day is on: every check-in, post and alpha counts ${me.simpDay.multiplier}× until 00:00 UTC${me.telegram.multiplier !== 1 ? `, on top of Telegram (${mult(me.telegram.multiplier * me.simpDay.multiplier)} in all)` : ""}. Games and bonuses stay as they are.`
            : `Simp day: post “simp” on X today and every check-in, post and alpha counts ${me.simpDay.multiplier}× until 00:00 UTC, that post included. Every day, from 00:00 UTC.`}
        </p>
      )}
      <p className={s.standNote} style={{ marginTop: 14 }}>
        {me.telegram.rule && me.telegram.rule.live !== false ? (
          me.telegram.rule.tier === "shown" ? (
            `Telegram shown as your name: every check-in, post and alpha counts ${mult(me.telegram.multiplier)}.`
          ) : (
            `Every check-in, post and alpha counts ${mult(me.telegram.multiplier)} right now. Verify your Telegram with the bot and show it as your name for ${mult(me.telegram.bonus)}.`
          )
        ) : me.telegram.bound ? (
          `Telegram linked: every check-in, post and alpha counts ${me.telegram.multiplier}×.`
        ) : (
          <>
            Link Telegram on <Link href="/join">the join page</Link> and every check-in, post and alpha counts{" "}
            {me.telegram.bonus}×. Optional.
          </>
        )}
      </p>
    </>
  );
}

/* ───────────────────────────── history (receipt roll) ───────────────────────────── */

export function ReceiptRoll({ me }: { me: Me }) {
  const [view, setView] = useState<"ledger" | "slips">("ledger");
  const [shown, setShown] = useState(12);
  const ledger = useQuery({
    queryKey: ["points", "ledger"],
    queryFn: () => api<{ entries: LedgerEntry[] }>("/api/points/ledger?limit=50"),
    retry: retryPolicy,
  });
  const rows = ledger.data?.entries ?? [];
  const pending = me.submissions.filter((x) => x.status === "pending").length;
  const views = ["ledger", "slips"] as const;

  return (
    <section className={cx(s.paper, s.roll)} aria-label="Your history">
      <div className={s.rollHead}>
        <strong>Simp Machine</strong>
        SIMP Points · {short(me.address)}
      </div>
      <div className={s.rollSwitch} role="tablist" aria-label="History view">
        {views.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            id={`roll-${v}`}
            aria-controls="roll-panel"
            aria-selected={view === v}
            tabIndex={view === v ? 0 : -1}
            onClick={() => setView(v)}
            onKeyDown={(e) => rovingKeyDown(e, views, view, setView, (id) => `roll-${id}`)}
          >
            {v === "ledger" ? "Points" : `Submissions${pending ? ` (${pending})` : ""}`}
          </button>
        ))}
      </div>
      <hr className={s.rule} />
      <div role="tabpanel" id="roll-panel" aria-labelledby={`roll-${view}`} tabIndex={0}>
        {view === "ledger" ? (
          ledger.isLoading ? (
            <p className={s.empty}>Loading…</p>
          ) : ledger.error ? (
            <p className={s.empty}>We couldn’t load your history. Reload the page to try again.</p>
          ) : rows.length === 0 ? (
            <p className={s.empty}>Nothing yet. Check in to earn your first points.</p>
          ) : (
            <ul className={s.lines}>
              {rows.slice(0, shown).map((e) => (
                <li key={`${e.id}-${e.ts}`} className={s.line}>
                  <span className={s.lineWhen}>{stamp(e.ts)}</span>
                  <span className={s.lineWhat} title={reasonLabel(e)}>
                    {reasonLabel(e)}
                  </span>
                  <span className={s.lineAmt} data-neg={e.amount < 0}>
                    {e.amount >= 0 ? "+" : "−"}
                    {fmt(Math.abs(e.amount))}
                  </span>
                </li>
              ))}
            </ul>
          )
        ) : me.submissions.length === 0 ? (
          <p className={s.empty}>Nothing submitted yet. Submit a post above.</p>
        ) : (
          <ul className={s.lines}>
            {me.submissions.map((x) => (
              <li key={x.id} className={s.line}>
                <span className={s.lineWhen}>{stamp(x.createdAt)}</span>
                <span className={s.lineWhat}>
                  {x.url ? (
                    <a href={x.url} target="_blank" rel="noreferrer">
                      {KIND_LABEL[x.kind]} · {x.url.replace(/^https:\/\/x\.com\//, "")}
                    </a>
                  ) : (
                    `${KIND_LABEL[x.kind]} · ${x.title}`
                  )}
                </span>
                <span className={cx(s.lineAmt, s.lineTag)} data-s={x.status}>
                  {x.status === "approved" ? `Paid +${fmt(x.reward ?? 0)}` : x.status === "pending" ? "In review" : "Declined"}
                </span>
                {x.status === "rejected" && x.reviewNote && <span className={s.lineNote}>{x.reviewNote}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {view === "ledger" && rows.length > shown && (
        <div style={{ textAlign: "center" }}>
          <button type="button" className={s.inkBtn} onClick={() => setShown((n) => n + 12)}>
            Show more
          </button>
        </div>
      )}
      <hr className={s.rule} />
      <div className={s.total}>
        <span>balance</span>
        <span>{fmt(me.balance)}</span>
      </div>
      {!!me.sPoints && (
        <div className={s.total}>
          <span>sPoints, for games only</span>
          <span>{fmt(me.sPoints)}</span>
        </div>
      )}
    </section>
  );
}

/* ───────────────────────────── season gauge ───────────────────────────── */

const CHIPS: Record<PoolId, { n: number; color: string }> = {
  active: { n: 7, color: "#d9a845" },
  holding: { n: 2, color: "#e4d2b0" },
  monad: { n: 1, color: "#6e54ff" },
};

function Dial({ progress }: { progress: number | null }) {
  const cxp = 150;
  const cy = 150;
  const r = 118;
  const p = progress === null ? 0 : Math.min(1, Math.max(0, progress));
  const pt = (t: number, rr: number) => {
    const a = Math.PI * (1 - t);
    // rounded so server and client markup agree
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return [r2(cxp + rr * Math.cos(a)), r2(cy - rr * Math.sin(a))] as const;
  };
  const [ex, ey] = pt(p, r);
  const [nx, ny] = pt(p, r - 26);
  const days = POINTS_CONFIG.season.lengthDays;
  return (
    <svg
      className={s.dial}
      viewBox="0 0 300 168"
      role="img"
      aria-label={progress === null ? "Season clock" : `Season ${Math.round(p * 100)}% done`}
    >
      <defs>
        <linearGradient id="brass" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#f6dc95" />
          <stop offset="0.45" stopColor="#d9a845" />
          <stop offset="1" stopColor="#7a5418" />
        </linearGradient>
      </defs>
      <path
        d={`M ${cxp - r} ${cy} A ${r} ${r} 0 0 1 ${cxp + r} ${cy}`}
        fill="none"
        stroke="#7a5418"
        strokeWidth="2"
        opacity="0.6"
      />
      {p > 0 && (
        <path
          d={`M ${cxp - r} ${cy} A ${r} ${r} 0 0 1 ${ex} ${ey}`}
          fill="none"
          stroke="url(#brass)"
          strokeWidth="4"
          strokeLinecap="round"
        />
      )}
      {Array.from({ length: days + 1 }, (_, i) => {
        const major = i % 7 === 0;
        const [x1, y1] = pt(i / days, r + 6);
        const [x2, y2] = pt(i / days, r + (major ? 18 : 11));
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={major ? "#d9a845" : "#7a5418"}
            strokeWidth={major ? 2 : 1}
          />
        );
      })}
      {Array.from({ length: 7 }, (_, w) => {
        const [x, y] = pt(w / 6, r - 16);
        return (
          <text
            key={w}
            x={x}
            y={y + 4}
            textAnchor="middle"
            fontSize="12"
            className={s.dialWeek}
            fontFamily="var(--font-mono, monospace)"
          >
            {w === 0 ? "" : `w${w}`}
          </text>
        );
      })}
      {progress !== null && (
        <>
          <line x1={cxp} y1={cy} x2={nx} y2={ny} stroke="url(#brass)" strokeWidth="3" strokeLinecap="round" />
          <circle cx={cxp} cy={cy} r="9" fill="url(#brass)" stroke="#2b1320" strokeWidth="1.5" />
          <circle cx={cxp} cy={cy} r="2.5" fill="#2b1320" />
        </>
      )}
    </svg>
  );
}

/** "Day 5 of 42" (or a fallback) for the season gauge and its fold */
export function seasonDayLabel(info: SeasonInfo | undefined, now: number | null): string {
  const progress = info && info.live && now !== null ? (now - info.start) / (info.end - info.start) : null;
  const dayOf =
    progress !== null
      ? Math.min(POINTS_CONFIG.season.lengthDays, Math.floor(progress * POINTS_CONFIG.season.lengthDays) + 1)
      : null;
  return dayOf
    ? `Day ${dayOf} of ${POINTS_CONFIG.season.lengthDays}`
    : info && !info.live
      ? "Not started"
      : "Six weeks a season";
}

export function SeasonMachine({ info, warming }: { info?: SeasonInfo; warming?: boolean }) {
  const now = useNow(60_000);
  const n = info?.season ?? Math.max(1, seasonAt());
  const pools = info?.pools ?? POOLS.map((pool) => ({ pool, budget: poolBudget(pool, n), emitted: -1 }));
  const total = pools.reduce((a, p) => a + p.budget, 0);
  const nextTotal = POOLS.reduce((a, p) => a + poolBudget(p, n + 1), 0);
  const progress = info && info.live && now !== null ? (now - info.start) / (info.end - info.start) : null;

  return (
    <div>
      <div className={s.panelHead}>
        <span className={s.foldSub}>Season {n}</span>
        <span className="t-label">{info ? `${fmt(info.simps)} simps earning${info.activeWeek ? ` · ${fmt(info.activeWeek)} active this week` : ""}` : warming ? "Warming up" : "—"}</span>
      </div>
      <div className={s.dialWrap}>
        <Dial progress={progress} />
        <div className={s.dialLabel}>{seasonDayLabel(info, now)}</div>
      </div>
      <div className={s.onTable}>
        <span className="t-eyebrow">Points available this season</span>
        <span className={s.onTableNum}>{fmt(total)}</span>
      </div>
      <ul className={s.rack}>
        {pools.map((p) => {
          const chip = CHIPS[p.pool];
          const taken = p.emitted > 0 && p.budget > 0 ? Math.floor((p.emitted / p.budget) * chip.n) : 0;
          const share = POINTS_CONFIG.poolBps[p.pool] / 100;
          return (
            <li key={p.pool} className={s.rackRow}>
              <div className={s.stack} aria-hidden>
                {Array.from({ length: chip.n }, (_, i) => (
                  <span
                    key={i}
                    className={s.chipDisc}
                    data-taken={i >= chip.n - taken}
                    style={{ ["--c" as string]: chip.color }}
                  />
                ))}
              </div>
              <div>
                <div className={s.rackName}>{POOL_LABEL[p.pool]}</div>
                <div className={s.rackMeta}>
                  {share}%, {p.emitted >= 0 ? `${fmt(p.emitted)} paid out` : "paid out: —"}
                </div>
              </div>
              <div className={s.rackAmt}>
                {fmt(p.budget)}
                <small>
                  {p.pool === "active"
                    ? "10% day by day, 90% at season end"
                    : p.pool === "holding"
                      ? "Once, at season end"
                      : MONAD_CARD_ENABLED
                        ? "Card 9% + Monad users 1%"
                        : "Monad users 1%, card 9% soon"}
                </small>
              </div>
            </li>
          );
        })}
      </ul>
      <div className={s.next}>
        <span>Next season pays half.</span>
        <b>{fmt(nextTotal)}</b>
      </div>
    </div>
  );
}

/* ───────────────────────────── leaderboard ───────────────────────────── */

const BOARD_SIZE = 12;

/** "2d 4h", "5h 12m", "9m": time left until `t` */
function timeLeft(t: number, now: number) {
  const m = Math.max(0, Math.floor((t - now) / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

const BOARD_LABEL: Record<BoardKind, string> = { games: "Combined", season: "Season points", week: "Weekly games" };
/** a board name: @handle with a ✓ when proven, a quieter style when typed; otherwise the short address */
function who(r: { address: string } & NameFields) {
  if (!r.name) return short(r.address);
  return (
    <span className={r.nameVerified ? undefined : s.nameTyped} title={nameTitle({ verified: r.nameVerified, via: r.nameVia })}>
      @{r.name}
      {r.nameVerified && (
        <span className={s.nameMark} aria-label="verified">
          {" "}
          ✓
        </span>
      )}
    </span>
  );
}
const whoText = (r: { address: string; name?: string }) => (r.name ? `@${r.name}` : short(r.address));

function WeekPanel({ mine, warming }: { mine?: string; warming?: boolean }) {
  const [ref, onScreen] = useOnScreen();
  const wk = useBoardQuery<WeekBoard>("week", onScreen, !warming);
  const own = useMine<MineWeek>("week", mine, onScreen);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const d = wk.data;
  const prizes = d?.prizes ?? POINTS_CONFIG.gameWeek.prizes;
  const min = d?.minRounds ?? POINTS_CONFIG.gameWeek.minRounds;
  // the prize limit: announced until its first week begins, then simply one of the rules
  const limited = !!d && d.week >= (d.limitFrom ?? POINTS_CONFIG.gameWeek.limitFrom);
  const status = warming
    ? "The board isn’t ready yet."
    : wk.isLoading
      ? "Loading the week…"
      : wk.error && !d
        ? "We couldn’t load this week’s board. Please try again shortly."
        : !d?.rows.length
          ? "No games played this week yet. Win the most to take #1."
          : null;
  return (
    <div ref={ref}>
      <p className={s.weekHead}>
        <span>
          Resets in <b>{d ? timeLeft(d.endsAt, now) : "…"}</b> · Monday 00:00 UTC
        </span>
        <span className={s.weekPrizes}>Top 5{limited ? ", up to" : ""}: {prizes.map((p) => fmt(p)).join(" · ")}</span>
      </p>
      {d && !limited && (
        <p className={s.weekNew}>
          <b>New from {prizeLimitDay()}:</b> a weekly prize is never higher than what you bet in the games that week. This week’s prizes
          don’t change.
        </p>
      )}
      {status && (
        <p className={s.boardEmpty} role="status">
          {status}
        </p>
      )}
      <ol className={s.boardRows}>
        {withMyWeek(d?.rows ?? [], min, d?.week, own, wk.dataUpdatedAt).map((r) => (
          <li key={r.address} className={s.boardRow} data-top={!!r.prize && r.rank <= 3} data-rank={r.rank} data-me={r.address === mine} data-out={!r.qualifies}>
            <span className={s.boardRank}>{r.rank}</span>
            <span title={r.name ? short(r.address) : undefined}>
              {who(r)}
              {r.address === mine && <span className={s.boardYou}>you</span>}
            </span>
            <span className={s.dots} aria-hidden />
            <span className={s.boardPts}>
              {signed(r.net)}
              <span className={s.boardGames} data-sign={r.prize ? "up" : undefined}>
                {r.prize ? `+${fmt(r.prize)} bonus · ` : ""}
                {r.rounds < min ? `${r.rounds}/${min} rounds` : `${fmt(r.rounds)} rounds`}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {d?.lastWeek && d.lastWeek.winners.length > 0 && (
        <p className={s.weekLast}>
          Last week: {d.lastWeek.winners.map((w, i) => `${i + 1}. ${whoText(w)} +${fmt(w.prize)}`).join(" · ")}
        </p>
      )}
      {d?.lastWeek?.checking && (
        <p className={s.weekLast}>
          {d.lastWeek.readyAt && d.lastWeek.readyAt > now
            ? "Last week’s top 5 come on Monday at 06:00 UTC, once the last rounds are paid."
            : "Last week’s top 5 are being checked. Their bonuses are paid after that."}
        </p>
      )}
      <p className={s.boardFoot}>
        Net profit from the games this week (wins minus bets). To place you need a profit, at least {min} rounds in the week and a
        wallet that earns points.{" "}
        {limited && "Your bonus is never higher than what you bet that week; a bet that was cancelled or handed back doesn’t count. "}
        After the Monday reset we check the top 5, then pay their bonus; if a wallet is left out, its bonus goes to the next one. Ties go
        to whoever played more rounds.
      </p>
    </div>
  );
}

export function Board({
  me,
  myName,
  myRank,
  warming,
  onSignIn,
}: {
  me?: string | null;
  /** your public name, for your own row under the board */
  myName?: PublicName | null;
  myRank?: Me["rank"];
  warming?: boolean;
  /** signed out: one "your name here" row that starts sign-in */
  onSignIn?: () => void;
}) {
  const [board, setBoard] = useState<BoardKind>("games");
  const isWeek = board === "week";
  const [ref, onScreen] = useOnScreen();
  const lb = useBoardQuery<{ season: number; rows: LeaderRow[]; copyAt?: number }>(board, onScreen && !isWeek, !warming && !isWeek);
  const mine = me?.toLowerCase();
  const own = useMine<MineSeason>(board, isWeek ? undefined : mine, onScreen);
  // a failed refresh keeps the board on screen
  const live = !warming && !!lb.data;
  const which = board === "season" ? "season" : "games";
  const rows = live && !isWeek ? withMySeason(lb.data!.rows, which, own, lb.dataUpdatedAt).slice(0, BOARD_SIZE) : [];
  const meOnBoard = rows.some((r) => r.address === mine);
  const rank = own.data && own.at >= lb.dataUpdatedAt - BOARD_POLL_MS ? own.data : myRank;
  const myPlace = board === "games" ? rank?.gamesRank : rank?.rank;
  const myValue = (rank?.points ?? 0) + (board === "games" ? (rank?.games ?? 0) : 0);
  const extra = !meOnBoard && !!myPlace && !!me;
  const boards = ["games", "season", "week"] as const;
  const status = warming
    ? "The board isn’t ready yet."
    : lb.isLoading
      ? "Loading the board…"
      : lb.error && !lb.data
        ? "We couldn’t load the leaderboard. Please try again shortly."
        : rows.length === 0
          ? board === "games"
            ? "No one is ranked yet. Earn or win points to take first place."
            : "No one is ranked yet. The first to earn points takes first place."
          : null;
  /** small "games +1,200" note beside a row (only when games moved it) */
  const gamesNote = (g: number | undefined) =>
    g ? (
      <span className={s.boardGames} data-sign={g > 0 ? "up" : "down"}>
        games {g > 0 ? "+" : "−"}
        {fmt(Math.abs(g))}
      </span>
    ) : null;

  return (
    <div className={s.board} ref={ref}>
      <div className={s.panelHead}>
        <span className={s.foldSub}>Top simps</span>
        <span className="t-label">Season {lb.data?.season ?? Math.max(1, seasonAt())}</span>
      </div>
      <CopyNote at={isWeek ? undefined : lb.data?.copyAt} />
      <div className={s.boardSwitch} role="tablist" aria-label="Which board">
        {boards.map((b) => (
          <button
            key={b}
            type="button"
            role="tab"
            id={`board-${b}`}
            aria-controls="board-panel"
            aria-selected={board === b}
            tabIndex={board === b ? 0 : -1}
            onClick={() => setBoard(b)}
            onKeyDown={(e) => rovingKeyDown(e, boards, board, setBoard, (id) => `board-${id}`)}
          >
            {BOARD_LABEL[b]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="board-panel" aria-labelledby={`board-${board}`}>
        {isWeek ? (
          <WeekPanel mine={mine} warming={warming} />
        ) : (
          <>
            {status && (
              <p className={s.boardEmpty} role="status">
                {status}
              </p>
            )}
            <ol className={s.boardRows}>
              {rows.map((r) => {
                const isMe = r.address === mine;
                const value = board === "games" ? (r.total ?? r.points) : r.points;
                return (
                  <li key={r.address} className={s.boardRow} data-top={r.rank <= 3} data-rank={r.rank} data-me={isMe}>
                    <span className={s.boardRank}>{r.rank}</span>
                    <span title={r.name ? short(r.address) : undefined}>
                      {who(r)}
                      {isMe && <span className={s.boardYou}>you</span>}
                    </span>
                    <span className={s.dots} aria-hidden />
                    <span className={s.boardPts}>
                      {fmt(value)}
                      {gamesNote(r.games)}
                    </span>
                  </li>
                );
              })}
              {extra && (
                <li className={s.boardRow} data-me="true">
                  <span className={s.boardRank}>{myPlace}</span>
                  <span>
                    {myName ? who({ address: me!, name: myName.name, nameVerified: myName.verified, nameVia: myName.via }) : short(me!)}
                    <span className={s.boardYou}>you</span>
                  </span>
                  <span className={s.dots} aria-hidden />
                  <span className={s.boardPts}>
                    {fmt(myValue)}
                    {gamesNote(rank?.games)}
                  </span>
                </li>
              )}
              {!me && onSignIn && (
                <li className={s.boardInvite}>
                  <button type="button" className={s.boardInviteBtn} onClick={onSignIn}>
                    <span className={s.boardRank}>{rows.length + 1}</span>
                    <span>Sign in to join the leaderboard</span>
                  </button>
                </li>
              )}
            </ol>
            <p className={s.boardFoot}>
              {board === "season"
                ? "Ranked by points earned this season. Your season-end share is based on this number; game wins and losses are shown beside it."
                : "Season points plus what you’ve won or lost at the games this season. Game wins are yours to spend, but the season-end share counts earned points only."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── how points work ───────────────────────────── */

export function Paytable() {
  const now = useNow(60_000);
  const n = Math.max(1, seasonAt());
  const r = POINTS_CONFIG.rewards;
  const w = POINTS_CONFIG.welcome;
  const rows: { k: string; n: string; v: string }[] = [
    {
      k: "Check in",
      n: `Every wallet in the season, once a day. Streaks add 10% a day, up to 2× on day ${MAX_STREAK_DAYS}.`,
      v: `${shares(checkinReward(n, 1))}–${shares(checkinReward(n, 99))} shares`,
    },
    {
      k: KIND_LABEL.x_post,
      n: `Holders. Must say “simp”; checked and paid on the spot. ${r.xPost.dailyCap} a day.`,
      v: `${sharesLabel(scaledReward(r.xPost.reward, n))} per post`,
    },
    {
      k: KIND_LABEL.simp_post,
      n: `${MONAD_CARD_ENABLED ? "Monad Card holders, " : ""}Monad users with ${POINTS_CONFIG.tx.activeUser}+ transactions and holders of a listed NFT or memecoin. Paid on the spot. ${r.simpPost.dailyCap} a day.`,
      v: `${sharesLabel(scaledReward(r.simpPost.reward, n))} per post`,
    },
    {
      k: "Share alpha",
      n: "The team reviews it.",
      v: `up to ${sharesLabel(scaledReward(r.alpha.max, n))}`,
    },
    {
      k: "Telegram linked",
      n: "Every check-in, post and alpha counts this many times.",
      v: `${POINTS_CONFIG.telegramMultiplier}× shares`,
    },
    ...(POINTS_CONFIG.simpDaily.enabled
      ? [
          {
            k: "Simp day",
            n: `Post “simp” on X (posted that day) and every check-in, post and alpha counts ${SIMP_X}× until 00:00 UTC, that post included. Stacks with Telegram (${POINTS_CONFIG.telegramMultiplier}× × ${SIMP_X}). Not games or bonuses.`,
            v: `${SIMP_X}× shares`,
          },
        ]
      : []),
    {
      k: "Welcome bonus",
      n: `Once: holders after ${w.holdMinutes} min holding, Monad Card holders and active Monad users right away. Not for list holders.`,
      v: `${fmt(w.holder)} / ${fmt(w.community)} points`,
    },
    ...(r.checkin.holderMultiplier > 1
      ? [
          {
            k: "Simp Cult holders",
            n: "Every daily check-in counts double, added on the check-in itself. A simp day is the same 2×, so the two don’t add up to 4×.",
            v: `${r.checkin.holderMultiplier}× shares`,
          },
        ]
      : []),
    { k: "Holding", n: "Paid once at season end, split by the days you’ve held each NFT.", v: "21% of the season" },
    {
      k: `Today’s pot (paid at ${potAt(now)})`,
      n: `Each day’s budget, split by that day’s shares, up to ${CAP_PCT}% of the pot each. Check-ins and posts pay on the spot either way.`,
      v: `${CAP_PCT}% max each`,
    },
    {
      k: "Season-end bonus",
      n: "Claim post (last 48h): posters split it, plus any unspent daily budget.",
      v: "90% of the pool",
    },
    { k: "Simp Machine", n: "Spend points on the slot.", v: "Play" },
  ];
  return (
    <section className={cx(s.paper, s.paytable)} aria-label="How points work">
      <p className={s.payLead}>
        Every action earns <b>shares</b> in today’s pot: in Season {n}, one check-in is{" "}
        {sharesLabel(checkinReward(n, 1))}. At {potAt(now)} the pot is split by shares, so quiet days pay more each.
      </p>
      <ul className={s.payRows}>
        {rows.map((x) => (
          <li key={x.k} className={s.payRow}>
            <span>
              {x.k === "Simp Machine" ? (
                <Link href="/games/slot" className={s.tapLink}>
                  {x.k}
                </Link>
              ) : (
                x.k
              )}
              <small>{x.n}</small>
            </span>
            <span className={s.dots} aria-hidden />
            <span>{x.v}</span>
          </li>
        ))}
      </ul>
      <p className={s.payFine}>
        Each season pays out half of what’s left, and every reward halves with it. In the active and community pools, 10%
        is paid day by day: each day gets an even slice, a little is paid the moment you act, and the rest is split at the
        end of the day among everyone who showed up, up to {CAP_PCT}% of the pot each; anything left rolls
        into the next days, and whatever is still unspent at season end joins the season-end bonus. The other 90% is the
        season-end bonus, split by points earned among wallets that post a claim post in the last 48 hours. Holders split
        the holding pool by the days they’ve held each NFT, if they hold through all 5 surprise checks and have made a
        Monad transaction. When a season closes, what you earned is saved as a permanent record on your wallet.
      </p>
    </section>
  );
}

/* ───────────────────────────── states ───────────────────────────── */

type LastSeen = { balance: number; streak: number; at: number };
const lastKey = (a: string) => `simp:last:${a.toLowerCase()}`;
/** this browser's own note of the wallet's last balance and streak, to show if the database stops answering */
export function useLastSeen(address: string | null | undefined, me: Me | undefined): LastSeen | null {
  useEffect(() => {
    if (!me) return;
    try {
      localStorage.setItem(lastKey(me.address), JSON.stringify({ balance: me.balance, streak: me.checkin.streak, at: Date.now() }));
    } catch {
      /* storage blocked: there is just no note to show */
    }
  }, [me]);
  const raw = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return address ? localStorage.getItem(lastKey(address)) : null;
      } catch {
        return null;
      }
    },
    () => null,
  );
  try {
    return raw ? (JSON.parse(raw) as LastSeen) : null;
  } catch {
    return null;
  }
}

const asOf = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function CopyNote({ at }: { at?: number }) {
  return at ? <p className={s.standNote}>Live numbers are paused. This is the saved copy from {asOf(at)}.</p> : null;
}

/* ───────────────────────────── your status: bonuses and approvals ───────────────────────────── */

/** What multiplies this wallet's points right now, and where its submissions stand. */
export function YourStatus({ me }: { me: Me }) {
  if (me.category === "none") return null;
  const holder = me.checkin.holderBonus ?? 1;
  const simp = me.simpDay?.active ? me.simpDay.multiplier : 1;
  const tg = me.telegram.multiplier;
  // the next check-in is streak + 1, whether or not today's is done; today's simp day won't reach tomorrow's
  const c = POINTS_CONFIG.rewards.checkin;
  const streak = 1 + Math.min(c.maxStreakBonus, me.checkin.streak * c.streakBonusPerDay);
  const total = Math.max(holder, me.checkin.checkedInToday ? 1 : simp) * tg * streak;
  const count = (st: Submission["status"]) => me.submissions.filter((x) => x.status === st).length;
  const last = me.submissions.find((x) => x.status !== "pending");
  const cell = (k: string, v: string, on: boolean, note: ReactNode) => (
    <div>
      <div className={s.standK}>{k}</div>
      <div className={s.engravedV} data-on={on}>
        {v}
      </div>
      <p className={s.standNote}>{note}</p>
    </div>
  );
  return (
    <section className={s.velvet} aria-labelledby="status-title">
      <div className={s.panelHead}>
        <h2 id="status-title" className={s.panelTitle}>
          Bonuses and approvals
        </h2>
        <span className="t-label">
          Next check-in counts {mult(Math.round(total * 100) / 100)}
        </span>
      </div>
      <div className={s.standGrid}>
        {cell(
          "Holder bonus",
          holder > 1 ? `${holder}× on` : "Off",
          holder > 1,
          holder > 1 ? "Every daily check-in, automatically." : me.holder ? "Back next season: a holding check was missed." : "Hold a Simp Cult NFT and every check-in counts 2×.",
        )}
        {cell(
          "Telegram",
          tg > 1 ? `${mult(tg)} on` : "Off",
          tg > 1,
          tg > 1 ? "Check-ins, posts and alpha." : <>Link it on <Link href="/join">the join page</Link> for up to {mult(me.telegram.bonus)}.</>,
        )}
        {me.simpDay?.enabled &&
          cell(
            "Simp day",
            simp > 1 ? `${simp}× on` : "Off",
            simp > 1,
            simp > 1 ? "Check-ins, posts and alpha until 00:00 UTC." : `Post “simp” on X today for ${me.simpDay.multiplier}× until 00:00 UTC.`,
          )}
        {cell(
          "Streak",
          `${me.checkin.streak} day${me.checkin.streak === 1 ? "" : "s"}`,
          me.checkin.streak > 0,
          me.checkin.streak >= MAX_STREAK_DAYS ? "Check-ins are at the 2× streak maximum." : `+10% a day on check-ins, up to 2× on day ${MAX_STREAK_DAYS}.`,
        )}
        {cell(
          "Approvals",
          count("pending") ? `${count("pending")} in review` : "All reviewed",
          count("pending") > 0,
          <>
            {count("approved")} approved, {count("rejected")} declined.
            {last ? ` Latest: ${KIND_LABEL[last.kind]}, ${last.status === "approved" ? `+${fmt(last.reward ?? 0)}${last.double || (last.simpDay ?? 1) > 1 ? " at 2×" : ""}` : `declined${last.reviewNote ? ` (${last.reviewNote})` : ""}`}.` : ""}
          </>,
        )}
      </div>
      {holder > 1 && simp > 1 && <p className={s.standNote}>The holder bonus and a simp day are the same 2×, so together they still count 2×.</p>}
    </section>
  );
}

export function WarmingUp({ last }: { last?: LastSeen | null }) {
  return (
    <section className={cx(s.velvet, s.out)} aria-live="polite">
      <p className="t-eyebrow">Notice</p>
      <p className={s.tube}>Points are paused for now</p>
      <p className={s.outText}>
        Our database isn’t answering, so check-ins, posts and games are on hold. Your balance and your
        streak are saved.
      </p>
      {last && (
        <p className={s.outText}>
          Your last known balance: <b>{fmt(last.balance)} points</b>, {last.streak}-day streak ({asOf(last.at)}).
        </p>
      )}
    </section>
  );
}

export function Printing({ label = "Loading your quests" }: { label?: string }) {
  return (
    <section className={s.today} aria-busy="true" aria-live="polite">
      <div className={s.todayHead}>
        <h2 className={s.panelTitle}>Today</h2>
      </div>
      <ul className={s.quests}>
        {[86, 64, 72].map((wd, i) => (
          <li key={i}>
            <div className={cx(s.paper, s.quest, s.printing)}>
              {i === 0 ? <span>{label}…</span> : <span aria-hidden>{"\u00a0"}</span>}
              <span className={s.printingLine} style={{ width: `${wd}%` }} />
              <span className={s.printingLine} style={{ width: `${wd - 20}%` }} />
              <span className={s.printingLine} style={{ width: `${wd - 8}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Jammed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className={cx(s.paper, s.slip)} style={{ maxWidth: 560 }} role="alert">
      <p className={s.admit}>We couldn’t load your points</p>
      <p className={s.questNote}>{plain(message)}</p>
      <div>
        <button type="button" className="btn btn-ghost btn-on-paper" onClick={onRetry}>
          Try again
        </button>
      </div>
      <span className={s.stamp} style={{ top: "auto", bottom: 18 }} aria-hidden>
        <span className={s.stampBig}>jammed</span>
      </span>
    </section>
  );
}
