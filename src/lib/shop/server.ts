import "server-only";
import { randomBytes } from "node:crypto";
import { encodeFunctionData, getAddress, isAddressEqual, parseAbi, parseEventLogs, toHex, type Address, type Hex, type TransactionReceipt } from "viem";
import { markPaid, waitFor, whyNotForSale, type PaidFor } from "@/lib/billboard/ads";
import { PRICE_MON, type Wait } from "@/lib/billboard/rules";
import { credit, creditSPoints, getPurse } from "@/lib/points";
import { tokensOf } from "@/lib/points/chain";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { partnerHoldings } from "@/lib/points/eligibility";
import { HttpError } from "@/lib/points/http";
import { store } from "@/lib/points/store";
import { publicClient } from "@/lib/server/chain";
import { addSpins } from "@/lib/server/spinbank";
import { hasSpinPerk } from "@/lib/server/spinperk";
import { switchedOn } from "@/lib/server/redis";
import { currentLaunch } from "@/lib/server/treasury";
import { PRODUCT_ID, productOf, shopAbi, shopAddress, type ShopProduct } from "./contract";
import { discountFor, isPackSize, MAX_MON, MIN_MON, NO_PERKS, offerOn, priceOf, QUOTE_MS, SPINS, spinsFor, toMon, toWei, worth, type Perks, type Worth } from "./prices";

/* ─────────────────────────────── is it open? ─────────────────────────────── */

export type Shop = { address: Address; treasury: Address };

const OPEN_MS = 10 * 60_000;
const SHUT_MS = 30_000;
const seen = new Map<Address, { at: number; live: boolean }>();

/** the shop that pays the current treasury, or null while there is no treasury or no shop for it */
export async function currentShop(): Promise<Shop | null> {
  const launch = await currentLaunch();
  if (!launch) return null;
  const address = shopAddress(launch.treasury);
  const known = seen.get(address);
  if (known && Date.now() - known.at < (known.live ? OPEN_MS : SHUT_MS)) return known.live ? { address, treasury: launch.treasury } : null;
  const live = !!(await publicClient.getCode({ address }));
  seen.set(address, { at: Date.now(), live });
  return live ? { address, treasury: launch.treasury } : null;
}

/** SHOP_PAUSED=1 stops new sales. A payment that was already made is always handed over. */
export const paused = () => switchedOn(process.env.SHOP_PAUSED);

export const SHUT_NOTE = "Sales open once the Simp treasury is live on Monad.";
export const PAUSED_NOTE = "Sales are paused for now.";
const unread = () => new HttpError(503, "Couldn’t read Monad just now. Try again in a minute.", "chain_unavailable");

export async function shopState(): Promise<{ open: boolean; note: string; paysTo?: Shop }> {
  const shop = await currentShop().catch(() => {
    throw unread();
  });
  if (!shop) return { open: false, note: SHUT_NOTE };
  return paused() ? { open: false, note: PAUSED_NOTE } : { open: true, note: "", paysTo: shop };
}

/* ─────────────────────────────── what a wallet gets ─────────────────────────────── */

/** Monad Cards on Monad: soulbound ERC-721 (research 2026-12-24). NEXT_PUBLIC_MONAD_CARD_ADDRESS wins when it is set. */
const MONAD_CARD: Address = "0x0000CA12D5c07085022eBC74867157449919Fd67";
const cardAbi = parseAbi(["function balanceOf(address owner) view returns (uint256)"]);
const holdsCard = async (wallet: string): Promise<boolean> =>
  (await publicClient.readContract({
    address: MONAD_CARD_ENABLED && POINTS_CONFIG.monadCard.standard === "erc721" ? POINTS_CONFIG.monadCard.address : MONAD_CARD,
    abi: cardAbi,
    functionName: "balanceOf",
    args: [getAddress(wallet)],
  })) > 0n;

const PERKS_MS = 60_000;
const perksSeen = new Map<string, { at: number; perks: Perks }>();

