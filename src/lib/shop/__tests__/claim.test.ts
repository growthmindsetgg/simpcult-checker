import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, getAddress, type Address, type Hex, type TransactionReceipt } from "viem";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/** Handing over what was paid for: only from Monad's own receipt, only to the wallet that paid, only once. */
const shopServer = await import("@/lib/shop/server");
const { PRODUCT_ID, shopAbi, shopAddress } = await import("@/lib/shop/contract");
const { OFFER, QUOTE_MS, SALE, worth, NO_PERKS } = await import("@/lib/shop/prices");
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

/** what the site remembers of a payment it handed over */
const doneKey = (tx: string, who = buyer) => `shop:done:${tx.toLowerCase()}:${who.toLowerCase()}`;
/** claimed as if the site had forgotten that it handed this over: worked through from the start each time */
const claim: typeof shopServer.claim = async (who, tx, from) => {
  await store().del(doneKey(tx, getAddress(who)));
  return shopServer.claim(who, tx, from);
};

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
/** a purchase during the Christmas double: as many Points as sPoints, each on its own balance */
const both = (mon: number, n: number) => ({ status: "done", items: [{ product: "spoints", mon, sPoints: n, points: n }], purse: { balance: n, sPoints: n } });
const entries = async () => (await points.ledger(buyer, 10)).map((e) => [e.reason, e.amount]).sort();

test("a payment is handed over once, however often it is claimed", async () => {
  freshStores();
  await order();
  const c = chain([{ amount: 50n * MON }]);
  const first = await claim(buyer, TX, { shop, chain: c });
  assert.deepEqual(first, both(50, 7_500));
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
  assert.deepEqual(out.items.map((i) => i.points), [750, 7_500], "each brings its own Points");
  assert.equal(out.purse.balance, 8_250);
  assert.deepEqual(await points.getPurse(other), { balance: 0, sPoints: 0 });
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
    assert.equal(await store().get(doneKey(TX)), null, "how long it waits changes, so the answer isn't kept");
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

/* ───────────── asked for again and again ───────────── */

/** counts the keys that are read, and the bookings that are tried */
function counted(pts: ReturnType<typeof freshStores>["pts"]) {
  const n = { keys: 0, applies: () => pts.applies };
  const mget = pts.mget.bind(pts);
  const get = pts.get.bind(pts);
  pts.mget = async <T>(keys: string[]) => ((n.keys += keys.length), mget<T>(keys));
  pts.get = async <T>(key: string) => (n.keys++, get<T>(key));
  return n;
}
const many = (n: number, line: Omit<Line, "ref">): Line[] => Array.from({ length: n }, (_, i) => ({ ...line, ref: `0x${(i + 1).toString(16).padStart(64, "0")}` as Hex }));

test("a payment that was handed over is remembered: asked for again, one look-up answers, with today's balance", async () => {
  const { pts } = freshStores();
  await order();
  const lines = [{ amount: 50n * MON }, ...many(40, { amount: MON })];
  const first = await shopServer.claim(buyer, TX, { shop, chain: chain(lines) });
  assert.ok(first.status === "done" && first.items.length === 41);
  await points.creditSPoints(buyer, 5, "something-else");
  const n = counted(pts);
  const tried = pts.applies;
  for (const tx of [TX, TX.toUpperCase().replace("0X", "0x") as Hex]) {
    const again = await shopServer.claim(buyer, tx, { shop, chain: chain(lines) });
    assert.deepEqual(again, { ...first, purse: { ...first.purse, sPoints: first.purse.sPoints + 5 } });
  }
  assert.equal(pts.applies, tried, "nothing is booked, or tried");
  assert.equal(n.keys, 2, "one key each time, and no orders");
});

test("only what was handed over in full is remembered", async () => {
  const { pts } = freshStores();
  await order();
  const kept = () => store().get(doneKey(TX));
  const c = chain([{ amount: 50n * MON }]);
  await shopServer.claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { final: 99n }) });
  assert.equal(await kept(), null, "not final yet");
  await assert.rejects(shopServer.claim(buyer, TX, { shop, chain: chain([{ from: other, amount: 50n * MON }]) }), refused("not_a_purchase"));
  assert.equal(await kept(), null, "not a payment to us");
  breakPoints(pts, false);
  await assert.rejects(shopServer.claim(buyer, TX, { shop, chain: c }), /simulated/);
  assert.equal(await kept(), null, "the Points are still missing");
  assert.deepEqual(await shopServer.claim(buyer, TX, { shop, chain: c }), both(50, 7_500));
  assert.deepEqual(await kept(), [{ product: "spoints", mon: 50, sPoints: 7_500, points: 7_500 }]);
  // it is the buyer's: another wallet still hears whose payment it is
  await assert.rejects(shopServer.claim(other, TX, { shop, chain: c }), refused("other_wallet"));
});

