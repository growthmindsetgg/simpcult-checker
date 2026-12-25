/**
 * Rounds played, read back from a wallet's ledger entries: the rule the weekly game board counts
 * by (POINTS_CONFIG.gameWeek.minRounds and its tie-break), for scripts that rebuild the board
 * (scripts/points-backfill-game-boards.mjs). Pure, no I/O.
 *
 *  - a solo game's round: its bet debit (reason `game:<id>:bet`), as the ledger counts it;
 *  - a live arena round (refIds `live-<game>-<slot>` for stake 0, `…:<n>` for more stakes): one
 *    round, and only if one of its stake debits was never handed back (no `<stake ref>:cancel`,
 *    `:void` or `:refund` credit), the rule the live core counts by at settlement. A round whose
 *    stakes were all cancelled, voided or refunded counts nothing. A stake still waiting for its
 *    result counts (it hasn't been handed back).
 *
 * Anything played with sPoints (`sp`) stays off the boards, so it counts nothing here either.
 *
 * `since`: only rounds whose first stake was taken at or after it (the week's start).
 */
export type RoundEntry = { refId: string; amount: number; reason: string; ts: number; sp?: string; week?: string };

/**
 * When an entry counts for the weekly board: a line carries `week` only when that isn't the week it
 * was booked in (a bet from before Monday, settled after it); "" is no week at all.
 */
export const countsAt = (e: Pick<RoundEntry, "ts" | "week">): number =>
  e.week === undefined ? Number(e.ts) : e.week ? Date.parse(e.week) : -Infinity;

const LIVE_STAKE = /^(live-[a-z][a-z0-9-]*-\d+)(?::\d+)?$/;
const HANDED_BACK = /^(.+):(cancel|void|refund)$/;

function tally(all: readonly RoundEntry[], since: number): { solo: number; live: string[] } {
  const entries = all.filter((e) => !e.sp);
  const back = new Set<string>();
  for (const e of entries) {
    if (e.amount <= 0 || !String(e.reason).startsWith("game:")) continue;
    const m = HANDED_BACK.exec(String(e.refId));
    if (m) back.add(m[1]);
  }
  let solo = 0;
  /** live round id → its first stake's time and whether any of its stakes stood */
  const rounds = new Map<string, { first: number; stood: boolean }>();
  for (const e of entries) {
    const reason = String(e.reason);
    if (e.amount >= 0 || !reason.startsWith("game:")) continue;
    const m = LIVE_STAKE.exec(String(e.refId));
    if (m && (reason.endsWith(":bet") || reason.endsWith(":add"))) {
      const r = rounds.get(m[1]) ?? { first: Infinity, stood: false };
      r.first = Math.min(r.first, countsAt(e));
      if (!back.has(e.refId)) r.stood = true;
      rounds.set(m[1], r);
    } else if (reason.endsWith(":bet") && countsAt(e) >= since) solo++;
  }
  const live = [...rounds].filter(([, r]) => r.stood && r.first >= since).map(([id]) => id);
  return { solo, live };
}

/** how many rounds the entries show played since `since` */
export function roundsPlayed(entries: readonly RoundEntry[], since: number): number {
  const t = tally(entries, since);
  return t.solo + t.live.length;
}

/** the live rounds among them (their round ids: the refId the live core counts each one under) */
export function liveRoundsPlayed(entries: readonly RoundEntry[], since: number): string[] {
  return tally(entries, since).live;
}
