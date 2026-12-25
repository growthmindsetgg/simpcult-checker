"use client";

/**
 * Dev-only design fixtures for /portal and /portal/admin.
 *
 *   /portal?fixture=holder | punched | fresh | nonholder | community | finalpost
 *                   | noprofile | verifying | profile
 *                   | signin | signedout | warming | loading | error | admin
 *
 * Profile / X post flow: "noprofile" has no handle, "verifying" has claimed
 * one (code shown), "profile" is verified with Telegram bound. The fake X
 * checks read markers in a pasted link, so every refusal can be shown:
 *   …notmine… → not_your_handle   …simple… → no_simp   …old… → too_old
 *   …dupe… or a link used before → already_used   …down… → cant_read
 *   verification: …wrong… → not_your_handle   …nocode… → code_missing
 *
 * They stand in for the API at the transport layer (`api()` in ./lib), so the
 * real components render with fake data. `FIXTURES_ENABLED` is false in
 * production builds (NODE_ENV is inlined), so `readFixture()` always returns
 * null there and the fake API can never answer.
 */

import { useSyncExternalStore } from "react";
import {
  BUCKETS,
  BUCKET_POOL,
  POINTS_CONFIG,
  POOLS,
  bucketBudget,
  checkinReward,
  endPot,
  finalWindow,
  instantCap,
  nextUtcMidnight,
  poolBudget,
  seasonAt,
  seasonBounds,
  utcDay,
} from "@/lib/points/config";
import { addDays, userStats, type Mark } from "@/lib/points/usermath";
import type { LedgerEntry } from "@/lib/points/ledger";
import type { Submission } from "@/lib/points/submissions";
import { ApiError } from "./api-error";
import { budget, dayOf, DEFAULT_CONFIG, monthOf, type Day, type UsageConfig } from "@/lib/server/budget";

export const FIXTURES_ENABLED = process.env.NODE_ENV !== "production";

