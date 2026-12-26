import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import { encodeAbiParameters, encodeEventTopics, getAddress, pad, parseEther, toHex, type Address, type Hex } from "viem";
import { nftValue, paceOf, QUALITY_FACTOR, SUPPLY } from "@/lib/nftValue";
import { PRODUCT_ID, shopAbi } from "@/lib/shop/contract";
import { incomeOf, readPayments, savedPayments, teamWallets, type Payment } from "../shopIncome";
import { paidAdverts } from "@/lib/billboard/ads";
import { kv } from "../store";
import { freshStores } from "./harness";

const DAY = 86_400_000;
const NOW = Date.parse("2027-03-01T00:00:00Z");
const SHOP = getAddress(pad("0x51", { size: 20 }));
const TREASURY = getAddress(pad("0x7e", { size: 20 }));
const [ANN, BOB, TEAM] = [0xa1, 0xb0, 0xee].map((n) => getAddress(pad(toHex(n), { size: 20 })));
const tx = (n: number) => pad(toHex(n), { size: 32 });
const near = (a: number, b: number, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

beforeEach(() => void freshStores());

/* ───────────── the sum ───────────── */

const base = { treasury: 444.38, own: { count: 129, value: 214.42 }, tvl: 622_600_000, cap: 242_000_000, mon: 0.0087949 };

test("the value of one NFT with and without future income, as worked out by hand on 26 December 2026", () => {
  assert.deepEqual([QUALITY_FACTOR, SUPPLY], [10_000_000, 421]);
  const at = Date.parse("2026-12-26T05:18:00Z");
  const v = nftValue({ ...base, income: { mon: 1215, opened: Date.parse("2026-12-24T09:38:34Z"), at } });
  assert.equal(v.outside, 292);
  near(v.score, 86.46);
  near(v.each, 1.08);
  near(v.projected!.monthly, 20_032, 30);
  near(v.projected!.each, 22.8, 0.05);
  near(v.projected!.needed, 12_800, 60);
});

test("a shop younger than a day counts as a day old, and an old one by its last 30 days", () => {
  assert.deepEqual(paceOf({ mon: 100, opened: NOW - DAY / 24, at: NOW }), { days: 1, monthly: 3000, yearly: 36_000 });
  assert.deepEqual(paceOf({ mon: 100, opened: NOW - 30 * DAY, at: NOW }), { days: 30, monthly: 100, yearly: 1200 });
  assert.deepEqual(paceOf({ mon: 100, opened: NOW - 300 * DAY, at: NOW }), { days: 30, monthly: 100, yearly: 1200 });
});

test("no sales add nothing, and income nobody could read projects nothing", () => {
  const none = nftValue({ ...base, income: { mon: 0, opened: NOW - 9 * DAY, at: NOW } });
  assert.equal(none.projected!.income, 0);
  assert.equal(none.projected!.each, none.each);
  assert.equal(nftValue({ ...base, income: null }).projected, null);
});

test("a goal the treasury reaches by itself needs no sales", () => {
  assert.equal(nftValue({ ...base, treasury: 9000, income: { mon: 0, opened: NOW - DAY, at: NOW } }).projected!.needed, 0);
});

/* ───────────── what counts ───────────── */

const pay = (n: number, over: Partial<Payment> = {}): Payment => ({ tx: tx(n), log: 0, at: NOW - DAY, buyer: ANN.toLowerCase(), product: "spoints", wei: String(parseEther("100")), ...over });
const sum = (payments: Payment[], ads: string[] = []) => incomeOf(payments, { own: new Set([TEAM.toLowerCase()]), ads: new Set(ads), opened: NOW - 60 * DAY, at: NOW });

test("the team's own payments and those older than 30 days are left out", () => {
  const got = sum([pay(1), pay(2, { buyer: BOB.toLowerCase() }), pay(3), pay(4, { buyer: TEAM.toLowerCase() }), pay(5, { at: NOW - 30 * DAY }), pay(6, { at: NOW - 30 * DAY + 1 })]);
  assert.deepEqual([got.mon, got.payments, got.buyers], [400, 4, 2]);
  assert.deepEqual(sum([]), { mon: 0, payments: 0, buyers: 0, opened: NOW - 60 * DAY, at: NOW });
});

test("an advert counts once it is let on the board, and not when its MON goes back", async () => {
  const ad = (id: string, n: number, over: object) => kv().hset("billboard:ads", id, { id, wallet: "0x1", text: "", link: "", createdAt: 1, updatedAt: 1, state: "live", paid: { wallet: "0x1", tx: tx(n), log: 2, wei: "1", at: 1 }, ...over });
  await ad("on", 1, {});
  await ad("waiting", 2, { state: "paid" });
  await ad("refused", 3, { state: "refused" });
  await ad("returned", 4, { state: "refused", returnedAt: 5 });
  await ad("stray", 5, { state: "paid", orphan: "twice" });
  const ads = await paidAdverts();
  assert.deepEqual([...ads], [`${tx(1)}:2`]);
  const got = sum([1, 2, 3, 4, 5, 6].map((n) => pay(n, { product: "billboard", log: 2 })), [...ads]);
  assert.deepEqual([got.mon, got.payments], [100, 1]);
});

test("the setting takes a list of wallets and passes over anything else", () => {
  assert.deepEqual(teamWallets(`${ANN}, ${BOB.toLowerCase()} nonsense,0x12`), [ANN.toLowerCase(), BOB.toLowerCase()]);
  assert.deepEqual(teamWallets(""), []);
});

/* ───────────── reading Monad ───────────── */

const line = (buyer: Address, mon: string, { product = PRODUCT_ID.spoints as Hex, shop = SHOP as Address } = {}) => ({
  address: shop,
  topics: encodeEventTopics({ abi: shopAbi, eventName: "Bought", args: { buyer, product, ref: tx(9) } }),
  data: encodeAbiParameters([{ type: "uint256" }], [parseEther(mon)]),
});
type Tx = { at: number; logs: object[]; status?: Hex } | null;

/** a Monad server with these transactions, newest first, `size` on a page */
function monad(t: TestContext, txs: Record<Hex, Tx>, size = 1000) {
  const asked: string[] = [];
  const all = Object.keys(txs) as Hex[];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const calls = JSON.parse(String(init.body)) as { id: number; method: string; params: [Hex & { pageKey?: string }] }[];
    return Response.json(
      calls.map(({ id, method, params: [p] }) => {
        if (method === "eth_getTransactionReceipt") {
          asked.push(p);
          const known = txs[p];
          return { id, result: known && { status: known.status ?? "0x1", logs: known.logs } };
        }
        const from = Number(p.pageKey ?? 0);
        asked.push(`list ${from}`);
        const next = from + size < all.length ? { pageKey: String(from + size) } : {};
        return { id, result: { transfers: all.slice(from, from + size).map((hash) => ({ hash, metadata: { blockTimestamp: new Date(txs[hash]?.at ?? NOW).toISOString() } })), ...next } };
      }),
    );
  });
  return asked;
}
const shop = { address: SHOP, treasury: TREASURY };

