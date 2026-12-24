import "server-only";
import { randomBytes } from "node:crypto";
import { encodeFunctionData, getAddress, isAddressEqual, parseAbi, parseEventLogs, toHex, type Address, type Hex, type TransactionReceipt } from "viem";
import { markPaid, whyNotForSale } from "@/lib/billboard/ads";
import { PRICE_MON } from "@/lib/billboard/rules";
import { creditSPoints, getPurse } from "@/lib/points";
import { tokensOf } from "@/lib/points/chain";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { partnerHoldings } from "@/lib/points/eligibility";
import { HttpError } from "@/lib/points/http";
import { store } from "@/lib/points/store";
import { publicClient } from "@/lib/server/chain";
import { currentLaunch } from "@/lib/server/treasury";
import { PRODUCT_ID, productOf, shopAbi, shopAddress, type ShopProduct } from "./contract";
import { discountFor, isPackSize, MAX_MON, MIN_MON, priceOf, toMon, worth, type Perks, type Worth } from "./prices";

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
export const paused = () => process.env.SHOP_PAUSED === "1";

export const SHUT_NOTE = "Sales open once the Simp treasury is live on Monad.";
export const PAUSED_NOTE = "Sales are paused for now.";
const unread = () => new HttpError(503, "Couldn’t read Monad just now. Try again in a minute.", "chain_unavailable");

export async function shopState(): Promise<{ open: boolean; note: string }> {
  const shop = await currentShop().catch(() => {
    throw unread();
  });
  if (!shop) return { open: false, note: SHUT_NOTE };
  return paused() ? { open: false, note: PAUSED_NOTE } : { open: true, note: "" };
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

/** the price shown is the price paid, for a payment that lands within this long */
export const QUOTE_MS = 30 * 60_000;
/** a payment can be claimed under its own order for this long; later it is worked out afresh */
const ORDER_SEC = 90 * 86_400;

type Order = { wallet: string; at: number; until: number; perks?: Perks; ad?: string };
const orderKey = (ref: string) => `shop:o:${ref}`;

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
  if (product !== "spoints" && product !== "billboard") throw new HttpError(400, "Choose what to buy.", "bad_order");
  const shop = await currentShop().catch(() => {
    throw unread();
  });
  if (!shop) throw new HttpError(409, SHUT_NOTE, "shop_closed");
  if (paused()) throw new HttpError(409, PAUSED_NOTE, "shop_closed");

  const order: Order = { wallet: wallet.toLowerCase(), at: now, until: now + QUOTE_MS };
  let value: bigint;
  let gives: Worth | undefined;
  if (product === "spoints") {
    if (!isPackSize(ask.mon)) throw new HttpError(400, `Choose a whole amount from ${MIN_MON} to ${MAX_MON.toLocaleString("en-US")} MON.`, "bad_amount");
    order.perks = await perksOf(wallet);
    value = priceOf(ask.mon, order.perks);
    gives = worth(value, order.perks, now);
  } else {
    const ad = typeof ask.ref === "string" ? ask.ref : "";
    const no = await whyNotForSale(ad, now);
    if (no) throw new HttpError(409, no, "not_for_sale");
    order.ad = ad;
    value = BigInt(PRICE_MON) * 10n ** 18n;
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
  /** a block's time, ms */
  time(block: bigint): Promise<number>;
};

const monad: Chain = {
  receipt: (hash) =>
    publicClient.getTransactionReceipt({ hash }).catch((e: Error) => {
      if (e.name === "TransactionReceiptNotFoundError") return null;
      throw e;
    }),
  finalized: async () => (await publicClient.getBlock({ blockTag: "finalized" })).number,
  time: async (blockNumber) => Number((await publicClient.getBlock({ blockNumber })).timestamp) * 1000,
};

export type Delivered = { product: ShopProduct; mon: number; sPoints?: number };
export type Claim = { status: "pending" } | { status: "done"; items: Delivered[]; purse: { balance: number; sPoints: number } };

/**
 * Hand over what a transaction paid for. Everything is read from the chain, so the browser's word
 * counts for nothing: the receipt must be final, come from our shop, and name the signed-in wallet as
 * the buyer. Safe to call again and again: sPoints are added once per receipt line for good, and an
 * advert takes one payment.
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
  if (!shop) throw new HttpError(409, SHUT_NOTE, "shop_closed");
  if (!receipt || receipt.blockNumber > final) return { status: "pending" };
  if (receipt.status !== "success") throw new HttpError(422, "That transaction failed on Monad, so nothing was paid.", "failed_tx");

  const address = shop.address;
  const bought = parseEventLogs({ abi: shopAbi, eventName: "Bought", logs: receipt.logs }).filter((l) => isAddressEqual(l.address, address));
  if (bought.length === 0) throw new HttpError(404, "That transaction isn’t a payment to the Simp shop.", "not_a_purchase");
  const mine = bought.filter((l) => l.args.buyer.toLowerCase() === wallet.toLowerCase());
  if (mine.length === 0) throw new HttpError(403, "Another wallet made that payment. Sign in with the wallet that paid.", "other_wallet");

  const paidAt = await chain.time(receipt.blockNumber).catch(() => {
    throw unread();
  });
  const items: Delivered[] = [];
  for (const log of mine) {
    const { product: id, ref, amount } = log.args;
    const product = productOf(id);
    const saved = await store().get<Order>(orderKey(ref));
    const order = saved?.wallet === wallet.toLowerCase() ? saved : null;
    if (product === "spoints") {
      // within the half hour the quote stands, whatever was sold or ended since
      const quoted = order?.perks && paidAt <= order.until ? order : null;
      const gives = worth(amount, quoted?.perks ?? (await perksOf(wallet)), quoted ? quoted.at : paidAt);
      if (gives.total < 1) continue;
      const given = await creditSPoints(wallet, gives.total, `shop:${tx.toLowerCase()}:${log.logIndex}`, { mon: toMon(amount) });
      items.push({ product, mon: toMon(amount), sPoints: given.entry.amount });
    } else if (product === "billboard") {
      // too little, or no advert named: written down for the admin to send back
      const enough = amount >= BigInt(PRICE_MON) * 10n ** 18n;
      await markPaid(enough ? (order?.ad ?? "") : "", { wallet, tx, paidAt });
      items.push({ product, mon: toMon(amount) });
    }
  }
  if (items.length === 0) throw new HttpError(404, "That transaction isn’t a payment for anything we sell.", "not_a_purchase");
  return { status: "done", items, purse: await getPurse(wallet) };
}
