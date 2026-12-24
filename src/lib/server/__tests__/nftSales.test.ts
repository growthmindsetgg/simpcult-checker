import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { encodeAbiParameters, encodeEventTopics, getAddress, pad, parseAbi, parseEther, toHex, type Address, type Hex } from "viem";
import { middlePrice, readSalePrice, salePrice, salesIn } from "../nftSales";
import { WMON } from "../treasuryValue";

const SEAPORT = "0x0000000000000068f116a894984e2db1123eb395";
const abi = parseAbi([
  "struct Offered { uint8 itemType; address token; uint256 identifier; uint256 amount; }",
  "struct Asked { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }",
  "event OrderFulfilled(bytes32 orderHash, address indexed offerer, address indexed zone, address recipient, Offered[] offer, Asked[] consideration)",
]);
const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "e")}`);
const [apes, cats, seller, buyer, fees, coin] = [at(1), at(2), at(3), at(4), at(5), at(6)];
const NONE: Address = "0x0000000000000000000000000000000000000000";

type Item = { itemType: number; token: Address; identifier: bigint; amount: bigint };
const nft = (id: bigint, token = apes): Item => ({ itemType: 2, token, identifier: id, amount: 1n });
const mon = (n: string): Item => ({ itemType: 0, token: NONE, identifier: 0n, amount: parseEther(n) });
const wmon = (n: string, token = WMON): Item => ({ itemType: 1, token, identifier: 0n, amount: parseEther(n) });

function fill(offer: Item[], asked: Item[], { from = seller, to = buyer, contract = SEAPORT }: { from?: Address; to?: Address; contract?: string } = {}) {
  const inputs = abi[0].inputs.filter((i) => !("indexed" in i && i.indexed));
  return {
    address: contract,
    topics: encodeEventTopics({ abi, eventName: "OrderFulfilled", args: { offerer: from, zone: NONE } }) as Hex[],
    data: encodeAbiParameters(inputs, [pad("0x1"), to, offer, asked.map((i) => ({ ...i, recipient: fees }))] as never),
  };
}
const prices = (...logs: ReturnType<typeof fill>[]) => salesIn(logs, apes).map((s) => [s.id, s.wei]);

test("a listing sold and an offer accepted: what the buyer paid, fees included", () => {
  assert.deepEqual(prices(fill([nft(7n)], [mon("180"), mon("20")])), [[7n, parseEther("200")]]);
  assert.deepEqual(prices(fill([wmon("190")], [nft(8n), wmon("10")], { from: buyer, to: seller })), [[8n, parseEther("190")]]);
});

test("both sides of one sale written down count once; two NFTs bought together count twice", () => {
  assert.deepEqual(prices(fill([nft(1n)], [wmon("50")]), fill([wmon("50")], [nft(1n)], { from: buyer, to: seller })), [[1n, parseEther("50")]]);
  assert.deepEqual(prices(fill([nft(1n)], [mon("5")]), fill([nft(2n)], [mon("6")])).length, 2);
});

test("no price in: bundles, swaps, gifts, other coins, other collections, selling to yourself, another contract's word", () => {
  for (const [why, log] of Object.entries({
    bundle: fill([nft(1n), nft(2n)], [mon("50")]),
    "bundle with another collection": fill([nft(1n), nft(2n, cats)], [mon("50")]),
    swap: fill([nft(1n)], [nft(9n, cats), mon("1")]),
    "NFT and MON for MON": fill([nft(1n), mon("5")], [mon("50")]),
    gift: fill([nft(1n)], []),
    "another coin": fill([nft(1n)], [wmon("50", coin)]),
    "an offer in another coin": fill([wmon("50", coin)], [nft(1n)]),
    "another collection": fill([nft(1n, cats)], [mon("50")]),
    "to yourself": fill([nft(1n)], [mon("50")], { to: seller }),
    "another contract": fill([nft(1n)], [mon("50")], { contract: coin }),
  })) assert.deepEqual(prices(log), [], why);
  assert.deepEqual(prices({ address: SEAPORT, topics: [pad("0x2")], data: "0x" }), []);
});

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 24);
const sale = (price: number, daysAgo: number) => ({ id: `${price}:${daysAgo}`, wei: BigInt(price), at: NOW - daysAgo * DAY });

test("the middle one of the nine newest: a silly price, high or low, changes nothing", () => {
  const usual = [200, 200, 12, 12, 188, 188, 189, 190, 190].map((p, i) => sale(p, i));
  assert.deepEqual(middlePrice(usual, NOW), { price: 189n, sales: 9, soldAt: NOW });
  assert.equal(middlePrice([sale(1_000_000, 0), ...usual.map((s) => ({ ...s, at: s.at - DAY }))], NOW)!.price, 189n);
  assert.equal(middlePrice([...usual, sale(1, 20), sale(1, 21), sale(1, 22)], NOW)!.price, 189n, "older ones don't count");
});

test("with an even number the lower middle one; too few or too old: no price", () => {
  assert.equal(middlePrice([sale(10, 1), sale(20, 2), sale(30, 3), sale(40, 4)], NOW)!.price, 20n);
  assert.equal(middlePrice([sale(10, 1), sale(20, 2)], NOW), null);
  assert.equal(middlePrice([sale(10, 1), sale(20, 2), sale(30, 181)], NOW), null);
});

type Tx = { ago: number; mint?: boolean; logs?: ReturnType<typeof fill>[] };
/** a made-up server: `txs` newest first; it turns away the first `busy` requests */
function server(t: TestContext, txs: Tx[], busy = 0) {
  const seen = { lists: 0, receipts: 0, turned: 0 };
  const hash = (i: number) => pad(toHex(i + 1));
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const calls = JSON.parse(String(init.body)) as { id: number; method: string; params: [Hex] }[];
    if (seen.turned < busy) {
      seen.turned += 1;
      return Response.json(calls.map(({ id }) => ({ id, error: { code: -32601, message: "Method not found" } })));
    }
    return Response.json(
      calls.map(({ id, method, params }) => {
        if (method === "alchemy_getAssetTransfers") {
          seen.lists += 1;
          return { id, result: { transfers: txs.map((x, i) => ({ hash: hash(i), from: x.mint ? NONE : seller, metadata: { blockTimestamp: new Date(NOW - x.ago * DAY).toISOString() } })) } };
        }
        seen.receipts += 1;
        return { id, result: { transactionHash: params[0], logs: txs[Number(BigInt(params[0])) - 1].logs ?? [] } };
      }).reverse(), // answers may come back in any order
    );
  });
  return seen;
}
const sold = (price: string, ago: number, id = 1n): Tx => ({ ago, logs: [fill([nft(id)], [mon(price)])] });

test("reads the newest transfers, skips mints and plain transfers, and stops once it has nine sales", async (t) => {
  const seen = server(t, [{ ago: 0 }, { ago: 0, mint: true }, ...Array.from({ length: 100 }, (_, i) => sold(String(100 + i), i / 10))], 2);
  const p = await readSalePrice(apes, NOW);
  assert.deepEqual([p!.price, p!.soldAt], [parseEther("104"), NOW]);
  assert.deepEqual(seen, { lists: 1, receipts: 40, turned: 2 });
});

test("a server that keeps refusing is an error, not \"no price\"", async (t) => {
  server(t, [], 99);
  await assert.rejects(readSalePrice(apes, NOW));
});

test("the price is shared for an hour, and the last one stands when Monad doesn't answer", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  let reads = 0;
  const good = async () => (reads++, { price: 189n, sales: 9, soldAt: NOW });
  const bad = async () => Promise.reject(new Error("busy"));
  await assert.rejects(salePrice(cats, bad), "nothing known yet");
  assert.equal((await salePrice(cats, good))!.price, 189n);
  assert.deepEqual(await salePrice(cats, good), { price: 189n, sales: 9, soldAt: NOW });
  assert.equal(reads, 1);
  t.mock.timers.tick(DAY / 23);
  assert.equal((await salePrice(cats, bad))!.price, 189n);
  await salePrice(cats, good);
  assert.equal(reads, 2);
  // too few sales is an answer too, and is kept
  assert.equal(await salePrice(coin, async () => (reads++, null)), null);
  assert.equal(await salePrice(coin, good), null);
  assert.equal(reads, 3);
});
