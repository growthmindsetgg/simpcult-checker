import "server-only";
import { getAddress } from "viem";
import { publicClient } from "@/lib/server/chain";
import { eligibleMemeLabels, eligibleNftNames, eligibleNfts } from "@/lib/eligible";
import { NFT_ADDRESS } from "@/lib/config";
import { MONAD_CARD_ENABLED, POINTS_CONFIG, seasonAt, type BucketId } from "./config";
import { normAddr } from "./ledger";
import { store } from "./store";
import { K } from "./keys";
import { HttpError } from "./http";
import { monadCardBalance, partnerCalls, readPartnerHoldings, tokensOf, type PartnerRead } from "./chain";

/**
 * Who can earn this season (rules v2; partner 2026-12-20). The first that applies:
 *   holder        — holds a Simp Cult NFT → active pool
 *   card          — holds a Monad card (while MONAD_CARD_ENABLED) → community 9%
 *   active_monad  — no NFT, no card, 50+ transactions on Monad → community 1%
 *   partner       — none of those, but holds a listed item other than Simp Cult
 *                   (src/lib/eligible.ts: an NFT with balanceOf ≥ 1, or a
 *                   memecoin with ≥ minHolding whole tokens) → community 1%,
 *                   the same "amu" sub-pool as active Monad users, with no
 *                   budget or split change. It checks in and makes community
 *                   "simp" posts like an active Monad user, but gets no welcome
 *                   bonus (welcome.ts: a token passed from fresh wallet to fresh
 *                   wallet could collect it again and again).
 *   none          — out of the season: no earning, no share
 * The tx count is read before the partner check, so an active Monad user keeps
 * its category (and welcome bonus) whatever else it holds; the partner check
 * only runs for a wallet that would otherwise be out.
 * A wallet can be a holder and a card holder at once; its category is the
 * first that applies, but card holders who also hold an NFT can still earn
 * in the card sub-pool with community ("simp") posts.
 *
 * A holder that was missing at one of this season's random snapshots moves
 * to the community category for the rest of the season, even if it holds
 * again: card → 9%, 50+ txs or another listed item → 1%, otherwise out.
 */

export type Category = "holder" | "card" | "active_monad" | "partner" | "none";

export const CATEGORY_LABEL: Record<Category, string> = {
  holder: "simp cult holder",
  card: "monad card holder",
  active_monad: "active monad user",
  partner: "community holder",
  none: "not in this season",
};

const TX_NEG_TTL_SEC = 600;
/** the partner check's answer, yes or no: holdings can be sold, so never for good */
const PARTNER_TTL_SEC = 600;
/** a partner answer that had a listed contract fail (counted as not held) is re-read this soon */
const PARTNER_RETRY_SEC = 60;

const chainUnavailable = () =>
  new HttpError(503, "couldn't read monad right now — try again in a minute", "chain_unavailable");

/**
 * Monad transaction count (the account nonce). It only ever goes up, so a
 * count that already clears the active-user bar is cached for good; lower
 * counts are cached 10 minutes. Throws HttpError 503 when the chain can't
 * be read, so an RPC hiccup is never reported as "not eligible".
 */
export async function txCount(addr: string): Promise<number> {
  const a = normAddr(addr);
  const cached = await store().get<number | string>(K.txCount(a));
  if (cached !== null && cached !== undefined && Number.isFinite(Number(cached))) return Number(cached);
  let n: number;
  try {
    n = await publicClient.getTransactionCount({ address: getAddress(a) });
  } catch {
    throw chainUnavailable();
  }
  const forGood = n >= POINTS_CONFIG.tx.activeUser;
  await store().set(K.txCount(a), String(n), forGood ? undefined : { ex: TX_NEG_TTL_SEC });
  return n;
}

/**
 * The listed items other than Simp Cult this wallet holds (labels in list
 * order: NFT names, "$TICKER" for memecoins; [] = none). ONE multicall over
 * every listed contract (chain.ts readPartnerHoldings), cached in store() for
 * 10 minutes either way: 1 GET per check, + 1 SET on a miss.
 * Reads that fail: any qualifying read is enough (cached, partner). The reads
 * go out as one eth_call, so an RPC hiccup fails the whole call (or every
 * item): that throws HttpError 503 (as txCount does) and caches nothing, so it
 * is never reported as "not eligible". A single item failing inside a call
 * that otherwise worked is that contract reverting (broken, paused, upgraded),
 * which retrying won't fix: it counts as not held, the answer is cached for
 * only PARTNER_RETRY_SEC, and the contract is logged by name and address, so
 * one bad listed contract can't lock every other wallet out (or stall the
 * weekly close, which reads profiles). Drop such a contract from eligible.ts.
 */
