import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, erc20Abi, getAddress, multicall3Abi, parseAbi, parseEther, type Address, type Hex } from "viem";
import { eligibleMemes, eligibleNfts } from "@/lib/eligible";
import { holdingsOf, poolReader, scanIds } from "../treasuryHoldings";
import { WMON, type Coin } from "../treasuryValue";

// A made-up treasury on a made-up chain: every request the module sends is answered here.
const nftAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function tokensOfOwner(address) view returns (uint256[])",
]);
const [chog, emo] = eligibleMemes();
const [simp, , , listless] = eligibleNfts(); // the fourth stands for a contract that can't list a wallet's ids
let n = 0;
const wallet = () => getAddress(`0x${(++n).toString(16).padStart(40, "c")}`);

type World = { owner?: Address; mon?: bigint; coins?: Record<string, bigint>; nfts?: Record<string, bigint[]>; broken?: string[]; /** coins whose balance fails this many times before it answers */ shaky?: Record<string, number>; rpcDown?: boolean; dex?: (href: string) => Response };

function world(t: TestContext, w: World) {
  const seen = { dex: [] as string[], rpc: 0 };
  const uint = (v: bigint) => encodeAbiParameters([{ type: "uint256" }], [v]);
  const call = (target: Address, data: Hex): Hex | null => {
    const at = target.toLowerCase();
    if (w.broken?.includes(at)) return null;
    if (w.shaky?.[at] && w.shaky[at]-- > 0) return null;
    const ids = w.nfts?.[at];
    if (eligibleNfts().some((c) => c.address!.toLowerCase() === at)) {
      const f = decodeFunctionData({ abi: nftAbi, data });
      if (f.functionName === "balanceOf") return uint(BigInt(ids?.length ?? 0));
      if (f.functionName === "tokensOfOwner") return at === listless.address!.toLowerCase() ? null : encodeFunctionResult({ abi: nftAbi, functionName: "tokensOfOwner", result: ids ?? [] });
      const owner = f.functionName === "ownerOf" && ids?.includes(f.args[0]) ? w.owner : null;
      return owner ? encodeAbiParameters([{ type: "address" }], [owner]) : null;
    }
    try {
      decodeFunctionData({ abi: erc20Abi, data });
      return uint(w.coins?.[at] ?? 0n);
    } catch {
      return uint(w.mon ?? 0n); // multicall3.getEthBalance
    }
  };
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    if (href.startsWith("https://api.dexscreener.com/")) {
      seen.dex.push(href);
      return w.dex?.(href) ?? new Response("busy", { status: 429 });
    }
    if (w.rpcDown) throw new Error("no network");
    seen.rpc += 1;
    const body = JSON.parse(String(init?.body));
    const answers = [body].flat().map((q: { id: number; params: [{ data: Hex }] }) => {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data: q.params[0].data });
      const calls = args![0] as readonly { target: Address; callData: Hex }[];
      const result = calls.map((c) => call(c.target, c.callData)).map((r) => ({ success: r !== null, returnData: r ?? ("0x" as Hex) }));
      return { jsonrpc: "2.0", id: q.id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result }) };
    });
    return Response.json(Array.isArray(body) ? answers : answers[0]);
  });
  return seen;
}
const pool = (address: string, priceNative: string) => ({
  chainId: "monad",
  baseToken: { address },
  quoteToken: { address: WMON },
  priceNative,
  liquidity: { base: 1_000_000 / Number(priceNative), quote: 1_000_000 },
});
/** nothing sold, no floor, no other coins, no dollar price */
const quiet = { priceOfNft: async () => null, floorOf: async () => null, coinsOf: async () => ({ coins: [] as Coin[], more: false }), dollar: async () => null };
const at = (x: { address: Address | null }) => x.address!.toLowerCase();

test("treasury not set up: says so, and asks nobody for prices", async (t) => {
  const seen = world(t, {});
  assert.deepEqual(await holdingsOf(async () => null, quiet)(), { treasury: null });
  assert.deepEqual(seen.dex, []);
});