test("a payment is handed over even if it can't be remembered", async () => {
  const { pts } = freshStores();
  await order();
  const set = pts.set.bind(pts);
  pts.set = async (key, ...rest) => {
    if (key.startsWith("shop:done:")) throw new Error("simulated redis timeout");
    return set(key, ...rest);
  };
  for (const again of [1, 2]) assert.deepEqual(await shopServer.claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }]) }), both(50, 7_500), `time ${again}`);
});

test("what the receipt alone can refuse never reaches the database", async () => {
  const { pts } = freshStores();
  const n = counted(pts);
  await assert.rejects(shopServer.claim(other, TX, { shop, chain: chain(many(300, { amount: 50n * MON })) }), refused("other_wallet"));
  await assert.rejects(shopServer.claim(other, TX, { shop, chain: chain(many(300, { from: other, amount: 50n * MON })) }), refused("other_wallet"));
  await assert.rejects(shopServer.claim(buyer, TX, { shop, chain: chain([]) }), refused("not_a_purchase"));
  await assert.rejects(shopServer.claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { status: "reverted" }) }), refused("failed_tx"));
  assert.equal((await shopServer.claim(buyer, TX, { shop, chain: chain([{ amount: 50n * MON }], { final: 99n }) })).status, "pending");
  assert.equal(n.keys, 0);
});

test("lines of a contract nobody was sent to are not all looked up", async () => {
  const { pts } = freshStores();
  const n = counted(pts);
  await assert.rejects(shopServer.claim(buyer, TX, { shop, chain: chain(many(3_000, { from: other, amount: 50n * MON })) }), refused("not_a_purchase"));
  assert.equal(n.keys, 101);
});

test("a bundle is handed over whole, however many payments are in it", async () => {
  const lines = many(150, { amount: MON });
  freshStores();
  const out = await claim(buyer, TX, { shop, chain: chain([...many(200, { from: other, amount: MON }), ...lines]) });
  assert.ok(out.status === "done" && out.items.length === 150);
  // the same at a shop the treasury has left since
  freshStores();
  for (const l of lines) await store().set(`shop:o:${l.ref}`, { wallet: buyer.toLowerCase(), shop: shop.address, at: AT - 60_000, until: AT + 60_000, perks: NO_PERKS });
  const moved = { address: shopAddress(getAddress(wallet(0x7eb))), treasury: getAddress(wallet(0x7eb)) };
  const late = await claim(buyer, TX, { shop: moved, chain: chain(lines) });
  assert.ok(late.status === "done" && late.items.length === 150);
  assert.deepEqual(late.purse, out.purse);
});

test("asked twice at the same moment, one hand-over answers both", async () => {
  freshStores();
  await order();
  const c = chain([{ amount: 50n * MON }]);
  let read = 0;
  const slow = { ...c, receipt: async () => (read++, c.receipt()) };
  const all = await Promise.all([1, 2, 3].map(() => shopServer.claimShared(buyer, TX, { shop, chain: slow })));
  for (const out of all) assert.deepEqual(out, both(50, 7_500));
  assert.equal(read, 1);
  // one that failed is not held against the next one
  const down = { ...c, receipt: async () => Promise.reject(new Error("down")) };
  const TX2 = `0x${"cd".repeat(32)}` as Hex;
  for (const no of await Promise.allSettled([1, 2].map(() => shopServer.claimShared(buyer, TX2, { shop, chain: down })))) assert.ok(no.status === "rejected" && refused("chain_unavailable")(no.reason));
  assert.equal((await shopServer.claimShared(buyer, TX2, { shop, chain: c })).status, "done");
});

/* ───────────── the Christmas double: as many Points as sPoints ───────────── */

test("two claims of a new payment at the same moment bring the sPoints and the Points once", async () => {
  freshStores();
  await order();
  const c = chain([{ amount: 50n * MON }]);
  for (const out of await Promise.all([1, 2, 3].map(() => claim(buyer, TX, { shop, chain: c })))) assert.deepEqual(out, both(50, 7_500));
  assert.deepEqual(await entries(), [["shop:bonus", 7_500], ["shop:spoints", 7_500]]);
});

