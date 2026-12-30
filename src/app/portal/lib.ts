"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import type { LedgerEntry } from "@/lib/points/ledger";
import type { Submission, SubmissionKind } from "@/lib/points/submissions";
import type { BucketId, PoolId } from "@/lib/points/config";
import type { NameChoice, NameVia, PublicName } from "@/lib/points/names";
import { ApiError } from "./api-error";
import { FIXTURES_ENABLED, fixtureApi, readFixture } from "./fixtures";

export { ApiError };
export type { LedgerEntry, NameChoice, PublicName, Submission, SubmissionKind, PoolId, BucketId };

/** partner: a "community holder" (a listed NFT / memecoin other than Simp Cult; src/lib/eligible.ts) */
export type Category = "holder" | "card" | "active_monad" | "partner" | "none";

/** the daily 2× (POINTS_CONFIG.simpDaily): `multiplier` applies only while `active` */
export type SimpDay = { enabled: boolean; active: boolean; multiplier: number; endsAt: number | null; since: number | null };

export type TodayPool = {
  bucket: BucketId;
  day: string;
  allowance: number;
  instantPaid: number;
  left: number;
  participants: number;
  totalUnits: number;
  closesAt: number;
  /** the most one wallet can get today (instant + share) */
  walletCap?: number;
  mine?: { units: number; instant?: number; provisional: number; roomLeft?: number };
};

export type Welcome =
  | { status: "granted"; amount: number; at: number }
  | { status: "pending"; amount: number; eta: number | null; reason: "holding_time" | "budget" | "season_closed" }
  | { status: "not_eligible"; reason: "not_in_season" | "tokens_used" | "partner" | "forfeited" };

export type Me = {
  address: string;
  balance: number;
  /** bought points; absent from older answers and design fixtures */
  sPoints?: number;
  holder: boolean;
  nfts: number;
  monadCard: { enabled: boolean; holder: boolean };
  category: Category;
  categoryLabel: string;
  categories: { holder: boolean; card: boolean; activeMonad: boolean; partner?: boolean };
  /** the listed NFTs / memecoins (not Simp Cult) that make this wallet a community holder */
  partnerHoldings?: string[];
  txCount: number | null;
  /** absent from older API responses and design fixtures */
  simpDay?: SimpDay;
  telegram: {
    bound: boolean;
    multiplier: number;
    bonus: number;
    /** the show-your-Telegram rule; present only once the bot runs */
    rule?: {
      /** the 50% rule is on (bot running); before that, showing changes the board only */
      live?: boolean;
      /** proven handle (bot or admin-confirmed): gets the verified mark on the board */
      verified?: boolean;
      /** false for a team handle an admin hasn't confirmed */
      showable?: boolean;
      tier: "shown" | "hidden" | "unbound";
      show: boolean;
      changedAt: number | null;
      cooldownHours: number;
      hiddenFactor: number;
    };
  };
  /** the names this wallet can go by, and the one everyone sees (lib/points/names.ts); absent from older answers and design fixtures */
  name?: {
    shown: PublicName | null;
    /** a name was linked before names showed by default: ask whether to show it */
    ask: boolean;
    telegram: string | null;
    x: string | null;
  };
  welcome: Welcome;
  seasonPost: { season: number; windowStart: number; windowEnd: number; open: boolean; state: "none" | "pending" | "approved" };
  holding: {
    nftDays: number;
    totalNftDays: number;
    missedSnapshot: boolean;
    txOk: boolean | null;
    snapshots: { taken: number; total: number };
  };
  projected: {
    earned: Partial<Record<BucketId, number>>;
    share: Partial<Record<BucketId, number>>;
    total: number;
    basis: "posters" | "if_all_post";
    posters: number;
    /** false: the estimate leaves out the daily budget that will go unspent (added at season end) */
    includesUnspentDaily?: boolean;
  };
  /** today's daily split in the wallet's sub-pool (null when it can't earn) */
  today:
    | null
    | (Omit<TodayPool, "walletCap" | "mine"> & {
        checkinNow: number | null;
        postNow: number;
        /** the most one wallet can take from today's pool (5%) */
        maxToday: number;
        walletCap: number;
        mine: { units: number; instant: number; provisional: number; roomLeft: number };
        yesterdayShare?: number | null;
      });
  checkin: { checkedInToday: boolean; streak: number; nextReward: number; /** 2 for Simp Cult holders: applied on every check-in */ holderBonus?: number };
  x: { handle: string; verified: boolean; code?: string } | null;
  /** the private profile; X posts need `ready` (a verified handle this wallet owns) */
  profile: Profile;
  caps: Record<SubmissionKind, number>;
  submissions: Submission[];
  rank: { rank: number | null; points: number; games?: number; gamesRank?: number | null };
  admin: boolean;
};

