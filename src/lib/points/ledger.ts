import "server-only";
import { isAddress } from "viem";
import { BUCKET_POOL, POINTS_CONFIG, instantCap, seasonAt, type BucketId, type PoolId } from "./config";
import { store, type ApplyResult } from "./store";
import { K } from "./keys";
import { markLater } from "./users";

/**
 * The points ledger. Server-authoritative; nothing here is reachable from
 * client JS except through the API routes.
 *
 * Three kinds of balance change:
 *   - instant emissions (`emit`): new points from a bucket (pool / sub-pool).
 *     Capped by the bucket's instant budget (10% of its season budget) inside
 *     the same atomic script, and counted on the season leaderboard and the
 *     bucket's earned board (the pro-rata basis for the season-end share).
 *   - season-end payouts (`emitSeasonEnd`): the frozen 90% shares and the
 *     holding drop, capped by the bucket's end pot. They touch neither board:
 *     the frozen settlement already counts them.
 *   - transfers with the house (`credit` / `debit`): games and other spends.
 *     They never touch pool budgets or the leaderboard; they're tallied in the
 *     season stats (`house_out` / `house_in`) so net game flow stays visible.
 *     Game transfers (reason `game:…`) also move two DISPLAY-ONLY boards:
 *     `gnet:<s>` (net game result) and `lbt:<s>` (season points + game net).
 *     Settlement never reads them: game payouts are uncapped house credits,
 *     so they must not reach the season XP / merkle total (2026-12-15: game
 *     wins are shown on the board; settlement stays on earned points).
 *     Points that come with bought sPoints (reason `shop:bonus`, 2026-12-25)
 *     are one too: no pool pays them, no board counts them, and they have
 *     their own tally (`shop_bonus`), so the games' in and out stay the games'.
 *
 * sPoints (2026-12-24) are bought points: a second balance (`sbal`) that only games spend. A stake
 * comes wholly from one balance. An sPoints stake that wins is paid in Points; one that is handed
 * back (a push, a cancelled or voided bet) goes back to sPoints. Neither the purchase, nor the
 * stake, nor its win moves any board: `sp` on a transfer says so. Both balances share one refId
 * space, so one bet can never be taken from both.
 */

export type LedgerEntry = {
  /** `${direction}:${refId}` — unique per address */
  id: string;
  refId: string;
  address: string;
  /** signed: + credit, − debit */
  amount: number;
  reason: string;
  /** pool the points came from; null for house transfers */
  pool: PoolId | null;
  /** sub-pool (bucket) for emissions; absent on entries before rules v2 */
  bucket?: BucketId;
  season: number;
  ts: number;
  meta?: Record<string, unknown>;
  /** sPoints: "stake" moved the sPoints balance; "win" is Points won with an sPoints stake */
  sp?: SpSide;
  /** games: the week it counts for, where that isn't the week of `ts` ("": no week's board) */
  week?: string;
};

export type SpSide = "stake" | "win";

export type Receipt = {
  /** balance after the operation (or current balance on a duplicate) */
  balance: number;
  entry: LedgerEntry;
  /** true when this refId was already applied — nothing changed */
  duplicate: boolean;
};

export type PointsErrorCode =
  | "insufficient_balance"
  | "pool_exhausted"
  | "season_closed"
  | "invalid_amount"
  | "invalid_address"
  | "invalid_ref"
  | "invalid_season"
  | "not_earned"
  | "forfeited";

export class PointsError extends Error {
  code: PointsErrorCode;
  balance?: number;
  constructor(code: PointsErrorCode, message: string, balance?: number) {
    super(message);
    this.code = code;
    this.balance = balance;
    this.name = "PointsError";
  }
}

/** the UTC week a moment falls in: the date of its Monday (weeks run Monday 00:00 UTC to Monday 00:00 UTC) */
export function gameWeekId(now = Date.now()): string {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/** a week's list is written this long after the week ends (06:00 UTC on Monday): its last rounds are paid by then */
export const WEEK_LIST_WAIT_MS = 6 * 3_600_000;
/** the week's board takes its last bookings a little earlier, so none lands while the list is written */
const WEEK_BOARD_OPEN_MS = WEEK_LIST_WAIT_MS - 5 * 60_000;

/**
 * The week a game booking counts for: the one its bet was placed in (`at`), so a stake and what
 * comes back for it are always on the same board. No time, or one that can't be right (not a
 * number, in the future), counts as now. Null: that week's board is closed, no week counts it.
 */
export function weekOfBet(at?: number, now = Date.now()): string | null {
  const week = gameWeekId(now);
  if (at === undefined || !Number.isFinite(at) || at <= 0 || at >= now) return week;
  const placed = gameWeekId(at);
  if (placed === week) return week;
  return now < Date.parse(`${placed}T00:00:00Z`) + 7 * 86_400_000 + WEEK_BOARD_OPEN_MS ? placed : null;
}

export function normAddr(addr: string): string {
  if (typeof addr !== "string" || !isAddress(addr, { strict: false })) {
    throw new PointsError("invalid_address", `invalid address: ${String(addr)}`);
  }
  return addr.toLowerCase();
}

function checkAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new PointsError("invalid_amount", `amount must be a positive whole number, got ${amount}`);
  }
}

