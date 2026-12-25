import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, parseAbi, parseAbiParameters, RawContractError, type Hex } from "viem";
import { COINS, EXCHANGE, leastOf, readCall } from "@/lib/atm/dirol";
import { REHEARSAL_CODE } from "@/lib/atm/rehearsal-code";
import { askDirol, prepareSwap } from "@/lib/atm/server";
import { HttpError } from "@/lib/points/http";

const ME = "0x1111111111111111111111111111111111111111";
const NOW = Date.UTC(2026, 11, 24, 9);
const RAW = 10_000_000n;
const OUT = 1165n * 10n ** 18n;
const run = parseAbi(["function run(address coin, uint256 amount, address exchange, bytes swap) returns (uint256 got, uint256 spent, uint256 left)"]);

const bytes = (least: bigint): Hex => `0x938bf18e${encodeAbiParameters(parseAbiParameters("uint256, address, address, uint256, uint256, uint256, address, uint256, uint256, uint256"), [
  32n,
  COINS.USDC.address,
  "0x0000000000000000000000000000000000000000",
  RAW,
  least,
  256n,
  ME,
  BigInt(NOW / 1000 + 1200),
  0n,
  1n,
]).slice(2)}`;
const data = bytes(leastOf(OUT));
/** an exchange that offers and pays only this many ten-thousandths of OUT */
const less = (part: bigint): World => {
  const got = (OUT * part) / 10_000n;
  return { got, said: dirol({ amountOut: String(got), tx: { to: EXCHANGE, data: bytes(leastOf(got)), value: "0" } }) };
};
const dirol = (part: object = {}) => ({ chainId: 143, tokenIn: COINS.USDC.address, tokenOut: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", amountIn: String(RAW), amountOut: String(OUT), priceImpactBps: 0, tx: { to: EXCHANGE, data, value: "0" }, ...part });

/** what one MON costs in dollars elsewhere, and how many ms ago that was read */
type Market = { usd: number; age?: number } | null | "broken";
type World = { coins?: bigint; mon?: bigint; got?: bigint; spent?: bigint; left?: bigint; call?: () => never; said?: unknown; market?: Market };
/** a wallet on a pretend Monad, and what the rehearsal finds there */
function world({ coins = RAW, mon = 10n ** 19n, got = OUT, spent = RAW, left = 0n, call, said = dirol(), market = null }: World = {}) {
  const calls: { to: string; data: Hex; stateOverride: { address: string; code: Hex }[] }[] = [];
  const client = {
    readContract: async () => coins,
    getBalance: async () => mon,
    getGasPrice: async () => 100n * 10n ** 9n,
    estimateGas: async () => 2_500_000n,
    call: async (c: (typeof calls)[number]) => {
      calls.push(c);
      call?.();
      return { data: encodeAbiParameters(parseAbiParameters("uint256, uint256, uint256"), [got, spent, left]) };
    },
  };
  const price = async () => {
    if (market === "broken") throw new Error("no price");
    return market && { at: NOW - (market.age ?? 0), value: { usd: market.usd, source: "CoinGecko" as const } };
  };
  return { calls, tools: { ask: async () => said, market: price, client: client as never, now: NOW } };
}
const ask = (part: object = {}) => ({ coin: "USDC", amount: "10", to: ME, ...part });
const refuses = (work: Promise<unknown>, code: string, status?: number) =>
  assert.rejects(work, (e) => e instanceof HttpError && (assert.equal(e.code, code), true) && (status === undefined || e.status === status));

test("a good swap comes back checked, rehearsed from the asker's own wallet, and with an honest fee", async () => {
  const { calls, tools } = world({ got: OUT - 5n });
  const offer = await prepareSwap(ask(), tools);
  assert.deepEqual(offer, { coin: "USDC", raw: "10000000", to: ME, data, out: String(OUT - 5n), least: String(leastOf(OUT)), impact: 0, fee: String(3_000_000n * 100n * 10n ** 9n), until: NOW + 1_200_000 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, ME);
  assert.deepEqual(calls[0].stateOverride, [{ address: ME, code: REHEARSAL_CODE }]);
  const { args } = decodeFunctionData({ abi: run, data: calls[0].data });
  assert.deepEqual([args[0], args[1], args[2], args[3]], [COINS.USDC.address, RAW, EXCHANGE, data]);
});

test("when more arrives than Dirol says, the minimum follows what arrived", async () => {
  const real = OUT * 3n;
  const offer = await prepareSwap(ask(), world({ got: real }).tools);
  assert.deepEqual([offer.out, offer.least], [String(real), String(leastOf(real))]);
  assert.equal(readCall(offer.data, { coin: "USDC", raw: RAW, to: ME }, NOW)?.least, leastOf(real));
  const later = await prepareSwap(ask({ least: "7" }), world({ got: real }).tools);
  assert.equal(later.least, "7", "a minimum already agreed to is not moved");
});

test("a minimum that was agreed to stays, in the bytes that get signed", async () => {
  const promised = OUT - 7n;
  const offer = await prepareSwap(ask({ least: String(promised) }), world().tools);
  assert.equal(offer.least, String(promised));
  assert.equal(readCall(offer.data, { coin: "USDC", raw: RAW, to: ME }, NOW)?.least, promised);
  await refuses(prepareSwap(ask({ least: String(OUT + 1n) }), world().tools), "moved", 409);
});

test("no swap without the coins, the fee, a fair price or a rehearsal that adds up", async () => {
  let asked = 0;
  const poor = world({ coins: RAW - 1n }).tools;
  await refuses(prepareSwap(ask(), { ...poor, ask: async () => void asked++ }), "too_little");
  assert.equal(asked, 0, "Dirol isn’t told about a wallet that can’t swap");
  await refuses(prepareSwap(ask(), world({ mon: 10n ** 17n }).tools), "no_gas");
  await refuses(prepareSwap(ask(), world({ said: dirol({ priceImpactBps: 500 }) }).tools), "too_big");
  await refuses(prepareSwap(ask(), world({ said: null }).tools), "no_swap", 502);
  await refuses(prepareSwap(ask(), world({ said: dirol({ tx: { to: ME, data, value: "0" } }) }).tools), "no_swap", 502);
  const quiet = console.error;
  console.error = () => {};
  try {
    await refuses(prepareSwap(ask(), world({ got: leastOf(OUT) - 1n }).tools), "wrong");
    await refuses(prepareSwap(ask(), world({ spent: RAW + 1n }).tools), "wrong");
    await refuses(prepareSwap(ask(), world({ left: 1n }).tools), "wrong");
  } finally {
    console.error = quiet;
  }
});

test("a swap Monad refuses and a Monad that doesn't answer are two different things", async () => {
  const refused = () => {
    throw new RawContractError({ data: encodeErrorResult({ abi: parseAbi(["error Error(string)"]), errorName: "Error", args: ["B0#"] }), message: "execution reverted: B0#" });
  };
  const silent = () => {
    throw new Error("fetch failed");
  };
  await refuses(prepareSwap(ask(), world({ call: refused }).tools), "refused", 409);
  // a refusal wrapped in somebody else's error is still a refusal
  const wrapped = () => {
    throw new Error("the call failed", { cause: Object.assign(new Error("custom error 0x90bfb865"), { code: 3 }) });
  };
  await refuses(prepareSwap(ask(), world({ call: wrapped }).tools), "refused", 409);
  await refuses(prepareSwap(ask({ least: "5" }), world({ call: refused }).tools), "moved", 409);
  await refuses(prepareSwap(ask(), world({ call: silent }).tools), "chain_unavailable", 503);
});

test("nonsense is turned away before anybody is asked", async () => {
  const { calls, tools } = world();
  await refuses(prepareSwap(ask({ coin: "MON" }), tools), "bad_amount", 400);
  await refuses(prepareSwap(ask({ amount: 10 }), tools), "bad_amount", 400);
  await refuses(prepareSwap(ask({ to: "0x12" }), tools), "bad_wallet", 400);
  await assert.rejects(prepareSwap(ask({ least: "-1" }), tools), HttpError);
  await assert.rejects(prepareSwap(ask({ least: 5 }), tools), HttpError);
  assert.equal(calls.length, 0);
});

/* 10 USDC bring 1,165 MON here: the market agrees at $0.0085837 for one MON */
const EVEN = 10 / 1165;
const MIN = 60_000;

test("a price a little below the market's passes without a word, a clearly worse one carries a warning", async () => {
  const worse = async (market: Market, part: World = {}) => (await prepareSwap(ask(), world({ market, ...part }).tools)).worse;
  assert.equal(await worse({ usd: EVEN }), undefined);
  assert.equal(await worse({ usd: EVEN * 2 }), undefined, "better than the market is fine");
  assert.equal(await worse({ usd: EVEN }, less(9_610n)), undefined, "3.9%");
  assert.equal(await worse({ usd: EVEN }, less(9_600n)), 400);
  assert.equal(await worse({ usd: EVEN }, less(9_010n)), 990);
  assert.equal(await worse({ usd: EVEN, age: 29 * MIN }, less(9_500n)), 500, "an older price still warns");
});

test("far below the market the ATM says no, but only on a price read minutes ago", async () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    for (const age of [0, 5 * MIN]) await refuses(prepareSwap(ask(), world({ market: { usd: EVEN, age }, ...less(9_000n) }).tools), "bad_price", 409);
    await refuses(prepareSwap(ask({ least: "7" }), world({ market: { usd: EVEN }, ...less(5_000n) }).tools), "bad_price", 409);
    const old = await prepareSwap(ask(), world({ market: { usd: EVEN, age: 5 * MIN + 1 }, ...less(9_000n) }).tools);
    assert.equal(old.worse, 1_000, "an older one only warns: the market can have moved since");
  } finally {
    console.warn = quiet;
  }
});

test("without a market price a swap goes on as before", async () => {
  for (const market of [null, "broken"] as const) {
    const offer = await prepareSwap(ask(), world({ market, ...less(5_000n) }).tools);
    assert.equal(offer.out, String((OUT * 5_000n) / 10_000n));
    assert.ok(!("worse" in offer));
  }
});

test("Dirol's answer is read up to a size, never from another address, and a broken one is none", async (t) => {
  const quiet = console.warn;
  console.warn = () => {};
  t.after(() => void (console.warn = quiet));
  let init: RequestInit | undefined;
  let answer = () => Response.json({ amountOut: "5" });
  t.mock.method(globalThis, "fetch", async (_: unknown, i?: RequestInit) => {
    init = i;
    return answer();
  });
  assert.deepEqual(await askDirol("https://exchange.test/quote"), { amountOut: "5" });
  assert.equal(init?.redirect, "error");
  answer = () => Response.json({ amountOut: "5", more: "x".repeat(1_000_000) });
  assert.equal(await askDirol("https://exchange.test/quote"), null);
  answer = () => new Response("<html>");
  assert.equal(await askDirol("https://exchange.test/quote"), null);
  answer = () => Response.json({ amountOut: "5" }, { status: 500 });
  assert.equal(await askDirol("https://exchange.test/quote"), null);
});

test("SWAP_PAUSED stops it, with any plain yes", async () => {
  try {
    for (const yes of ["1", "true", " Yes ", "ON"]) {
      process.env.SWAP_PAUSED = yes;
      await refuses(prepareSwap(ask(), world().tools), "paused", 503);
    }
    for (const no of ["", "0", "false", "off"]) {
      process.env.SWAP_PAUSED = no;
      assert.ok(await prepareSwap(ask(), world().tools), no);
    }
  } finally {
    delete process.env.SWAP_PAUSED;
  }
});