/** the bonuses and discount for what the wallet holds now; throws 503 when Monad doesn't say */
export async function perksOf(wallet: string): Promise<Perks> {
  const a = wallet.toLowerCase();
  const known = perksSeen.get(a);
  if (known && Date.now() - known.at < PERKS_MS) return known.perks;
  let perks: Perks;
  try {
    const [tokens, card, held] = await Promise.all([tokensOf(a), holdsCard(a), partnerHoldings(a)]);
    perks = { holder: tokens.length > 0, card, ...discountFor(held) };
  } catch {
    throw unread();
  }
  if (perksSeen.size > 2_000) perksSeen.clear();
  perksSeen.set(a, { at: Date.now(), perks });
  return perks;
}

/* ─────────────────────────────── a quote ─────────────────────────────── */

/** a payment that lands later than its quote stands (QUOTE_MS), but within this long, still gets the bonuses it was quoted with */
const LATE_MS = 24 * 3_600_000;
/** a payment can be claimed under its own order for this long; later it gets the plain rate */
const ORDER_SEC = 90 * 86_400;

/** `shop` is the contract the buyer was sent to: a payment to it counts even if the treasury has moved since */
type Order = { wallet: string; shop: Address; at: number; until: number; perks?: Perks; ad?: string; /** wei, for an advert */ price?: string };
const orderKey = (ref: string) => `shop:o:${ref}`;
/** a payment handed over in full is remembered for this long, so that asking for it again is one look-up; later it is worked through again, and still counts once */
const DONE_SEC = 30 * 86_400;
const doneKey = (wallet: string, tx: string) => `shop:done:${tx.toLowerCase()}:${wallet.toLowerCase()}`;
const AD_PRICE = toWei(PRICE_MON);
const SPINS_PRICE = toWei(SPINS.mon);

export type Quote = {
  ref: Hex;
  /** the transaction to sign, ready to send */
  to: Address;
  data: Hex;
  value: string;
  mon: number;
  until: number;
  worth?: Worth;
};

export async function quote(wallet: string, ask: { product?: unknown; mon?: unknown; ref?: unknown }, now = Date.now()): Promise<Quote> {
  const product = ask.product;
  if (product !== "spoints" && product !== "billboard" && product !== "spins") throw new HttpError(400, "Choose what to buy.", "bad_order");
  const shop = await currentShop().catch(() => {
    throw unread();
  });
  if (!shop) throw new HttpError(409, SHUT_NOTE, "shop_closed");
  if (paused()) throw new HttpError(409, PAUSED_NOTE, "shop_closed");

  const order: Order = { wallet: wallet.toLowerCase(), shop: shop.address, at: now, until: now + QUOTE_MS };
  let value: bigint;
  let gives: Worth | undefined;
  if (product === "spoints") {
    if (!isPackSize(ask.mon)) throw new HttpError(400, `Choose a whole amount from ${MIN_MON} to ${MAX_MON.toLocaleString("en-US")} MON.`, "bad_amount");
    order.perks = await perksOf(wallet);
    value = priceOf(ask.mon, order.perks);
    gives = worth(value, order.perks, now);
  } else if (product === "spins") {
    if (await hasSpinPerk(wallet, now)) throw new HttpError(409, "This wallet already has the most spins there are, 90 a day, from its staked NFT.", "not_for_sale");
    value = SPINS_PRICE;
  } else {
    const ad = typeof ask.ref === "string" ? ask.ref : "";
    const no = await whyNotForSale(ad, now);
    if (no) throw new HttpError(409, no, "not_for_sale");
    order.ad = ad;
    value = AD_PRICE;
    order.price = String(value);
  }
  const ref = toHex(randomBytes(32));
  await store().set(orderKey(ref), order, { ex: ORDER_SEC });
  return {
    ref,
    to: shop.address,
    data: encodeFunctionData({ abi: shopAbi, functionName: "buy", args: [PRODUCT_ID[product], ref] }),
    value: String(value),
    mon: toMon(value),
    until: order.until,
    ...(gives ? { worth: gives } : {}),
  };
}

/* ─────────────────────────────── handing it over ─────────────────────────────── */

