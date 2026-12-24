import "server-only";
import { sharedRounds, type SharedReport, type SharedWith } from "@/games/arena/live/sharedRounds";
import { POINTS_CONFIG } from "@/lib/points/config";
import { prepareGameWeek, previousWeek, weekBoard, weekEndMs, weekWaiting, weekWinners, type WeekClose } from "@/lib/points/gameweek";
import { K } from "@/lib/points/keys";
import { gameWeekId } from "@/lib/points/ledger";
import { store } from "@/lib/points/store";
import { publicNameInfo } from "@/lib/points/telegram";
import { kv } from "./store";

/** Admin → Prizes: the weekly board's lists, with who met whom in the live rounds. */

export type PrizeWallet = {
  address: string;
  name?: string;
  net: number;
  rounds: number;
  /** what it gets as the list stands (0: next in line, or skipped) */
  prize: number;
  skipped: boolean;
  paid: boolean;
  /** why its prize couldn't be paid, if it failed */
  error?: string;
  /** live rounds in the week, and the wallets it met there (absent: couldn't be read) */
  live?: { rounds: number; with: (SharedWith & { name?: string })[] };
};
export type PrizeWeek = {
  week: string;
  endsAt: number;
  /** running: the week isn't over · waiting: for an admin's approval · paying: approved, a prize is still unpaid · paid · empty: nobody qualified */
  status: "running" | "waiting" | "paying" | "paid" | "empty";
  /** false for a week that was paid before approvals existed */
  approval: boolean;
  approved: { by: string; at: number } | null;
  wallets: PrizeWallet[];
  /** false: some of the week's finished rounds aren't counted yet (absent: couldn't be read) */
  liveUpToDate?: boolean;
};
export type PrizeWeeks = {
  weeks: PrizeWeek[];
  current: PrizeWeek;
  /** last week's list couldn't be made yet (say, the chain didn't answer); opening the page again retries */
  notReady?: boolean;
};

/** how far back a list that still waits is looked for */
const LOOK_BACK = 5;
/** wallets shown of the week that's running, and next in line behind a waiting week's winners */
const RUNNING_ROWS = 8;
const NEXT_ROWS = 3;

const statusOf = (p: WeekClose): PrizeWeek["status"] =>
  weekWaiting(p) ? "waiting" : !p.winners.length && !p.approved ? "empty" : p.done ? "paid" : "paying";

function walletsOf(plan: WeekClose): PrizeWallet[] {
  const prizes = new Map(weekWinners(plan).map((w) => [w.address, w.prize]));
  const skipped = new Set((plan.skipped ?? []).map((x) => x.address));
  const failed = new Map(plan.failed.map((x) => [x.address, x.error]));
  const list = plan.candidates ?? plan.winners;
  let next = 0;
  return list
    .filter((c) => prizes.has(c.address) || skipped.has(c.address) || (weekWaiting(plan) && next++ < NEXT_ROWS))
    .map((c) => ({
      address: c.address,
      net: c.net,
      rounds: c.rounds,
      prize: prizes.get(c.address) ?? 0,
      skipped: skipped.has(c.address),
      paid: plan.paid.includes(c.address),
      ...(failed.has(c.address) ? { error: failed.get(c.address) } : {}),
    }));
}

/** the week's shared live rounds for these wallets; undefined when they can't be read (the lists still show) */
const liveOf = (week: string, wallets: PrizeWallet[], now: number): Promise<SharedReport | undefined> =>
  sharedRounds(kv(), week, wallets.map((w) => w.address), { now, budgetMs: 18_000 }).catch((e) => {
    console.error("[prizes] shared rounds", week, e);
    return undefined;
  });

export async function prizeWeeks(now = Date.now()): Promise<PrizeWeeks> {
  const week = gameWeekId(now);
  const past: string[] = [];
  for (let w = previousWeek(week); past.length < LOOK_BACK; w = previousWeek(w)) past.push(w);
  let notReady = false;
  const [last, ...older] = await Promise.all([
    prepareGameWeek(past[0], now).catch((e) => {
      console.error("[prizes] prepare", past[0], e);
      notReady = true;
      return null;
    }),
    ...past.slice(1).map((w) => store().get<WeekClose>(K.gameWeekClose(w))),
  ]);
  const plans = [last, ...older.filter((p) => p && statusOf(p) !== "paid" && statusOf(p) !== "empty")].filter((p): p is WeekClose => !!p);

  const weeks: PrizeWeek[] = plans.map((p) => ({
    week: p.week,
    endsAt: weekEndMs(p.week),
    status: statusOf(p),
    approval: !!p.candidates,
    approved: p.approved ?? null,
    wallets: walletsOf(p),
  }));
  const prizes = POINTS_CONFIG.gameWeek.prizes;
  const rows = await weekBoard(week, RUNNING_ROWS);
  const current: PrizeWeek = {
    week,
    endsAt: weekEndMs(week),
    status: "running",
    approval: true,
    approved: null,
    wallets: rows.map((r, i) => ({ address: r.address, net: r.net, rounds: r.rounds, prize: r.qualifies ? (prizes[i] ?? 0) : 0, skipped: false, paid: false })),
  };

  const all = [...weeks, current];
  const reports = await Promise.all(all.map((w) => liveOf(w.week, w.wallets, now)));
  all.forEach((w, i) => {
    const r = reports[i];
    if (!r) return;
    w.liveUpToDate = r.upToDate;
    for (const x of w.wallets) x.live = r.wallets[x.address];
  });
  const everyone = [...new Set(all.flatMap((w) => w.wallets.flatMap((x) => [x.address, ...(x.live?.with ?? []).map((o) => o.address)])))];
  const names = await publicNameInfo(everyone);
  const nameOf = new Map(everyone.map((a, i) => [a, names[i]?.name]));
  for (const w of all)
    for (const x of w.wallets) {
      if (nameOf.get(x.address)) x.name = nameOf.get(x.address);
      for (const o of x.live?.with ?? []) if (nameOf.get(o.address)) (o as { name?: string }).name = nameOf.get(o.address);
    }
  return { weeks, current, ...(notReady ? { notReady } : {}) };
}