export type Profile = {
  ready: boolean;
  x: {
    handle: string;
    verified: boolean;
    code?: string;
    claimedAt: number;
    verifiedAt?: number;
    name?: string;
    avatar: string | null;
  } | null;
  telegram: {
    bound: boolean;
    handle?: string;
    method?: "declared" | "bot";
    /** an admin took the last handle off the board, and why */
    removed?: { handle: string; reason: string; at: number };
  };
  /** paid / review / void count the latest 20 slips; total is all-time */
  slips: { total?: number; paid: number; review: number; void: number };
  releaseCooldownDays: number;
};

export type SeasonInfo = {
  /** the live database isn't answering: these numbers are the saved copy from then */
  copyAt?: number;
  season: number;
  live: boolean;
  start: number;
  end: number;
  pools: { pool: PoolId; budget: number; emitted: number }[];
  buckets?: {
    bucket: BucketId;
    pool: PoolId;
    budget: number;
    instantCap: number;
    instantPaid: number;
    endPot: number;
    endPaid: number;
    basis: number;
    open: boolean;
  }[];
  finalWindow?: { start: number; end: number; open: boolean };
  snapshots?: { taken: number; total: number };
  today?: TodayPool[];
  telegramMultiplier?: number;
  simps: number;
  /** wallets that checked in, played or posted in the last 7 days */
  activeWeek?: number;
  current: number;
  now: number;
};

/** a row's public @name, when the wallet has one (absent: its short address stands there) */
export type NameFields = { name?: string; nameVerified?: boolean; nameVia?: NameVia };

/** points: season-earned (settlement basis); games: net game result this season; total: both */
export type LeaderRow = { rank: number; address: string; points: number; games?: number; total?: number } & NameFields;
export type BoardKind = "season" | "games" | "week";
/** the weekly game board (net game profit this UTC week; top 5 that qualify get a bonus) */
export type WeekRow = { rank: number; address: string; net: number; rounds: number; qualifies: boolean; prize?: number } & NameFields;
export type WeekBoard = {
  season: number;
  week: string;
  endsAt: number;
  prizes: number[];
  minRounds: number;
  /** the first week in which a prize is never higher than what its wallet bet that week */
  limitFrom?: string;
  rows: WeekRow[];
  /** `checking`: the list waits for an admin's approval, so it has no winners yet; `readyAt`: it's only made then */
  lastWeek: { week: string; winners: ({ address: string; net: number; rounds: number; prize: number } & NameFields)[]; checking?: boolean; readyAt?: number } | null;
};

/** what an admin reads when something is refused: the server's words, and where to sign in when it takes a wallet */
export function adminError(e: unknown): string {
  const text = (e as Error)?.message ?? "something went wrong";
  return e instanceof ApiError && e.code === "wallet_admin_required" ? `${text}. The admin password alone isn’t enough for this. Sign in on the Join page.` : text;
}

/** production with no storage / session secret yet: show "warming up" */
export function isWarming(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    e.status === 503 &&
    (e.code === "storage-unconfigured" || e.code === "session-unconfigured" || e.code === "storage-limit")
  );
}

/** retry flaky network a little, but never auth refusals or the warm-up gate */
export function retryPolicy(count: number, e: unknown): boolean {
  if (e instanceof ApiError && [400, 401, 403, 404, 409, 429, 503].includes(e.status)) return false;
  return count < 2;
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  // dev-only design fixtures (?fixture=…); compiled out of production builds
  if (FIXTURES_ENABLED && readFixture()) return fixtureApi<T>(url, init);
  const r = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const d = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!r.ok) throw new ApiError(d.error ?? `request failed (${r.status})`, r.status, d.code);
  return d as T;
}

