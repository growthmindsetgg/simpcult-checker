import "server-only";
import { isLiveGame, slotInfo } from "@/games/arena/live/schedule";
import { sharedRounds, type SharedReport, type SharedWith } from "@/games/arena/live/sharedRounds";
import { POINTS_CONFIG, weekPrize } from "@/lib/points/config";
import { forfeitedSet } from "@/lib/points/forfeit";
import { FIRST_APPROVED_WEEK, prepareGameWeek, previousWeek, refreshGameWeek, weekBoard, weekEndMs, weekReadyMs, weekShort, weekStartMs, weekWaiting, weekWinners, type WeekClose } from "@/lib/points/gameweek";
import { K } from "@/lib/points/keys";
import { gameWeekId, HANDED_BACK, ledger, type LedgerEntry } from "@/lib/points/ledger";
import { store } from "@/lib/points/store";
import { publicNameInfo } from "@/lib/points/telegram";
import { kv } from "./store";

/** Admin → Prizes: the weekly board's lists, with who met whom in the live rounds. */

/** what's known about a wallet on a list. It only informs: nothing here changes who gets a prize */
export type PrizeCheck = {
  /** sPoints it ever bought in the shop (0: never) */
  bought: number;
  /** the first day it signed in or played (null: not on record) */
  firstDay: string | null;
  /** Points it bet this week (stakes that were handed back left out), and its biggest single payout */
  staked: number;
  biggestWin: number;
  /** false: its kept records don't reach back to the week's start, so both numbers can be higher */
  complete: boolean;
  /** Points on this week's board that come from bets placed before the week began (below 0: a loss) */
  carriedIn: number;
  /** false: for some of them it can't be told when the bet was placed */
  carriedComplete: boolean;
};
export type PrizeWallet = {
  address: string;
  name?: string;
  net: number;
  rounds: number;
  /** what it gets as the list stands (0: next in line, or skipped) */
  prize: number;
  /** its place's whole prize, when the limit (what it bet that week) makes its own smaller */
  full?: number;
  /** Points it bet that week, counted bet by bet (absent: a week before the limit) */
  staked?: number;
  skipped: boolean;
  /** its Points were taken away since the list was made: it gets no prize, the next one moves up */
  forfeited?: boolean;
  paid: boolean;
  /** absent: couldn't be read, or the week is paid */
  check?: PrizeCheck;
  /** why its prize couldn't be paid, if it failed */
  error?: string;
  /** live rounds in the week, and the wallets it met there (absent: couldn't be read) */
  live?: { rounds: number; with: (SharedWith & { name?: string })[] };
};
export type PrizeWeek = {
  week: string;
  endsAt: number;
  /** from when the week's list is made: Monday 06:00 UTC, once its last rounds are paid */
  readyAt: number;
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
  /** last week is over, but its list is only made at `readyAt` */
  notYet?: { week: string; readyAt: number };
};

/** how far back a list that still waits is looked for: every week of a six week season, and one more */
const LOOK_BACK = 7;
/** wallets shown of the week that's running, and next in line behind a waiting week's winners */
const RUNNING_ROWS = 8;
const NEXT_ROWS = 3;

/** a prize passed over because its wallet was forfeited, and that wallet has been restored since */
const owed = (p: WeekClose, banned: Set<string>) => p.failed.some((f) => f.error === "forfeited" && !banned.has(f.address));

const statusOf = (p: WeekClose, banned: Set<string>): PrizeWeek["status"] =>
  weekWaiting(p) ? "waiting" : !p.winners.length && !p.approved ? "empty" : p.done && !owed(p, banned) ? "paid" : "paying";

/** a wallet's prize, with the whole one next to it when the limit cut it */
const prizeOf = (w: { prize: number; full: number } | undefined, staked?: number): Pick<PrizeWallet, "prize" | "full" | "staked"> => ({
  prize: w?.prize ?? 0,
  ...(w && staked !== undefined && w.prize < w.full ? { full: w.full } : {}),
  ...(staked === undefined ? {} : { staked }),
});

