import "server-only";
import { POINTS_CONFIG } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { emit, gameWeekId } from "./ledger";
import { walletProfile } from "./eligibility";
import { forfeitedSet } from "./forfeit";

/**
 * Weekly game leaderboard (2026-12-15, the user's words: "add weekly
 * leaderboard for winning games, and the most profitable gets more points
 * those will be 100000, 50k, 25k and 10k 10k top 5 gets extra points").
 *
 * The board is net game profit for the UTC week (Monday 00:00 → Monday 00:00),
 * written atomically with every game bet/win (ledger.ts → gweek:<week>), and
 * rounds played (gweekn:<week>): a game's bet debit, or for the live arena one
 * count per round at settlement, only if a stake ran to the result
 * (ledger.countGameRound; a bet-then-cancel round counts nothing).
 * After the week ends, the first request that runs `closeDueGameWeeks` pays
 * the top 5 that qualify (see POINTS_CONFIG.gameWeek): a plan is fixed once
 * (SET NX), then each prize is an `emit` with refId gweek:<week>:<address>,
 * so a retry or a race never pays twice.
 */

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export const weekStartMs = (week: string) => Date.parse(`${week}T00:00:00Z`);
export const weekEndMs = (week: string) => weekStartMs(week) + WEEK;
export const previousWeek = (week: string) => gameWeekId(weekStartMs(week) - DAY);

export type WeekRow = { rank: number; address: string; net: number; rounds: number; qualifies: boolean };

/** rows sorted the way prizes go: qualifying wallets first by net, ties by more rounds, then address */
export async function weekBoard(week = gameWeekId(), size = 20): Promise<WeekRow[]> {
  const raw = await store().zrevrange(K.gameWeek(week), 0, 199);
  const members = raw.map((r) => r.member);
  const [rounds, banned] = await Promise.all([store().zscores(K.gameWeekRounds(week), members), forfeitedSet()]);
  const min = POINTS_CONFIG.gameWeek.minRounds;
  const rows = raw
    .map((r, i) => ({ address: r.member, net: r.score, rounds: rounds[i] ?? 0 }))
    .filter((r) => !banned.has(r.address) && r.rounds > 0)
    .map((r) => ({ ...r, qualifies: r.net > 0 && r.rounds >= min }));
  rows.sort(
    (x, y) =>
      Number(y.qualifies) - Number(x.qualifies) ||
      y.net - x.net ||
      y.rounds - x.rounds ||
      (x.address < y.address ? -1 : x.address > y.address ? 1 : 0),
  );
  return rows.slice(0, size).map((r, i) => ({ rank: i + 1, ...r }));
}

export type WeekClose = {
  week: string;
  at: number;
  winners: { address: string; net: number; rounds: number; prize: number }[];
  paid: string[];
  failed: { address: string; error: string }[];
  done: boolean;
};

/** pay a finished week's top 5 (idempotent); returns the plan, or null if the week hasn't ended */
export async function closeGameWeek(week: string, now = Date.now()): Promise<WeekClose | null> {
  if (now < weekEndMs(week)) return null;
  const key = K.gameWeekClose(week);
  let plan = await store().get<WeekClose>(key);
  if (plan?.done) return plan;
  if (!plan) {
    const prizes = POINTS_CONFIG.gameWeek.prizes;
    const winners: WeekClose["winners"] = [];
    for (const r of await weekBoard(week, 60)) {
      if (winners.length >= prizes.length) break;
      if (!r.qualifies) break;
      // eligibility is read once, at the close; a chain hiccup throws and the close retries later
      const p = await walletProfile(r.address, { withTx: true });
      if (p.category === "none") continue;
      winners.push({ address: r.address, net: r.net, rounds: r.rounds, prize: prizes[winners.length] });
    }
    const fresh: WeekClose = { week, at: now, winners, paid: [], failed: [], done: false };
    // first writer fixes the plan; everyone else pays from the same plan
    if (!(await store().set(key, fresh, { nx: true }))) plan = (await store().get<WeekClose>(key))!;
    else plan = fresh;
  }
  const paid = new Set(plan.paid);
  const failed: WeekClose["failed"] = [];
  for (const w of plan.winners) {
    if (paid.has(w.address)) continue;
    try {
      await emit(POINTS_CONFIG.gameWeek.bucket, w.address, w.prize, "game_week", `gweek:${week}:${w.address}`, {
        week,
        net: w.net,
        rounds: w.rounds,
      });
      paid.add(w.address);
    } catch (e) {
      failed.push({ address: w.address, error: String((e as { code?: string })?.code ?? (e as Error)?.message ?? e) });
    }
  }
  const next: WeekClose = { ...plan, paid: [...paid], failed, done: failed.length === 0 };
  await store().set(key, next);
  return next;
}

/** close last week if it's due (cheap when already done); called in the background by board reads */
export async function closeDueGameWeeks(now = Date.now()): Promise<WeekClose | null> {
  return closeGameWeek(previousWeek(gameWeekId(now)), now);
}