/** what a refused X post or verification try says, by error code (sentence case, shown on the slip) */
export const REFUSAL_TITLE: Record<string, string> = {
  profile_required: "Verify your X handle first",
  not_your_handle: "Not your handle",
  no_simp: "No “simp” in that post",
  no_season: "No season in that post",
  too_old: "That post is too old",
  already_used: "That post was already used",
  cant_read: "Couldn’t read that post",
  code_missing: "Code not found",
  handle_taken: "Handle already taken",
  handle_cooling: "That handle can’t move yet",
  bad_url: "That link doesn’t look right",
  bad_handle: "That handle doesn’t look right",
  cap: "That’s today’s limit",
  tokens_used: "Your Simps already earned today",
  rate_limited: "Too many tries. Wait a moment",
  pool_exhausted: "Today’s instant budget is used up",
  not_eligible: "Not in this season",
  not_holder: "Not for this wallet",
  not_community: "Not for this wallet",
  window_closed: "The claim post isn’t open yet",
  already: "Already in",
  season_frozen: "The season is closed",
};

export const post = <T,>(url: string, body: unknown) => api<T>(url, { method: "POST", body: JSON.stringify(body) });

const nf = new Intl.NumberFormat("en-US");
export const fmt = (n: number) => nf.format(Math.round(n));
/** with its sign: "+1,200", "−300" */
export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
export const compact = (n: number) =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** the community pool's id is still "monad" (stable key); it shows as "community" */
export const POOL_LABEL: Record<PoolId, string> = {
  active: "Active simps",
  holding: "Holding",
  monad: "Community",
};

export const BUCKET_LABEL: Record<BucketId, string> = {
  active: "Simp Cult holders",
  holding: "Holding reward",
  card: "Monad Card holders",
  amu: "Active Monad users and community holders",
};

/** one glossary for the whole portal (receipts, admin, tabs) */
export const KIND_LABEL: Record<SubmissionKind, string> = {
  x_post: "Post about Simp Cult",
  simp_post: "Post “simp” on X",
  alpha: "Alpha",
  season_post: "Claim post",
  bug: "Bug report",
};

export function reasonLabel(e: LedgerEntry): string {
  const r = e.reason;
  // activity payouts: the Telegram factor (`multiplier`) and the simp day (`simpDay`, POINTS_CONFIG.simpDaily)
  const x3 =
    (Number(e.meta?.multiplier ?? 1) > 1 ? ` · ${e.meta?.multiplier}× Telegram` : "") +
    // one 2× at most: an admin's or the holders' check-in bonus, else the simp day
    (Number(e.meta?.bonus ?? 1) > 1
      ? ` · ${e.meta?.bonus}× ${e.meta?.bonusWhy === "holder" ? "holder" : "approved"}`
      : Number(e.meta?.simpDay ?? 1) > 1
        ? ` · ${e.meta?.simpDay}× simp day`
        : "");
  if (r === "checkin") return `Check-in${e.meta?.streak ? ` · day ${e.meta.streak}` : ""}${x3}`;
  if (r === "holding") return `Holding · ${e.meta?.tokens ?? "?"} simp${e.meta?.tokens === 1 ? "" : "s"}`;
  if (r === "holding_drop") return `Holding bonus · season ${e.season}`;
  if (r === "season_share") return `Season-end bonus · season ${e.season}${e.bucket ? ` · ${BUCKET_LABEL[e.bucket]}` : ""}`;
  if (r === "welcome") return "Welcome bonus";
  if (r === "dayshare") return `Share of the pot · ${String(e.meta?.day ?? "").slice(5)}`;
  if (r === "x_post") return `Post about Simp Cult${x3}`;
  if (r === "simp_post") return `Posted “simp” on X${x3}`;
  if (r === "alpha") return `Alpha approved${x3}`;
  if (r === "bug_report") return "Bug report approved";
  if (r === "admin:grant") return `Bonus${e.meta?.note ? ` · ${String(e.meta.note)}` : ""}`;
  if (r === "admin:revoke") return `Correction${e.meta?.note ? ` · ${String(e.meta.note)}` : ""}`;
  if (r === "shop:spoints") return `sPoints bought${e.meta?.mon ? ` · ${e.meta.mon} MON` : ""}`;
  if (r === "shop:bonus") return "Points with your sPoints";
  if (r === "follow") return `Follow on X · @${String(e.meta?.handle ?? "")}`;
  if (r.startsWith("game:")) {
    // v0.6 fight power boost: `game:arena-live:<game>:boost` → "Chog Fight · power boost"
    const boost = /^game:arena-live:([a-z-]+):boost$/.exec(r);
    if (boost) return `${boost[1].split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")} · power boost${e.sp ? " · sPoints" : ""}`;
    const [, game, what] = r.split(":");
    const g = game.replace(/[-_]/g, " ");
    return `${g.charAt(0).toUpperCase()}${g.slice(1)}${what ? ` · ${what}` : ""}${e.sp === "win" ? " from sPoints" : e.sp ? " · sPoints" : ""}`;
  }
  return r;
}