function checkRef(refId: string) {
  if (typeof refId !== "string" || refId.length === 0 || refId.length > 200) {
    throw new PointsError("invalid_ref", "refId must be a non-empty string (≤200 chars)");
  }
}

function checkReason(reason: string) {
  if (typeof reason !== "string" || reason.length === 0 || reason.length > 120) {
    throw new PointsError("invalid_ref", "reason must be a non-empty string (≤120 chars)");
  }
}

/** the ref of a stake that was given back whole: the bet never ran */
export const HANDED_BACK = /:(cancel|void|refund|back)$/;

type ApplyOpts = {
  dir: "c" | "d" | "e";
  address: string;
  delta: number;
  reason: string;
  refId: string;
  bucket: BucketId | null;
  meta?: Record<string, unknown>;
  /** season whose pool / leaderboard / stats this touches (default: current) */
  season?: number;
  /** season-end payout: counted against the end pot, not on the boards */
  end?: { cap: number };
  /** false: a game bet that doesn't count a played round (the game counts it later: countGameRound) */
  countRound?: boolean;
  /** an sPoints transfer: "stake" moves the sPoints balance, "win" the Points balance; no board moves */
  sp?: SpSide;
  /** games: when the bet this belongs to was placed (default: now); picks the week's board, nothing else */
  at?: number;
  /** the refId never expires (a purchase: the same payment must never be credited twice) */
  keepRef?: boolean;
};

/**
 * House transfers (game bets and wins) are high-volume, and a spin can only be
 * retried for a day, so their idempotency keys expire. Emission and admin
 * refs stay forever: a replay there would mint points twice.
 */
const HOUSE_REF_TTL_SEC = 60 * 60 * 24 * 30;

/** season stats: sPoints sold, staked (net of stakes handed back) and the Points they won */
function spStat(o: ApplyOpts): string {
  if (o.sp === "win") return "sp_won";
  return o.reason.startsWith("game:") ? "sp_staked" : "sp_sold";
}

async function apply(o: ApplyOpts): Promise<Receipt> {
  const season = o.season ?? seasonAt();
  const isEmission = o.bucket !== null;
  // display-only boards: games (reason "game:…") move the game-net board;
  // instant emissions and games both move the "with games" total board
  const isGame = !isEmission && o.reason.startsWith("game:");
  const now = Date.now();
  const week = weekOfBet(o.at, now);
  const entry: LedgerEntry = {
    id: `${o.dir}:${o.refId}`,
    refId: o.refId,
    address: o.address,
    amount: o.delta,
    reason: o.reason,
    pool: o.bucket ? BUCKET_POOL[o.bucket] : null,
    ...(o.bucket ? { bucket: o.bucket } : {}),
    season,
    ts: now,
    ...(o.meta ? { meta: o.meta } : {}),
    ...(o.sp ? { sp: o.sp } : {}),
    ...(isGame && !o.sp && week !== gameWeekId(now) ? { week: week ?? "" } : {}),
  };
  const b = o.bucket!;
  const boards =
    !o.sp && (isGame || (isEmission && !o.end))
      ? {
          ...(isGame
            ? {
                gameKey: K.gameNet(season),
                ...(week ? { weekKey: K.gameWeek(week), weekRoundsKey: K.gameWeekRounds(week) } : {}),
                // what it bet that week, which limits its weekly prize: a stake counts, one handed back doesn't
                ...(week && (o.delta < 0 || HANDED_BACK.test(o.refId)) ? { lbKey: K.gameWeekStaked(week), lbMember: o.address } : {}),
                // a round played: a game's bet debit, unless the game counts its rounds itself
                countRound: o.delta < 0 && o.reason.endsWith(":bet") && o.countRound !== false,
              }
            : {}),
          totalKey: K.lbTotal(season),
          boardMember: o.address,
        }
      : o.reason === "shop:spoints"
        ? { totalKey: K.spBuyers(), boardMember: o.address } // who bought and how much (not a leaderboard): the daily copy reads it
        : {};
  const res: ApplyResult = await store().apply({
    balKey: o.sp === "stake" ? K.sbal(o.address) : K.bal(o.address),
    refKey: K.ref(o.dir, o.address, o.refId),
    ...(isEmission || o.keepRef ? {} : { refTtl: HOUSE_REF_TTL_SEC }),
    ledgerKey: K.ledger(o.address),
    delta: o.delta,
    entry: JSON.stringify(entry),
    ...(isEmission && o.end
      ? { poolKey: K.poolEnd(season, b), poolCap: o.end.cap }
      : isEmission
        ? {
            poolKey: K.pool(season, b),
            // negative deltas skip the cap check but still return points to the bucket
            poolCap: instantCap(b, season),
            lbKey: K.lb(season),
            lbMember: o.address,
            lbBucketKey: K.lbBucket(season, b),
          }
        : {}),
    statsKey: K.stats(season),
    statsField: isEmission ? `${o.end ? "end" : "emit"}_${b}` : o.sp ? spStat(o) : o.reason === "shop:bonus" ? "shop_bonus" : o.reason === "stake:win" ? "stake_win" : o.delta > 0 ? "house_out" : "house_in",
    ...boards,
    keep: POINTS_CONFIG.ledgerKeep,
  });

  switch (res.status) {
    case "ok":
      // the person did something today (a bet or a check-in), as opposed to being paid something
      if (o.dir === "d" || o.reason === "checkin") markLater(o.address, "active");
      return { balance: res.balance, entry, duplicate: false };
    case "duplicate":
      return { balance: res.balance, entry: JSON.parse(res.entry) as LedgerEntry, duplicate: true };
    case "insufficient":
      throw new PointsError(
        "insufficient_balance",
        `not enough ${o.sp ? "sPoints" : "points"}: have ${res.balance}, need ${-o.delta}`,
        res.balance,
      );
    case "not_earned":
      throw new PointsError(
        "not_earned",
        `can't take back ${-o.delta}: that's more than this wallet earned in season ${season}`,
        res.balance,
      );
    case "pool_exhausted":
      throw new PointsError(
        "pool_exhausted",
        o.end
          ? `the ${b} season-end pot for season ${season} is fully paid`
          : `this season's instant ${b === "card" || b === "amu" ? "community" : b} budget is used up — season-end shares still pay`,
        res.balance,
      );
  }
}