export async function partnerHoldings(addr: string): Promise<string[]> {
  const a = normAddr(addr);
  const calls = partnerCalls();
  if (calls.length === 0) return [];
  const cached = await store().get<string[]>(K.partner(a));
  if (Array.isArray(cached)) return cached;
  let read: PartnerRead;
  try {
    read = await readPartnerHoldings(a, calls);
  } catch (e) {
    console.error("[points] partner check: the multicall failed:", (e as Error)?.message ?? e);
    throw chainUnavailable();
  }
  if (read.failed.length) {
    console.error(
      `[points] partner check: couldn't read ${read.failed.length} of ${calls.length} listed contracts: ${read.failed
        .map((f) => `${f.label} ${f.address} (${f.error})`)
        .join("; ")}`,
    );
  }
  if (read.held.length === 0 && read.failed.length >= calls.length) throw chainUnavailable();
  await store().set(K.partner(a), read.held, { ex: read.held.length === 0 && read.failed.length > 0 ? PARTNER_RETRY_SEC : PARTNER_TTL_SEC });
  return read.held;
}

export type WalletProfile = {
  address: string;
  tokens: number[];
  /** missed a snapshot this season: not a holder for earning until next season */
  missedSnapshot: boolean;
  card: boolean;
  /** null when it wasn't needed (holders / card holders on the earning path) */
  txCount: number | null;
  /**
   * the listed items other than Simp Cult this wallet holds (partnerHoldings);
   * null when it wasn't checked (holders, card holders, active Monad users)
   */
  partner: string[] | null;
  category: Category;
};

/**
 * Category for a wallet. `withTx` forces the tx count read even when the
 * category doesn't need it (the portal shows it; the holding drop needs ≥1).
 * Throws HttpError 503 when Monad can't be read for a wallet whose category
 * depends on it.
 */
export async function walletProfile(addr: string, opts: { withTx?: boolean } = {}): Promise<WalletProfile> {
  const a = normAddr(addr);
  const season = seasonAt();
  const [tokens, cards, missedSnapshot] = await Promise.all([
    tokensOf(a),
    MONAD_CARD_ENABLED ? monadCardBalance(a).catch(() => 0) : Promise.resolve(0),
    season >= 1 ? store().sismember(K.holdOut(season), a) : Promise.resolve(false),
  ]);
  const card = cards > 0;
  const holder = tokens.length > 0 && !missedSnapshot;
  const needTx = opts.withTx || (!holder && !card);
  const tx = needTx ? await txCount(a) : null;
  const active = !holder && !card && (tx ?? 0) >= POINTS_CONFIG.tx.activeUser;
  // read after the tx count, and only for a wallet that would otherwise be out
  const partner = !holder && !card && !active ? await partnerHoldings(a) : null;
  const category: Category = holder
    ? "holder"
    : card
      ? "card"
      : active
        ? "active_monad"
        : partner && partner.length > 0
          ? "partner"
          : "none";
  return { address: a, tokens, missedSnapshot, card, txCount: tx, partner, category };
}

const listOf = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** "an nft from Simp Cult, Skrumpeys … or Overnads, or $CHOG (10,000+) … tokens": the list, Simp Cult first */
function listedItems(withSimpCult: boolean): string {
  const simp = NFT_ADDRESS.toLowerCase();
  const nfts = withSimpCult
    ? eligibleNftNames()
    : eligibleNfts()
        .filter((x) => x.address?.toLowerCase() !== simp)
        .map((x) => x.name);
  const memes = eligibleMemeLabels();
  return [nfts.length ? `an nft from ${listOf(nfts)}` : "", memes.length ? `${listOf(memes)} tokens` : ""].filter(Boolean).join(", or ");
}

export function notEligible(p?: WalletProfile): HttpError {
  const n = POINTS_CONFIG.tx.activeUser;
  if (p?.missedSnapshot) {
    const other = listedItems(false);
    return new HttpError(
      403,
      `this wallet missed a holding snapshot, so it sits out the rest of the season as a holder. it can still earn as community with ${MONAD_CARD_ENABLED ? "a monad card, " : ""}${n}+ monad transactions${other ? `, or by holding ${other}` : ""}.`,
      "not_eligible",
    );
  }
  const items = listedItems(true);
  return new HttpError(
    403,
    `this wallet isn't in the season yet. to join, hold ${items || "a simp cult nft"}${MONAD_CARD_ENABLED ? ", or a monad card" : ""}, or make ${n}+ transactions on monad.`,
    "not_eligible",
  );
}

/** the community bucket a non-holder earns into; null = out of the season */
export function communityBucket(p: WalletProfile): BucketId | null {
  if (p.card) return "card";
  if (p.category === "active_monad" || p.category === "partner") return "amu";
  return null;
}

/** the bucket check-ins and alpha pay from for this wallet */
export function activityBucket(p: WalletProfile): BucketId | null {
  if (p.category === "holder") return "active";
  return communityBucket(p);
}
