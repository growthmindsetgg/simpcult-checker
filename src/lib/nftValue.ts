/**
 * The intrinsic value of one Simp Cult NFT, as shown on the DAO page:
 *
 *   (treasury + (Monad's TVL + MON's market cap) / QUALITY_FACTOR) / SUPPLY      (all in dollars)
 *
 * The first part is what the treasury holds. The second is a small score for the chain the collection
 * lives on; nobody holds that money, so the page always shows the two parts apart.
 */
export const QUALITY_FACTOR = 10_000_000;
/** every Simp Cult NFT there is; the contract can't make more */
export const SUPPLY = 421;

export type NftValue = {
  /** Monad's TVL and MON's market cap together */
  chain: number;
  /** that, divided by the quality factor */
  score: number;
  /** the treasury and the score together */
  sum: number;
  /** the sum, shared by every NFT */
  each: number;
};

export function nftValue({ treasury, tvl, cap }: { treasury: number; tvl: number; cap: number }): NftValue {
  const chain = tvl + cap;
  const score = chain / QUALITY_FACTOR;
  const sum = treasury + score;
  return { chain, score, sum, each: sum / SUPPLY };
}
