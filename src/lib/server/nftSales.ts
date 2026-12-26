import "server-only";
import { decodeEventLog, parseAbi, toEventSelector, type Address, type Hex } from "viem";
import { readCapped } from "./capped";
import { kv } from "./store";
import { WMON } from "./treasuryValue";

/**
 * What one NFT of a collection has been selling for, read from the sales written on Monad itself: no
 * account, no key, no price service. It is the middle one of the last nine sales, so one silly price,
 * high or low, changes nothing. It is not the floor: nobody publishes Monad floors without a key.
 *
 * Only sales through Seaport count, the contract OpenSea trades on. It is the only one whose record
 * says plainly what was sold and for how much.
 */
export type SalePrice = { price: bigint; sales: number; soldAt: number };
type Sale = { id: string; wei: bigint; at: number };
type Log = { address: string; topics: Hex[]; data: Hex };
type Receipt = { transactionHash: Hex; logs: Log[] } | null;

const DAY = 86_400_000;
const COUNT = 9;
/** fewer sales than this, or older ones, say nothing about today: then there is no price */
const LEAST = 3;
const MAX_AGE = 180 * DAY;

/** the one public Monad server that lists a collection's transfers; it turns some calls away, so ask again */
const SERVER = "https://rpc2.monad.xyz";
const TRIES = 7;
const BATCH = 40;
const MAX_TXS = 240;

const SEAPORT = "0x0000000000000068f116a894984e2db1123eb395";
const abi = parseAbi([
  "struct Offered { uint8 itemType; address token; uint256 identifier; uint256 amount; }",
  "struct Asked { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }",
  "event OrderFulfilled(bytes32 orderHash, address indexed offerer, address indexed zone, address recipient, Offered[] offer, Asked[] consideration)",
]);
const FILLED = toEventSelector(abi[0]);

type Item = { itemType: number; token: Address; identifier: bigint; amount: bigint };
const [NATIVE, ERC20, ERC721] = [0, 1, 2];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** the MON in a list, or null when anything else is in it (another coin, another NFT) */
function monIn(items: readonly Item[]): bigint | null {
  let sum = 0n;
  for (const i of items) {
    if (i.itemType !== NATIVE && !(i.itemType === ERC20 && same(i.token, WMON))) return null;
    sum += i.amount;
  }
  return sum;
}

/** the sales of one NFT for MON in a transaction: what the buyer paid, fees included; bundles and swaps don't count */
export function salesIn(logs: readonly Log[], collection: Address): { id: bigint; wei: bigint }[] {
  const sales = new Map<bigint, bigint>();
  for (const log of logs) {
    if (!same(log.address, SEAPORT) || log.topics[0] !== FILLED) continue;
    const { args } = decodeEventLog({ abi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
    if (same(args.offerer, args.recipient)) continue;
    const { offer, consideration: asked } = args;
    const nfts = [...offer, ...asked].filter((i) => i.itemType === ERC721 && same(i.token, collection));
    if (nfts.length !== 1) continue;
    const [nft] = nfts;
    // a listing gives the NFT for MON; an accepted offer gives MON for the NFT, and the fees come out of it
    const given = monIn(offer.filter((i) => i !== nft));
    const got = monIn(asked.filter((i) => i !== nft));
    if (given === null || got === null) continue;
    const paid = offer.includes(nft) ? (given === 0n ? got : 0n) : given;
    // both sides of one sale can be written down: the first one is enough
    if (paid > 0n && !sales.has(nft.identifier)) sales.set(nft.identifier, paid);
  }
  return [...sales].map(([id, wei]) => ({ id, wei }));
}

/** the middle price of the newest sales; with an even number of them, the lower of the two in the middle */
export function middlePrice(sales: readonly Sale[], now: number): SalePrice | null {
  const recent = sales.filter((s) => now - s.at < MAX_AGE).sort((a, b) => b.at - a.at).slice(0, COUNT);
  if (recent.length < LEAST) return null;
  const by = recent.map((s) => s.wei).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { price: by[(by.length - 1) >> 1], sales: recent.length, soldAt: recent[0].at };
}

type Call = { method: string; params: unknown[] };
/** several questions at once, in order; it is asked again until every one has an answer */
export async function askMonad<T>(calls: Call[], signal: AbortSignal): Promise<T[]> {
  for (let i = 0; ; i++) {
    const r = await fetch(SERVER, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c }))),
    });
    const answers: unknown = r.ok ? JSON.parse(await readCapped(r, 20_000_000)) : null;
    if (Array.isArray(answers) && answers.length === calls.length && answers.every((a) => a?.result !== undefined)) {
      return answers.sort((a, b) => a.id - b.id).map((a) => a.result as T);
    }
    if (i + 1 >= TRIES) throw new Error(`Monad list: ${r.status} ${JSON.stringify(answers)?.slice(0, 120)}`);
    await new Promise((next) => setTimeout(next, 200 * (i + 1)));
  }
}

type Transfer = { hash: Hex; from: string; metadata: { blockTimestamp: string } };

/** reads the newest transfers, then what each of those transactions was, until enough sales are found */
export async function readSalePrice(collection: Address, now = Date.now()): Promise<SalePrice | null> {
  const signal = AbortSignal.timeout(12_000);
  const [list] = await askMonad<{ transfers: Transfer[] }>(
    [{ method: "alchemy_getAssetTransfers", params: [{ fromBlock: "0x0", contractAddresses: [collection], category: ["erc721"], withMetadata: true, order: "desc", maxCount: "0x3e8" }] }],
    signal,
  );
  const when = new Map<Hex, number>();
  for (const t of list.transfers) {
    const at = Date.parse(t.metadata.blockTimestamp);
    if (BigInt(t.from) !== 0n && now - at < MAX_AGE) when.set(t.hash, at); // a mint is no sale
  }
  const txs = [...when.keys()].slice(0, MAX_TXS);
  const sales: Sale[] = [];
  for (let i = 0; i < txs.length && sales.length < COUNT; i += BATCH) {
    const receipts = await askMonad<Receipt>(txs.slice(i, i + BATCH).map((h) => ({ method: "eth_getTransactionReceipt", params: [h] })), signal);
    for (const r of receipts) {
      if (r) for (const s of salesIn(r.logs, collection)) sales.push({ id: `${r.transactionHash}:${s.id}`, wei: s.wei, at: when.get(r.transactionHash)! });
    }
  }
  return middlePrice(sales, now);
}

// ---------------------------------------------------------------- shared by every server

const FRESH = DAY / 24;
type Saved = { at: number; price: string | null; sales: number; soldAt: number };

/**
 * The price of one collection, at most an hour old. It is kept in the site's own store, so all servers
 * show the same one and Monad is asked once an hour; when Monad doesn't answer, the last one stands
 * for up to three days.
 */
export async function salePrice(collection: Address, read = readSalePrice): Promise<SalePrice | null> {
  const key = `nft:sale-price:${collection.toLowerCase()}`;
  const saved = await kv().get<Saved>(key).catch(() => null);
  const known = saved?.price ? { price: BigInt(saved.price), sales: saved.sales, soldAt: saved.soldAt } : null;
  if (saved && Date.now() - saved.at < FRESH) return known;
  try {
    const now = await read(collection);
    const next: Saved = { at: Date.now(), price: now && String(now.price), sales: now?.sales ?? 0, soldAt: now?.soldAt ?? 0 };
    await kv().set(key, next, (3 * DAY) / 1000).catch(() => {});
    return now;
  } catch (e) {
    if (!saved) throw e;
    console.warn("[nft sales]", String(e).slice(0, 200));
    return known;
  }
}