/** what the claim asks of Monad; the tests pass their own */
export type Chain = {
  receipt(tx: Hex): Promise<TransactionReceipt | null>;
  /** the last block that can't be undone */
  finalized(): Promise<bigint>;
  /** the block that stands at this height, and its time in ms */
  block(height: bigint): Promise<{ hash: Hex; time: number }>;
};

const monad: Chain = {
  receipt: (hash) =>
    publicClient.getTransactionReceipt({ hash }).catch((e: Error) => {
      if (e.name === "TransactionReceiptNotFoundError") return null;
      throw e;
    }),
  finalized: async () => (await publicClient.getBlock({ blockTag: "finalized" })).number,
  block: async (blockNumber) => {
    const b = await publicClient.getBlock({ blockNumber });
    return { hash: b.hash, time: Number(b.timestamp) * 1000 };
  },
};

export type Delivered = { product: ShopProduct; mon: number; sPoints?: number; /** ordinary Points that came with them (prices.ts, OFFER) */ points?: number; /** slot spins (spinbank.ts) */ spins?: number; /** an advert has its payment, or why the MON goes back */ advert?: PaidFor; /** the board filled up before the payment came */ wait?: Wait };
export type Claim = { status: "pending" } | { status: "done"; items: Delivered[]; purse: { balance: number; sPoints: number } };

/** a line of a receipt; its place in there never changes, unlike its number in the block */
type Line = { buyer: Address; product: Hex; ref: Hex; amount: bigint; at: number; shop: Address };
type Bought = Line & { order: Order | null };

const withOrders = async (lines: Line[]): Promise<Bought[]> => {
  const orders = await store().mget<Order>(lines.map((l) => orderKey(l.ref)));
  return lines.map((l, k) => ({ ...l, order: orders[k] }));
};

/** lines of contracts we don't know: so many of them are looked up to see whether an order names their contract */
const UNKNOWN_MAX = 100;

/** the lines that paid a shop of ours: every line of the one open now, and those whose order sent the buyer to an earlier one */
async function ours(lines: Line[], shop: Shop | null): Promise<Bought[]> {
  const open = (l: Line) => !!shop && isAddressEqual(l.shop, shop.address);
  const here = lines.filter(open);
  const elsewhere = lines.filter((l) => !open(l));
  const known = await withOrders([...here, ...elsewhere.slice(0, UNKNOWN_MAX)]);
  const sentTo = (l: Bought) => !!l.order?.shop && isAddressEqual(l.shop, l.order.shop);
  // one order that names a contract makes it a shop of ours, and then none of its lines is left out
  const earlier = new Set(known.filter(sentTo).map((l) => l.shop));
  const rest = await withOrders(elsewhere.slice(UNKNOWN_MAX).filter((l) => earlier.has(l.shop)));
  return [...known.slice(0, here.length), ...[...known.slice(here.length), ...rest].filter(sentTo)].sort((a, b) => a.at - b.at);
}

/**
 * Hand over what a transaction paid for. Everything is read from the chain, so the browser's word
 * counts for nothing: the receipt must be final, come from our shop, and name the signed-in wallet as
 * the buyer. "Our shop" is the one open now, or the one a saved order sent the buyer to. Safe to call
 * again and again: sPoints, and the Points with them, are added once per receipt line for good, and an
 * advert takes one payment; spins too are added once per receipt line. What the receipt alone can refuse is refused before the database is asked.
 */