test("everything it holds, by name, with coins at their pool price and NFTs without one", async (t) => {
  const treasury = wallet();
  const seen = world(t, {
    mon: parseEther("100"),
    coins: { [WMON.toLowerCase()]: parseEther("7"), [at(chog)]: parseEther("1000"), [at(emo)]: parseEther("5") },
    nfts: { [at(simp)]: [42n, 7n, 1000n] },
    dex: () => Response.json([pool(chog.address!, "0.05")]),
  });
  const now = holdingsOf(async () => treasury, quiet);
  const [h] = await Promise.all(Array.from({ length: 8 }, now));
  assert.ok(h.treasury);
  assert.equal(h.treasury, treasury);
  assert.deepEqual(h.coins.map((c) => [c.ticker, c.value]), [["CHOG", String(parseEther("50"))], ["EMO", null]]);
  assert.deepEqual(h.nfts.map((x) => [x.name, x.count, x.ids, x.value]), [["Simp Cult", 3, ["7", "42", "1000"], null]]);
  assert.equal(h.total, String(parseEther("157")));
  assert.deepEqual(h.unpriced, { coins: 1, nfts: 3 });
  assert.deepEqual(h.unread, []);
  assert.deepEqual(seen.dex.map((x) => x.split("/")[3]), ["tokens", "token-pairs"], "eight visitors, one request for prices, and one for all pools of the coin that had none");
  assert.ok(seen.dex[1].toLowerCase().endsWith(at(emo)));
  assert.ok(!seen.dex.some((x) => x.toLowerCase().includes(treasury.toLowerCase().slice(2))), "the wallet is not sent along");
});

test("an NFT counts at what its collection has been selling for, and says when one last sold", async (t) => {
  const treasury = wallet();
  world(t, { mon: parseEther("10"), nfts: { [at(simp)]: [1n, 2n], [at(listless)]: [5n] } });
  const asked: string[] = [];
  const now = holdingsOf(async () => treasury, {
    ...quiet,
    priceOfNft: async (c) => {
      asked.push(c.toLowerCase());
      if (c.toLowerCase() === at(listless)) throw new Error("busy");
      return { price: parseEther("189"), sales: 9, soldAt: 1_766_000_000_000 };
    },
  });
  const [h] = await Promise.all([now(), now()]);
  assert.ok(h.treasury);
  assert.deepEqual(h.nfts.map((x) => [x.name, x.price, x.value, x.soldAt]), [
    ["Simp Cult", String(parseEther("189")), String(parseEther("378")), 1_766_000_000_000],
    [listless.name, null, null, undefined],
  ]);
  assert.equal(h.total, String(parseEther("388")));
  assert.deepEqual(h.unpriced, { coins: 0, nfts: 1 }, "one that couldn't be priced is left out, not counted as 0");
  assert.deepEqual(asked.sort(), [at(simp), at(listless)].sort(), "only the collections it holds, once each");
});

test("the price service is down: balances still show, the coins say no price", async (t) => {
  const treasury = wallet();
  world(t, { mon: 5n, coins: { [at(chog)]: parseEther("1") } });
  const h = await holdingsOf(async () => treasury, quiet)();
  assert.ok(h.treasury);
  assert.deepEqual([h.total, h.pricedAt, h.coins[0].price, h.unpriced.coins], ["5", null, null, 1]);
  assert.deepEqual(h.unread, ["coin prices"], "and the page says why");
});

test("an answer of the price service that never ends is not read to the end", async (t) => {
  const treasury = wallet();
  const long = JSON.stringify([pool(chog.address!, "0.05")]) + " ".repeat(5_000_000);
  world(t, { mon: 5n, coins: { [at(chog)]: parseEther("1") }, dex: () => new Response(long) });
  const h = await holdingsOf(async () => treasury, quiet)();
  assert.ok(h.treasury);
  assert.deepEqual([h.total, h.unread], ["5", ["coin prices"]]);
});

