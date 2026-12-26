import "server-only";
import { isAddress, parseEventLogs, type Address, type Hex, type Log } from "viem";
import { paidAdverts } from "@/lib/billboard/ads";
import { WINDOW_DAYS } from "@/lib/nftValue";
import { productOf, shopAbi, type ShopProduct } from "@/lib/shop/contract";
import { toMon } from "@/lib/shop/prices";
import { currentShop, type Shop } from "@/lib/shop/server";
import { safeAbi } from "@/lib/treasury/abi";
import { publicClient } from "./chain";
import { kept } from "./kept";
import { askMonad } from "./nftSales";
import { kv } from "./store";
import { currentLaunch } from "./treasury";

/**
 * What the shop has earned for the treasury in the last 30 days, read from Monad itself: every payment
 * is a receipt line of the shop's contract. Payments by the team's own wallets are no income, and
 * neither is an advert whose MON goes back or that nobody has said yes to.
 */
export type ShopIncome = {
  /** MON earned in the window */
  mon: number;
  payments: number;
  /** wallets that paid */
  buyers: number;
  /** when the shop opened, in ms: a shop younger than the window is counted by its own days */
  opened: number;
  /** when the payments were read */
  at: number;
};

const DAY = 86_400_000;
const MIN = 60_000;

/** when each shop was created on Monad. A shop that isn't here has no known age, so nothing is projected from it. */
const OPENED: Record<string, number> = {
  "0xc36148b68fd3b959d37349a09c54254cb7c1fef1": Date.parse("2026-12-24T09:38:34Z"),
};

/** one payment; `log` is its place in the receipt, as the billboard writes it down */
export type Payment = { tx: Hex; log: number; at: number; buyer: string; product: ShopProduct; wei: string };
type Saved = { at: number; /** by transaction; an empty list is one that bought nothing we sell */ txs: Record<string, Payment[]> };

type Transfer = { hash: Hex; metadata: { blockTimestamp: string } };
type Receipt = { status: Hex; logs: Log[] } | null;

const PAGES = 10;
const BATCH = 40;

/** the payments in one receipt */
export function paymentsIn(tx: Hex, receipt: NonNullable<Receipt>, shop: Address, at: number): Payment[] {
  if (receipt.status !== "0x1") return [];
  return receipt.logs.flatMap((raw, log) =>
    raw.address.toLowerCase() !== shop.toLowerCase()
      ? []
      : parseEventLogs({ abi: shopAbi, eventName: "Bought", logs: [raw] }).flatMap(({ args }) => {
          const product = productOf(args.product);
          return product ? [{ tx, log, at, buyer: args.buyer.toLowerCase(), product, wei: String(args.amount) }] : [];
        }),
  );
}

/** every payment of the window. What an earlier read found isn't asked for again. */
export async function readPayments({ address: shop }: Shop, before: Saved["txs"], now = Date.now()): Promise<Saved["txs"]> {
  const signal = AbortSignal.timeout(15_000);
  const when = new Map<Hex, number>();
  let pageKey: string | undefined;
  for (let page = 0; ; page++) {
    // the end of the list missing would make the income too small, so that is no answer at all
    if (page === PAGES) throw new Error("too many payments to read");
    const [list] = await askMonad<{ transfers: Transfer[]; pageKey?: string }>(
      [{ method: "alchemy_getAssetTransfers", params: [{ fromBlock: "0x0", fromAddress: shop, category: ["internal"], withMetadata: true, order: "desc", maxCount: "0x3e8", ...(pageKey ? { pageKey } : {}) }] }],
      signal,
    );
    const times = list.transfers.map((t) => [t.hash, Date.parse(t.metadata.blockTimestamp)] as const);
    if (times.some(([, at]) => !Number.isFinite(at))) throw new Error("a payment without a time");
    for (const [hash, at] of times) if (now - at < WINDOW_DAYS * DAY) when.set(hash, at);
    pageKey = list.pageKey;
    if (!pageKey || times.some(([, at]) => now - at >= WINDOW_DAYS * DAY)) break;
  }
  const txs: Saved["txs"] = {};
  const fresh: Hex[] = [];
  for (const hash of when.keys()) {
    if (before[hash]) txs[hash] = before[hash];
    else fresh.push(hash);
  }
  for (let i = 0; i < fresh.length; i += BATCH) {
    const part = fresh.slice(i, i + BATCH);
    const receipts = await askMonad<Receipt>(part.map((h) => ({ method: "eth_getTransactionReceipt", params: [h] })), signal);
    receipts.forEach((r, k) => {
      if (!r) throw new Error("a payment without a receipt");
      txs[part[k]] = paymentsIn(part[k], r, shop, when.get(part[k])!);
    });
  }
  return txs;
}

