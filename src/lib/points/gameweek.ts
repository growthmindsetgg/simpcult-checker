import "server-only";
import { randomUUID } from "node:crypto";
import { POINTS_CONFIG, seasonAt } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { emitInSeason, gameWeekId } from "./ledger";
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
 * After the week ends, the first request that runs `closeDueGameWeeks` fixes
 * the week's list once (SET NX): the wallets that qualify, in board order (see
 * POINTS_CONFIG.gameWeek), a few more than there are prizes. It pays nobody.
 * An admin looks at the list (Admin → Prizes), can skip a wallet, whose prize
 * then goes to the next one, and approves it: only then is each prize paid,
 * with refId gweek:<week>:<address>, so a retry or a race never pays twice.
 * Weeks closed before 2026-12-24 have no `candidates`: they were paid
 * without an approval, and stay as they are.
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

/** how many wallets a week's list keeps: the prizes, plus who's next if some are skipped */
const CANDIDATES = 15;

export type WeekCandidate = { address: string; net: number; rounds: number };
export type WeekWinner = WeekCandidate & { prize: number };
export type WeekClose = {
  week: string;
  at: number;
  /** who can place, in board order, fixed at the close (absent: a week paid before approvals existed) */
  candidates?: WeekCandidate[];
  /** wallets an admin left out; their prizes go to the next ones */
  skipped?: { address: string; by: string; at: number }[];
  approved?: { by: string; at: number } | null;
  /** who gets paid: empty until an admin approves the list */
  winners: WeekWinner[];
  paid: string[];
  failed: { address: string; error: string }[];
  done: boolean;
};

/** a list that waits for an admin: nothing is paid and no name is shown on the public board */
export const weekWaiting = (plan: WeekClose) => !!plan.candidates?.length && !plan.approved;

/** who the prizes go to as the list stands: the first ones not skipped, one prize each */
export function weekWinners(plan: WeekClose): WeekWinner[] {
  if (!weekWaiting(plan)) return plan.winners;
  const out = new Set((plan.skipped ?? []).map((x) => x.address));
  const prizes = POINTS_CONFIG.gameWeek.prizes;
  return plan.candidates!.filter((c) => !out.has(c.address)).slice(0, prizes.length).map((c, i) => ({ ...c, prize: prizes[i] }));
}

export type GameWeekErrorCode = "not_over" | "not_listed" | "approved" | "changed" | "busy";
export class GameWeekError extends Error {
  readonly code: GameWeekErrorCode;
  constructor(code: GameWeekErrorCode, message: string) {
    super(message);
    this.name = "GameWeekError";
    this.code = code;
  }
}

/** fix a finished week's list (first writer wins) and return it; pays nothing. Null while the week runs. */
export async function prepareGameWeek(week: string, now = Date.now()): Promise<WeekClose | null> {
  if (now < weekEndMs(week)) return null;
  const key = K.gameWeekClose(week);
  const known = await store().get<WeekClose>(key);
  if (known) return known;
  const candidates: WeekCandidate[] = [];
  for (const r of await weekBoard(week, 60)) {
    if (candidates.length >= CANDIDATES || !r.qualifies) break;
    // eligibility is read once, at the close; a chain hiccup throws and the close retries later
    const p = await walletProfile(r.address, { withTx: true });
    if (p.category === "none") continue;
    candidates.push({ address: r.address, net: r.net, rounds: r.rounds });
  }
  const fresh: WeekClose = { week, at: now, candidates, skipped: [], approved: null, winners: [], paid: [], failed: [], done: !candidates.length };
  if (await store().set(key, fresh, { nx: true })) return fresh;
  return (await store().get<WeekClose>(key))!;
}

/** pay an approved list's prizes (idempotent: a prize already paid is never paid again) */
async function payGameWeek(plan: WeekClose): Promise<WeekClose> {
  if (plan.done || weekWaiting(plan)) return plan;
  const { week } = plan;
  // booked to the season the week closed in, also when the approval comes after that season's end
  const season = seasonAt(weekEndMs(week));
  const paid = new Set(plan.paid);
  const failed: WeekClose["failed"] = [];
  for (const w of plan.winners) {
    if (paid.has(w.address)) continue;
    try {
      await emitInSeason(POINTS_CONFIG.gameWeek.bucket, w.address, w.prize, season, "game_week", `gweek:${week}:${w.address}`, {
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
  await store().set(K.gameWeekClose(week), next);
  return next;
}

/**
 * Last week's list, made if it's due (cheap when it's there already); called in the background by
 * board reads. A list an admin has approved gets any prize that failed; one that waits stays put.
 */
export async function closeDueGameWeeks(now = Date.now()): Promise<WeekClose | null> {
  const plan = await prepareGameWeek(previousWeek(gameWeekId(now)), now);
  return plan && payGameWeek(plan);
}

/** one admin decision on a week at a time, so a skip never lands in the middle of an approval */
async function decide(week: string, now: number, fn: (plan: WeekClose) => Promise<WeekClose>): Promise<WeekClose> {
  const plan = await prepareGameWeek(week, now);
  if (!plan) throw new GameWeekError("not_over", "that week isn't over yet");
  const lock = K.gameWeekLock(week);
  const token = randomUUID();
  if (!(await store().set(lock, token, { nx: true, ex: 60 }))) throw new GameWeekError("busy", "another decision on this week is going through. try again in a moment.");
  try {
    return await fn((await store().get<WeekClose>(K.gameWeekClose(week))) ?? plan);
  } finally {
    if ((await store().get<string>(lock).catch(() => null)) === token) await store().del(lock).catch(() => {});
  }
}

/** leave a wallet out of a week's prizes (or put it back) while the list waits for approval */
export function skipGameWeek(week: string, address: string, skip: boolean, by: string, now = Date.now()): Promise<WeekClose> {
  const a = address.toLowerCase();
  return decide(week, now, async (plan) => {
    if (!weekWaiting(plan)) throw new GameWeekError("approved", "this week's prizes are already approved");
    if (!plan.candidates!.some((c) => c.address === a)) throw new GameWeekError("not_listed", "that wallet isn't on this week's list");
    const rest = (plan.skipped ?? []).filter((x) => x.address !== a);
    const next: WeekClose = { ...plan, skipped: skip ? [...rest, { address: a, by, at: now }] : rest };
    await store().set(K.gameWeekClose(week), next);
    return next;
  });
}

/**
 * Approve a week's list and pay it. `expected` is who the admin saw, in order: if the list has
 * changed since, nothing is approved. On a list approved already, it only pays what's still unpaid.
 */
export function approveGameWeek(week: string, expected: string[], by: string, now = Date.now()): Promise<WeekClose> {
  return decide(week, now, async (plan) => {
    const winners = weekWinners(plan);
    const same = winners.length === expected.length && winners.every((w, i) => w.address === expected[i]?.toLowerCase());
    if (!same) throw new GameWeekError("changed", "the list changed since you opened it. check it again.");
    if (!weekWaiting(plan)) return payGameWeek(plan);
    const next: WeekClose = { ...plan, winners, approved: { by, at: now }, done: false };
    // the decision is on record before the first prize goes out, so an interrupted payout is finished later
    await store().set(K.gameWeekClose(week), next);
    return payGameWeek(next);
  });
}
