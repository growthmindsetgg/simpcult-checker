/** Wire types for the live arena routes and the client. */
import type { ArenaGameId } from "../config";
import type { Lineup, Script } from "../engine";
import type { BotBet, SlotInfo } from "./schedule";

export type LiveBetStatus =
  /** recorded, the stake not yet confirmed taken (settlement finishes or voids it) */
  | "placing"
  | "placed"
  /** the stake could not be taken: no bet */
  | "void"
  /** the bettor cancelled it in time (before the lock): its refund is being paid / has been paid */
  | "cancelling"
  | "cancelled"
  | "settled"
  /** the round couldn't be verified against the bet's commitment: stake returned */
  | "refunded";

/**
 * One stake on a live round. A wallet may back up to LIVE_BETS.maxPicks contestants in a round and
 * add to any of them until betting closes: every addition is its own stake (its own record, its own
 * ledger debit), numbered `n` from 0. A stake placed before Derby v4 shipped is a record without
 * `n` (stored under the bare address): it is stake 0.
 *
 * Each stake settles on its own: a winning stake pays floor(stake × multiplier) (engine.winOf, by
 * the round's lock time), so a selection topped up from 100 to 350 at ×2.41 pays 241 + 602 = 843,
 * and two stakes of 250 at ×2.41 pay 602 + 602 = 1204 where floor(500 × 2.41) would be 1205: each
 * extra stake can come to at most one point less than paying the total in one go
 * (engine.payoutFor adds them up the way settlement pays them).
 */
export type LiveBetRecord = {
  slot: number;
  game: ArenaGameId;
  /** the commitment the bet was placed against */
  hash: string;
  /** which of the wallet's stakes on this round (0 first); absent on a pre-v4 record (= 0) */
  n?: number;
  pick: number;
  stake: number;
  at: number;
  status: LiveBetStatus;
  /** the client's id for the request that placed it (a retry with the same id finishes it, never doubles it) */
  req?: string;
  /** points returned on settlement (stake included); 0 on a loss */
  win?: number;
};

export type LiveReveal = {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  winner: number;
  script: Script;
  /** the show's length; the round settles at lockAt + showMs */
  showMs: number;
};

export type LiveBettor = { name: string; pick: number; stake: number; at: number };

export type LivePayout = { name: string; bot: boolean; pick: number; stake: number; win: number };

export type LivePublic = {
  now: number;
  slot: SlotInfo;
  serverSeedHash: string;
  lineup: Lineup;
  /** real (signed-in) bettors on this round, oldest first */
  bettors: LiveBettor[];
  /** the bots' bets for this round; each shows up at slot.openAt + at */
  bots: BotBet[];
  /** null until betting closes */
  reveal: LiveReveal | null;
  /** this round's payouts (bots included) once it has settled */
  results: LivePayout[] | null;
  /** the round before, once it has settled */
  previous: { slot: SlotInfo; lineup: Lineup; winner: number; payouts: LivePayout[] } | null;
  upcoming: SlotInfo[];
};

export type LiveMine = {
  now: number;
  balance: number;
  /** your latest live bets, newest first, with results once settled */
  bets: LiveBetRecord[];
};

export type LiveErrorCode = "unauthorized" | "bad-request" | "closed" | "stale" | "already" | "insufficient" | "server" | "pending" | "busy" | "limit" | "too-late";
export type LiveError = { code: LiveErrorCode; error: string; serverSeedHash?: string };

export type LiveBetResponse = { bet: LiveBetRecord; balance: number | null };
export type LiveCancelResponse = { bet: LiveBetRecord; balance: number | null };