const sharesNf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
/**
 * Reward weights read as shares of the pot: 1,000 weight = 1 share. Only the
 * wording changes; every server value stays a weight.
 */
export const shares = (weight: number) => sharesNf.format(weight / 1000);
export const sharesLabel = (weight: number) => `${shares(weight)} share${weight === 1000 ? "" : "s"}`;

/** a timestamp as the viewer's local clock time ("5:30 AM"); call after mount only */
export function localTime(ts: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ts);
}

/**
 * Server refusals still use a few old words (season post, drop the link,
 * slips, $simp). Rewrite them to the portal glossary before printing.
 */
const PLAIN: [RegExp, string][] = [
  [/\(simps, simping, #simp and \$simp count; “simple” doesn’t\)/g, "(simps and simping count; “simple” doesn’t)"],
  [/,? ?#simp and \$simp( too)?/g, ""],
  [/\$simp/gi, "simp"],
  [/season posts?/gi, "claim post"],
  [/\bdrop (that|the new|the|it)( link)?/gi, "submit $1 link"],
  [/today’s pool/gi, "today’s pot"],
  [/season pot/gi, "season-end bonus"],
  [/season-end share/gi, "season-end bonus"],
  [/Alpha slips/g, "Alpha"],
  [/Set up your profile first: verify your X handle on your profile, then your posts pay on the spot\./g, "Verify your X handle first. Then your posts pay on the spot."],
];
export function plain(message: string): string {
  let out = message;
  for (const [re, to] of PLAIN) {
    out = out.replace(re, (m, ...g) => {
      const rep = to.replace(/\$(\d)/g, (_, i) => String(g[Number(i) - 1] ?? ""));
      // keep a capital at the start of a sentence
      return m.charAt(0) === m.charAt(0).toUpperCase() && /[a-z]/i.test(m.charAt(0)) ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep;
    });
  }
  return out.replace(/link link/g, "link").replace(/\s{2,}/g, " ");
}

/** arrow-key roving focus for a role=tablist: ←/→ (and ↑/↓), Home, End */
export function rovingKeyDown<T extends string>(
  e: KeyboardEvent,
  ids: readonly T[],
  current: T,
  select: (id: T) => void,
  domId: (id: T) => string,
) {
  const i = ids.indexOf(current);
  let n = -1;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % ids.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + ids.length) % ids.length;
  else if (e.key === "Home") n = 0;
  else if (e.key === "End") n = ids.length - 1;
  if (n < 0) return;
  e.preventDefault();
  select(ids[n]);
  document.getElementById(domId(ids[n]))?.focus();
}

/** ticking clock — `null` until mounted so SSR and first paint agree */
export function useNow(intervalMs = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function countdown(ms: number): string {
  if (ms <= 0) return "0s";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
}

export function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** receipt-style UTC stamp: "11-26 03:12" */
export function stamp(ts: number): string {
  return new Date(ts).toISOString().slice(5, 16).replace("T", " ");
}

/** short slip number from a submission id: "a1b2c3" */
export const slipNo = (id: string) => id.replace(/-/g, "").slice(0, 6);

/**
 * Copy text, with a fallback for browsers without the async clipboard (insecure origins such as a
 * phone on the dev server over LAN, older in-app wallet browsers): a hidden textarea + execCommand.
 * Resolves false only when both fail, so the caller can say "copy it by hand".
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px;pointer-events:none";
    document.body.appendChild(ta);
    const prev = document.activeElement as HTMLElement | null;
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    prev?.focus({ preventScroll: true });
    return ok;
  } catch {
    return false;
  }
}
