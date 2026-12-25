import "server-only";
import { POINTS_CONFIG, seasonAt, weekPrize } from "./config";
import { leaderboard, seasonOverview } from "./season";
import { publicNameInfo, type PublicName } from "./telegram";
import { forfeitedSet } from "./forfeit";
import { previousWeek, weekBoard, weekEndMs, weekReadyMs, weekWaiting, type WeekClose } from "./gameweek";
import { gameWeekId } from "./ledger";
import { store } from "./store";
import { K } from "./keys";
import { usersIn } from "./users";

/** what everyone sees, built once and shared: GET /api/points/season and /leaderboard, and the daily copy (mirror.ts) */
export type BoardKind = "games" | "season" | "week";

/** the season meters. House (game) flow stays admin-only; snapshot times are never revealed, only how many were taken */
export async function seasonView(s: number) {
  // the count of people is an extra: it never takes the meters down with it
  const [o, week] = await Promise.all([seasonOverview(s), usersIn().then((u) => u.range.unique, () => null)]);
  return {
    season: o.season,
    live: o.live,
    start: o.start,
    end: o.end,
    pools: o.pools,
    buckets: o.buckets,
    finalWindow: o.finalWindow,
    snapshots: o.snapshots,
    today: o.today,
    telegramMultiplier: o.telegramMultiplier,
    simps: o.simps,
    /** different wallets that checked in, played or posted in the last 7 days */
    ...(week === null ? {} : { activeWeek: week }),
    current: seasonAt(),
    now: Date.now(),
  };
}

/** a row's public name fields: `name`, `nameVerified` (proven: a bot or admin check, or a post from the X account) and `nameVia` */
const nameOf = (n: PublicName | null) => (n ? { name: n.name, nameVerified: n.verified, nameVia: n.via } : {});

export async function boardView(season: number, kind: BoardKind) {
  if (kind === "week") {
    const week = gameWeekId();
    const last = previousWeek(week);
    const [rows, plan] = await Promise.all([weekBoard(week, 20), store().get<WeekClose>(K.gameWeekClose(last))]);
    const winners = plan?.winners ?? [];
    const names = await publicNameInfo([...rows.map((r) => r.address), ...winners.map((w) => w.address)]);
    const { prizes, minRounds, limitFrom } = POINTS_CONFIG.gameWeek;
    let paidPlace = 0;
    return {
      season,
      board: "week",
      week,
      endsAt: weekEndMs(week),
      prizes,
      minRounds,
      /** the first week in which a prize is never higher than what its wallet bet that week */
      limitFrom,
      rows: rows.map(({ staked, ...r }, i) => {
        const prize = r.qualifies && paidPlace < prizes.length ? weekPrize(week, paidPlace++, staked) : 0;
        return { ...r, ...nameOf(names[i]), ...(prize ? { prize } : {}) };
      }),
      lastWeek: plan
        ? {
            week: last,
            winners: winners.map(({ address, net, rounds, prize }, i) => ({ address, net, rounds, prize, ...nameOf(names[rows.length + i]) })),
            // no names before an admin has approved the list: it can still change
            ...(weekWaiting(plan) ? { checking: true } : {}),
          }
        : Date.now() < weekReadyMs(last)
          ? // the list is made a few hours after the week, when its last rounds are paid
            { week: last, winners: [], checking: true, readyAt: weekReadyMs(last) }
          : null,
    };
  }

  const board = kind === "season" ? "season" : "games";
  const [all, banned] = await Promise.all([leaderboard(season, undefined, board), forfeitedSet()]);
  const rows = all.filter((r) => !banned.has(r.address)).map((r, i) => ({ ...r, rank: i + 1 }));
  const names = await publicNameInfo(rows.map((r) => r.address));
  return { season, board, rows: rows.map((r, i) => ({ ...r, ...nameOf(names[i]) })) };
}
