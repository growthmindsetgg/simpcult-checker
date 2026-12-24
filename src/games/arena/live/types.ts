/** Wire types for the live arena routes and the client. */
import type { ArenaGameId } from "../config";
import type { Lineup, Script } from "../engine";
import type { BotBet, SlotInfo } from "./schedule";
import type { PublicName } from "@/lib/points/names";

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
  /** staked from sPoints (bought points): a win is paid in Points, a stake handed back goes back to sPoints */
  sp?: true;
  /** points returned on settlement (stake included); 0 on a loss */
  win?: number;
  /** its fighter lost, and the boost's second chance came in: paid as if it had won (live/boost.ts BOOST_BACK) */
  saved?: true;
  /** what became of the wallet's boosts on this fighter, on one of its stakes there, once settled: points spent, points paid back */
  boost?: { spent: number; back: number };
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

/** `name`: the shortened wallet, who a row belongs to; `user`: the public @name to print instead, when the wallet has one */
export type LiveBettor = { name: string; user?: PublicName; pick: number; stake: number; at: number };

export type LivePayout = { name: string; user?: PublicName; bot: boolean; pick: number; stake: number; win: number; /** paid by a boost's second chance */ saved?: true };

/** a round's boost seed: its hash from the open, the seed itself once the show is over (null before; live/boost.ts boostRoll) */
export type LiveBoostSeal = { hash: string; seed: string | null };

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
  previous: { slot: SlotInfo; lineup: Lineup; winner: number; payouts: LivePayout[]; boostSeal?: LiveBoostSeal } | null;
  upcoming: SlotInfo[];
  /**
   * v0.6: the power boosts bought during this round's fight (oldest first). A boost never changes
   * the fight, its winner or anyone else's payout (live/boost.ts). Absent from older servers; []
   * outside a fight's show.
   */
  boosts?: LiveBoost[];
  /** the boost seed's commitment, for a round whose boosts pay back (absent on every other round) */
  boostSeal?: LiveBoostSeal;
};

/** one power boost as everyone sees it: who (shortened wallet, and the public @name if it has one), which fighter (0 red, 1 blue), when (server ms) */
export type LiveBoost = { name: string; user?: PublicName; pick: number; at: number };
/** a boost as stored in the round's boosts hash (field `<address>#<k>`): the public part, its cost and the request that bought it */
export type LiveBoostRecord = LiveBoost & {
  cost: number;
  req: string;
  /**
   * "pending": written, its debit not yet confirmed (a retry with the same request id finishes it);
   * "on": paid. Once the round has settled (rounds from LIVE.boostBackAt): "back" its points were
   * paid back, "spent" they weren't, "void" its debit never went through in time (nothing charged)
   */
  status: "pending" | "on" | "back" | "spent" | "void";
  /** paid from sPoints (and paid back there) */
  sp?: true;
};
export type LiveBoostResponse = {
  /** your boost (its cost included) */
  boost: LiveBoost & { cost: number };
  /** your balance after it, when the ledger said (null: take the cost off what you had) */
  balance: number | null;
  /** your sPoints after it, when it was paid from them */
  sPoints?: number | null;
  /** every boost on the round so far, yours included */
  boosts: LiveBoost[];
};

export type LiveMine = {
  now: number;
  balance: number;
  /** bought points, the other balance a stake can come from */
  sPoints?: number;
  /** your latest live bets, newest first, with results once settled */
  bets: LiveBetRecord[];
};

export type LiveErrorCode =
  | "unauthorized"
  | "bad-request"
  | "closed"
  | "stale"
  | "already"
  | "insufficient"
  | "server"
  | "pending"
  | "busy"
  | "limit"
  | "too-late"
  /** v0.6 boost: no confirmed stake on that fighter this round */
  | "no-stake"
  /** v0.6 boost: it costs more now than the price you confirmed (`cost` is the new price) */
  | "price";
export type LiveError = { code: LiveErrorCode; error: string; serverSeedHash?: string; /** a boost's current price ("price", "insufficient") */ cost?: number };

export type LiveBetResponse = { bet: LiveBetRecord; balance: number | null; sPoints?: number | null };
export type LiveCancelResponse = { bet: LiveBetRecord; balance: number | null; sPoints?: number | null };
