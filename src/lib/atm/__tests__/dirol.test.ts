import test from "node:test";
import assert from "node:assert/strict";
import { COINS, isCoin, quoteQuery, rawAmount, readQuote, swapUrl } from "@/lib/atm/dirol";

test("amounts: plain numbers within reach, nothing else", () => {
  assert.equal(rawAmount("10", "USDC"), 10_000_000n);
  assert.equal(rawAmount("0.000001", "AUSD"), 1n);
  assert.equal(rawAmount("1000000", "USDC"), 1_000_000_000_000n);
  for (const bad of ["", "0", "0.0", "-1", "1e3", "1,000", " 1", ".5", "1.", "1.0000001", "1000000.1", "9999999", "0x10", "NaN"]) assert.equal(rawAmount(bad, "USDC"), null, bad);
  assert.ok(isCoin("USDC") && !isCoin("toString") && !isCoin("MON"));
});

test("the link and the question name the coin and MON itself", () => {
  const zero = "0x0000000000000000000000000000000000000000";
  assert.equal(swapUrl("AUSD"), `https://dex.dirol.io/swap?fromToken=${COINS.AUSD.address}&toToken=${zero}`);
  assert.equal(new URL(quoteQuery("USDC", 5n)).searchParams.get("tokenOut"), zero);
});

test("only an answer to the question that was asked counts", () => {
  // Dirol's real answer to 10 USDC, 2026-12-24
  const real = {
    chainId: 143,
    tokenIn: "0x754704bc059f8c67012fed69bc8a327a5aafb603",
    tokenOut: "0x3bd359c1119da7da1d913d1c4d2b7c461115433a",
    amountIn: "10000000",
    amountOut: "1165694037117071497556",
    priceImpactBps: 0,
  };
  assert.equal(readQuote(real, "USDC", 10_000_000n), 1165694037117071497556n);
  assert.equal(readQuote(real, "AUSD", 10_000_000n), null);
  assert.equal(readQuote(real, "USDC", 1n), null);
  for (const wrong of [null, "x", {}, { ...real, chainId: 1 }, { ...real, amountOut: "0" }, { ...real, amountOut: 5 }, { ...real, amountOut: "-5" }, { ...real, tokenOut: "0x12" }])
    assert.equal(readQuote(wrong, "USDC", 10_000_000n), null);
});
