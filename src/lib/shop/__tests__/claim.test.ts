import test from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, getAddress, type Address, type Hex, type TransactionReceipt } from "viem";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/** Handing over what was paid for: only from Monad's own receipt, only to the wallet that paid, only once. */
const { claim } = await import("@/lib/shop/server");
const { PRODUCT_ID, shopAbi, shopAddress } = await import("@/lib/shop/contract");
const { SALE, worth, NO_PERKS } = await import("@/lib/shop/prices");
const { store } = await import("@/lib/points/store");
const points = await import("@/lib/points");
const ads = await import("@/lib/billboard/ads");
const { gotLine } = await import("@/components/atm/words");

const MON = 10n ** 18n;
const treasury = getAddress(wallet(0x7ea));
const shop = { address: shopAddress(treasury), treasury };
const buyer = getAddress(wallet(0xb0b));
const other = getAddress(wallet(0xe11e));
const TX = `0x${"ab".repeat(32)}` as Hex;
const REF = `0x${"11".repeat(32)}` as Hex;
const AT = SALE.until - 86_400_000;
const DAY = 86_400_000;
const BLOCK = `0x${"b1".repeat(32)}` as Hex;

type Line = { from?: Address; buyer?: Address; product?: Hex; ref?: Hex; amount: bigint };
const chain = (lines: Line[], over: { status?: "success" | "reverted"; block?: bigint; final?: bigint; at?: number; none?: boolean; hash?: Hex; first?: number } = {}) => ({
  receipt: async () =>
    over.none
      ? null
      : ({
          status: over.status ?? "success",
          blockNumber: over.block ?? 100n,
          blockHash: over.hash ?? BLOCK,
          logs: lines.map((l, logIndex) => ({
            address: l.from ?? shop.address,
            topics: encodeEventTopics({ abi: shopAbi, eventName: "Bought", args: { buyer: l.buyer ?? buyer, product: l.product ?? PRODUCT_ID.spoints, ref: l.ref ?? REF } }),
            data: encodeAbiParameters([{ type: "uint256" }], [l.amount]),
            logIndex: (over.first ?? 0) + logIndex,
          })),
        } as unknown as TransactionReceipt),
  finalized: async () => over.final ?? 100n,
  block: async () => ({ hash: BLOCK, time: over.at ?? AT }),
});
const order = (over: Record<string, unknown> = {}) => store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), shop: shop.address, at: AT - 60_000, until: AT + 60_000, perks: NO_PERKS, ...over });
const refused = (code: string) => (e: unknown) => (e as { code?: string }).code === code;

test("a payment is handed over once, however often it is claimed", async () => {
  freshStores();
  await order();
  const c = chain([{ amount: 50n * MON }]);
  const first = await claim(buyer, TX, { shop, chain: c });
  assert.deepEqual(first, { status: "done", items: [{ product: "spoints", mon: 50, sPoints: 7_500 }], purse: { balance: 0, sPoints: 7_500 } });
  const all = await Promise.all([claim(buyer, TX, { shop, chain: c }), claim(buyer, TX.toUpperCase().replace("0X", "0x") as Hex, { shop, chain: c })]);
  for (const again of all) assert.deepEqual(again, first);
});

test("nothing before Monad has made it final", async () => {
  freshStores();
  await order();
  assert.deepEqual(await claim(buyer, TX, { shop, chain: chain([{ amount: MON }], { final: 99n }) }), { status: "pending" });
  assert.deepEqual(await claim(buyer, TX, { shop, chain: chain([], { none: true }) }), { status: "pending" });
  assert.deepEqual(await points.getPurse(buyer), { balance: 0, sPoints: 0 });
});

test("another wallet's payment, a failed one, and a receipt from any other contract give nothing", async () => {
  freshStores();
  await order();
  await assert.rejects(claim(other, TX, { shop, chain: chain([{ amount: 50n * MON }]) }), refused("other_wallet"));
  await assert.rejects(claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { status: "reverted" }) }), refused("failed_tx"));
  await assert.rejects(claim(buyer, TX, { shop, chain: chain([{ from: other, amount: 50n * MON }]) }), refused("not_a_purchase"));
  await assert.rejects(claim(buyer, TX, { shop, chain: chain([{ product: `0x${"22".repeat(32)}`, amount: 50n * MON }]) }), refused("not_a_purchase"));
  await assert.rejects(claim(buyer, TX, { shop: null, chain: chain([]) }), refused("not_a_purchase"));
  assert.deepEqual(await points.getPurse(buyer), { balance: 0, sPoints: 0 });
});

test("a payment to the shop its order named counts after the treasury has moved, and while no shop is open", async () => {
  const moved = { address: shopAddress(getAddress(wallet(0x7eb))), treasury: getAddress(wallet(0x7eb)) };
  for (const now of [moved, null]) {
    freshStores();
    const c = chain([{ amount: 50n * MON }]);
    // no order that names it: with no shop open that may change, against another shop it won't
    await assert.rejects(claim(buyer, TX, { shop: now, chain: c }), refused(now ? "not_a_purchase" : "shop_closed"));
    await order();
    const out = await claim(buyer, TX, { shop: now, chain: c });
    assert.ok(out.status === "done" && out.purse.sPoints === 7_500);
    // an order opens its own shop only: a look-alike contract that repeats the order's number gets nothing
    await assert.rejects(claim(buyer, `0x${"ef".repeat(32)}`, { shop: now, chain: chain([{ from: other, amount: 50n * MON }]) }), refused(now ? "not_a_purchase" : "shop_closed"));
  }
});

