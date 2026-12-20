/**
 * The partner category (2026-12-20): a wallet holding a listed NFT or memecoin other than Simp Cult
 * (src/lib/eligible.ts) earns in the community "amu" sub-pool, after holders, card holders and
 * active Monad users; no welcome bonus; one multicall per check, cached 10 minutes either way; an
 * RPC failure is a 503, never "not eligible". Chain reads are mocked: the owner map and tx counts
 * are seeded in the store, `publicClient.multicall` answers from a balance table.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { publicClient } = await import("@/lib/server/chain");
const { store } = await import("../store");
const { K } = await import("../keys");
const { POINTS_CONFIG, checkinReward, seasonAt } = await import("../config");
const { eligibleMemes, eligibleNfts } = await import("@/lib/eligible");
const { NFT_ADDRESS } = await import("@/lib/config");
const { partnerCalls } = await import("../chain");
const { activityBucket, communityBucket, walletProfile } = await import("../eligibility");
const { welcomeStatus } = await import("../welcome");
const { checkin } = await import("../checkin");
const { ledger } = await import("../ledger");
const { HttpError } = await import("../http");

type Call = { address: string; functionName: string; args: readonly unknown[] };

const T0 = Date.parse("2026-12-20T10:00:00.000Z");
const lc = (s: string) => s.toLowerCase();
const nft = (name: string) => lc(eligibleNfts().find((n) => n.name === name)!.address!);
const meme = (ticker: string) => eligibleMemes().find((m) => m.ticker === ticker)!;
const memeMin = (ticker: string) => BigInt(Math.ceil(meme(ticker).minHolding)) * BigInt(10) ** BigInt(meme(ticker).decimals);

/** the mocked chain: balances by `${contract}:${owner}`, and how it fails */
const chain = {
  calls: 0,
  contracts: [] as Call[][],
  batchSizes: [] as (number | undefined)[],
  balances: new Map<string, bigint>(),
  fail: null as null | "throw" | "all" | Set<string>,
};
const hold = (contract: string, owner: string, amount: bigint = BigInt(1)) => chain.balances.set(`${lc(contract)}:${lc(owner)}`, amount);
const silence = () => mock.method(console, "error", () => {});

