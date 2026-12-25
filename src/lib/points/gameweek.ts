import "server-only";
import { randomUUID } from "node:crypto";
import { POINTS_CONFIG, seasonAt, weekPrize } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { emitInSeason, gameWeekId, WEEK_LIST_WAIT_MS } from "./ledger";
import { walletProfile } from "./eligibility";
import { forfeitedOrThrow, forfeitedSet } from "./forfeit";

/**
 * Weekly game leaderboard (2026-12-15, the user's words: "add weekly
 * leaderboard for winning games, and the most profitable gets more points
 * those will be 100000, 50k, 25k and 10k 10k top 5 gets extra points").
 *
 * The board is net game profit for the UTC week (Monday 00:00 → Monday 00:00),
 * written atomically with every game bet/win (ledger.ts → gweek:<week>), and
 * rounds played (gweekn:<week>): a game's bet debit, or for the live arena one
 * count per round at settlement, only if a stake ran to the result
 * (ledger.countGameRound; a bet-then-cancel round counts nothing). A bet and
 * everything that comes of it count for the week it was placed in.
 * Six hours after the week ends (Monday 06:00 UTC, when its last rounds are
 * paid and its board stands still), the first request that runs
 * `closeDueGameWeeks` fixes the week's list once (SET NX): the wallets that
 * qualify, in board order (see POINTS_CONFIG.gameWeek), a few more than there
 * are prizes. It pays nobody. An admin looks at the list (Admin → Prizes), can
 * skip a wallet, whose prize then goes to the next one, and approves it: only
 * then is each prize paid, with refId gweek:<week>:<address>, so a retry or a
 * race never pays twice. When wallets are left out, the list is filled up with
 * the next ones from the week's board.
 * From the week of POINTS_CONFIG.gameWeek.limitFrom on, a prize is never higher
 * than what its wallet bet that week (gweeks:<week>, written with every bet).
 * Weeks closed before 2026-12-24 have no `candidates`: they were paid
 * without an approval, and stay as they are.
 */

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export const weekStartMs = (week: string) => Date.parse(`${week}T00:00:00Z`);
export const weekEndMs = (week: string) => weekStartMs(week) + WEEK;
/** from when a week's list is made */
export const weekReadyMs = (week: string) => weekEndMs(week) + WEEK_LIST_WAIT_MS;
/** the first week whose prizes wait for an approval; the ones before were paid without */
export const FIRST_APPROVED_WEEK = "2026-12-21";
export const previousWeek = (week: string) => gameWeekId(weekStartMs(week) - DAY);

export type WeekRow = { rank: number; address: string; net: number; rounds: number; qualifies: boolean; staked?: number };

/** what these wallets bet that week, in order; nothing for a week before the limit, or a wallet without a count */
async function stakedIn(week: string, members: string[]): Promise<(number | undefined)[]> {
  if (week < POINTS_CONFIG.gameWeek.limitFrom || !members.length) return members.map(() => undefined);
  const scores = await store().zscores(K.gameWeekStaked(week), members);
  return scores.map((s) => (s === null ? undefined : Math.max(0, -s)));
}

/** the order prizes go in: by net, ties by more rounds, then address */
const byPlace = (x: WeekCandidate, y: WeekCandidate) => y.net - x.net || y.rounds - x.rounds || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0);

/** rows sorted the way prizes go: qualifying wallets first by net, ties by more rounds, then address */
export async function weekBoard(week = gameWeekId(), size = 20): Promise<WeekRow[]> {
  const raw = await store().zrevrange(K.gameWeek(week), 0, 199);
  const members = raw.map((r) => r.member);
  const [rounds, banned, staked] = await Promise.all([store().zscores(K.gameWeekRounds(week), members), forfeitedSet(), stakedIn(week, members)]);
  const min = POINTS_CONFIG.gameWeek.minRounds;
  const rows = raw
    .map((r, i) => ({ address: r.member, net: r.score, rounds: rounds[i] ?? 0, ...(staked[i] === undefined ? {} : { staked: staked[i] }) }))
    .filter((r) => !banned.has(r.address) && r.rounds > 0)
    .map((r) => ({ ...r, qualifies: r.net > 0 && r.rounds >= min }));
  rows.sort((x, y) => Number(y.qualifies) - Number(x.qualifies) || byPlace(x, y));
  return rows.slice(0, size).map((r, i) => ({ rank: i + 1, ...r }));
}

/** how many wallets a week's list keeps: the prizes, plus who's next if some are skipped */
export const CANDIDATES = 15;