test("one contract doesn't answer: it is named, the rest stands; a collection that can't list ids shows its count", async (t) => {
  const treasury = wallet();
  world(t, { mon: 9n, nfts: { [at(simp)]: [1n], [at(listless)]: [5n, 6n] }, broken: [at(chog), at(simp)] });
  const h = await holdingsOf(async () => treasury, quiet)();
  assert.ok(h.treasury);
  assert.deepEqual(h.unread, ["CHOG", "Simp Cult"]);
  assert.deepEqual(h.nfts.map((x) => [x.name, x.count, x.ids]), [[listless.name, 2, []]]);
  assert.equal(h.total, "9");
});

test("Monad doesn't answer, or can't say whether there is a treasury: an error, never \"not set up\"", async (t) => {
  world(t, { rpcDown: true });
  await assert.rejects(holdingsOf(async () => wallet(), quiet)());
  await assert.rejects(holdingsOf(async () => Promise.reject(new Error("no answer")))());
});

test("a collection that can't list ids: its owners are searched, one request per thousand, only until all are found", async (t) => {
  const owner = wallet();
  const seen = world(t, { owner, nfts: { [at(listless)]: [0n, 1999n] } });
  assert.deepEqual(await scanIds(listless.address!, owner, 2n), [0n, 1999n]);
  assert.equal(seen.rpc, 2);
  assert.deepEqual(await scanIds(listless.address!, wallet(), 1n), [], "somebody else's are not ours");
});

test("with a floor the NFT counts at the floor, and says so; where there is none, at its last sales", async (t) => {
  const treasury = wallet();
  world(t, { nfts: { [at(simp)]: [1n, 2n], [at(listless)]: [5n] } });
  const h = await holdingsOf(async () => treasury, {
    ...quiet,
    floorOf: async (c) => (c.toLowerCase() === at(simp) ? parseEther("120") : null),
    priceOfNft: async () => ({ price: parseEther("189"), sales: 9, soldAt: 7 }),
  })();
  assert.ok(h.treasury);
  assert.deepEqual(h.nfts.map((x) => [x.name, x.basis, x.value, x.soldAt]), [
    ["Simp Cult", "floor", String(parseEther("240")), undefined],
    [listless.name, "sales", String(parseEther("189")), 7],
  ]);
  assert.deepEqual(h.split, { coins: "0", nfts: String(parseEther("429")) });
});

test("every other coin it holds is there, priced by its pool, and the total comes with a dollar price", async (t) => {
  const treasury = wallet();
  const [good, sentIn, gone] = ["GOOD", "HUGE", "GONE"].map((ticker): Coin => ({ name: ticker, ticker, address: wallet(), decimals: 18, other: true }));
  const seen = world(t, {
    mon: parseEther("10"),
    coins: { [at(good)]: parseEther("200"), [at(sentIn)]: parseEther("1000000000") },
    dex: () => Response.json([pool(good.address, "0.5"), pool(sentIn.address, "3")]),
  });
  const h = await holdingsOf(async () => treasury, { ...quiet, coinsOf: async () => ({ coins: [good, sentIn, gone], more: true }), dollar: async () => ({ at: 5, value: { usd: 0.02, source: "CoinGecko" as const } }) })();
  assert.ok(h.treasury);
  assert.deepEqual(h.coins.map((c) => [c.ticker, c.other, c.value]), [["HUGE", true, String(parseEther("100000"))], ["GOOD", true, String(parseEther("100"))]], "one it no longer holds has no line");
  assert.deepEqual(h.coins.map((c) => !!c.capped), [true, false], "three billion on paper counts for a tenth of the MON in its pool");
  assert.equal(h.total, String(parseEther("100110")));
  assert.deepEqual(h.unread, ["some other coins"], "the wallet has more coins than were looked at");
  assert.deepEqual(h.dollar, { usd: 0.02, source: "CoinGecko", at: 5 });
  assert.ok(seen.dex[0].toLowerCase().includes(at(good)) && !seen.dex[0].toLowerCase().includes(at(gone)), "only coins it holds are asked for");
});