let n = 0;
beforeEach(async () => {
  freshStores();
  mock.timers.enable({ apis: ["Date"], now: T0 });
  Object.assign(chain, { calls: 0, contracts: [], batchSizes: [], balances: new Map(), fail: null });
  // the Simp Cult owner map and tx counts come from the store; nothing reaches a real RPC
  await store().set(K.owners(), {});
  mock.method(publicClient, "readContract", async () => {
    throw new Error("no rpc in tests");
  });
  mock.method(publicClient, "getTransactionCount", async () => {
    throw new Error("no rpc in tests");
  });
  mock.method(publicClient, "multicall", (async (p: { contracts: Call[]; batchSize?: number }) => {
    chain.calls++;
    chain.contracts.push(p.contracts);
    chain.batchSizes.push(p.batchSize);
    if (chain.fail === "throw") throw new Error("rpc down");
    return p.contracts.map((c) => {
      if (chain.fail === "all" || (chain.fail instanceof Set && chain.fail.has(lc(c.address)))) {
        return { status: "failure", error: new Error("execution reverted"), result: undefined };
      }
      return { status: "success", result: chain.balances.get(`${lc(c.address)}:${lc(String(c.args[0]))}`) ?? BigInt(0) };
    });
  }) as never);
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

/** a fresh wallet with `tx` Monad transactions (below 50: not an active Monad user) */
async function fresh(tx = 3) {
  const a = wallet(0xa000 + n++);
  await store().set(K.txCount(a), String(tx));
  return a;
}

describe("partner: the list", () => {
  it("checks every listed contract but Simp Cult, memecoins from their minimum in base units", () => {
    const calls = partnerCalls();
    assert.equal(calls.length, eligibleNfts().length - 1 + eligibleMemes().length);
    assert.ok(calls.every((c) => lc(c.address) !== lc(NFT_ADDRESS)), "Simp Cult is read from the owner map, not here");
    assert.ok(calls.filter((c) => !c.label.startsWith("$")).every((c) => c.min === BigInt(1)), "an NFT counts from 1");
    const chog = calls.find((c) => c.label === "$CHOG")!;
    assert.equal(chog.min, memeMin("CHOG"));
    assert.equal(chog.min, BigInt(10_000) * BigInt(10) ** BigInt(18));
  });
});

describe("partner: who gets it", () => {
  it("a listed NFT makes a partner, in the amu bucket, with one multicall over the whole list", async () => {
    const a = await fresh();
    hold(nft("Skrumpeys"), a);
    const p = await walletProfile(a);
    assert.equal(p.category, "partner");
    assert.deepEqual(p.partner, ["Skrumpeys"]);
    assert.equal(communityBucket(p), "amu");
    assert.equal(activityBucket(p), "amu");
    assert.equal(chain.calls, 1);
    assert.equal(chain.contracts[0].length, partnerCalls().length);
    assert.equal(chain.batchSizes[0], 0, "batchSize 0: one aggregate3 eth_call, never split");
  });

  it("a memecoin at its minimum counts, and above it", async () => {
    const a = await fresh();
    hold(meme("CHOG").address!, a, memeMin("CHOG"));
    assert.equal((await walletProfile(a)).category, "partner");
    const b = await fresh();
    hold(meme("EMO").address!, b, memeMin("EMO") * BigInt(3));
    const p = await walletProfile(b);
    assert.equal(p.category, "partner");
    assert.deepEqual(p.partner, ["$EMO"]);
  });

  it("dust under the minimum doesn't count, and the refusal names the list (Simp Cult first)", async () => {
    const a = await fresh();
    hold(meme("CHOG").address!, a, memeMin("CHOG") - BigInt(1));
    const p = await walletProfile(a);
    assert.equal(p.category, "none");
    assert.deepEqual(p.partner, []);
    await assert.rejects(checkin(a), (e) => {
      assert.ok(e instanceof HttpError);
      assert.equal(e.status, 403);
      assert.equal(e.code, "not_eligible");
      assert.match(e.message, /hold an nft from Simp Cult, Skrumpeys/);
      assert.match(e.message, /\$CHOG \(10,000\+\)/);
      assert.match(e.message, /50\+ transactions on monad/);
      return true;
    });
  });

  it("several listed items: all of them, in list order", async () => {
    const a = await fresh();
    hold(meme("JAMES").address!, a, memeMin("JAMES"));
    hold(nft("Overnads"), a);
    hold(nft("Skrumpeys"), a);
    assert.deepEqual((await walletProfile(a)).partner, ["Skrumpeys", "Overnads", "$JAMES"]);
  });

  it("an active Monad user stays one whatever it holds, and the list isn't read", async () => {
    const a = await fresh(POINTS_CONFIG.tx.activeUser + 10);
    hold(nft("Skrumpeys"), a);
    const p = await walletProfile(a);
    assert.equal(p.category, "active_monad");
    assert.equal(p.partner, null);
    assert.equal(chain.calls, 0);
  });

  it("a Simp Cult holder stays a holder, and the list isn't read", async () => {
    const a = await fresh();
    await store().set(K.owners(), { [a]: [42] });
    hold(nft("Skrumpeys"), a);
    const p = await walletProfile(a);
    assert.equal(p.category, "holder");
    assert.equal(activityBucket(p), "active");
    assert.equal(p.partner, null);
    assert.equal(chain.calls, 0);
  });

  it("a holder that missed a snapshot can earn as a partner with another listed item (not with Simp Cult)", async () => {
    const a = await fresh();
    await store().set(K.owners(), { [a]: [42] });
    await store().saddEach(K.holdOut(seasonAt()), [a]);
    hold(lc(NFT_ADDRESS), a);
    assert.equal((await walletProfile(a)).category, "none", "Simp Cult itself isn't a partner item");
    const b = await fresh();
    await store().set(K.owners(), { [b]: [43] });
    await store().saddEach(K.holdOut(seasonAt()), [b]);
    hold(nft("The Bobs"), b);
    const p = await walletProfile(b);
    assert.equal(p.category, "partner");
    assert.equal(communityBucket(p), "amu");
  });
});

describe("partner: what it earns", () => {
  it("gets no welcome bonus", async () => {
    const a = await fresh();
    hold(nft("Skrumpeys"), a);
    const w = await welcomeStatus(await walletProfile(a));
    assert.deepEqual(w, { status: "not_eligible", reason: "partner" });
    assert.equal((await ledger(a)).length, 0);
  });

  it("checks in from the amu bucket at the normal rate", async () => {
    const a = await fresh();
    hold(meme("MOLANDAK").address!, a, memeMin("MOLANDAK"));
    const r = await checkin(a);
    assert.equal(r.entry.bucket, "amu");
    assert.equal(r.units, checkinReward(seasonAt(), 1));
    assert.equal(r.simpDay, 1);
    const [e] = await ledger(a);
    assert.equal(e.reason, "checkin");
    assert.equal(e.bucket, "amu");
  });
});

describe("partner: when the chain can't be read", () => {
  it("an RPC failure is a 503, never 'not eligible', and nothing is cached", async () => {
    silence();
    const a = await fresh();
    chain.fail = "throw";
    await assert.rejects(walletProfile(a), (e) => e instanceof HttpError && e.status === 503 && e.code === "chain_unavailable");
    await assert.rejects(checkin(a), (e) => e instanceof HttpError && e.status === 503 && e.code === "chain_unavailable");
    assert.equal(await store().get(K.partner(a)), null);
  });

  it("every read failing (a multicall that came back all failures) is a 503 too", async () => {
    silence();
    const a = await fresh();
    chain.fail = "all";
    await assert.rejects(walletProfile(a), (e) => e instanceof HttpError && e.status === 503);
    chain.fail = null;
    hold(nft("Skrumpeys"), a);
    assert.equal((await walletProfile(a)).category, "partner", "the next try reads again");
    assert.equal(chain.calls, 2);
  });

  it("one listed contract failing: a qualifying read is enough; with none qualifying it counts as not held (no 503), is re-read after a minute, and is logged", async () => {
    const log = silence();
    const a = await fresh();
    chain.fail = new Set([nft("Overnads")]);
    hold(nft("Skrumpeys"), a);
    assert.equal((await walletProfile(a)).category, "partner");
    assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /Overnads 0xfb5ba4061f5c50b1daa6c067bb2dfb0a8ebf6a8d/);
    // a broken contract must not lock every other wallet out (or stall the weekly close)
    const b = await fresh();
    assert.equal((await walletProfile(b)).category, "none");
    const reads = chain.calls;
    mock.timers.tick(30_000);
    await walletProfile(b);
    assert.equal(chain.calls, reads, "cached for a short while");
    mock.timers.tick(31_000);
    chain.fail = null;
    hold(nft("Overnads"), b);
    assert.equal((await walletProfile(b)).category, "partner", "re-read after a minute, once the contract answers");
  });
});

describe("partner: the cache", () => {
  it("a second check within 10 minutes reads no chain, yes or no; after 10 minutes it reads again", async () => {
    const yes = await fresh();
    const no = await fresh();
    hold(nft("Skrumpeys"), yes);
    assert.equal((await walletProfile(yes)).category, "partner");
    assert.equal((await walletProfile(no)).category, "none");
    assert.equal(chain.calls, 2);
    mock.timers.tick(9 * 60_000);
    assert.equal((await walletProfile(yes)).category, "partner");
    assert.equal((await walletProfile(no)).category, "none");
    assert.equal(chain.calls, 2, "both answers came from the cache");
    // sold in the meantime: the cached answer stands until it expires
    chain.balances.clear();
    mock.timers.tick(2 * 60_000);
    assert.equal((await walletProfile(yes)).category, "none");
    assert.equal(chain.calls, 3);
  });
});