/** `staked`: what it bet that week, which limits its prize (absent: a week before the limit) */
export type WeekCandidate = { address: string; net: number; rounds: number; staked?: number };
export type WeekWinner = WeekCandidate & { prize: number };
export type WeekClose = {
  week: string;
  at: number;
  /** who can place, in board order, fixed at the close (absent: a week paid before approvals existed) */
  candidates?: WeekCandidate[];
  /** the last wallet of the board looked at so far, and whether the board had nobody after it */
  upTo?: WeekCandidate;
  end?: boolean;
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

/** the candidates still in the running: not skipped, not forfeited since the list was made (`banned`) */
export function weekStanding(plan: WeekClose, banned: Set<string>): WeekCandidate[] {
  const out = new Set((plan.skipped ?? []).map((x) => x.address));
  return (plan.candidates ?? []).filter((c) => !out.has(c.address) && !banned.has(c.address));
}

/** who the prizes go to as the list stands: the first ones still in the running, one prize each */
export function weekWinners(plan: WeekClose, banned: Set<string> = new Set()): WeekWinner[] {
  if (!weekWaiting(plan)) return plan.winners;
  const prizes = POINTS_CONFIG.gameWeek.prizes;
  return weekStanding(plan, banned).slice(0, prizes.length).map((c, i) => ({ ...c, prize: weekPrize(plan.week, i, c.staked) }));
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

const BOARD_PAGE = 200;

/** everybody on a finished week's board with a profit and enough rounds, in prize order, read page by page */
async function* qualifiers(week: string, banned: Set<string>): AsyncGenerator<WeekCandidate> {
  const min = POINTS_CONFIG.gameWeek.minRounds;
  let held: WeekCandidate[] = [];
  for (let from = 0; ; from += BOARD_PAGE) {
    const raw = await store().zrevrange(K.gameWeek(week), from, from + BOARD_PAGE - 1);
    const members = raw.map((r) => r.member);
    const [rounds, staked] = raw.length ? await Promise.all([store().zscores(K.gameWeekRounds(week), members), stakedIn(week, members)]) : [[], []];
    held.push(...raw.map((r, i) => ({ address: r.member, net: r.score, rounds: rounds[i] ?? 0, ...(staked[i] === undefined ? {} : { staked: staked[i] }) })));
    const last = raw.at(-1);
    const end = !last || raw.length < BOARD_PAGE || last.score <= 0;
    // equal results are placed by rounds: the ones at the page's edge wait for the rest of them
    const edge = end ? 0 : last.score;
    yield* held.filter((r) => r.net > edge && r.rounds >= min && !banned.has(r.address)).sort(byPlace);
    if (end) return;
    held = held.filter((r) => r.net <= edge);
  }
}

/** how long one request looks wallets up; what it found is kept and the next one goes on from there */
const LOOK_MS = 20_000;
/** wallets looked up at the same time */
const LOOK_AT_ONCE = 5;

/** add the next wallets that may place, until `CANDIDATES` are in the running or the board ends. Saves nothing. */
async function fill(plan: WeekClose, banned: Set<string>): Promise<WeekClose> {
  const candidates = [...(plan.candidates ?? [])];
  let need = CANDIDATES - weekStanding(plan, banned).length;
  if (plan.end || need <= 0) return plan;
  let upTo = plan.upTo ?? candidates.at(-1);
  const listed = new Set(candidates.map((c) => c.address));
  const until = Date.now() + LOOK_MS;
  let batch: WeekCandidate[] = [];
  const look = async () => {
    // a chain hiccup throws: the list stays as it was and is read again later
    const profiles = await Promise.all(batch.map((r) => walletProfile(r.address, { withTx: true })));
    for (const [i, r] of batch.entries()) {
      if (need <= 0) break;
      upTo = r;
      if (profiles[i].category === "none") continue;
      candidates.push(r);
      need--;
    }
    batch = [];
  };
  for await (const r of qualifiers(plan.week, banned)) {
    if ((upTo && byPlace(r, upTo) <= 0) || listed.has(r.address)) continue;
    batch.push(r);
    if (batch.length < LOOK_AT_ONCE) continue;
    await look();
    if (need <= 0 || Date.now() >= until) return { ...plan, candidates, upTo };
  }
  await look();
  return { ...plan, candidates, ...(upTo ? { upTo } : {}), ...(need > 0 ? { end: true } : {}) };
}

/** run `fn` as the only decision on a week; null when another one is going through */
async function alone<T>(week: string, fn: () => Promise<T>): Promise<T | null> {
  const lock = K.gameWeekLock(week);
  const token = randomUUID();
  if (!(await store().set(lock, token, { nx: true, ex: 60 }))) return null;
  try {
    return await fn();
  } finally {
    if ((await store().get<string>(lock).catch(() => null)) === token) await store().del(lock).catch(() => {});
  }
}

/** a waiting list written before the week's last rounds were paid: it may name the wrong wallets */
const tooEarly = (plan: WeekClose) => weekWaiting(plan) && plan.at < weekReadyMs(plan.week);

/** read an early list again from the week's board, as it is now; who was left out stays left out */
async function remake(week: string, now: number): Promise<WeekClose | null> {
  return alone(week, async () => {
    const plan = await store().get<WeekClose>(K.gameWeekClose(week));
    if (!plan || !tooEarly(plan)) return plan;
    const empty: WeekClose = { week, at: now, candidates: [], skipped: plan.skipped ?? [], approved: null, winners: [], paid: [], failed: [], done: false };
    const filled = await fill(empty, await forfeitedOrThrow());
    const nobody = !filled.candidates!.length;
    // nobody found yet: keep what there is, and look again next time
    if (nobody && !filled.end) return plan;
    const next: WeekClose = { ...filled, done: nobody };
    await store().set(K.gameWeekClose(week), next);
    return next;
  });
}

/**
 * Fix a finished week's list (first writer wins) and return it; pays nothing. Null until it's due
 * (weekReadyMs). A list without anybody only stays when the board has nobody (else) to look at,
 * and one written before it was due (by a version that didn't wait) is made again.
 */
export async function prepareGameWeek(week: string, now = Date.now()): Promise<WeekClose | null> {
  if (now < weekReadyMs(week)) return null;
  const key = K.gameWeekClose(week);
  const known = await store().get<WeekClose>(key);
  const empty = !!known?.candidates && !known.candidates.length && !known.end;
  if (known && tooEarly(known)) return (await remake(week, now)) ?? known;
  if (known && !empty) return known;
  const base: WeekClose = known ?? { week, at: now, candidates: [], skipped: [], approved: null, winners: [], paid: [], failed: [], done: false };
  const filled = await fill(base, await forfeitedOrThrow());
  const fresh: WeekClose = { ...filled, done: !filled.candidates!.length && !!filled.end };
  if (!known) {
    if (await store().set(key, fresh, { nx: true })) return fresh;
    return (await store().get<WeekClose>(key))!;
  }
  // somebody else may have filled the empty list meanwhile
  const again = await store().get<WeekClose>(key);
  if (again?.candidates?.length || again?.end) return again;
  await store().set(key, fresh);
  return fresh;
}

/** fill a waiting list up after wallets were left out, and keep it */
async function topUp(plan: WeekClose, banned: Set<string>): Promise<WeekClose> {
  if (!weekWaiting(plan)) return plan;
  const next = await fill(plan, banned);
  if (next !== plan) await store().set(K.gameWeekClose(plan.week), next);
  return next;
}

/** true while a waiting list could still get more wallets from the week's board */
export const weekShort = (plan: WeekClose, banned: Set<string>) => weekWaiting(plan) && !plan.end && weekStanding(plan, banned).length < CANDIDATES;

/**
 * Pay an approved list's prizes (idempotent: a prize already paid is never paid again). A wallet
 * forfeited since is passed over (approving again pays it, once it's restored); when that can't be
 * read this throws and nothing is paid until the next try.
 */
async function payGameWeek(plan: WeekClose): Promise<WeekClose> {
  if ((plan.candidates && !plan.approved) || (plan.done && !plan.failed.length)) return plan;
  const { week } = plan;
  const banned = await forfeitedOrThrow();
  // booked to the season the week closed in, also when the approval comes after that season's end
  const season = seasonAt(weekEndMs(week));
  const paid = new Set(plan.paid);
  const failed: WeekClose["failed"] = [];
  for (const w of plan.winners) {
    if (paid.has(w.address)) continue;
    // nothing left of the prize after the limit: there's nothing to pay
    if (w.prize <= 0) {
      paid.add(w.address);
      continue;
    }
    if (banned.has(w.address)) {
      failed.push({ address: w.address, error: "forfeited" });
      continue;
    }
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
  const next: WeekClose = { ...plan, paid: [...paid], failed, done: failed.every((f) => f.error === "forfeited") };
  await store().set(K.gameWeekClose(week), next);
  return next;
}

/**
 * Last week's list, made if it's due (cheap when it's there already); called in the background by
 * board reads. A list an admin has approved gets any prize that failed; one that waits stays put.
 */
export async function closeDueGameWeeks(now = Date.now()): Promise<WeekClose | null> {
  const plan = await prepareGameWeek(previousWeek(gameWeekId(now)), now);
  return plan && !plan.done ? payGameWeek(plan) : plan;
}

/**
 * The weeks that ended in a season and whose prizes aren't settled yet: the list isn't made, waits
 * for an approval, or has a prize that couldn't be paid (tried again here). Closing the season asks.
 */
export async function openPrizeWeeks(season: number, now = Date.now()): Promise<string[]> {
  const open: string[] = [];
  for (let week = previousWeek(gameWeekId(now)); week >= FIRST_APPROVED_WEEK && seasonAt(weekEndMs(week)) >= season; week = previousWeek(week)) {
    if (seasonAt(weekEndMs(week)) !== season) continue;
    try {
      const plan = await prepareGameWeek(week, now);
      if (plan && (plan.done || (await payGameWeek(plan)).done)) continue;
    } catch (e) {
      console.error("[points] weekly prizes couldn't be checked", week, e);
    }
    open.unshift(week);
  }
  return open;
}

/** one admin decision on a week at a time, so a skip never lands in the middle of an approval */
async function decide(week: string, now: number, fn: (plan: WeekClose, banned: Set<string>) => Promise<WeekClose>): Promise<WeekClose> {
  const plan = await prepareGameWeek(week, now);
  if (!plan) throw new GameWeekError("not_over", now < weekEndMs(week) ? "that week isn't over yet" : "that week's list is made on monday at 06:00 UTC, when its last rounds are paid");
  const busy = new GameWeekError("busy", "another decision on this week is going through. try again in a moment.");
  const done = await alone(week, async () => {
    // who is forfeited right now; when that can't be read, nothing is decided
    const banned = await forfeitedOrThrow();
    const known = (await store().get<WeekClose>(K.gameWeekClose(week))) ?? plan;
    if (tooEarly(known)) throw busy; // still being made again
    return fn(known, banned);
  });
  if (!done) throw busy;
  return done;
}

/** fill a waiting list up when wallets on it were forfeited or left out since (for the admin page) */
export const refreshGameWeek = (week: string, now = Date.now()): Promise<WeekClose> => decide(week, now, topUp);

/** leave a wallet out of a week's prizes (or put it back) while the list waits for approval; the next one from the week's board moves up */
export function skipGameWeek(week: string, address: string, skip: boolean, by: string, now = Date.now()): Promise<WeekClose> {
  const a = address.toLowerCase();
  return decide(week, now, async (plan, banned) => {
    if (!weekWaiting(plan)) throw new GameWeekError("approved", "this week's prizes are already approved");
    if (!plan.candidates!.some((c) => c.address === a)) throw new GameWeekError("not_listed", "that wallet isn't on this week's list");
    const rest = (plan.skipped ?? []).filter((x) => x.address !== a);
    const next: WeekClose = { ...plan, skipped: skip ? [...rest, { address: a, by, at: now }] : rest };
    await store().set(K.gameWeekClose(week), next);
    return topUp(next, banned).catch((e) => {
      // the decision stands; the list is filled up when it's looked at or approved
      console.error("[points] weekly list not filled up", week, e);
      return next;
    });
  });
}

/**
 * Approve a week's list and pay it. `expected` is who the admin saw, in order: if the list has
 * changed since (a wallet forfeited meanwhile counts), nothing is approved. On a list approved already, it only pays what's still unpaid.
 */
export function approveGameWeek(week: string, expected: string[], by: string, now = Date.now()): Promise<WeekClose> {
  return decide(week, now, async (seen, banned) => {
    let plan = seen;
    if (weekWaiting(plan) && !plan.end && weekWinners(plan, banned).length < POINTS_CONFIG.gameWeek.prizes.length) {
      plan = await topUp(plan, banned);
      if (!plan.end && weekWinners(plan, banned).length < POINTS_CONFIG.gameWeek.prizes.length)
        throw new GameWeekError("busy", "the week's board is still being read. try again in a moment.");
    }
    const winners = weekWinners(plan, banned);
    const same = winners.length === expected.length && winners.every((w, i) => w.address === expected[i]?.toLowerCase());
    if (!same) throw new GameWeekError("changed", "the list changed since you opened it. check it again.");
    if (!weekWaiting(plan)) return payGameWeek(plan);
    const next: WeekClose = { ...plan, winners, approved: { by, at: now }, done: false };
    // the decision is on record before the first prize goes out, so an interrupted payout is finished later
    await store().set(K.gameWeekClose(week), next);
    return payGameWeek(next);
  });
}
