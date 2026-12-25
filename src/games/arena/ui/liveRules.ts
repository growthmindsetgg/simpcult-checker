/**
 * The live room's pure rules (no React, no I/O), shared by useLiveArena / LiveArena and the tests:
 * which contestant the stage and the call treat as yours, how long a stake can still be cancelled,
 * what a win would pay, when the page stops taking bets, and which show "follow the action" puts on.
 */
import { fmtPoints } from "@/games/shared/guest";
import { settle, type Lineup } from "../engine";
import { LIVE, LIVE_BETS, onStage, phaseAt, roundsAt, showMaxOf, slotAt, slotInfo, upcomingLocks, type LiveGame, type SlotInfo } from "../live/schedule";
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

/** points up or down, with its sign: "+345", "−200", "0" */
export const signedPoints = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtPoints(Math.abs(n))}`;

/**
 * Your whole round in one line, for the stage: what you're up or down once every stake is settled.
 * An sPoints stake is won back in points, two units that can't be taken from each other: then what
 * the win paid. A guest's points are pretend, so the line says "you'd have"
 */
export function resultLine(r: { stake: number; win: number; refunded: boolean }, unit: string, guest = false): string {
  if (r.refunded) return "Your points came back";
  const you = guest ? "You'd have" : "You";
  if (unit !== "points") return r.win > 0 ? `${you} won ${fmtPoints(r.win)} points` : `${you} lost ${fmtPoints(r.stake)} ${unit}`;
  const net = r.win - r.stake;
  return net === 0 ? guest ? "You'd have broken even" : "You broke even" : `${you} ${net > 0 ? "won" : "lost"} ${signedPoints(net)}`;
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

/** another game still taking bets, with time left to pick (the soonest to close): where the page sends you to bet */
export function openElsewhere(game: LiveGame, now: number): SlotInfo | undefined {
  return roundsAt(now)
    .filter((r) => r.game !== game && now < betsCloseAt(r) - 10_000)
    .sort((a, b) => a.lockAt - b.lockAt)[0];
}

/** another game whose show is on right now (`over`: the rounds this page has already seen end) */
export function liveElsewhere(game: LiveGame, now: number, over: Partial<Record<LiveGame, number>> = {}): SlotInfo | undefined {
  return roundsAt(now).find((r) => r.game !== game && phaseAt(r, now) === "showing" && over[r.game] !== r.slot);
}

/** "follow the action": how a finished show hands over to the next one */
export const FOLLOW = {
  /** a finished show's result stays on stage at least this long before the next game takes over */
  resultHoldMs: 3_500,
  /**
   * how long before its start each game takes the stage: Chog Fight for its ring walks, the other
   * two for the time their 3D set needs to load, so a follower sees the start
   */
  preShowMs: { "chog-fight": ENTRANCE.windowMs, "molandak-race": 6_000, "moncock-fight": 6_000 } satisfies Record<LiveGame, number>,
} as const;

/** the round on stage for `game` at `now`: its latest show to have started */
function latestShow(game: LiveGame, now: number): SlotInfo {
  const info = slotInfo(game, slotAt(game, now));
  return info.lockAt > now ? slotInfo(game, info.slot - 1) : info;
}

/**
 * The game on stage for someone following the action: the latest show to start (schedule.onStage),
 * except that once that show has finished and its result has had FOLLOW.resultHoldMs, the next game
 * takes the stage FOLLOW.preShowMs before its start: Chog Fight for its ring walks (the last 25 s
 * before its bell), the Derby and Moncock Fight a few seconds early. Never cuts a show before its result.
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