test("the search for other coins fails: the rest stands and the page says what is missing", async (t) => {
  const treasury = wallet();
  world(t, { mon: 9n });
  const h = await holdingsOf(async () => treasury, { ...quiet, coinsOf: async () => Promise.reject(new Error("busy")), dollar: async () => Promise.reject(new Error("busy")) })();
  assert.ok(h.treasury);
  assert.deepEqual([h.total, h.unread, h.dollar], ["9", ["other coins"], null]);
});

test("a balance that fails once is read again; one that keeps failing is named, never counted as 0", async (t) => {
  const treasury = wallet();
  const [slow, dead, fine] = ["SLOW", "DEAD", "FINE"].map((ticker): Coin => ({ name: ticker, ticker, address: wallet(), decimals: 18, other: true }));
  const coins = { [at(slow)]: parseEther("2"), [at(dead)]: parseEther("2"), [at(fine)]: parseEther("2") };
  world(t, { mon: 0n, coins, shaky: { [at(slow)]: 1 }, broken: [at(dead)], dex: () => Response.json([slow, dead, fine].map((c) => pool(c.address, "1"))) });
  const h = await holdingsOf(async () => treasury, { ...quiet, coinsOf: async () => ({ coins: [slow, dead, fine], more: false }) })();
  assert.ok(h.treasury);
  assert.deepEqual(h.coins.map((c) => c.ticker).sort(), ["FINE", "SLOW"]);
  assert.deepEqual([h.total, h.unread], [String(parseEther("4")), ["DEAD"]]);
});

test("prices: a coin without a MON pool in the short answer is asked for all of its pools, and one failure costs no other coin its price", async (t) => {
  const many = Array.from({ length: 45 }, (_, i): Coin => ({ name: `C${i}`, ticker: `C${i}`, address: wallet(), decimals: 18, other: i > 0 && i !== 40 }));
  const [first, listed] = [many[0], many[40]]; // one approved, one on Monad's own list
  let secondDown = false;
  let now = 1_000_000_000;
  const seen = world(t, {
    dex: (href) => {
      const asked = many.filter((c) => href.toLowerCase().includes(at(c)));
      if (href.includes("/token-pairs/")) return asked[0] === listed ? Response.json([{ ...pool(listed.address, "1"), baseToken: { address: WMON }, quoteToken: { address: listed.address } }]) : Response.json([]);
      if (secondDown && !asked.includes(first)) return new Response("busy", { status: 429 });
      // the short answer has MON pools for the first twenty of the 45, and for number 31
      return Response.json(asked.filter((c) => many.indexOf(c) < 20 || many.indexOf(c) === 31).map((c) => pool(c.address, "2")));
    },
  });
  const read = poolReader(() => now);
  const looked = () => seen.dex.splice(0).filter((x) => x.includes("/token-pairs/")).map((x) => many.findIndex((c) => x.toLowerCase().includes(at(c))));

  let r = await read(many);
  assert.deepEqual(looked(), [40, 20, 21, 22, 23, 24, 25, 26], "the one on Monad's list first, and only so many at a time");
  assert.equal(r.pools.get(at(listed))?.price, parseEther("1"));
  assert.equal(r.pools.size, 22);
  assert.equal(r.sure.size, 22 + 7, "the others haven't been asked about yet, and it says so");

  now += 3 * 60_000;
  secondDown = true;
  r = await read(many);
  assert.deepEqual(looked(), [27, 28, 29], "then the next ones, of those that had an answer");
  assert.equal(r.pools.size, 22, "the half that failed keeps its last prices");
  assert.equal(r.sure.size, 22 + 7 + 3);

  now += 21 * 60_000;
  r = await read(many);
  assert.ok(!r.pools.has(at(many[31])) && !r.sure.has(at(many[31])), "but not for longer than twenty minutes, and then nobody is told it has none");
  assert.equal(r.pools.size, 20);
  assert.deepEqual(looked(), [], "one without a pool isn't asked about again within the hour");
});
