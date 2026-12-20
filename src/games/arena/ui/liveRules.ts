/**
 * The live room's pure rules (no React, no I/O), shared by useLiveArena / LiveArena and the tests:
 * which contestant the stage and the call treat as yours, how long a stake can still be cancelled,
 * what a win would pay, when the page stops taking bets, and which show "follow the action" puts on.
 */
import { settle, type Lineup } from "../engine";
import { LIVE, LIVE_BETS, onStage, showMaxOf, slotAt, slotInfo, upcomingLocks, type LiveGame, type SlotInfo } from "../live/schedule";
import { ENTRANCE } from "./three/chog/entrance";

/**
 * The contestant the stage lights and the call treats as yours (-1: none). The card you're tapping
 * leads only while you can still bet on it, and only if it's backed or you've no bets yet (a card
 * you only tapped is never "your pick" next to a real one); otherwise your best-backed pick.
 * `backed`: the contestants you have stakes on, the one with most on first.
 */
export function shownPickOf(choosing: number, betting: boolean, backed: readonly number[]): number {
  if (betting && choosing >= 0 && (backed.length === 0 || backed.includes(choosing))) return choosing;
  return backed[0] ?? -1;
}

/** the page stops taking bets here (a few seconds before the off, for the network): what "bets close in" counts to */
export const betsCloseAt = (slot: Pick<SlotInfo, "lockAt">) => slot.lockAt - LIVE.clientGraceMs;
/** the last moment a stake can be cancelled from the page (the cancel button is gone after it) */
export const cancelsEndAt = (slot: Pick<SlotInfo, "lockAt">) => slot.lockAt - LIVE_BETS.cancelCutoffMs;
/** how long before the page stops taking bets the cancel buttons go (3 s) */
export const CANCEL_STOPS_BEFORE_CLOSE_MS = LIVE_BETS.cancelCutoffMs - LIVE.clientGraceMs;

/**
 * ms left to cancel one stake at `t` (0: it can't be cancelled any more): its LIVE_BETS.cancelMs
 * from when it was placed, never past the cutoff before the off, and never more than cancelMs (the
 * page's ticking clock can lag the moment the stake was stamped).
 */
export function cancelLeftOf(b: { status: string; n?: number; at: number }, lockAt: number, t: number): number {
  if (b.status !== "placed" || b.n === undefined) return 0;
  return Math.max(0, Math.min(b.at + LIVE_BETS.cancelMs - t, lockAt - LIVE_BETS.cancelCutoffMs - t, LIVE_BETS.cancelMs));
}

/** how long a stake placed at `t` could be cancelled for (0: too close to the off for a cancel button) */
export const cancelWindowAt = (lockAt: number, t: number) => Math.max(0, Math.min(LIVE_BETS.cancelMs, lockAt - LIVE_BETS.cancelCutoffMs - t));

/** what a win on `pick` pays for these stakes: each stake settles on its own (engine.settle), so it's the sum of each one's payout */
export function winFor(lineup: Lineup, pick: number, stakes: readonly number[], lockAt?: number): number {
  if (pick < 0 || pick >= lineup.entrants.length) return 0;
  // priced at the round's lock time, as settlement pays it (the exact-payout rule has a cutover)
  return stakes.reduce((a, s) => a + settle(lineup, pick, s, pick, lockAt).win, 0);
}

/** how many contestants you can back in a field of `field` */
export const maxPicksFor = (field: number) => Math.max(1, Math.min(LIVE_BETS.maxPicks, field || LIVE_BETS.maxPicks));

/** "follow the action": how a finished show hands over to a pre-show */
export const FOLLOW = {
  /** a finished show's result stays on stage at least this long before a pre-show takes over */
  resultHoldMs: 3_500,
  /** the pre-show each game stages before its bell (Chog Fight's ring walks), ms before the lock */
  preShowMs: { "chog-fight": ENTRANCE.windowMs, "molandak-race": 0, "moncock-fight": 0 } satisfies Record<LiveGame, number>,
} as const;

/** the round on stage for `game` at `now`: its latest show to have started */
function latestShow(game: LiveGame, now: number): SlotInfo {
  const info = slotInfo(game, slotAt(game, now));
  return info.lockAt > now ? slotInfo(game, info.slot - 1) : info;
}

/**
 * The game on stage for someone following the action: the latest show to start (schedule.onStage),
 * except that once that show has finished and its result has had FOLLOW.resultHoldMs, a game whose
 * pre-show is under way (Chog Fight's ring walks, the last 25 s before its bell) takes the stage, so
 * a follower catches the walk-outs instead of Moncock's result. Never cuts a show before its result.
 */
export function followGame(now: number): LiveGame {
  const on = onStage(now);
  const next = upcomingLocks(now, 1)[0];
  if (!next || next.game === on) return on;
  const pre = FOLLOW.preShowMs[next.game];
  if (!pre || next.lockAt - now > pre) return on;
  const cur = latestShow(on, now);
  if (now < cur.lockAt + showMaxOf(on, cur.slot) + FOLLOW.resultHoldMs) return on;
  return next.game;
}
