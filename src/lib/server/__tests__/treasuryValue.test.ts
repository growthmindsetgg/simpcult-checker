import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, parseEther, type Address } from "viem";
import { FULL_POOL_MON, LEAST_POOL_MON, pools, soundPrices, valueOf, WMON, type Coin, type Held } from "../treasuryValue";

// made-up coins and collections
const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "a")}`);
const coin = (n: number, decimals = 18): Coin => ({ name: `Coin ${n}`, ticker: `C${n}`, address: at(n), decimals });
const [one, two] = [coin(1), coin(2)];
const apes = { name: "Apes", address: at(100) };
const cats = { name: "Cats", address: at(101) };
const nothing: Held = { mon: 0n, wmon: 0n, coins: [], nfts: [] };
const prices = (...list: [Address, bigint][]) => new Map(list.map(([a, p]) => [a.toLowerCase(), p]));

const pair = (over: Record<string, unknown> = {}) => ({
  chainId: "monad",
  dexId: "some-dex",
  baseToken: { address: one.address, name: "Coin 1", symbol: "C1" },
  quoteToken: { address: WMON, name: "Wrapped MON", symbol: "WMON" },
  priceNative: "0.05",
  priceUsd: "0.001",
  liquidity: { usd: 20_000, base: 20_000_000, quote: 1_000_000 },
  ...over,
});
const priceOf = (answer: unknown, c = one) => pools(answer, [one, two]).get(c.address.toLowerCase())?.price;

test("rows and total: MON, wrapped MON, coins and NFTs add up to the last wei", () => {
  const v = valueOf(
    {
      mon: parseEther("1000") + 1n,
      wmon: parseEther("50"),
      coins: [{ coin: one, amount: parseEther("200") }, { coin: two, amount: parseEther("3000") }],
      nfts: [{ collection: apes, count: 3n, ids: ["1", "2", "9"] }],
    },
    prices([one.address, parseEther("0.5")], [two.address, parseEther("0.25")], [apes.address, parseEther("40")]),
  );
  assert.deepEqual(v.coins.map((c) => [c.ticker, c.value]), [["C2", String(parseEther("750"))], ["C1", String(parseEther("100"))]], "the biggest first");
  assert.deepEqual([v.nfts[0].count, v.nfts[0].price, v.nfts[0].value], [3, String(parseEther("40")), String(parseEther("120"))]);
  assert.deepEqual(v.nfts[0].ids, ["1", "2", "9"]);
  assert.equal(v.total, String(parseEther("2020") + 1n));
  assert.deepEqual(v.split, { coins: String(parseEther("1900") + 1n), nfts: String(parseEther("120")) }, "the two parts make the total");
  assert.deepEqual(v.unpriced, { coins: 0, nfts: 0 });
});

test("sums stay exact far past what a normal number can hold", () => {
  const mon = 123_456_789_012_345_678_901_234_567_890n;
  const v = valueOf({ ...nothing, mon, coins: [{ coin: one, amount: 987_654_321_098_765_432_109_876_543n }] }, prices([one.address, 1_000_000_000_000_000_001n]));
  assert.equal(v.total, String(mon + 987_654_321_098_765_432_109_876_543n + 987_654_321n));
});

test("a coin with other decimals is valued by whole coins", () => {
  const six = coin(6, 6);
  assert.equal(valueOf({ ...nothing, coins: [{ coin: six, amount: 2_500_000n }] }, prices([six.address, parseEther("4")])).total, String(parseEther("10")));
});

test("no price: the row stays, says null and not 0, and is counted as left out of the total", () => {
  const v = valueOf(
    { mon: parseEther("5"), wmon: 0n, coins: [{ coin: one, amount: 1n }, { coin: two, amount: parseEther("10") }], nfts: [{ collection: apes, count: 2n, ids: [] }, { collection: cats, count: 1n, ids: ["7"] }] },
    prices([two.address, parseEther("1")]),
  );
  assert.deepEqual(v.coins.map((c) => [c.ticker, c.value]), [["C2", String(parseEther("10"))], ["C1", null]], "unpriced ones last");
  assert.deepEqual(v.nfts.map((n) => [n.name, n.price, n.value]), [["Apes", null, null], ["Cats", null, null]]);
  assert.equal(v.total, String(parseEther("15")));
  assert.deepEqual(v.unpriced, { coins: 1, nfts: 3 });
});

test("an empty treasury is no rows and 0 MON", () => {
  const v = valueOf({ ...nothing, coins: [{ coin: one, amount: 0n }], nfts: [{ collection: apes, count: 0n, ids: [] }] }, new Map());
  assert.deepEqual(v, { mon: "0", wmon: "0", coins: [], nfts: [], total: "0", split: { coins: "0", nfts: "0" }, unpriced: { coins: 0, nfts: 0 } });
});

test("the pool price is read exactly, from the pool with the most MON in it", () => {
  assert.equal(priceOf([pair()]), parseEther("0.05"));
  const deep = pair({ priceNative: "0.0123456789", liquidity: { usd: 1, base: 200_000_000, quote: 2_500_000 } });
  const dollars = pair({ priceNative: "0.09", liquidity: { usd: 900_000_000, base: 5_000_000, quote: 450_000 } });
  assert.equal(priceOf([pair(), deep, dollars]), parseEther("0.0123456789"), "MON in the pool decides, not the dollar figure");
  assert.equal(priceOf([pair({ baseToken: { address: one.address.toLowerCase() } })]), parseEther("0.05"), "however the address is written");
});

test("a pool listed the other way round (MON first, as USDC's is) gives the same price, by the MON in it", () => {
  // the live USDC pool of 2026-12-24: a MON costs 0.008625 USDC
  const usdc = pair({ baseToken: { address: WMON }, quoteToken: { address: one.address }, priceNative: "0.008625", liquidity: { base: 33_947_886, quote: 190_703 } });
  const [found] = [pools([usdc], [one, two]).get(one.address.toLowerCase())!];
  assert.equal(found.price, 10n ** 36n / parseEther("0.008625"));
  assert.ok(found.price > parseEther("115.9") && found.price < parseEther("116"));
  assert.equal(found.depth, 33_947_886);
  assert.equal(priceOf([usdc, pair()]), found.price, "the deeper of the two decides");
  assert.equal(priceOf([{ ...usdc, liquidity: { base: LEAST_POOL_MON - 1, quote: 1e9 } }]), undefined, "thin in MON, however much of the coin is in it");
  assert.equal(priceOf([{ ...usdc, priceNative: "115.9" }]), undefined, "a price the wrong way round doesn't agree with the pool");
  assert.equal(priceOf([{ ...usdc, priceNative: "0" }]), undefined);
  assert.equal(pools([pair({ baseToken: { address: WMON }, quoteToken: { address: WMON } })], [one, two]).size, 0);
});

test("a bitcoin, at millions of MON each, has a price too", () => {
  assert.equal(priceOf([pair({ priceNative: "5588249", liquidity: { base: 0.0716, quote: 400_096 } })]), parseEther("5588249"));
});

test("junk is ignored: other coins, other chains, pools against another coin", () => {
  assert.equal(pools([pair({ baseToken: { address: at(999), symbol: "C1" } })], [one, two]).size, 0, "same ticker, not our coin");
  assert.equal(priceOf([pair({ chainId: "ethereum" })]), undefined);
  assert.equal(priceOf([pair({ quoteToken: { address: at(998), symbol: "MON" } })]), undefined, "a fake MON");
});

test("thin and lopsided pools are ignored", () => {
  assert.equal(priceOf([pair({ liquidity: { usd: 9e9, base: 1e6, quote: LEAST_POOL_MON - 1 } })]), undefined);
  assert.equal(priceOf([pair({ liquidity: { usd: 9e9, base: 1, quote: 1_000_000 } })]), undefined, "price says one thing, the pool another");
  assert.equal(priceOf([pair({ priceNative: "999", liquidity: { usd: 9e9, base: 20_000_000, quote: 1_000_000 } })]), undefined);
  for (const liquidity of [undefined, null, 5, {}, { base: 20_000_000 }, { base: "20000000", quote: "1000000" }, { base: NaN, quote: NaN }, { base: 1, quote: Infinity }])
    assert.equal(priceOf([pair({ liquidity })]), undefined, JSON.stringify(liquidity));
});

test("silly prices are refused", () => {
  for (const priceNative of ["0", "0.0", "-0.05", "NaN", "Infinity", "1e5", "5e-2", "", " 0.05", "0x1", "1,000", ".5", "5.", "9".repeat(40), 0.05, null, undefined, {}, ["0.05"]])
    assert.equal(priceOf([pair({ priceNative })]), undefined, String(priceNative));
  assert.equal(priceOf([pair({ priceNative: "200000000", liquidity: { base: 1, quote: 200_000_000 } })]), undefined, "over the cap, though the pool agrees");
  assert.equal(priceOf([pair({ priceNative: "0.0000000000000000001", liquidity: { base: 1e25, quote: 1_000_000 } })]), undefined, "too small to count in wei");
});

test("an answer that isn't a list of pools gives no prices and breaks nothing", () => {
  for (const answer of [null, undefined, "", 7, {}, { pairs: [pair()] }, [], [null, 1, "x", [], {}], [{ chainId: "monad", baseToken: null, quoteToken: 3 }]])
    assert.equal(pools(answer, [one, two]).size, 0, JSON.stringify(answer));
});

test("a small pool, or a coin nobody checked: it never counts for more than a tenth of the MON in its pool", () => {
  const known = coin(3);
  const other: Coin = { ...known, other: true };
  const worth = (amount: string, c: Coin, quote: number) => {
    const found = pools([pair({ baseToken: { address: c.address }, priceNative: "0.05", liquidity: { base: quote / 0.05, quote } })], [c]);
    const { prices, most } = soundPrices(found, [c]);
    const { coins: [row], total, split } = valueOf({ ...nothing, mon: 1n, coins: [{ coin: c, amount: parseEther(amount) }] }, prices, most);
    assert.equal(total, String(BigInt(row.value ?? 0) + 1n), "the total counts what the line says");
    assert.equal(split.coins, total);
    return [row.value === null ? null : Number(BigInt(row.value) / 10n ** 18n), !!row.capped];
  };
  assert.deepEqual(worth("100", other, LEAST_POOL_MON - 1), [null, false], "under the least there is no price at all");
  assert.deepEqual(worth("100", known, LEAST_POOL_MON - 1), [null, false]);
  assert.deepEqual(worth("100000", other, LEAST_POOL_MON), [5000, false], "5,000 MON out of 50,000");
  assert.deepEqual(worth("100001", other, LEAST_POOL_MON), [5000, true], "more of it adds nothing, and takes nothing away");
  assert.deepEqual(worth("1000000000000", other, 5_000_000), [500_000, true], "however deep its pool is");
  assert.deepEqual(worth("1000000000000", known, FULL_POOL_MON - 1), [19_999, true], "a listed coin with a small pool too");
  assert.deepEqual(worth("1000000000000", known, FULL_POOL_MON), [50_000_000_000, false], "with a deep one it counts in full");
  assert.equal(soundPrices(new Map(), [one]).prices.size, 0, "no pool, no price");
});
