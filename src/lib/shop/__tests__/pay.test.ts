import test from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { asGoodAs, payIsFor, PRODUCT_ID, shopAbi, type Deal } from "../pay";
import { NO_PERKS, OFFER, priceOf, worth } from "../prices";

/** The last look before the wallet opens: only the payment that was asked for gets through. */
const shop = `0x${"5a".repeat(20)}` as Address;
const other = `0x${"0b".repeat(20)}` as Address;
const REF = `0x${"11".repeat(32)}` as Hex;
const buy = (product: Hex) => encodeFunctionData({ abi: shopAbi, functionName: "buy", args: [product, REF] });

test("the payment that was asked for", () => {
  assert.ok(payIsFor({ to: shop, data: buy(PRODUCT_ID.spoints) }, { shop, product: "spoints" }));
  assert.ok(payIsFor({ to: shop, data: buy(PRODUCT_ID.billboard) }, { shop, product: "billboard" }));
});

test("anything else is stopped", () => {
  const want = { shop, product: "spoints" } as const;
  const good = buy(PRODUCT_ID.spoints);
  for (const [why, tx] of Object.entries({
    "another address": { to: other, data: good },
    "another product": { to: shop, data: buy(PRODUCT_ID.billboard) },
    "a product nobody sells": { to: shop, data: buy(REF) },
    "more behind it": { to: shop, data: `${good}00` as Hex },
    "cut short": { to: shop, data: good.slice(0, -2) as Hex },
    "nothing": { to: shop, data: "0x" as Hex },
    "a permission": { to: shop, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [other, 1n] }) },
    "no address": { to: "0x" as Address, data: good },
  }))
    assert.equal(payIsFor(tx, want), false, why);
});

/** 100 MON at a given moment, as the page shows it and the server quotes it */
const deal = (at: number): Deal => {
  const price = priceOf(100, NO_PERKS);
  const { total, points } = worth(price, NO_PERKS, at);
  return { price, total, points };
};

test("a quote as good as the page showed, or better, goes to the wallet", () => {
  const shown = deal(OFFER.until - 1);
  assert.deepEqual([shown.total, shown.points], [16_500, 16_500]);
  assert.ok(asGoodAs(shown, shown));
  assert.ok(asGoodAs({ price: shown.price - 1n, total: shown.total + 1, points: shown.points + 1 }, shown));
  // the page was loaded before the offer began, or shows an advert: no Points were promised
  assert.ok(asGoodAs(shown, { ...shown, points: 0 }));
  assert.ok(asGoodAs({ price: 5n, total: 0, points: 0 }, { price: 5n, total: 0, points: 0 }));
});

test("a dearer quote, or one with fewer sPoints or fewer Points, never does", () => {
  const shown = deal(OFFER.until - 1);
  for (const [why, quote] of Object.entries({
    "dearer": { ...shown, price: shown.price + 1n },
    "one sPoint fewer": { ...shown, total: shown.total - 1 },
    "one Point fewer": { ...shown, points: shown.points - 1 },
    "no Points at all": { ...shown, points: 0 },
    "the offer ended while the page was open": deal(OFFER.until),
    "cheaper, with more sPoints, and no Points": { price: shown.price / 2n, total: shown.total * 2, points: 0 },
  }))
    assert.equal(asGoodAs(quote, shown), false, why);
});
