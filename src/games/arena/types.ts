/** Wire types shared by the arena API routes and the client. */
import type { ArenaGameId } from "./config";
import type { Lineup, Script } from "./engine";

export type ArenaRound = {
  roundId: string;
  game: ArenaGameId;
  at: number;
  lineup: Lineup;
  pick: number;
  stake: number;
  winner: number;
  multiplier: number;
  /** points returned (stake included); 0 on a loss */
  win: number;
  nonce: number;
  clientSeed: string;
  serverSeed: string;
  serverSeedHash: string;
};

export type ArenaState = {
  game: ArenaGameId;
  address: string;
  balance: number;
  /** bought points, the other balance a stake can come from */
  sPoints?: number;
  /** sha256 of the next round's server seed (null for a moment while a round is in flight) */
  serverSeedHash: string | null;
  nonce: number | null;
  /** the next round's lineup and odds (fixed by that commitment) */
  lineup: Lineup | null;
  recent: ArenaRound[];
};

export type ArenaPlayResponse = ArenaRound & {
  script: Script;
  nextServerSeedHash: string | null;
  nextNonce: number | null;
  nextLineup: Lineup | null;
  balance: number | null;
  sPoints?: number | null;
  /** the stake came from sPoints; the win was paid in Points */
  sp?: true;
  creditPending?: boolean;
  replayed?: boolean;
};

export type ArenaErrorCode = "unauthorized" | "bad-request" | "rate-limited" | "stale-commit" | "insufficient" | "busy" | "server";

export type ArenaError = {
  error: string;
  code: ArenaErrorCode;
  serverSeedHash?: string | null;
  nonce?: number | null;
  lineup?: Lineup | null;
  retryAfterMs?: number;
};
