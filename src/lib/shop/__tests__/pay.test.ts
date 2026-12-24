import test from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { payIsFor, PRODUCT_ID, shopAbi } from "../pay";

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
