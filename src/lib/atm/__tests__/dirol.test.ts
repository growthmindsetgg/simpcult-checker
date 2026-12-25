import test from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, parseAbiParameters, type Address, type Hex } from "viem";
import { atLeast, COINS, EXCHANGE, isCoin, leastOf, quoteQuery, rawAmount, readCall, readQuote, readSwap, swapQuery, type Coin } from "@/lib/atm/dirol";
import { offerIsFor, type Offer } from "@/lib/atm/swap";

const ME: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";
const NOW = Date.UTC(2026, 11, 24, 9);
const OUT = 1165694037117071497556n;

type Head = { start: bigint; coin: Address; out: Address; raw: bigint; least: bigint; route: bigint; to: Address; deadline: bigint; shareAbove: bigint };
/** a swap laid out the way Dirol lays its own out, with a stand-in for the route */
function call(part: Partial<Head> = {}): Hex {
  const h: Head = { start: 32n, coin: COINS.USDC.address, out: "0x0000000000000000000000000000000000000000", raw: 10_000_000n, least: leastOf(OUT), route: 256n, to: ME, deadline: BigInt(NOW / 1000 + 1200), shareAbove: 0n, ...part };
  const words = encodeAbiParameters(parseAbiParameters("uint256, address, address, uint256, uint256, uint256, address, uint256, uint256, uint256"), [h.start, h.coin, h.out, h.raw, h.least, h.route, h.to, h.deadline, h.shareAbove, 1n]);
  return `0x938bf18e${words.slice(2)}${"ab".repeat(320)}`;
}
const want = { coin: "USDC" as Coin, raw: 10_000_000n, to: ME };
const answer = (tx: object = {}) => ({
  chainId: 143,
  tokenIn: COINS.USDC.address,
  tokenOut: "0x3bd359c1119da7da1d913d1c4d2b7c461115433a",
  amountIn: "10000000",
  amountOut: String(OUT),
  priceImpactBps: 12,
  tx: { to: EXCHANGE.toLowerCase(), data: call(), value: "0", ...tx },
});

test("amounts: plain numbers within reach, nothing else", () => {
  assert.equal(rawAmount("10", "USDC"), 10_000_000n);
  assert.equal(rawAmount("0.000001", "AUSD"), 1n);
  assert.equal(rawAmount("10000", "USDC"), 10_000_000_000n);
  for (const bad of ["", "0", "0.0", "-1", "1e3", "1,000", " 1", ".5", "1.", "1.0000001", "10000.1", "99999", "1000000", "0x10", "NaN"]) assert.equal(rawAmount(bad, "USDC"), null, bad);
  assert.ok(isCoin("USDC") && !isCoin("toString") && !isCoin("MON"));
});

test("the questions name the coin, MON itself, and for a swap the wallet that gets it", () => {
  const zero = "0x0000000000000000000000000000000000000000";
  assert.equal(new URL(quoteQuery("USDC", 5n)).searchParams.get("tokenOut"), zero);
  const swap = new URL(swapQuery("AUSD", 5n, ME)).searchParams;
  assert.deepEqual([swap.get("tokenIn"), swap.get("tokenOut"), swap.get("amount"), swap.get("recipient"), swap.get("slippageBps")], [COINS.AUSD.address, zero, "5", ME, "50"]);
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
  assert.deepEqual(readQuote(real, "USDC", 10_000_000n), { out: 1165694037117071497556n, impact: 0 });
  assert.equal(readQuote(real, "AUSD", 10_000_000n), null);
  assert.equal(readQuote(real, "USDC", 1n), null);
  for (const wrong of [null, "x", {}, { ...real, chainId: 1 }, { ...real, amountOut: "0" }, { ...real, amountOut: 5 }, { ...real, amountOut: "-5" }, { ...real, tokenOut: "0x12" }, { ...real, priceImpactBps: undefined }, { ...real, priceImpactBps: "0" }, { ...real, priceImpactBps: NaN }])
    assert.equal(readQuote(wrong, "USDC", 10_000_000n), null);
});

test("a swap is read out of its own bytes, and anything that isn't the one asked for is refused", () => {
  assert.deepEqual(readCall(call(), want, NOW), { least: leastOf(OUT), until: NOW + 1_200_000 });
  const wrong: [string, unknown][] = [
    ["pays somebody else", call({ to: OTHER })],
    ["takes more", call({ raw: 10_000_001n })],
    ["takes another coin", call({ coin: COINS.AUSD.address })],
    ["gives wrapped MON", call({ out: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A" })],
    ["accepts nothing back", call({ least: 0n })],
    ["is laid out another way", call({ route: 288n })],
    ["is laid out another way", call({ start: 64n })],
    ["shares what comes back above a price", call({ shareAbove: OUT })],
    ["is too late", call({ deadline: BigInt(NOW / 1000) })],
    ["never ends", call({ deadline: 2n ** 255n })],
    ["is another function", call().replace("0x938bf18e", "0x095ea7b3")],
    ["is cut short", call().slice(0, 300)],
    ["is far too long", call() + "ab".repeat(40_000)],
    ["is half a byte", call() + "a"],
    ["is not bytes", "swap"],
    ["is missing", undefined],
  ];
  for (const [why, data] of wrong) assert.equal(readCall(data, want, NOW), null, why);
});

test("only a swap sent to the exchange, for coins alone, gets through", () => {
  assert.deepEqual(readSwap(answer(), want, NOW), { out: OUT, impact: 12, data: call() });
  for (const tx of [{ to: OTHER }, { to: "0x12" }, { to: undefined }, { value: "1" }, { value: "0x1" }, { data: call({ to: OTHER }) }]) assert.equal(readSwap(answer(tx), want, NOW), null);
  assert.equal(readSwap({ ...answer(), tx: undefined }, want, NOW), null);
  assert.equal(readSwap({ ...answer(), amountIn: "1" }, want, NOW), null);
});

test("raising the minimum changes that one number and nothing else", () => {
  const higher = atLeast(call(), OUT);
  assert.equal(higher, call({ least: OUT }));
  assert.equal(readCall(higher, want, NOW)?.least, OUT);
});

test("the browser checks the offer again, against what it asked for", () => {
  const offer: Offer = { coin: "USDC", raw: "10000000", to: ME, data: call(), out: String(OUT), least: String(leastOf(OUT)), impact: 0, fee: "1", until: 0 };
  assert.ok(offerIsFor(offer, want, NOW));
  assert.ok(offerIsFor(offer, { ...want, least: leastOf(OUT) }, NOW));
  assert.ok(!offerIsFor(offer, { ...want, least: OUT }, NOW), "less than was promised");
  assert.ok(!offerIsFor({ ...offer, least: String(OUT) }, want, NOW), "says one minimum and signs another");
  assert.ok(!offerIsFor({ ...offer, data: call({ to: OTHER }) }, want, NOW));
  assert.ok(!offerIsFor({ ...offer, raw: "1" }, want, NOW));
  assert.ok(!offerIsFor({ ...offer, out: "5" }, want, NOW));
  assert.ok(!offerIsFor({ ...offer, out: String(OUT * 2n) }, want, NOW), "a first offer that promises far less than it shows");
});
