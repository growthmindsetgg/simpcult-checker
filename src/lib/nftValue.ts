/**
 * The value of one Simp Cult NFT, as shown on the DAO and treasury pages (all in dollars):
 *
 *   (treasury without its own Simp Cult NFTs + Monad score + shop income of three years) / NFTs outside the treasury
 *
 * The Monad score is (Monad's TVL + MON's market cap) / QUALITY_FACTOR: a small score for the chain the
 * collection lives on, money that nobody holds. The income is a projection: what the shop sold in the
 * last 30 days, as if it went on at that pace. So the page shows the value without it right beside, and
 * every part apart.
 */
export const QUALITY_FACTOR = 10_000_000;
/** every Simp Cult NFT there is today */
export const SUPPLY = 421;
/** the days whose sales count */
export const WINDOW_DAYS = 30;
/** so many years of income count */
export const YEARS = 3;
/** the projected value the cult is working towards, in dollars */
export const GOAL = 15;

const DAY = 86_400_000;

export type Income = { /** MON sold for in the window */ mon: number; opened: number; at: number };

/** the pace of the sales, in MON. A shop younger than a day counts as a day old, so one early sale isn't a flood. */
export function paceOf({ mon, opened, at }: Income) {
  const days = Math.min(WINDOW_DAYS, Math.max(1, (at - opened) / DAY));
  const monthly = (mon / days) * WINDOW_DAYS;
  return { days, monthly, yearly: monthly * 12 };
}

export type NftValue = {
  /** the treasury without its own Simp Cult NFTs */
  treasury: number;
  /** Monad's TVL and MON's market cap together */
  chain: number;
  /** that, divided by the quality factor */
  score: number;
  /** the treasury and the score together */
  base: number;
  /** the NFTs that share it: all but the treasury's own */
  outside: number;
  /** without future income */
  each: number;
  /** null while the shop's income can't be read */
  projected: null | (ReturnType<typeof paceOf> & {
    /** the income of all the years, in dollars */
    income: number;
    sum: number;
    each: number;
    /** MON the shop has to sell for in a full window to bring an NFT to the goal */
    needed: number;
  });
};

export function nftValue(on: {
  /** everything the treasury holds */
  treasury: number;
  /** its own Simp Cult NFTs, and what they add to that */
  own: { count: number; value: number };
  tvl: number;
  cap: number;
  /** dollars for one MON */
  mon: number;
  income: Income | null;
}): NftValue {
  const treasury = Math.max(0, on.treasury - on.own.value);
  const outside = Math.max(1, SUPPLY - on.own.count);
  const chain = on.tvl + on.cap;
  const score = chain / QUALITY_FACTOR;
  const base = treasury + score;
  const out = { treasury, chain, score, base, outside, each: base / outside };
  if (!on.income) return { ...out, projected: null };
  const pace = paceOf(on.income);
  const income = pace.yearly * YEARS * on.mon;
  const sum = base + income;
  const needed = Math.max(0, (GOAL * outside - base) / (12 * YEARS * on.mon));
  return { ...out, projected: { ...pace, income, sum, each: sum / outside, needed } };
}