test("claimed again a year later, a payment still adds nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: AT });
  freshStores();
  await order();
  const c = chain([{ amount: 50n * MON }]);
  // a game's receipts are kept for 30 days, a purchase's for ever
  for (const days of [0, 31, 400]) {
    t.mock.timers.setTime(AT + days * DAY);
    assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), both(50, 7_500), `${days} days later`);
  }
});

/** the Points fail once: nothing was written down, or it was and only the answer got lost */
function breakPoints(pts: ReturnType<typeof freshStores>["pts"], written: boolean) {
  const apply = pts.apply.bind(pts);
  let broke = false;
  pts.apply = async (a) => {
    if (broke || JSON.parse(a.entry).reason !== "shop:bonus") return apply(a);
    broke = true;
    if (written) await apply(a);
    throw new Error("simulated redis timeout");
  };
}

test("a claim that broke off between the two is finished by the next one, with only what is missing", async () => {
  for (const written of [false, true]) {
    const { pts } = freshStores();
    breakPoints(pts, written);
    await order();
    const c = chain([{ amount: 50n * MON }]);
    await assert.rejects(claim(buyer, TX, { shop, chain: c }), /simulated/);
    assert.deepEqual(await points.getPurse(buyer), { balance: written ? 7_500 : 0, sPoints: 7_500 });
    for (const again of [1, 2]) assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), both(50, 7_500), `time ${again}`);
    assert.deepEqual(await entries(), [["shop:bonus", 7_500], ["shop:spoints", 7_500]]);
  }
  // no sPoints, no Points: the first of the two failed
  const { pts } = freshStores();
  pts.failCredits = 1;
  await order();
  const c = chain([{ amount: 50n * MON }]);
  await assert.rejects(claim(buyer, TX, { shop, chain: c }), /simulated/);
  assert.deepEqual(await points.getPurse(buyer), { balance: 0, sPoints: 0 });
  assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), both(50, 7_500));
});

test("sPoints handed out by a version of the site without the offer: handed in again, the missing Points are added", async () => {
  freshStores();
  await order();
  // what 0.9.12 wrote down for 50 MON
  await points.creditSPoints(buyer, 7_500, `shop:${TX}:0`, { mon: 50 });
  const c = chain([{ amount: 50n * MON }]);
  for (const again of [1, 2]) assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), both(50, 7_500), `time ${again}`);
});

test("finished after its order ran out, the Points still match the sPoints that had arrived", async () => {
  const { pts } = freshStores();
  breakPoints(pts, false);
  await order({ perks: { ...NO_PERKS, holder: true } });
  const c = chain([{ amount: 50n * MON }]);
  await assert.rejects(claim(buyer, TX, { shop, chain: c }), /simulated/);
  await store().del(`shop:o:${REF}`);
  assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), both(50, 5_000 + 2_500 + 1_250));
});

/** [sPoints, Points] for 100 MON quoted at `quoted` (null: no order), paid at `paid` and handed in at `now` */
function hundred(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: OFFER.from });
  return async (quoted: number | null, paid: number, now = paid) => {
    freshStores();
    t.mock.timers.setTime(now);
    if (quoted !== null) await order({ at: quoted, until: quoted + QUOTE_MS });
    const out = await claim(buyer, TX, { shop, chain: chain([{ amount: 100n * MON }], { at: paid }) });
    assert.ok(out.status === "done");
    const [{ sPoints, points: extra }] = out.items;
    assert.deepEqual(out.purse, { balance: extra ?? 0, sPoints });
    return [sPoints, extra];
  };
}

test("a quote made before the end keeps its Points for its half hour, and not a second longer", async (t) => {
  const got = hundred(t);
  const quoted = OFFER.until - 1_000;
  assert.deepEqual(await got(quoted, OFFER.until), [16_500, 16_500]);
  assert.deepEqual(await got(quoted, quoted + QUOTE_MS), [16_500, 16_500]);
  assert.deepEqual(await got(quoted, quoted + QUOTE_MS + 1_000), [11_000, undefined]);
  // no order: the payment's own time decides
  assert.deepEqual(await got(null, OFFER.until - 1_000), [16_500, 16_500]);
  assert.deepEqual(await got(null, OFFER.until), [11_000, undefined]);
  assert.deepEqual(await got(OFFER.until, OFFER.until + 60_000), [11_000, undefined]);
});