function walletsOf(plan: WeekClose, banned: Set<string>): PrizeWallet[] {
  const winners = new Map(weekWinners(plan, banned).map((w, i) => [w.address, { prize: w.prize, full: POINTS_CONFIG.gameWeek.prizes[i] ?? 0 }]));
  const skipped = new Set((plan.skipped ?? []).map((x) => x.address));
  const failed = new Map(plan.failed.map((x) => [x.address, x.error]));
  const list = plan.candidates ?? plan.winners;
  let next = 0;
  return list
    .filter((c) => winners.has(c.address) || skipped.has(c.address) || banned.has(c.address) || (weekWaiting(plan) && next++ < NEXT_ROWS))
    .map((c) => ({
      address: c.address,
      net: c.net,
      rounds: c.rounds,
      ...prizeOf(winners.get(c.address), c.staked),
      skipped: skipped.has(c.address),
      ...(banned.has(c.address) ? { forfeited: true } : {}),
      paid: plan.paid.includes(c.address),
      ...(failed.has(c.address) ? { error: failed.get(c.address) } : {}),
    }));
}

const LIVE_REF = /^live-(.+?)-(\d+)(?=:|$)/;

/** the part of a line's ref that its bet's stake line has too: a live stake's own ref, else the hand or the spin */
const betOf = (ref: string) => (LIVE_REF.test(ref) ? ref.replace(HANDED_BACK, "") : ref.split(":")[0]);

/**
 * A wallet's week from its own ledger lines (`lines`: newest first, at most `kept` are ever there).
 * Lines written before bets counted for the week they were placed in say nothing about it: when a
 * bet was placed is read from its stake line, or from the live round it was on.
 */
export function weekFromLines(week: string, lines: LedgerEntry[], kept: number = POINTS_CONFIG.ledgerKeep): Pick<PrizeCheck, "staked" | "biggestWin" | "complete" | "carriedIn" | "carriedComplete"> {
  const start = weekStartMs(week);
  const games = lines.filter((e) => e.reason.startsWith("game:") && !e.sp && e.amount);
  const reachesBack = lines.length < kept || lines.at(-1)!.ts < start;
  const placed = new Map<string, number>();
  for (const e of games) {
    if (e.amount > 0) continue;
    const live = LIVE_REF.exec(e.refId)?.[0];
    // a live round's first stake is kept under the round too: its boosts go by it
    for (const k of new Set([betOf(e.refId), ...(live && !e.refId.includes(":boost:") ? [`${live}|first`] : [])])) placed.set(k, Math.min(placed.get(k) ?? Infinity, e.ts));
  }
  /** was this line's bet placed before the week? null: can't be told */
  const before = (e: LedgerEntry): boolean | null => {
    const live = LIVE_REF.exec(e.refId);
    if (live && isLiveGame(live[1])) {
      // the round itself often settles it, whatever lines are left
      const { openAt, lockAt } = slotInfo(live[1], Number(live[2]));
      if (lockAt < start) return true;
      if (openAt >= start) return false;
    }
    const at = placed.get(live && e.refId.includes(":boost:") ? `${live[0]}|first` : betOf(e.refId));
    if (at !== undefined) return at < start;
    // the stake line is gone: older than everything that's left
    return reachesBack ? true : null;
  };
  let [staked, biggestWin, carriedIn, carriedComplete] = [0, 0, 0, reachesBack];
  for (const e of games) {
    if ((e.week ?? gameWeekId(e.ts)) !== week) continue;
    if (e.amount < 0 || HANDED_BACK.test(e.refId)) staked -= e.amount;
    else if (!e.reason.endsWith(":push")) biggestWin = Math.max(biggestWin, e.amount);
    const early = before(e);
    if (early) carriedIn += e.amount;
    if (early === null) carriedComplete = false;
  }
  return { staked: Math.max(0, staked), biggestWin, complete: reachesBack, carriedIn, carriedComplete };
}

