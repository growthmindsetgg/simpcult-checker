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

const MON = 10n ** 18n;
const treasury = getAddress(wallet(0x7ea));
const shop = { address: shopAddress(treasury), treasury };
const buyer = getAddress(wallet(0xb0b));
const other = getAddress(wallet(0xe11e));
const TX = `0x${"ab".repeat(32)}` as Hex;
const REF = `0x${"11".repeat(32)}` as Hex;
const AT = SALE.until - 86_400_000;

type Line = { from?: Address; buyer?: Address; product?: Hex; ref?: Hex; amount: bigint };
const chain = (lines: Line[], over: { status?: "success" | "reverted"; block?: bigint; final?: bigint; at?: number; none?: boolean } = {}) => ({
  receipt: async () =>
    over.none
      ? null
      : ({
          status: over.status ?? "success",
          blockNumber: over.block ?? 100n,
          logs: lines.map((l, logIndex) => ({
            address: l.from ?? shop.address,
            topics: encodeEventTopics({ abi: shopAbi, eventName: "Bought", args: { buyer: l.buyer ?? buyer, product: l.product ?? PRODUCT_ID.spoints, ref: l.ref ?? REF } }),
            data: encodeAbiParameters([{ type: "uint256" }], [l.amount]),
            logIndex,
          })),
        } as unknown as TransactionReceipt),
  finalized: async () => over.final ?? 100n,
  time: async () => over.at ?? AT,
});
const order = (over: Record<string, unknown> = {}) => store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), at: AT - 60_000, until: AT + 60_000, perks: NO_PERKS, ...over });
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
  await assert.rejects(claim(buyer, TX, { shop: null, chain: chain([{ amount: 50n * MON }]) }), refused("shop_closed"));
  assert.deepEqual(await points.getPurse(buyer), { balance: 0, sPoints: 0 });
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

test("an advert takes its payment, too little is written down to send back", async () => {
  freshStores();
  const ad = await ads.saveDraft(buyer, { text: "Come and play the slots with us", link: "https://example.com" });
  await store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), at: AT, until: AT + 60_000, ad: ad.id });
  const short = await claim(buyer, `0x${"cd".repeat(32)}`, { shop, chain: chain([{ product: PRODUCT_ID.billboard, amount: 9_999n * MON }]) });
  assert.ok(short.status === "done");
  assert.equal((await ads.listForReview()).waiting.filter((a) => a.id === ad.id).length, 0, "9,999 MON doesn't buy it");
  await claim(buyer, TX, { shop, chain: chain([{ product: PRODUCT_ID.billboard, amount: 10_000n * MON }]) });
  const waiting = (await ads.listForReview()).waiting;
  assert.equal(waiting.filter((a) => a.id === ad.id && a.paid?.tx === TX).length, 1);
  assert.equal(waiting.filter((a) => a.orphan === "lost").length, 1);
});
