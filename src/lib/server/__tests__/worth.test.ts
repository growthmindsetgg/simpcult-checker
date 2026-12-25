import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { getAddress, parseEther, type Address } from "viem";
import { eligibleNfts } from "@/lib/eligible";
import { readMonPrice } from "../monPrice";
import { floorIn, floorPrice } from "../nftFloor";
import { TOKENS } from "@/lib/treasury/tokens";
import { publicClient } from "../chain";
import { coinName, otherCoins, readOthers } from "../otherCoins";

const someone = "0x00000000000000000000000000000000DeaDBeef";
const simp = eligibleNfts()[0].address!;

function answers(t: TestContext, reply: (url: string, init?: RequestInit) => Response) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    asked.push(url);
    return reply(url, init);
  });
  return asked;
}

test("a coin keeps its own name only when it is plain and nobody else's", () => {
  assert.equal(coinName(someone, "PEBBLE"), "PEBBLE");
  assert.equal(coinName(someone, "$egg2"), "$egg2");
  for (const fake of ["MON", "mon", "$MON", " WMON ", "Monad", "USDC", "CHOG", "chog", "SIMP", "$$MON", "MON_", "MON$", "-MON", "USDC_", "M0N", "M0NAD", "U5DC", "USDTO", "$CH0G"]) assert.equal(coinName(someone, fake), "0x0000…beef".replace("beef", someone.slice(-4)), fake);
  for (const odd of ["", null, "claim at scam.xyz", "scam.xyz", "МОN", "A".repeat(17), "<b>", "a b", "$", "egg-2", "N-I-G-G-E-R", "n_igger", "N1GG3R", "FAG", "f4g"]) assert.match(coinName(someone, odd), /^0x0000…/, String(odd));
  assert.match(coinName(someone, "MONIGGA"), /^0x0000…/);
  assert.equal(coinName("0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", "anything"), "WMON", "a listed coin is called what the list says");
});

/** contracts that answer what a coin is asked, except while `silent` says they don't */
function contracts(t: TestContext, silent: (a: Address, round: number) => boolean) {
  const rounds: Address[][] = [];
  t.mock.method(publicClient, "multicall", async ({ contracts }: { contracts: { address: Address; functionName: string }[] }) => {
    rounds.push([...new Set(contracts.map((c) => c.address))]);
    return contracts.map(({ address, functionName }) => {
      if (functionName === "supportsInterface" || silent(address, rounds.length)) return { status: "failure", error: new Error("reverted") };
      return { status: "success", result: functionName === "symbol" ? "PEBBLE" : 9 };
    });
  });
  return rounds;
}
const made = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "e")}`);

test("other coins: a flood of junk can't push out one on Monad's own list, and the list says it was cut", async (t) => {
  const usdc = TOKENS.find((x) => x.symbol === "USDC")!;
  const junk = Array.from({ length: 200 }, (_, i) => made(i));
  const rounds = contracts(t, () => false);
  const r = await readOthers(someone, async () => ({ found: [...junk, usdc.address], all: true }));
  assert.deepEqual(r.coins[0], { name: "USDC", ticker: "USDC", address: usdc.address, decimals: usdc.decimals, other: false });
  assert.deepEqual([r.coins.length, r.all, r.more], [150, true, true]);
  assert.ok(!rounds.flat().includes(usdc.address), "what a listed coin is called isn't asked of anybody");
  assert.equal((await readOthers(someone, async () => ({ found: junk.slice(0, 5), all: false }))).more, true, "a list that stopped halfway says so too");
});

test("other coins: one that doesn't answer is asked once more, the last first; if it still doesn't, the short list isn't saved", async (t) => {
  const [a, b, c] = [made(501), made(502), made(503)];
  const find = async () => ({ found: [a, b, c], all: true });
  const rounds = contracts(t, (x, round) => (x === b || x === c) && round === 1);
  assert.deepEqual(await readOthers(someone, find).then((r) => [r.coins.map((x) => x.address), r.all, r.more]), [[a, b, c], true, false]);
  assert.deepEqual(rounds, [[a, b, c], [c, b]]);

  t.mock.restoreAll();
  const wallet = made(600);
  let quiet = false;
  contracts(t, (x) => quiet && x === b);
  assert.equal((await otherCoins(wallet, () => readOthers(wallet, find))).coins.length, 3);
  quiet = true;
  assert.deepEqual(await readOthers(wallet, find).then((r) => [r.coins.length, r.all]), [2, false]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  const later = await otherCoins(wallet, () => readOthers(wallet, find));
  assert.deepEqual(later.coins.map((x) => x.address), [a, c, b], "the one that went quiet stays as it was");
});

test("the dollar price: the first source, the second when that one fails, an error when both do", async (t) => {
  let first: () => Response = () => Response.json({ monad: { usd: 0.0086 } });
  const second = () => Response.json({ quotes: { USD: { price: 0.0087 } } });
  const asked = answers(t, (url) => (url.includes("coingecko") ? first() : second()));
  assert.deepEqual(await readMonPrice(), { usd: 0.0086, source: "CoinGecko" });
  assert.equal(asked.length, 1);
  for (const bad of [() => new Response("busy", { status: 429 }), () => Response.json({}), () => Response.json({ monad: { usd: 0 } }), () => Response.json({ monad: { usd: "0.01" } }), () => new Response("<html>"), () => Response.json({ monad: { usd: 0.0086 }, rest: "x".repeat(100_000) })]) {
    first = bad;
    assert.deepEqual(await readMonPrice(), { usd: 0.0087, source: "CoinPaprika" });
  }
});

test("neither gives a price: an error, not a zero", async (t) => {
  answers(t, () => new Response("busy", { status: 503 }));
  await assert.rejects(readMonPrice());
});

test("the floor: asked only with a key, by the collection's own page name", async (t) => {
  let key: string | null = null;
  const asked = answers(t, (_, init) => {
    key = new Headers(init?.headers).get("x-api-key");
    return Response.json({ total: { floor_price: 151.5, floor_price_symbol: "MON" } });
  });
  assert.equal(await floorPrice(simp, ""), null);
  assert.deepEqual(asked, [], "without a key nobody is asked");
  assert.equal(await floorPrice(simp, "test-key"), parseEther("151.5"));
  assert.equal(key, "test-key");
  assert.deepEqual(asked, ["https://api.opensea.io/api/v2/collections/monad-simp-cult/stats"]);
  assert.equal(await floorPrice(someone, "test-key"), null, "not one of the approved collections");
});

test("a floor that is no MON price is no floor", () => {
  assert.equal(floorIn({ total: { floor_price: 2, floor_price_symbol: "WMON" } }), parseEther("2"));
  for (const total of [undefined, {}, { floor_price: 0, floor_price_symbol: "MON" }, { floor_price: 2, floor_price_symbol: "ETH" }, { floor_price: "2", floor_price_symbol: "MON" }, { floor_price: null, floor_price_symbol: "MON" }, { floor_price: 1e9, floor_price_symbol: "MON" }])
    assert.equal(floorIn({ total }), null, JSON.stringify(total));
  assert.equal(floorIn(null), null);
});
