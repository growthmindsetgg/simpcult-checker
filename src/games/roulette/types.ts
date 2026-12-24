/** Wire types shared by the roulette API routes and the client. */
import type { Bet } from "./bets";
import type { BetResult } from "./engine";

export type RecentRoulette = {
  spinId: string;
  at: number;
  pocket: number;
  total: number;
  totalWin: number;
  bets: Bet[];
  nonce: number;
  clientSeed: string;
  serverSeed: string;
  serverSeedHash: string;
};

export type RouletteState = {
  address: string;
  balance: number;
  /** bought points, the other balance a stake can come from */
  sPoints?: number;
  /** sha256 of the server seed your next spin will use (null for a moment while a spin is in flight) */
  serverSeedHash: string | null;
  /** the nonce locked to that commitment */
  nonce: number | null;
  recent: RecentRoulette[];
};

export type RouletteSpinResponse = {
  spinId: string;
  pocket: number;
  /** the canonical layout the server settled (merged, sorted) */
  bets: Bet[];
  results: BetResult[];
  total: number;
  totalWin: number;
  nonce: number;
  /** revealed now; sha256(serverSeed) === serverSeedHash */
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  /** commitment (and nonce) for your next spin; null if it couldn't be stored: fetch state */
  nextServerSeedHash: string | null;
  nextNonce: number | null;
  /** null if the balance couldn't be read back; fetch state to refresh */
  balance: number | null;
  sPoints?: number | null;
  /** the stake came from sPoints; the win was paid in Points */
  sp?: true;
  /** true if the win could not be credited yet (it is logged for reconciliation) */
  creditPending?: boolean;
  /** true when this is the stored result of a spin you already made (a retried request) */
  replayed?: boolean;
};

export type RouletteErrorCode =
  | "unauthorized"
  | "bad-request"
  | "rate-limited"
  | "stale-commit"
  | "insufficient"
  | "busy"
  | "server";

export type RouletteError = {
  error: string;
  code: RouletteErrorCode;
  serverSeedHash?: string | null;
  nonce?: number | null;
  retryAfterMs?: number;
};