export async function claim(wallet: string, tx: Hex, from: { shop?: Shop | null; chain?: Chain } = {}): Promise<Claim> {
  const chain = from.chain ?? monad;
  let shop: Shop | null;
  let receipt: TransactionReceipt | null;
  let final: bigint;
  try {
    [shop, receipt, final] = await Promise.all([from.shop !== undefined ? from.shop : currentShop(), chain.receipt(tx), chain.finalized()]);
  } catch {
    throw unread();
  }
  if (!receipt || receipt.blockNumber > final) return { status: "pending" };
  const block = await chain.block(receipt.blockNumber).catch(() => {
    throw unread();
  });
  // a node can answer with a receipt from a block that lost its place: wait until it names the one that stands
  if (receipt.blockHash !== block.hash) return { status: "pending" };
  if (receipt.status !== "success") throw new HttpError(422, "That transaction failed on Monad, so nothing was paid.", "failed_tx");

  const lines: Line[] = receipt.logs.flatMap((log, at) => parseEventLogs({ abi: shopAbi, eventName: "Bought", logs: [log] }).map((l) => ({ ...l.args, at, shop: l.address })));
  const notOurs = () => new HttpError(404, "That transaction isn’t a payment to the Simp shop.", "not_a_purchase");
  if (lines.length === 0) throw notOurs();
  const own = lines.filter((l) => l.buyer.toLowerCase() === wallet.toLowerCase());
  if (own.length === 0) throw new HttpError(403, "Another wallet made that payment. Sign in with the wallet that paid.", "other_wallet");

  const before = await store().get<Delivered[]>(doneKey(wallet, tx));
  if (before) return { status: "done", items: before, purse: await getPurse(wallet) };

  const mine = await ours(own, shop);
  if (mine.length === 0) {
    // without a shop there is nothing to compare with, so this is not a no for good
    if (!shop) throw new HttpError(409, SHUT_NOTE, "shop_closed");
    throw notOurs();
  }

  const paidAt = block.time;
  const items: Delivered[] = [];
  for (const { product: id, amount, at, order: saved } of mine) {
    const product = productOf(id);
    const order = saved?.wallet === wallet.toLowerCase() ? saved : null;
    if (product === "spoints") {
      // within the half hour the quote stands, whatever was sold or ended since; a little later the
      // bonuses still do, and the sale goes by the clock; without an order it is the plain rate
      const own = order?.perks && paidAt <= order.at + LATE_MS ? order : null;
      const gives = worth(amount, own?.perks ?? NO_PERKS, own && paidAt <= own.until ? own.at : paidAt);
      if (gives.total < 1) continue;
      const ref = `shop:${tx.toLowerCase()}:${at}`;
      const given = await creditSPoints(wallet, gives.total, ref, { mon: toMon(amount) });
      // as many Points as sPoints, if the offer ran when this was paid or when the quote it stands by was made; on a
      // receipt of their own: if it fails the answer is an error, the page asks again, and only what is missing is added
      const extra = gives.points > 0 || offerOn(paidAt) ? await credit(wallet, given.entry.amount, "shop:bonus", `${ref}:points`, { keepRef: true, meta: { mon: toMon(amount) } }) : null;
      items.push({ product, mon: toMon(amount), sPoints: given.entry.amount, ...(extra ? { points: extra.entry.amount } : {}) });
    } else if (product === "spins") {
      const spins = spinsFor(amount);
      if (spins < 1) continue;
      await addSpins(wallet, spins, `shop:${tx.toLowerCase()}:${at}`);
      items.push({ product, mon: toMon(amount), spins });
    } else if (product === "billboard") {
      const advert = await markPaid(order?.ad ?? "", { wallet, tx, log: at, wei: amount, price: order?.price ? BigInt(order.price) : AD_PRICE, paidAt });
      // the payment is written down by now: not knowing the line is no reason to fail
      const wait = advert === "paid" && order?.ad ? await waitFor(order.ad).catch(() => null) : null;
      items.push({ product, mon: toMon(amount), advert, ...(wait ? { wait } : {}) });
    }
  }
  if (items.length === 0) throw new HttpError(404, "That transaction isn’t a payment for anything we sell.", "not_a_purchase");
  // only here is everything handed over. How long an advert waits changes, so that answer is not kept;
  // and the goods are there: not being able to remember it is no reason to fail
  if (!items.some((i) => i.wait)) await store().set(doneKey(wallet, tx), items, { ex: DONE_SEC }).catch(() => null);
  return { status: "done", items, purse: await getPurse(wallet) };
}

const running = new Map<string, Promise<Claim>>();

/** the same payment asked for twice at the same moment is handed over by one run, which answers both */
export function claimShared(wallet: string, tx: Hex, from: Parameters<typeof claim>[2] = {}): Promise<Claim> {
  const key = doneKey(wallet, tx);
  const now = running.get(key) ?? claim(wallet, tx, from).finally(() => running.delete(key));
  running.set(key, now);
  return now;
}
