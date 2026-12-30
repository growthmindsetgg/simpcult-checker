/**
 * What MON buys in sPoints. Pure maths, shared by the page and the server, in whole wei so both
 * always agree. The table and every worked example: docs/v0.9/spoints.md.
 */
const MON = 10n ** 18n;

/** pay at least `mon` and every MON is worth `rate` sPoints */
export const PACKS = [
  { mon: 10, rate: 50 },
  { mon: 50, rate: 100 },
  { mon: 100, rate: 110 },
  { mon: 500, rate: 120 },
  { mon: 1_000, rate: 130 },
  { mon: 5_000, rate: 140 },
] as const;

export const MIN_MON = PACKS[0].mon;
export const MAX_MON = 50_000;

/** the Christmas sale: `extra` percent on top until the end of 2026, UTC */
export const SALE = { name: "Christmas sale", extra: 50, until: Date.UTC(2027, 0, 1) } as const;
export const saleOn = (at: number): boolean => at < SALE.until;
/**
 * The Christmas double: sPoints bought between `from` and `until` bring the same amount again in
 * ordinary Points. A payment from before `from` brings none, however late it is handed in.
 */
export const OFFER = { name: "Christmas double", from: Date.UTC(2026, 11, 25, 6), until: SALE.until } as const;
export const offerOn = (at: number): boolean => at >= OFFER.from && at < OFFER.until;

/** the price shown is the price paid, for a payment that lands within this long */
export const QUOTE_MS = 30 * 60_000;

/** the moments a price changes, and the last one that has passed: as good as the time itself for every price */
export const EDGES: readonly number[] = [OFFER.from, OFFER.until, SALE.until];
export const priceTime = (now = Date.now()): number => Math.max(0, ...EDGES.filter((at) => at <= now));

/** percent of extra sPoints for holders; the two add up */
export const HOLDER_EXTRA = 25;
export const CARD_EXTRA = 15;
/** percent off the price in MON; the best one counts, once */
export const FRIEND_OFF = 15;
export const OTHER_OFF = 5;
/** the collections with the bigger discount, by their name in src/lib/eligible.ts */
export const FRIENDS: readonly string[] = ["r3tards", "Skrumpeys"];

export type Perks = {
  /** holds a Simp Cult NFT */
  holder: boolean;
  /** holds a Monad Card on Monad */
  card: boolean;
  /** percent off, and what it is for */
  off: number;
  offFor: string | null;
};
export const NO_PERKS: Perks = { holder: false, card: false, off: 0, offFor: null };

/** the discount for the listed items a wallet holds (Simp Cult itself gives a bonus instead) */
export function discountFor(held: readonly string[]): Pick<Perks, "off" | "offFor"> {
  const friend = held.find((name) => FRIENDS.includes(name));
  if (friend) return { off: FRIEND_OFF, offFor: friend };
  return held.length ? { off: OTHER_OFF, offFor: held[0] } : { off: 0, offFor: null };
}

/** the wei to pay for a pack of `mon` */
export const priceOf = (mon: number, perks: Perks): bigint => (BigInt(mon) * MON * BigInt(100 - perks.off)) / 100n;

export const rateFor = (list: bigint): number => {
  let rate: number = PACKS[0].rate;
  for (const p of PACKS) if (list >= BigInt(p.mon) * MON) rate = p.rate;
  return rate;
};

export type Worth = {
  /** sPoints for the MON alone */
  base: number;
  /** the extras, each worked out on the base */
  sale: number;
  holder: number;
  card: number;
  total: number;
  /** ordinary Points on top: as many as `total` while the offer runs, otherwise none */
  points: number;
};

/**
 * What a payment of `paid` wei is worth: the discount is undone first (15% off means 85 MON buys the
 * 100 MON pack), then the rate, then the extras on top of the base.
 */
export function worth(paid: bigint, perks: Perks, at: number): Worth {
  const list = (paid * 100n) / BigInt(100 - perks.off);
  const base = Number((list * BigInt(rateFor(list))) / MON);
  const extra = (on: boolean, percent: number) => (on ? Math.floor((base * percent) / 100) : 0);
  const parts = { base, sale: extra(saleOn(at), SALE.extra), holder: extra(perks.holder, HOLDER_EXTRA), card: extra(perks.card, CARD_EXTRA) };
  const total = parts.base + parts.sale + parts.holder + parts.card;
  return { ...parts, total, points: offerOn(at) ? total : 0 };
}

/** whole MON in wei */
export const toWei = (mon: number): bigint => BigInt(mon) * MON;
/** wei as MON for display and records, to four decimals */
export const toMon = (wei: bigint): number => Number(wei / 10n ** 14n) / 10_000;

/** slot spins on top of the free ones, at once and with no end date; no sale, bonus or discount touches them */
export const SPINS = { mon: 99, spins: 40 } as const;
/** what a payment for spins brings: 40 for each 99 MON, and its share of that for any other amount */
export const spinsFor = (wei: bigint): number => Number((wei * BigInt(SPINS.spins)) / (BigInt(SPINS.mon) * MON));

export const isPackSize = (mon: unknown): mon is number => typeof mon === "number" && Number.isInteger(mon) && mon >= MIN_MON && mon <= MAX_MON;