test("a payment from before the start brings no Points, however late it is handed in", async (t) => {
  const got = hundred(t);
  const paid = OFFER.from - 1_000;
  for (const quoted of [null, paid - 60_000, paid - 2 * DAY])
    for (const now of [paid, OFFER.from + 3_600_000, OFFER.from + 3 * DAY]) assert.deepEqual(await got(quoted, paid, now), [16_500, undefined], `quoted ${quoted}, handed in ${now}`);
});

test("a payment made after the start brings them, also with a quote from just before it", async (t) => {
  const got = hundred(t);
  const quoted = OFFER.from - 60_000;
  for (const paid of [OFFER.from, quoted + QUOTE_MS, quoted + QUOTE_MS + 1_000]) assert.deepEqual(await got(quoted, paid), [16_500, 16_500], `paid ${paid}`);
});

test("a payment made while it ran brings them, also when it is handed in long after the end", async (t) => {
  const got = hundred(t);
  const paid = OFFER.until - DAY;
  for (const quoted of [paid - 60_000, null]) for (const days of [2, 30, 400]) assert.deepEqual(await got(quoted, paid, paid + days * DAY), [16_500, 16_500], `${days} days later`);
});

test("a payment for an advert brings no Points, and takes none from the sPoints beside it", async () => {
  freshStores();
  const ad = await ads.saveDraft(buyer, { text: "Come and play the slots with us", link: "https://example.com" });
  await store().set(`shop:o:${REF}`, { wallet: buyer.toLowerCase(), shop: shop.address, at: AT, until: AT + 60_000, ad: ad.id, price: String(10_000n * MON) });
  const advert = { product: PRODUCT_ID.billboard, amount: 10_000n * MON };
  const out = await claim(buyer, TX, { shop, chain: chain([advert]) });
  assert.deepEqual(out, { status: "done", items: [{ product: "billboard", mon: 10_000, advert: "paid" }], purse: { balance: 0, sPoints: 0 } });
  const two = await claim(buyer, `0x${"cd".repeat(32)}`, { shop, chain: chain([{ ...advert, amount: 5n * MON }, { ref: `0x${"33".repeat(32)}`, amount: 10n * MON }]) });
  assert.ok(two.status === "done");
  assert.deepEqual(two.items, [{ product: "billboard", mon: 5, advert: "small" }, { product: "spoints", mon: 10, sPoints: 750, points: 750 }]);
  assert.deepEqual(two.purse, { balance: 750, sPoints: 750 });
});

test("the line under a purchase names both amounts, and only the sPoints when no Points came", async () => {
  const line = async (at: number, ...amounts: bigint[]) => {
    freshStores();
    const out = await claim(buyer, TX, { shop, chain: chain(amounts.map((amount) => ({ amount })), { at }) });
    assert.ok(out.status === "done");
    return gotLine(out);
  };
  const during = await line(OFFER.from, 100n * MON);
  assert.match(during, /\b16,500 sPoints\b/);
  assert.match(during, /\b16,500 Points\b/);
  const two = await line(OFFER.from, 100n * MON, 10n * MON);
  assert.match(two, /\b17,250 sPoints\b/);
  assert.match(two, /\b17,250 Points\b/);
  const after = await line(OFFER.until, 100n * MON);
  assert.match(after, /\b11,000 sPoints\b/);
  assert.doesNotMatch(after, /\bPoints\b/);
});

test("slot spins: 40 for each 99 MON, once per payment, with no sPoints or Points", async () => {
  freshStores();
  const { spinsLeft } = await import("@/lib/server/spinbank");
  const spins = PRODUCT_ID.spins;
  const c = chain([{ product: spins, amount: 99n * MON }]);
  const got = { status: "done", items: [{ product: "spins", mon: 99, spins: 40 }], purse: { balance: 0, sPoints: 0 } };
  assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), got);
  assert.deepEqual(await claim(buyer, TX, { shop, chain: c }), got, "asked again: the same answer");
  assert.equal(await spinsLeft(buyer), 40, "and the same forty");
  const next = `0x${"cd".repeat(32)}` as Hex;
  await claim(buyer, next, { shop, chain: chain([{ product: spins, amount: 99n * MON }]) });
  assert.equal(await spinsLeft(buyer), 80, "a second payment adds forty more");
  await claim(other, next, { shop, chain: chain([{ product: spins, amount: 99n * MON }]) }).catch(() => {});
  assert.equal(await spinsLeft(other), 0, "another wallet's payment gives nothing");
});
