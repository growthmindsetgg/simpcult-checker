import "server-only";
import { seasonAt } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { boardView, seasonView, type BoardKind } from "./shared";
import { mirrorRedis } from "@/lib/server/redis";

/**
 * The daily copy, kept in the second (older, free) database so an outage of the live one never
 * leaves the site blank or the balances without a backup.
 *
 *   mirror:public        what everyone sees (season meters, the three boards): served, marked with
 *                        its time, whenever the live database refuses requests (`fallback`)
 *   mirror:full:<0-6>    one per weekday, a week kept: every wallet's balance, streak and season
 *                        points. Never served to visitors; an admin can download the live version
 *                        from the Usage tab.
 *
 * About 25 commands a day on the live database and 2 on the mirror. The mirror is a copy only:
 * nothing is ever paid, checked in or bet from it, so the two can't disagree about points.
 */
type Public = { at: number; season: unknown; boards: Record<BoardKind, unknown> };
export type FullCopy = {
  at: number;
  season: number;
  wallets: { address: string; balance: number; sPoints: number; streak: { last: string; count: number } | null; seasonPoints: number; gameNet: number }[];
  pools: Record<string, number>;
};

const PUBLIC = "mirror:public";
const full = (at: number) => `mirror:full:${new Date(at).getUTCDay()}`;

/** every wallet that has points: balances, streaks and season points, in a handful of commands */
export async function fullCopy(now = Date.now()): Promise<FullCopy> {
  const season = Math.max(1, seasonAt(now));
  const seasons = Array.from({ length: season }, (_, i) => i + 1);
  const db = store();
  const totals = await Promise.all(seasons.map((s) => db.zrevrange(K.lbTotal(s), 0, -1)));
  const [lb, net, buyers] = await Promise.all([db.zrevrange(K.lb(season), 0, -1), db.zrevrange(K.gameNet(season), 0, -1), db.zrevrange(K.spBuyers(), 0, -1)]);
  const pts = new Map(lb.map((r) => [r.member, r.score]));
  const games = new Map(net.map((r) => [r.member, r.score]));
  const wallets = [...new Set([...totals.flat().map((r) => r.member), ...pts.keys(), ...games.keys(), ...buyers.map((r) => r.member)])];
  const out: FullCopy = { at: now, season, wallets: [], pools: await db.hgetall(K.stats(season)) };
  for (let i = 0; i < wallets.length; i += 500) {
    const part = wallets.slice(i, i + 500);
    const [bal, sbal, streaks] = await Promise.all([db.nums(part.map(K.bal)), db.nums(part.map(K.sbal)), db.mget<{ last: string; count: number }>(part.map(K.streak))]);
    part.forEach((address, j) =>
      out.wallets.push({ address, balance: bal[j], sPoints: sbal[j], streak: streaks[j], seasonPoints: pts.get(address) ?? 0, gameNet: games.get(address) ?? 0 }),
    );
  }
  return out;
}

/** make today's copy (the daily cron); says why when there is nowhere to put it */
export async function mirror(now = Date.now()): Promise<{ ok: boolean; wallets?: number; why?: string }> {
  const m = mirrorRedis();
  if (!m) return { ok: false, why: "no second database is connected" };
  const season = Math.max(1, seasonAt(now));
  const [view, games, seasonBoard, week, copy] = await Promise.all([
    seasonView(season),
    boardView(season, "games"),
    boardView(season, "season"),
    boardView(season, "week"),
    fullCopy(now),
  ]);
  const pub: Public = { at: now, season: view, boards: { games, season: seasonBoard, week } };
  try {
    await m.set(PUBLIC, JSON.stringify(pub));
    await m.set(full(now), JSON.stringify(copy));
  } catch (e) {
    return { ok: false, wallets: copy.wallets.length, why: (e as Error).message.slice(0, 160) };
  }
  return { ok: true, wallets: copy.wallets.length };
}

/** the last public copy, or null (no mirror, or it can't answer either) */
export async function fallback(): Promise<Public | null> {
  try {
    return (await mirrorRedis()?.get<Public>(PUBLIC)) ?? null;
  } catch {
    return null;
  }
}