// ───────────────────────── shared API (stable) ─────────────────────────

/** current spendable balance (whole points) */
export async function getBalance(addr: string): Promise<number> {
  return store().num(K.bal(normAddr(addr)));
}

/** both balances a game can take a stake from, in one command: `balance` is Points */
export type Purse = { balance: number; sPoints: number };
export async function getPurse(addr: string): Promise<Purse> {
  const a = normAddr(addr);
  const [balance, sPoints] = await store().nums([K.bal(a), K.sbal(a)]);
  return { balance, sPoints };
}

/**
 * Add points from the house (game wins, refunds…). Not pool-capped; never
 * counts toward the leaderboard. Idempotent per (address, refId): calling
 * again with the same refId returns the original receipt with
 * `duplicate: true` and changes nothing. Credits and debits have separate
 * refId namespaces, so one spin id can be used for both the bet and the win.
 * `{ sp: "win" }`: won with an sPoints stake (Points, off every board);
 * `{ sp: "stake" }`: an sPoints stake handed back (to the sPoints balance).
 * `{ keepRef: true }`: once per refId for good, not just while the receipt is kept.
 * `{ at }`: when the bet it belongs to was placed; the weekly board counts it in that week (weekOfBet).
 */
export async function credit(addr: string, amount: number, reason: string, refId: string, opts?: { sp?: SpSide; keepRef?: boolean; meta?: Record<string, unknown>; at?: number }): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  return apply({ dir: "c", address, delta: amount, reason, refId, bucket: null, ...(opts?.sp ? { sp: opts.sp } : {}), ...(opts?.keepRef ? { keepRef: true } : {}), ...(opts?.meta ? { meta: opts.meta } : {}), at: opts?.at });
}

/**
 * Add bought sPoints, once per (address, refId) for good: the shop passes the payment's own id
 * (its transaction and log), after checking the payment on Monad.
 */
export async function creditSPoints(addr: string, amount: number, refId: string, meta?: Record<string, unknown>): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkRef(refId);
  return apply({ dir: "c", address, delta: amount, reason: "shop:spoints", refId, bucket: null, sp: "stake", keepRef: true, ...(meta ? { meta } : {}) });
}

/**
 * Remove points (bets, spends). Atomic: throws `PointsError` with code
 * `insufficient_balance` (and `.balance`) when the balance can't cover it —
 * nothing is deducted in that case. Idempotent per (address, refId).
 * A game bet (reason `game:<id>:bet`) counts one round played on the weekly
 * game board; `{ countRound: false }` leaves that to the game, which counts the
 * round with `countGameRound` once it really was played (the live arena: at
 * settlement, so a bet that is cancelled or voided counts nothing).
 * `{ sp: true }` takes it from the sPoints balance instead, off every board.
 * `{ at }`: when the bet was placed, for one taken (or finished) later; see `credit`.
 */
