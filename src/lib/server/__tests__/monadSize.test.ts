import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { nftValue, QUALITY_FACTOR, SUPPLY } from "@/lib/nftValue";
import { readCap, readTvl } from "../monadSize";

/** each address answers with this; one that isn't listed is down */
function answers(t: TestContext, by: Record<string, unknown>) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(new URL(url).host + new URL(url).pathname);
    const key = Object.keys(by).find((k) => url.includes(k));
    return key ? Response.json(by[key]) : new Response("no", { status: 500 });
  });
  return asked;
}

test("the value of one NFT: the treasury plus Monad's score, shared by 421", () => {
  assert.deepEqual([QUALITY_FACTOR, SUPPLY], [10_000_000, 421]);
  const v = nftValue({ treasury: 434, tvl: 628_000_000, cap: 242_000_000 });
  assert.deepEqual(v, { chain: 870_000_000, score: 87, sum: 521, each: 521 / 421 });
  assert.equal(nftValue({ treasury: 0, tvl: 0, cap: 0 }).each, 0);
  assert.equal(nftValue({ treasury: 421, tvl: 0, cap: 0 }).each, 1, "without a chain score each NFT has its share of the treasury");
});

test("Monad's TVL is the row of chain 143, not one that only borrows the name", async (t) => {
  answers(t, { "/v2/chains": [{ name: "Monad", chainId: 1, tvl: 9e9 }, { name: "Monad Two", chainId: 143, tvl: 8e9 }, { name: "Monad", chainId: 143, tvl: 628083065.3 }] });
  assert.deepEqual(await readTvl(), { usd: 628083065.3, source: "DefiLlama" });
});

test("a source that is down or answers nonsense hands over to the next, and without any there is no figure", async (t) => {
  const asked = answers(t, { "/v2/chains": [], historicalChainTvl: [{ date: 1, tvl: 5e8 }, { date: 2, tvl: 6e8 }], coingecko: { monad: { usd_market_cap: 0 } }, coinpaprika: { quotes: { USD: { market_cap: 238_000_000 } } } });
  assert.deepEqual(await readTvl(), { usd: 6e8, source: "DefiLlama" });
  assert.deepEqual(await readCap(), { usd: 238_000_000, source: "CoinPaprika" });
  assert.equal(asked.length, 4);
  answers(t, { "/v2/chains": { tvl: 1 }, coingecko: { monad: { usd_market_cap: "240000000" } }, coinpaprika: null });
  await assert.rejects(readTvl());
  await assert.rejects(readCap());
});
