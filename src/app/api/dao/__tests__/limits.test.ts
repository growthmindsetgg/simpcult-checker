import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import { chain, plugIn, plugOut } from "@/lib/points/__tests__/chain";
import type { Address } from "viem";

/** How often one address, or one wallet, may ask, and what its questions cost. */
const balances = await import("../balances/route");
const size = await import("../chain/route");
const tokens = await import("../tokens/route");
const me = await import("../../points/me/route");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");

const HOLDER = wallet(0xc1);
const quiet = { warn: console.warn, error: console.error };
let stores = freshStores();

before(() => {
  plugIn();
  console.warn = console.error = () => {};
});
after(() => {
  plugOut();
  Object.assign(console, quiet);
});
beforeEach(() => {
  stores = freshStores();
  jar.clear();
  globalThis.__simpRlLocal?.clear();
  globalThis.__simpMemo?.clear();
  chain.reset((id) => (id === 3 ? HOLDER : wallet(0xc2)));
});

/** answers that were not a "slow down" */
const let_in = async (get: (r: Request) => Promise<Response>, path: string, times: number) => {
  let n = 0;
  for (let i = 0; i < times; i++) if ((await get(send(path))).status !== 429) n++;
  return n;
};

describe("the pages of the DAO", () => {
  it("120 open pages behind one address are all answered, a flood isn't", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Math.ceil(Date.now() / 60_000) * 60_000 });
    chain.down = true;
    // twice a minute each, and once a minute each
    assert.equal(await let_in(balances.GET, "/api/dao/balances", 240), 240);
    assert.equal(await let_in(size.GET, "/api/dao/chain", 120), 120);
    assert.ok((await let_in(balances.GET, "/api/dao/balances", 200)) < 200);
    assert.ok((await let_in(size.GET, "/api/dao/chain", 200)) < 200);
    assert.equal(stores.total(), 0);
  });
});

describe("the NFTs of a wallet", () => {
  const path = `/api/dao/tokens?address=${HOLDER}`;

  it("come from one question to the chain for all visitors", async () => {
    const all = await Promise.all(Array.from({ length: 30 }, () => tokens.GET(send(path))));
    for (const r of all) assert.deepEqual(await r.json(), { address: HOLDER, tokenIds: [3] });
    assert.equal(chain.asked.length, 1);
    assert.equal(stores.total(), 0);
  });

  it("are not said to be none when the chain names only a part", async () => {
    chain.silent.add(3);
    assert.equal((await tokens.GET(send(path))).status, 503);
  });
});

describe("a player's own page", () => {
  it("is counted without the database", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Math.ceil(Date.now() / 60_000) * 60_000 });
    jar.set(SESSION_COOKIE, encodeSession({ address: HOLDER as Address, method: "siwe", balance: 1 }));
    await store().set(K.owners(), {});
    await store().set(K.txCount(HOLDER), "60");
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await me.GET()).status);
    assert.deepEqual([codes[0], codes[29], codes[30]], [200, 200, 429]);
    assert.equal(stores.kv.calls.incr ?? 0, 0);
  });
});