export async function debit(addr: string, amount: number, reason: string, refId: string, opts?: { countRound?: boolean; sp?: boolean; at?: number }): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  return apply({ dir: "d", address, delta: -amount, reason, refId, bucket: null, ...(opts?.countRound === false ? { countRound: false } : {}), ...(opts?.sp ? { sp: "stake" as const } : {}), at: opts?.at });
}

/** the weekly board's zset TTL (60 days, as the ledger's own writes keep it) */
const WEEK_BOARD_TTL_SEC = 5_184_000;

/**
 * Count one round played on the weekly game board (POINTS_CONFIG.gameWeek:
 * the minimum and the rounds tie-break), once per (address, refId): a repeat
 * changes nothing. `at` picks the UTC week (default: now; see weekOfBet: a week whose
 * board is closed counts nothing more). For games whose bet debits pass
 * `{ countRound: false }`. True when this call counted it.
 */
export async function countGameRound(addr: string, refId: string, at = Date.now()): Promise<boolean> {
  const address = normAddr(addr);
  checkRef(refId);
  if (!Number.isFinite(at)) throw new PointsError("invalid_ref", "bad round time");
  const week = weekOfBet(at);
  if (!week) return false;
  return store().countOnce({ refKey: K.ref("n", address, refId), refTtl: HOUSE_REF_TTL_SEC, zkey: K.gameWeekRounds(week), member: address, zTtl: WEEK_BOARD_TTL_SEC });
}

/** most recent entries first */
export async function ledger(addr: string, limit = 50): Promise<LedgerEntry[]> {
  const n = Math.max(1, Math.min(POINTS_CONFIG.ledgerKeep, Math.floor(limit)));
  return store().lrange<LedgerEntry>(K.ledger(normAddr(addr)), 0, n - 1);
}

// ───────────────────────── internal: emissions ─────────────────────────

/**
 * Mint new points out of a bucket's instant budget for the current season.
 * The cap check and the credit happen in one atomic step. Throws
 * `season_closed` before season 1 and `pool_exhausted` when the bucket's
 * instant budget (10% of its season budget; 0 for holding) can't cover
 * `amount`. Activity payouts go through `payActivity` (activity.ts), which
 * applies the Telegram multiplier before calling this.
 */
export async function emit(
  bucket: BucketId,
  addr: string,
  amount: number,
  reason: string,
  refId: string,
  meta?: Record<string, unknown>,
): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  if (seasonAt() < 1) throw new PointsError("season_closed", "season 1 hasn't started yet");
  return apply({ dir: "e", address, delta: amount, reason, refId, bucket, meta });
}

/**
 * Instant emission booked to an explicit season (the daily-share close of a
 * day that may belong to a season that just ended). Same cap and boards as
 * `emit`.
 */
export async function emitInSeason(
  bucket: BucketId,
  addr: string,
  amount: number,
  season: number,
  reason: string,
  refId: string,
  meta?: Record<string, unknown>,
): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  if (!Number.isSafeInteger(season) || season < 1) throw new PointsError("invalid_season", "bad season");
  return apply({ dir: "e", address, delta: amount, reason, refId, bucket, meta, season });
}

/**
 * Credit a frozen season-end share / holding drop for `season` (a past
 * season). Capped atomically by `pot` on the bucket's end counter;
 * idempotent per (address, refId).
 */
export async function emitSeasonEnd(
  bucket: BucketId,
  addr: string,
  amount: number,
  season: number,
  pot: number,
  reason: string,
  refId: string,
  meta?: Record<string, unknown>,
): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  if (!Number.isSafeInteger(season) || season < 1) throw new PointsError("invalid_season", "bad season");
  return apply({ dir: "e", address, delta: amount, reason, refId, bucket, meta, season, end: { cap: pot } });
}

/**
 * Admin correction: take back emitted points (returns them to `season`'s pool
 * and leaderboard — pass the season the points were earned in; default is the
 * current one). Fails on insufficient balance like `debit`, and with
 * `not_earned` when the wallet earned less than `amount` in that season, so a
 * pool counter can never drop below what it really emitted.
 */
export async function revokeEmission(
  bucket: BucketId,
  addr: string,
  amount: number,
  reason: string,
  refId: string,
  meta?: Record<string, unknown>,
  season: number = seasonAt(),
): Promise<Receipt> {
  const address = normAddr(addr);
  checkAmount(amount);
  checkReason(reason);
  checkRef(refId);
  if (!Number.isSafeInteger(season) || season < 1 || season > seasonAt()) {
    throw new PointsError("invalid_season", `season must be a whole number between 1 and ${seasonAt()}`);
  }
  return apply({ dir: "e", address, delta: -amount, reason, refId, bucket, meta, season });
}