test("a receipt from a block that lost its place waits, and the same payment in its new block counts once", async () => {
  freshStores();
  await order();
  assert.deepEqual(await claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { hash: `0x${"b2".repeat(32)}` }) }), { status: "pending" });
  assert.deepEqual(await claim(buyer, TX, { shop, chain: chain([], { hash: `0x${"b2".repeat(32)}`, status: "reverted" }) }), { status: "pending" });
  for (const first of [0, 7]) await claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { first }) });
  assert.equal((await points.getPurse(buyer)).sPoints, 7_500);
});

test("two payments in one transaction are two purchases, and only the buyer's own count", async () => {
  freshStores();
  await order();
  const out = await claim(buyer, TX, { shop, chain: chain([{ amount: 10n * MON }, { buyer: other, amount: 5_000n * MON }, { amount: 50n * MON }]) });
  assert.ok(out.status === "done");
  assert.deepEqual(out.items.map((i) => i.sPoints), [750, 7_500]);
  assert.equal(out.purse.sPoints, 8_250);
});

test("a quote made in the sale stands for its half hour, bonuses included", async () => {
  freshStores();
  const perks = { holder: true, card: false, off: 15, offFor: "r3tards" };
  await order({ at: SALE.until - 60_000, until: SALE.until + 29 * 60_000, perks });
  const paid = (100n * MON * 85n) / 100n;
  const out = await claim(buyer, TX, { shop, chain: chain([{ amount: paid }], { at: SALE.until + 60_000 }) });
  assert.ok(out.status === "done");
  assert.equal(out.items[0].sPoints, worth(paid, perks, SALE.until - 60_000).total);
  assert.equal(out.items[0].sPoints, 11_000 + 5_500 + 2_750);
});

test("a late payment keeps the bonuses for a day, but not the sale; later, or with no order, it is the plain rate", async () => {
  const perks = { holder: true, card: true, off: 15, offFor: "r3tards" };
  const paid = 85n * MON;
  const at = SALE.until - 60_000;
  const got = async (landed: number, saved = true) => {
    freshStores();
    if (saved) await order({ at, until: at + 30 * 60_000, perks });
    const out = await claim(buyer, TX, { shop, chain: chain([{ amount: paid }], { at: landed }) });
    return out.status === "done" ? out.items[0].sPoints : null;
  };
  assert.equal(await got(at + 31 * 60_000), worth(paid, perks, SALE.until).total);
  assert.equal(await got(at + DAY), worth(paid, perks, SALE.until).total);
  assert.equal(await got(at + DAY + 1), worth(paid, NO_PERKS, SALE.until).total);
  assert.equal(await got(at, false), worth(paid, NO_PERKS, at).total);
});

test("an advert paid for after the board filled up is kept, and the buyer is told that it waits", async () => {
  freshStores();
  const line = { text: "Come and play the slots with us", link: "https://example.com" };
  const paid = (n: number) => ({ wallet: other, tx: `0x${String(n).repeat(64)}`, log: 0, wei: 10_000n * MON, price: 10_000n * MON, paidAt: AT - 1000 + n });
  const ad = await ads.saveDraft(buyer, line);
  await store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), shop: shop.address, at: AT, until: AT + 60_000, ad: ad.id, price: String(10_000n * MON) });
  let first = "";
  for (let i = 1; i <= 6; i++) {
    const a = await ads.saveDraft(`0x${String(i).repeat(40)}`, line);
    await ads.markPaid(a.id, paid(i));
    first ||= a.id;
  }
  const { endsAt } = await ads.approve(first);
  for (const again of [1, 2]) {
    const out = await claim(buyer, TX, { shop, chain: chain([{ product: PRODUCT_ID.billboard, amount: 10_000n * MON }]) });
    assert.ok(out.status === "done");
    assert.deepEqual(out.items, [{ product: "billboard", mon: 10_000, advert: "paid", wait: { from: endsAt } }], `time ${again}`);
    assert.match(gotLine(out), /paid for\. All 6 spots are taken, so it waits its turn\. A spot should open for it on .+ full 7 days\.$/);
  }
});

test("an advert takes its payment, too little is written down to send back", async () => {
  freshStores();
  const ad = await ads.saveDraft(buyer, { text: "Come and play the slots with us", link: "https://example.com" });
  await store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), shop: shop.address, at: AT, until: AT + 60_000, ad: ad.id, price: String(10_000n * MON) });
  const product = PRODUCT_ID.billboard;
  const advert = async (tx: Hex, ...amounts: bigint[]) => {
    const out = await claim(buyer, tx, { shop, chain: chain(amounts.map((amount) => ({ product, amount }))) });
    return out.status === "done" ? out.items.map((i) => i.advert) : null;
  };
  const cheap = `0x${"cd".repeat(32)}` as Hex;
  for (const again of [1, 2]) assert.deepEqual(await advert(cheap, 9_999n * MON + 1n, 99n * MON), ["short", "small"], `time ${again}`);
  assert.equal((await ads.listForReview()).waiting.filter((a) => a.id === ad.id).length, 0, "9,999 MON doesn't buy it");
  // two at once: the first one buys it, the second is a payment of its own
  for (const again of [1, 2]) assert.deepEqual(await advert(TX, 10_000n * MON, 12_000n * MON), ["paid", "twice"], `time ${again}`);
  const waiting = (await ads.listForReview()).waiting;
  assert.deepEqual(waiting.map((a) => [a.orphan, a.paid?.tx, a.paid?.log, a.paid?.wei]).sort(), [
    [undefined, TX, 0, String(10_000n * MON)],
    ["short", cheap, 0, String(9_999n * MON + 1n)],
    ["twice", TX, 1, String(12_000n * MON)],
  ]);
});