export const FIXTURE_NAMES = [
  "holder",
  "punched",
  "fresh",
  "nonholder",
  "community",
  "finalpost",
  "noprofile",
  "verifying",
  "profile",
  "signin",
  "signedout",
  "warming",
  "loading",
  "error",
  "admin",
  "tgshown",
  "tghidden",
  "tgremoved",
  "limit",
  "limitout",
  "prizelimit",
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export function readFixture(): FixtureName | null {
  if (!FIXTURES_ENABLED || typeof window === "undefined") return null;
  const v = new URLSearchParams(window.location.search).get("fixture");
  return (FIXTURE_NAMES as readonly string[]).includes(v ?? "") ? (v as FixtureName) : null;
}

const noop = () => () => {};
/** the active fixture, hydration-safe (null on the server and first paint) */
export function useFixture(): FixtureName | null {
  return useSyncExternalStore(noop, readFixture, () => null);
}

const ME_ADDR = "0x7a3c9e2f41b05d8a6c1e9f3b2d4a5c6e7f80911b";

/** what wagmi + the session would say for this fixture */
export function fixtureSession(f: FixtureName): { connected: boolean; address: string | null; signedIn: boolean } {
  if (f === "signedout" || f === "limitout") return { connected: false, address: null, signedIn: false };
  if (f === "signin") return { connected: true, address: ME_ADDR, signedIn: false };
  return { connected: true, address: ME_ADDR, signedIn: true };
}

// ─────────────────────────── fake state ───────────────────────────

const HOUR = 3_600_000;
/** what was pressed on the demo Prizes tab, until the page reloads */
const demoPrizes: { skipped: Set<string>; approved: { by: string; at: number } | null } = { skipped: new Set(), approved: null };
const addr = (seed: number) => `0x${(seed * 2654435761).toString(16).padStart(8, "0").repeat(5).slice(0, 40)}`;

type State = {
  balance: number;
  streak: number;
  checkedIn: boolean;
  x: { handle: string; verified: boolean; code?: string } | null;
  ledger: LedgerEntry[];
  subs: Submission[];
  holder: boolean;
  /** an active Monad user (no NFT, 50+ txs) */
  community?: boolean;
  /** Telegram bound (3x) */
  tg?: boolean;
  /** status ids already used (the fake global dedupe) */
  used: Set<string>;
};

/** design fixture for admin → Usage: a month like December 2026, busy enough to show the alerts */
let usageCfg: UsageConfig = { ...DEFAULT_CONFIG, copy: { at: Date.now() - 6 * 3_600_000, ok: true } };
function usageFixture() {
  const now = Date.now();
  const days: Day[] = Array.from({ length: new Date(now).getUTCDate() }, (_, i) => {
    const games = 6_000 + ((i * 7919) % 9_000);
    const points = 2_400 + ((i * 104729) % 1_900);
    const other = 700 + ((i * 31) % 400);
    return { day: `${monthOf(now)}-${String(i + 1).padStart(2, "0")}`, games, points, other, total: games + points + other };
  }).filter((d) => d.day <= dayOf(now));
  return { days, cfg: usageCfg, budget: budget(days, usageCfg, now), players: [212, 60, 41, 0].map((rounds, i) => ({ address: `0x${String(i + 1).repeat(40)}`, rounds, spins: [50, 38, 0, 9][i] })), mirror: true, now };
}

let state: { name: FixtureName; s: State } | null = null;

function entry(amount: number, reason: string, agoH: number, meta?: Record<string, unknown>): LedgerEntry {
  const ts = Date.now() - agoH * HOUR;
  return {
    id: `e:${reason}:${ts}`,
    refId: `${reason}:${ts}`,
    address: ME_ADDR,
    amount,
    reason,
    pool: amount > 0 && !reason.startsWith("game:") ? "active" : null,
    season: Math.max(1, seasonAt()),
    ts,
    ...(meta ? { meta } : {}),
  };
}

function sub(partial: Partial<Submission> & Pick<Submission, "kind" | "status">, agoH: number): Submission {
  const id = `${(Math.random() * 1e8).toString(16).padStart(8, "0").slice(0, 8)}-4b1d-4c2a-9e7f-${agoH.toString().padStart(12, "0")}`;
  return { id, address: ME_ADDR, createdAt: Date.now() - agoH * HOUR, season: Math.max(1, seasonAt()), ...partial };
}

function build(name: FixtureName): State {
  const used = new Set<string>();
  if (name === "fresh") {
    return { balance: 0, streak: 0, checkedIn: false, x: null, ledger: [], subs: [], holder: true, used };
  }
  if (name === "nonholder") {
    return { balance: 0, streak: 0, checkedIn: false, x: null, ledger: [], subs: [], holder: false, used };
  }
  if (name === "noprofile" || name === "verifying") {
    const ledger = [entry(1_000, "welcome", 20), entry(1_000, "checkin", 18, { streak: 1 })];
    return {
      balance: 2_000,
      streak: 1,
      checkedIn: false,
      x: name === "verifying" ? { handle: "simpmaxxing", verified: false, code: "simp-4f2a9c" } : null,
      ledger,
      subs: [],
      holder: true,
      used,
    };
  }
  if (name === "community") {
    return {
      balance: 2_600,
      streak: 1,
      checkedIn: false,
      x: { handle: "monadmaxi", verified: true },
      ledger: [entry(100, "welcome", 30), entry(2_500, "simp_post", 20)],
      subs: [],
      holder: false,
      community: true,
      used,
    };
  }
  const ledger = [
    entry(1_000, "welcome", 3),
    entry(-500, "game:slot:bet", 5),
    entry(1_750, "game:slot:win", 5),
    entry(5_000, "x_post", 9),
    entry(1_200, "checkin", 27, { streak: 3 }),
    entry(1_100, "checkin", 51, { streak: 2 }),
    entry(25_000, "alpha", 60),
    entry(1_000, "checkin", 75, { streak: 1 }),
  ];
  const balance = ledger.reduce((a, e) => a + e.amount, 0);
  return {
    balance,
    streak: 3,
    checkedIn: name === "punched",
    x: { handle: "simpmaxxing", verified: true },
    ledger,
    holder: true,
    tg: name === "punched" || name === "profile" || name === "tgshown" || name === "tghidden",
    used: new Set(["1861111111111111111"]),
    subs: [
      sub({ kind: "alpha", status: "pending", title: "a dune board of every simp cult sale since mint", proof: ["https://dune.com/simpcult/sales"] }, 1),
      sub({ kind: "x_post", status: "approved", reward: 5_000, auto: true, url: "https://x.com/simpmaxxing/status/1861111111111111111" }, 9),
      sub({ kind: "alpha", status: "approved", reward: 25_000, title: "mapped every simp cult holder's favourite monad app" }, 60),
      sub({ kind: "alpha", status: "rejected", title: "gm", reviewNote: "a gm is not alpha, sadly" }, 70),
    ],
  };
}

function cur(name: FixtureName): State {
  if (!state || state.name !== name) state = { name, s: build(name) };
  return state.s;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────── fake API ───────────────────────────

export async function fixtureApi<T>(url: string, init?: RequestInit): Promise<T> {
  const name = readFixture()!;
  const path = url.split("?")[0];
  const method = (init?.method ?? "GET").toUpperCase();
  await wait(name === "loading" ? 1e9 : 260);
  if (name === "warming") throw new ApiError("Points are paused for now. Your balance and streak are saved.", 503, "storage-unconfigured");
  if (name === "limit" && path === "/api/points/me") throw new ApiError("Points are paused for now.", 503, "storage-limit");
  const s = cur(name);
  const season = Math.max(1, seasonAt());
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

  if (path === "/api/points/season") {
    const { start, end } = seasonBounds(season);
    const emitted = { active: 4_812_440, holding: 0, monad: 41_300 };
    const w = name === "finalpost" ? { start: Date.now() - 6 * HOUR, end: Date.now() + 42 * HOUR } : finalWindow(season);
    return {
      season,
      live: seasonAt() >= 1,
      start,
      end,
      pools: POOLS.map((pool) => ({ pool, budget: poolBudget(pool, season), emitted: emitted[pool] })),
      buckets: BUCKETS.map((bucket) => ({
        bucket,
        pool: BUCKET_POOL[bucket],
        budget: bucketBudget(bucket, season),
        instantCap: instantCap(bucket, season),
        instantPaid: bucket === "active" ? emitted.active : bucket === "amu" ? emitted.monad : 0,
        endPot: endPot(bucket, season),
        endPaid: 0,
        basis: bucket === "holding" ? 1_264 : bucket === "active" ? emitted.active : 0,
        open: true,
      })),
      finalWindow: { ...w, open: Date.now() >= w.start && Date.now() < w.end },
      snapshots: { taken: 1, total: 5 },
      telegramMultiplier: POINTS_CONFIG.telegramMultiplier,
      simps: 212,
      activeWeek: 64,
      current: seasonAt(),
      now: Date.now(),
      ...(name === "limit" || name === "limitout" ? { copyAt: Date.now() - 9 * HOUR } : {}),
    } as T;
  }
  if (path === "/api/points/leaderboard") {
    const pts = [412_300, 388_150, 301_900, 254_000, 199_420, 176_300, 150_050, 120_000, 98_400, 71_250, 64_000, 52_900];
    // fresh: day one of a season, a short board (the rest prints as blank rows)
    const games = [0, 12_500, -4_000, 0, 31_000, 0, 2_400, -900, 0, 0, 7_700, 0];
    const kind = new URL(url, "http://x").searchParams.get("board");
    if (kind === "week") {
      const nets = [48_200, 31_900, 22_400, 9_100, 4_400, 2_250, -1_300, 18_000];
      const rounds = [212, 96, 140, 31, 58, 27, 80, 12];
      const prizes = POINTS_CONFIG.gameWeek.prizes;
      let place = 0;
      const rows = nets
        .map((net, i) => ({ address: i === 3 ? ME_ADDR : addr(i + 20), net, rounds: rounds[i] }))
        .map((r) => ({ ...r, qualifies: r.net > 0 && r.rounds >= POINTS_CONFIG.gameWeek.minRounds }))
        .sort((x, y) => Number(y.qualifies) - Number(x.qualifies) || y.net - x.net)
        .map((r, i) => {
          const whole = r.qualifies && place < prizes.length ? prizes[place++] : 0;
          const prize = name === "prizelimit" ? Math.min(whole, r.rounds * 400) : whole;
          return { rank: i + 1, ...r, ...(prize ? { prize } : {}), ...(i === 0 ? { name: "lucky_simp" } : {}) };
        });
      const now = new Date();
      const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
      return {
        season,
        week: new Date(monday).toISOString().slice(0, 10),
        endsAt: monday + 7 * 24 * HOUR,
        prizes,
        minRounds: POINTS_CONFIG.gameWeek.minRounds,
        limitFrom: name === "prizelimit" ? "2026-01-05" : POINTS_CONFIG.gameWeek.limitFrom,
        rows,
        lastWeek: name === "fresh" ? { week: "", winners: [], checking: true } : { week: "", winners: prizes.map((prize, i) => ({ address: addr(i + 40), net: 30_000 - i * 5_000, rounds: 60, prize })) },
      } as T;
    }
    const board = kind === "season" ? "season" : "games";
    let rows = (name === "fresh" ? pts.slice(9) : pts).map((points, i) => {
      const g = games[i] ?? 0;
      const row = { rank: i + 1, address: i === 6 ? ME_ADDR : addr(i + 3), points, games: g, total: points + g };
      // the show-your-Telegram fixtures: a few wallets chose to show their @handle
      const shownName = name === "tgshown" && i === 6 ? "simpmaxxing_tg" : name.startsWith("tg") && i % 3 === 0 && i !== 6 ? `simp_${i + 1}` : null;
      return shownName ? { ...row, name: shownName, nameVerified: i % 2 === 0, nameVia: i % 6 === 0 && i !== 6 ? ("x" as const) : ("telegram" as const) } : row;
    });
    if (board === "games") rows = [...rows].sort((a, b) => b.total - a.total).map((r, i) => ({ ...r, rank: i + 1 }));
    return { season, board, rows, ...(name === "limit" || name === "limitout" ? { copyAt: Date.now() - 9 * HOUR } : {}) } as T;
  }
  if (path === "/api/points/me") {
    if (name === "error") throw new ApiError("something broke on our side — try again", 500);
    const earned = s.ledger.filter((e) => e.pool).reduce((a, e) => a + e.amount, 0);
    const category = s.holder ? "holder" : s.community ? "active_monad" : "none";
    const w = name === "finalpost" ? { start: Date.now() - 6 * HOUR, end: Date.now() + 42 * HOUR } : finalWindow(season);
    return {
      address: ME_ADDR,
      balance: s.balance,
      holder: s.holder,
      nfts: s.holder ? 2 : 0,
      monadCard: { enabled: false, holder: false },
      category,
      categoryLabel: { holder: "simp cult holder", active_monad: "active monad user", none: "not in this season" }[category],
      categories: { holder: s.holder, card: false, activeMonad: !!s.community, partner: false },
      partnerHoldings: [],
      txCount: s.community ? 214 : s.holder ? 37 : 12,
      // the simp day: on in "punched" (the badge), off elsewhere (the hint by the post quest)
      simpDay:
        name === "punched"
          ? { enabled: true, active: true, multiplier: 2, endsAt: nextUtcMidnight(), since: Date.now() - 3 * HOUR }
          : { enabled: true, active: false, multiplier: 2, endsAt: null, since: null },
      name: {
        shown: name === "tgshown" ? { name: "simpmaxxing_tg", verified: true, via: "telegram" as const } : null,
        ask: name === "tghidden",
        telegram: s.tg ? "simpmaxxing_tg" : null,
        x: s.x?.verified ? s.x.handle : null,
      },
      telegram:
        name === "tgshown" || name === "tghidden"
          ? {
              bound: true,
              multiplier: 3,
              bonus: 3,
              rule: {
                live: false,
                verified: name === "tgshown",
                showable: true,
                tier: name === "tgshown" ? ("shown" as const) : ("hidden" as const),
                show: name === "tgshown",
                changedAt: Date.now() - 30 * HOUR,
                cooldownHours: 24,
                hiddenFactor: 0.5,
              },
            }
          : s.tg
            ? { bound: true, multiplier: 3, bonus: 3 }
            : { bound: false, multiplier: 1, bonus: 3 },
      welcome:
        name === "fresh"
          ? { status: "pending", amount: 1_000, eta: Date.now() + 41 * 60_000, reason: "holding_time" }
          : s.holder
            ? { status: "granted", amount: 1_000, at: Date.now() - 80 * HOUR }
            : s.community
              ? { status: "granted", amount: 100, at: Date.now() - 30 * HOUR }
              : { status: "not_eligible", reason: "not_in_season" },
      seasonPost: {
        season,
        windowStart: w.start,
        windowEnd: w.end,
        open: Date.now() >= w.start && Date.now() < w.end,
        state: "none",
      },
      holding: {
        nftDays: s.holder ? 6 : 0,
        totalNftDays: 1_264,
        missedSnapshot: false,
        txOk: true,
        snapshots: { taken: 1, total: 5 },
      },
      projected: s.holder
        ? { earned: { active: earned, holding: 6 }, share: { active: 2_310_400, holding: 498_420 }, total: 2_808_820, basis: name === "finalpost" ? "posters" : "if_all_post", posters: name === "finalpost" ? 38 : 0, includesUnspentDaily: false }
        : s.community
          ? { earned: { amu: 2_600 }, share: { amu: 28_330 }, total: 28_330, basis: "if_all_post", posters: 0, includesUnspentDaily: false }
          : { earned: {}, share: {}, total: 0, basis: "if_all_post", posters: 0 },
      today:
        s.holder || s.community
          ? {
              bucket: s.holder ? "active" : "amu",
              day: new Date().toISOString().slice(0, 10),
              allowance: s.holder ? 821_428 : 11_904,
              instantPaid: s.holder ? 61_220 : 410,
              left: s.holder ? 760_208 : 11_494,
              participants: s.holder ? 212 : 31,
              totalUnits: s.holder ? 2_140_000 : 98_000,
              closesAt: Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z") + 86_400_000,
              walletCap: s.holder ? 41_071 : 595,
              maxToday: s.holder ? 41_071 : 595,
              // finalpost: a busy day that already hit the 5% cap
              mine:
                name === "finalpost"
                  ? { units: 96_400, instant: 41_071, provisional: 0, roomLeft: 0 }
                  : s.checkedIn
                    ? { units: 11_200, instant: 1_230, provisional: 3_978, roomLeft: 39_841 }
                    : { units: 0, instant: 0, provisional: 0, roomLeft: s.holder ? 41_071 : 595 },
              checkinNow: s.checkedIn ? null : s.holder ? 41 : 3,
              postNow: s.holder ? 172 : 8,
              yesterdayShare: s.holder ? 1_912 : null,
            }
          : null,
      checkin: {
        checkedInToday: s.checkedIn,
        streak: s.streak,
        nextReward: checkinReward(season, s.streak + 1),
        holderBonus: s.holder ? POINTS_CONFIG.rewards.checkin.holderMultiplier : 1,
      },
      x: s.x,
      profile: {
        ready: !!s.x?.verified,
        x: s.x
          ? {
              handle: s.x.handle,
              verified: s.x.verified,
              code: s.x.code,
              claimedAt: Date.now() - 30 * HOUR,
              verifiedAt: s.x.verified ? Date.now() - 29 * HOUR : undefined,
              name: s.x.verified ? "simp maxxing" : undefined,
              // design fixtures: the monogram fallback, no remote fetch
              avatar: null,
            }
          : null,
        telegram: s.tg
          ? { bound: true, handle: "simpmaxxing_tg", method: name === "tgshown" ? ("bot" as const) : ("declared" as const) }
          : name === "tgremoved"
            ? { bound: false, removed: { handle: "simpmaxxing_tg", reason: "not in the Simp Cult group", at: Date.now() - 2 * HOUR } }
            : { bound: false },
        slips: {
          paid: s.subs.filter((x) => x.status === "approved").length,
          review: s.subs.filter((x) => x.status === "pending").length,
          void: s.subs.filter((x) => x.status === "rejected").length,
        },
        releaseCooldownDays: POINTS_CONFIG.x.releaseCooldownDays,
      },
      caps: { x_post: 2, simp_post: 3, alpha: 3, season_post: 3 },
      submissions: s.subs,
      rank: earned > 0 ? { rank: 7, points: earned } : { rank: null, points: 0 },
      admin: name === "admin",
    } as T;
  }
  if (path === "/api/points/ledger") return { entries: s.ledger } as T;
  if (path === "/api/points/checkin" && method === "POST") {
    if (s.checkedIn) throw new ApiError("already checked in today — back after midnight UTC", 409, "already");
    s.streak += 1;
    // the instant part, as the live API pays it (matches today.checkinNow below)
    const amount = s.holder ? 41 : 3;
    s.checkedIn = true;
    s.balance += amount;
    s.ledger = [entry(amount, "checkin", 0, { streak: s.streak }), ...s.ledger];
    return { balance: s.balance, amount, streak: s.streak, bonus: s.holder ? 2 : 1, duplicate: false } as T;
  }
  if (path === "/api/points/x-handle" && method === "POST") {
    if (body.release === true) {
      s.x = null;
      return { released: true } as T;
    }
    if (typeof body.handle === "string") {
      const h = body.handle.replace(/^@/, "");
      if (!/^[A-Za-z0-9_]{1,15}$/.test(h)) throw new ApiError("That doesn’t look like an X handle.", 400, "bad_handle");
      if (h.toLowerCase() === "taken") throw new ApiError(`@${h} is already verified by another wallet.`, 409, "handle_taken");
      s.x = { handle: h, verified: false, code: "simp-4f2a9c" };
      return s.x as T;
    }
    const u = String(body.url ?? "");
    if (!s.x) throw new ApiError("Add your X handle first.", 400, "no_handle");
    if (!/\/status\/\d+/.test(u)) throw new ApiError("Paste the link to your post (x.com/you/status/…).", 400, "bad_url");
    if (u.includes("down")) throw new ApiError("Couldn’t read that post from X right now. Try again in a minute.", 503, "cant_read");
    if (u.includes("wrong")) throw new ApiError(`That post is by @someone_else, not @${s.x.handle}.`, 400, "not_your_handle");
    if (u.includes("nocode")) throw new ApiError(`Couldn’t find ${s.x.code} in that post.`, 400, "code_missing");
    s.x = { handle: s.x.handle, verified: true };
    return s.x as T;
  }
  if (path === "/api/points/submit" && method === "POST") {
    const kind = body.kind as Submission["kind"];
    const u = String(body.url ?? "");
    if (kind !== "alpha") {
      // the same checks, in the same order, as submissions.ts
      if (!s.x?.verified) {
        throw new ApiError("Set up your profile first: verify your X handle on your profile, then your posts pay on the spot.", 403, "profile_required");
      }
      const id = /\/status\/(\d+)/.exec(u)?.[1];
      if (!id) throw new ApiError("Paste a post link like x.com/you/status/123…", 400, "bad_url");
      if (u.includes("old")) throw new ApiError(`Posts older than ${POINTS_CONFIG.rewards.xPost.maxAgeDays} days don’t count.`, 400, "too_old");
      if (u.includes("dupe") || s.used.has(id)) throw new ApiError("That post was already used.", 409, "already_used");
      if (u.includes("down")) throw new ApiError("Couldn’t read that post from X right now. Try again in a minute.", 503, "cant_read");
      if (u.includes("notmine")) {
        throw new ApiError(`That post is by @someone_else. Only posts from your verified @${s.x.handle} count.`, 400, "not_your_handle");
      }
      if (u.includes("simple")) {
        throw new ApiError("No “simp” in that post. Say simp (simps, simping, #simp and $simp count; “simple” doesn’t).", 400, "no_simp");
      }
      s.used.add(id);
    }
    // the instant part, as the live API pays it (matches today.postNow below)
    const reward = s.holder ? 172 : 8;
    const next =
      kind === "alpha"
        ? sub({ kind, status: "pending", title: String(body.title ?? "") }, 0)
        : sub({ kind, status: "approved", auto: true, reward: kind === "season_post" ? 0 : reward, url: u.replace(/^(?!https:)/, "https://") }, 0);
    s.subs = [next, ...s.subs];
    if (next.status === "approved") {
      s.balance += next.reward ?? 0;
      s.ledger = [entry(next.reward ?? 0, kind, 0), ...s.ledger];
    }
    return { submission: next } as T;
  }
  if (path === "/api/admin/points/queue") {
    return {
      pending: [
        sub({ kind: "alpha", status: "pending", title: "a dune board of every simp cult sale since mint", note: "updates hourly. free to fork.", proof: ["https://dune.com/simpcult/sales"] }, 20),
      ],
      // an X slip left over from before auto-checking
      legacy: [
        sub({ kind: "x_post", status: "pending", url: "https://x.com/degen_simp/status/1861234567890123456", handle: "degen_simp", handleVerified: false, check: { reachable: true, author: "degen_simp", keyword: true } }, 50),
      ],
      // human calls only: auto-paid X posts never reach the reviewed list
      reviewed: s.subs.filter((x) => x.status !== "pending" && !x.auto).map((x) => ({ ...x, reviewedBy: addr(1), reviewedAt: x.createdAt + HOUR })),
      rewards: {
        x_post: { default: 5_000, min: 1, max: 10_000 },
        simp_post: { default: 2_500, min: 1, max: 5_000 },
        alpha: { default: 25_000, min: 1_000, max: 250_000 },
        season_post: { default: 0, min: 0, max: 0 },
      },
    } as T;
  }
  if (path === "/api/admin/usage") {
    if (method === "POST") {
      usageCfg = {
        ...usageCfg,
        ...(body.limit !== undefined ? { limit: body.limit as number | null } : {}),
        ...(body.games ? { games: body.games as UsageConfig["games"] } : {}),
        ...(body.used !== undefined
          ? { calib: { month: monthOf(Date.now()), used: Number(body.used), metered: usageFixture().days.reduce((a, d) => a + d.total, 0), at: Date.now() } }
          : {}),
      };
    }
    return usageFixture() as T;
  }
  if (path === "/api/admin/users") {
    // 60 days of a small club: some come back daily, some once
    const today = utcDay();
    const marks: Mark[] = [];
    for (let i = 59; i >= 0; i--) {
      const day = addDays(today, -i);
      for (let w = 0; w < 90 - i; w++) {
        const roll = (w * 7919 + i * 104_729) % 97;
        if (w % 9 === 0 ? roll < 70 : w === 89 - i || roll < 4) marks.push({ day, wallet: `w${w}`, kind: "active" });
        else if (roll < 14) marks.push({ day, wallet: `w${w}`, kind: "seen" });
      }
    }
    const q = new URLSearchParams(url.split("?")[1]);
    return userStats(marks, { from: q.get("from") ?? addDays(today, -6), to: q.get("to") ?? today, today, since: addDays(today, -20) }) as T;
  }
  if (path === "/api/admin/points/gameweek") {
    if (method === "POST") {
      if (body.action === "approve") demoPrizes.approved = { by: ME_ADDR, at: Date.now() };
      else if (body.action === "skip") demoPrizes.skipped.add(String(body.address));
      else demoPrizes.skipped.delete(String(body.address));
      return (body.action === "approve" ? { paid: 5, unpaid: 0, done: true } : { skipped: body.action === "skip" }) as T;
    }
    const monday = Date.parse(new Date(Date.now() - ((new Date().getUTCDay() + 6) % 7) * 24 * HOUR).toISOString().slice(0, 10));
    const prizes = POINTS_CONFIG.gameWeek.prizes;
    const met = (n: number, fights: number, against: number, net: number, otherNet: number, races = 0) => ({ address: addr(n), fights, against, net, otherNet, races, racesApart: races, often: against >= 10 });
    const wallets = [
      { address: addr(40), name: "stella", net: 106_500, rounds: 212, live: { rounds: 180, with: [met(50, 64, 61, 98_200, -101_400), met(51, 22, 9, 4_100, -900, 14)] } },
      { address: addr(41), net: 88_120, rounds: 96, live: { rounds: 12, with: [met(52, 4, 2, 1_500, -1_500)] } },
      { address: addr(42), name: "moncock_maxi", net: 41_000, rounds: 58, live: { rounds: 0, with: [] } },
      { address: addr(43), net: 22_340, rounds: 61, live: { rounds: 9, with: [] } },
      { address: addr(44), net: 18_900, rounds: 33, live: { rounds: 6, with: [met(53, 0, 0, 0, 0, 5)] } },
      { address: addr(45), net: 11_050, rounds: 47, live: { rounds: 0, with: [] } },
      { address: addr(46), net: 9_400, rounds: 25, live: { rounds: 3, with: [] } },
    ];
    let place = 0;
    const last = wallets.map((w) => {
      const skipped = demoPrizes.skipped.has(w.address);
      const prize = skipped ? 0 : (prizes[place++] ?? 0);
      return { ...w, prize, skipped, paid: !!demoPrizes.approved && prize > 0 };
    });
    const week = (at: number) => ({ week: new Date(at).toISOString().slice(0, 10), endsAt: at + 7 * 24 * HOUR, approval: true, approved: null, liveUpToDate: true });
    return { weeks: [{ ...week(monday - 7 * 24 * HOUR), status: demoPrizes.approved ? "paid" : "waiting", approved: demoPrizes.approved, wallets: last }], current: { ...week(monday), status: "running", wallets: wallets.slice(2, 5).map((w, i) => ({ ...w, prize: i ? prizes[i] : 41_200, ...(i ? {} : { full: prizes[0], staked: 41_200 }), skipped: false, paid: false })) } } as T;
  }
  if (path === "/api/admin/points/member") {
    const on = body.action === "double_day";
    return { address: ME_ADDR, balance: 34_050, forfeit: null, removed: null, telegram: { handle: "simpmaxxing_tg", method: "declared", confirmed: false, shown: false }, double: on ? { by: "admin", at: Date.now(), note: String(body.note ?? "") } : null } as T;
  }
  if (path === "/api/admin/points/stats") {
    return {
      overview: {
        season,
        pools: POOLS.map((pool) => ({ pool, budget: poolBudget(pool, season), emitted: pool === "active" ? 4_000_000 : 0 })),
        house: { out: 120_400, in: 151_900 },
        shop: { sPoints: 41_250, points: 24_750 },
        simps: 212,
      },
      seasonBudget: POOLS.reduce((a, p) => a + poolBudget(p, season), 0),
      lastHoldingRun: { day: "today", owners: 163, tokensCounted: 421, snapshotsTaken: 0, errors: [] },
      snapshots: [{ index: 1, scheduledAt: Date.now() - 50 * HOUR, takenAt: Date.now() - 49 * HOUR, tokens: 421, missing: 3 }],
      persistent: false,
    } as T;
  }
  if (path === "/api/admin/points/settle") {
    // admin: a frozen past season, so the settle panel's pot lines render
    if (name !== "admin") return { settlement: null } as T;
    const drop = (pot: number, paid: number, instantLeftover: number, recipients: number, wallets: number) => ({
      pot,
      paid,
      burnt: pot - paid,
      recipients,
      wallets,
      instantLeftover,
    });
    return {
      settlement: {
        season,
        root: "0x9f2c41d8e07b5a63c1f4e28d90ab7c35e6d1f80a24b9c7e3510d6fa8b2c4e917",
        total: 312_400_000,
        count: 204,
        frozenAt: Date.now() - 2 * HOUR,
        entries: [],
        drops: {
          active: drop(310_500_000, 281_900_000, 4_120_000, 38, 196),
          holding: drop(105_000_000, 105_000_000, 0, 163, 163),
          amu: drop(4_500_000, 3_100_000, 210_000, 4, 27),
        },
        burnt: 29_400_000,
        posters: 42,
      },
      payout: { credited: 42, total: 42, done: true },
    } as T;
  }
  throw new ApiError(`fixture has no ${method} ${path}`, 404);
}