test("each payment is read from its receipt, with its place in there", async (t) => {
  const other = { address: TREASURY, topics: [tx(1)], data: "0x" };
  monad(t, {
    [tx(1)]: { at: NOW - 1000, logs: [other, line(ANN, "85"), line(BOB, "300", { product: PRODUCT_ID.billboard })] },
    [tx(2)]: { at: NOW - 2000, logs: [line(ANN, "5", { shop: TREASURY }), line(ANN, "7", { product: tx(77) })] },
    [tx(3)]: { at: NOW - 3000, status: "0x0", logs: [line(ANN, "9")] },
  });
  const got = await readPayments(shop, {}, NOW);
  assert.deepEqual(got[tx(1)].map((p) => [p.log, p.buyer, p.product, p.wei, p.at]), [
    [1, ANN.toLowerCase(), "spoints", String(parseEther("85")), NOW - 1000],
    [2, BOB.toLowerCase(), "billboard", String(parseEther("300")), NOW - 1000],
  ]);
  assert.deepEqual([got[tx(2)], got[tx(3)]], [[], []], "another contract, an unknown product and a failed payment are no sales");
});

test("it reads on to the end of the window, and asks for no receipt twice", async (t) => {
  const txs = Object.fromEntries([1, 2, 3, 40, 50].map((days) => [tx(days), { at: NOW - days * DAY, logs: [line(ANN, "1")] }]));
  const asked = monad(t, txs, 2);
  const got = await readPayments(shop, { [tx(1)]: [pay(1)], [tx(99)]: [pay(99)] }, NOW);
  assert.deepEqual(Object.keys(got).sort(), [tx(1), tx(2), tx(3)], "one the chain no longer lists is forgotten");
  assert.deepEqual(asked, ["list 0", "list 2", tx(2), tx(3)]);
});

test("a payment whose receipt is missing makes the whole answer missing", async (t) => {
  monad(t, { [tx(1)]: { at: NOW, logs: [line(ANN, "1")] }, [tx(2)]: null });
  await assert.rejects(readPayments(shop, {}, NOW));
});

test("the payments are shared for a quarter of an hour, stand for three hours when Monad is silent, and then not at all", async (t) => {
  t.mock.method(console, "warn", () => {});
  let reads = 0;
  let down = false;
  const read = async () => {
    reads++;
    if (down) throw new Error("no answer");
    return { [tx(1)]: [pay(1)] };
  };
  const first = await savedPayments(shop, read);
  assert.deepEqual(await savedPayments(shop, read), first);
  assert.equal(reads, 1);
  const key = `shop:income:${SHOP.toLowerCase()}`;
  const age = (ms: number) => kv().set(key, { ...first, at: Date.now() - ms });
  down = true;
  await age(20 * 60_000);
  assert.deepEqual((await savedPayments(shop, read)).txs, first.txs);
  assert.equal(reads, 2);
  await age(3 * 3_600_000 + 1);
  await assert.rejects(savedPayments(shop, read));
  await kv().del(key);
  await assert.rejects(savedPayments(shop, read));
});
