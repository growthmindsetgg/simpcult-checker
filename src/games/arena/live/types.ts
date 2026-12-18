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
  | "settled"
  /** the round couldn't be verified against the bet's commitment: stake returned */
  | "refunded";

export type LiveBetRecord = {
  slot: number;
  game: ArenaGameId;
  /** the commitment the bet was placed against */
  hash: string;
  pick: number;
  stake: number;
  at: number;
  status: LiveBetStatus;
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

export type LiveErrorCode = "unauthorized" | "bad-request" | "closed" | "stale" | "already" | "insufficient" | "server" | "pending";
export type LiveError = { code: LiveErrorCode; error: string; serverSeedHash?: string };

export type LiveBetResponse = { bet: LiveBetRecord; balance: number | null };
