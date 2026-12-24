import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { parseEther } from "viem";
import { eligibleNfts } from "@/lib/eligible";
import { readMonPrice } from "../monPrice";
import { floorIn, floorPrice } from "../nftFloor";
import { coinName } from "../otherCoins";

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
  assert.equal(coinName(someone, "$egg-2"), "$egg-2");
  for (const fake of ["MON", "mon", "$MON", " WMON ", "Monad", "USDC", "CHOG", "chog", "SIMP"]) assert.equal(coinName(someone, fake), "0x0000…beef".replace("beef", someone.slice(-4)), fake);
  for (const odd of ["", null, "claim at scam.xyz", "scam.xyz", "МОN", "A".repeat(17), "<b>", "a b"]) assert.match(coinName(someone, odd), /^0x0000…/, String(odd));
  assert.match(coinName(someone, "MONIGGA"), /^0x0000…/);
  assert.equal(coinName("0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", "anything"), "WMON", "a listed coin is called what the list says");
});

test("the dollar price: the first source, the second when that one fails, an error when both do", async (t) => {
  let first: () => Response = () => Response.json({ monad: { usd: 0.0086 } });
  const second = () => Response.json({ quotes: { USD: { price: 0.0087 } } });
  const asked = answers(t, (url) => (url.includes("coingecko") ? first() : second()));
  assert.deepEqual(await readMonPrice(), { usd: 0.0086, source: "CoinGecko" });
  assert.equal(asked.length, 1);
  for (const bad of [() => new Response("busy", { status: 429 }), () => Response.json({}), () => Response.json({ monad: { usd: 0 } }), () => Response.json({ monad: { usd: "0.01" } }), () => new Response("<html>")]) {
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