/** the sum: `own` are the team's wallets, `ads` the adverts that keep their payment ("tx:log") */
export function incomeOf(payments: readonly Payment[], { own, ads, opened, at }: { own: ReadonlySet<string>; ads: ReadonlySet<string>; opened: number; at: number }): ShopIncome {
  const counted = payments.filter((p) => at - p.at < WINDOW_DAYS * DAY && !own.has(p.buyer) && (p.product !== "billboard" || ads.has(`${p.tx.toLowerCase()}:${p.log}`)));
  return {
    mon: toMon(counted.reduce((sum, p) => sum + BigInt(p.wei), 0n)),
    payments: counted.length,
    buyers: new Set(counted.map((p) => p.buyer)).size,
    opened,
    at,
  };
}

/** TEAM_WALLETS in the site's settings: more wallets of the team, with commas between them */
export const teamWallets = (setting = process.env.TEAM_WALLETS ?? ""): string[] =>
  setting.split(/[\s,]+/).filter((a) => isAddress(a, { strict: false })).map((a) => a.toLowerCase());

/** the wallets that sign for the treasury, now and when it was made, and the ones in the settings */
async function ownWallets(treasury: Address): Promise<Set<string>> {
  const [launch, owners] = await Promise.all([currentLaunch(), publicClient.readContract({ address: treasury, abi: safeAbi, functionName: "getOwners" })]);
  const made = launch ? [launch.settings.mainWallet, launch.settings.secondKey, launch.settings.backupKey] : [];
  return new Set([treasury, ...owners, ...made, ...teamWallets()].map((a) => a.toLowerCase()));
}

const FRESH = 15 * MIN;
/** a projection from sales older than this would be a guess */
const STALE = 180 * MIN;

/** The payments, kept in the site's own store, so that Monad is asked four times an hour however many servers there are. */
export async function savedPayments(shop: Shop, read = readPayments): Promise<Saved> {
  const key = `shop:income:${shop.address.toLowerCase()}`;
  const saved = await kv().get<Saved>(key).catch(() => null);
  if (saved && Date.now() - saved.at < FRESH) return saved;
  try {
    const now = Date.now();
    const next: Saved = { at: now, txs: await read(shop, saved?.txs ?? {}, now) };
    await kv().set(key, next, (WINDOW_DAYS * DAY) / 1000).catch(() => {});
    return next;
  } catch (e) {
    if (!saved || Date.now() - saved.at >= STALE) throw e;
    console.warn("[shop income]", String(e).slice(0, 200));
    return saved;
  }
}

export async function readIncome(): Promise<ShopIncome> {
  const shop = await currentShop();
  const opened = shop && OPENED[shop.address.toLowerCase()];
  if (!shop || !opened) throw new Error("no shop whose age is known");
  const [{ txs, at }, own] = await Promise.all([savedPayments(shop), ownWallets(shop.treasury)]);
  const payments = Object.values(txs).flat();
  const ads = payments.some((p) => p.product === "billboard") ? await paidAdverts() : new Set<string>();
  return incomeOf(payments, { own, ads, opened, at });
}

const incomeNow = kept(readIncome, { fresh: 5 * MIN, stale: 15 * MIN, retry: MIN });

/** null while it can't be read: then nothing is projected, least of all from 0 */
export const shopIncome = async (): Promise<ShopIncome | null> => (await incomeNow())?.value ?? null;
