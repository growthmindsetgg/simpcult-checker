import { PLAY } from "./playrules";

/**
 * The database's monthly command budget: the pure rules (no I/O, safe on client and server).
 *
 * Upstash's free plan answers 500,000 commands a month and then refuses everything, reads included,
 * until the month resets: the whole site stops (it happened by 2026-12-17, and again on 2026-12-22).
 * These rules make that unreachable by our own traffic:
 *   - a reserve that games may never touch: at least one full day of everything else;
 *   - the rest is dealt out by day. When the games have used up today's share they rest until
 *     00:00 UTC; what a quiet day leaves over is shared by the days that follow.
 * Sign-in, check-ins, posts, reviews and payouts are never paused.
 */
export const FREE_LIMIT = 500_000;
/**
 * Cloudflare's free plan counts by the day instead: 100,000 requests and 100,000 rows written, reset
 * at 00:00 UTC (developers.cloudflare.com/durable-objects/platform/pricing). Our count of commands is
 * never below either (a command is at most one request, and writes at most about one row for each
 * call it is billed as), so it is held to the same number.
 */
export const DAILY_LIMIT = 100_000;
/** never less than this is kept for the essentials: above one even day of the free plan (16,129) */
export const MIN_RESERVE = 25_000;

export type Area = "games" | "points" | "other";
export const AREAS: Area[] = ["games", "points", "other"];

export type GamesMode = "auto" | "open" | "closed";
export type UsageConfig = {
  /** what `limit` covers and when it starts again; missing = a calendar month */
  per?: "day" | "month";
  /** commands the plan allows in that time; null = no cap (a fixed plan) */
  limit: number | null;
  /** auto: the games rest when their share is used; open / closed: the owner's override */
  games: GamesMode;
  /** rounds one wallet may start a day, all games together (playrules.ts) */
  rounds: number;
  /** the owner read the real number off the Upstash page: `used` then, when our meter said `metered` */
  calib: { month: string; used: number; metered: number; at: number } | null;
  /** how the last daily copy went (src/lib/points/mirror.ts) */
  copy?: { at: number; ok: boolean; why?: string } | null;
};
export const DEFAULT_CONFIG: UsageConfig = { limit: FREE_LIMIT, games: "auto", rounds: PLAY.daily, calib: null };

export type Day = { day: string } & Record<Area, number> & { total: number };
export type Level = "ok" | "watch" | "saver" | "over";
export type Budget = {
  per: "day" | "month";
  month: string;
  limit: number | null;
  used: number;
  usedToday: number;
  remaining: number | null;
  reserve: number;
  /** what everything together may use today before the games rest */
  todayShare: number | null;
  daysLeft: number;
  /** days the remaining budget lasts at the average of the last (up to) 3 full days, or null */
  daysOfRunway: number | null;
  gamesResting: boolean;
  /** "paused": the database refuses every request (usage.ts gamesResting) */
  why: "share" | "reserve" | "owner" | "paused" | null;
  level: Level;
  resetsAt: number;
};

const DAY = 86_400_000;
export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7);
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

export function budget(days: Day[], cfg: UsageConfig, now: number): Budget {
  const month = monthOf(now);
  const today = dayOf(now);
  const d = new Date(now);
  const per = cfg.per ?? "month";
  const daily = per === "day";
  const resetsAt = daily ? Date.parse(`${today}T00:00:00Z`) + DAY : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const daysLeft = Math.max(1, Math.ceil((resetsAt - Date.parse(`${today}T00:00:00Z`)) / DAY));
  const mine = days.filter((x) => x.day.startsWith(month));
  const metered = mine.reduce((a, x) => a + x.total, 0);
  const c = cfg.calib?.month === month ? cfg.calib : null;
  const usedToday = mine.find((x) => x.day === today)?.total ?? 0;
  const used = daily ? usedToday : c ? c.used + Math.max(0, metered - c.metered) : metered;
  const { limit } = cfg;
  const reserve = limit === null ? 0 : Math.min(Math.max(MIN_RESERVE, Math.round(limit * 0.05)), Math.round(limit / 2));
  const remaining = limit === null ? null : Math.max(0, limit - used);
  // today's share: what was left when today began, less the reserve, split over the days left
  const todayShare = remaining === null || limit === null ? null : daily ? limit - reserve : Math.max(0, Math.floor((remaining + usedToday - reserve) / daysLeft));
  const inReserve = remaining !== null && remaining <= reserve;
  const shareGone = todayShare !== null && usedToday >= todayShare;
  const why = cfg.games === "closed" ? "owner" : cfg.games === "open" ? (inReserve ? "reserve" : null) : inReserve && !daily ? "reserve" : shareGone ? "share" : null;
  const full = mine.filter((x) => x.day < today).slice(-3);
  const avg = full.length ? full.reduce((a, x) => a + x.total, 0) / full.length : usedToday;
  const level: Level =
    remaining === null || limit === null ? "ok" : remaining === 0 ? "over" : inReserve && !daily ? "saver" : used >= limit * 0.7 || shareGone ? "watch" : "ok";
  return {
    per,
    month,
    limit,
    used,
    usedToday,
    remaining,
    reserve,
    todayShare,
    daysLeft,
    daysOfRunway: daily || remaining === null || avg <= 0 ? null : Math.round((remaining / avg) * 10) / 10,
    gamesResting: why !== null,
    why,
    level,
    resetsAt,
  };
}

/** what a player reads when a new round is refused */
export function restingMessage(b: Pick<Budget, "why" | "resetsAt"> & { per?: Budget["per"] }): string {
  if (b.why === "paused") return "Games are paused for now. Your points are safe.";
  if (b.why === "owner") return "The tables are closed for now. Your points are safe.";
  if (b.why === "reserve" && b.per !== "day") return `The tables are resting until ${new Date(b.resetsAt).toISOString().slice(0, 10)}. Your points are safe, and check-ins still work.`;
  return "The tables are resting until 00:00 UTC. Your points are safe, and check-ins still work.";
}
