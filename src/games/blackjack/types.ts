/** Wire types shared by the 21 API routes and the client. */
import type { Action } from "./engine";
import type { TableView } from "./view";

export type HandResponse = {
  handId: string;
  bet: number;
  /** your hand number at this table (part of the shuffle's HMAC message) */
  nonce: number;
  serverSeedHash: string;
  clientSeed: string;
  table: TableView;
  /** revealed only once the hand is over: sha256(serverSeed) === serverSeedHash */
  serverSeed?: string;
  /** every action, in order, once the hand is over (to replay it in the verifier) */
  actions?: Action[];
  /** commitment for your next hand, once this one is over (null if it couldn't be stored) */
  nextServerSeedHash?: string | null;
  /** the hand number that commitment will deal */
  nextNonce?: number | null;
  /** null if the balance couldn't be read back */
  balance: number | null;
  sPoints?: number | null;
  /** the hand is played with sPoints: wins are paid in Points, a push goes back to sPoints */
  sp?: true;
  /** true if a payout could not be credited yet (it is logged for reconciliation) */
  creditPending?: boolean;
  /** true when this answers a request the table already handled (a retry or a double click) */
  replayed?: boolean;
};

export type RecentHand = {
  handId: string;
  at: number;
  bet: number;
  staked: number;
  returned: number;
  nonce: number;
  clientSeed: string;
  serverSeed: string;
  serverSeedHash: string;
  actions: Action[];
  hands: string[][];
  dealer: string[];
};

export type BlackjackState = {
  address: string;
  balance: number;
  /** bought points, the other balance a bet can come from */
  sPoints?: number;
  /** sha256 of the server seed your next hand will use; null while a hand is live or settling */
  serverSeedHash: string | null;
  /** the hand number your next hand will use (committed with the hash, before you pick a seed) */
  nonce: number | null;
  /** the hand you're in the middle of, if any (hole card hidden) */
  hand: HandResponse | null;
  recent: RecentHand[];
};

export type BlackjackErrorCode =
  | "unauthorized"
  | "bad-request"
  | "rate-limited"
  | "stale-commit"
  | "stale-seq"
  | "hand-live"
  | "no-hand"
  | "illegal"
  | "insufficient"
  | "busy"
  | "server";

export type BlackjackError = {
  error: string;
  code: BlackjackErrorCode;
  serverSeedHash?: string | null;
  nonce?: number | null;
  retryAfterMs?: number;
  /** the table as it stands, when the request didn't match it */
  hand?: HandResponse | null;
};