/** fill in `check` for the wallets of these weeks; one that can't be read stays without */
async function addChecks(weeks: PrizeWeek[], now: number): Promise<void> {
  const all = [...new Set(weeks.flatMap((w) => w.wallets.map((x) => x.address)))];
  if (!all.length) return;
  const months: string[] = [];
  // the season began in November 2026; nobody was here before
  for (let d = new Date("2026-11-01T00:00:00Z"); d.getTime() <= now; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
  try {
    const [bought, days, lines] = await Promise.all([
      store().zscores(K.spBuyers(), all),
      Promise.all(months.map((m) => store().smembers(K.userDays(m)))),
      Promise.all(all.map((a) => ledger(a, POINTS_CONFIG.ledgerKeep).catch(() => null))),
    ]);
    // a member is the day of the month, one letter, the wallet (points/users.ts)
    const first = new Map<string, string>();
    days.forEach((members, i) => {
      for (const m of members) {
        const day = `${months[i]}-${m.slice(0, 2)}`;
        const a = m.slice(3);
        if (day < (first.get(a) ?? "~")) first.set(a, day);
      }
    });
    for (const w of weeks)
      for (const x of w.wallets) {
        const i = all.indexOf(x.address);
        const own = lines[i];
        if (own) x.check = { bought: bought[i] ?? 0, firstDay: first.get(x.address) ?? null, ...weekFromLines(w.week, own) };
      }
  } catch (e) {
    console.error("[prizes] checks", e);
  }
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
    // a week nobody looked at in time gets its list now
    ...past.slice(1).map((w) =>
      w < FIRST_APPROVED_WEEK
        ? store().get<WeekClose>(K.gameWeekClose(w))
        : prepareGameWeek(w, now).catch((e) => {
            console.error("[prizes] prepare", w, e);
            notReady = true;
            return null;
          }),
    ),
  ]);
  // only shown here: an approval and a payment look again, and strictly
  const banned = await forfeitedSet();
  const found = [last, ...older.filter((p) => p && statusOf(p, banned) !== "paid" && statusOf(p, banned) !== "empty")].filter((p): p is WeekClose => !!p);
  const plans = await Promise.all(
    found.map((p) =>
      !weekShort(p, banned)
        ? p
        : refreshGameWeek(p.week, now).catch((e) => {
            console.error("[prizes] fill up", p.week, e);
            return p;
          }),
    ),
  );

  const weeks: PrizeWeek[] = plans.map((p) => ({
    week: p.week,
    endsAt: weekEndMs(p.week),
    readyAt: weekReadyMs(p.week),
    status: statusOf(p, banned),
    approval: !!p.candidates,
    approved: p.approved ?? null,
    wallets: walletsOf(p, banned),
  }));
  const prizes = POINTS_CONFIG.gameWeek.prizes;
  const rows = await weekBoard(week, RUNNING_ROWS);
  const current: PrizeWeek = {
    week,
    endsAt: weekEndMs(week),
    readyAt: weekReadyMs(week),
    status: "running",
    approval: true,
    approved: null,
    wallets: rows.map((r, i) => ({ address: r.address, net: r.net, rounds: r.rounds, ...prizeOf(r.qualifies ? { prize: weekPrize(week, i, r.staked), full: prizes[i] ?? 0 } : undefined, r.staked), skipped: false, paid: false })),
  };

  const all = [...weeks, current];
  const [reports] = await Promise.all([
    Promise.all(all.map((w) => liveOf(w.week, w.wallets, now))),
    addChecks(all.filter((w) => w.status !== "paid" && w.status !== "empty"), now),
  ]);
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
  const notYet = now < weekReadyMs(past[0]) ? { week: past[0], readyAt: weekReadyMs(past[0]) } : null;
  return { weeks, current, ...(notReady ? { notReady } : {}), ...(notYet ? { notYet } : {}) };
}
