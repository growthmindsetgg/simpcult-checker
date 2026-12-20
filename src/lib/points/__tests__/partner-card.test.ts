/**
 * The partner category with the Monad Card on (MONAD_CARD_ENABLED is fixed when config.ts loads,
 * so the env is set before anything is imported): a card holder stays a card holder whatever
 * else it holds, and the list isn't read for it. Chain reads are mocked.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

const CARD = "0x00000000000000000000000000000000000ca4d0";
process.env.NEXT_PUBLIC_MONAD_CARD_ADDRESS = CARD;
process.env.NEXT_PUBLIC_MONAD_CARD_STANDARD = "erc721";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { publicClient } = await import("@/lib/server/chain");
const { store } = await import("../store");
const { K } = await import("../keys");
const { MONAD_CARD_ENABLED } = await import("../config");
const { eligibleNfts } = await import("@/lib/eligible");
const { communityBucket, notEligible, walletProfile } = await import("../eligibility");
const { welcomeStatus } = await import("../welcome");

type Call = { address: string; args: readonly unknown[] };
const lc = (s: string) => s.toLowerCase();
const skrumpeys = lc(eligibleNfts().find((x) => x.name === "Skrumpeys")!.address!);

let cards = new Set<string>();
let held = new Set<string>();
let multicalls = 0;
let n = 0;

beforeEach(async () => {
  freshStores();
  cards = new Set();
  held = new Set();
  multicalls = 0;
  await store().set(K.owners(), {});
  mock.method(publicClient, "readContract", (async (p: { address: string; functionName: string; args: readonly unknown[] }) => {
    if (lc(p.address) === CARD && p.functionName === "balanceOf") return cards.has(lc(String(p.args[0]))) ? BigInt(1) : BigInt(0);
    throw new Error("no rpc in tests");
  }) as never);
  mock.method(publicClient, "multicall", (async (p: { contracts: Call[] }) => {
    multicalls++;
    return p.contracts.map((c) => ({ status: "success", result: held.has(`${lc(c.address)}:${lc(String(c.args[0]))}`) ? BigInt(1) : BigInt(0) }));
  }) as never);
});
afterEach(() => mock.restoreAll());

async function fresh(tx = 3) {
  const a = wallet(0xc000 + n++);
  await store().set(K.txCount(a), String(tx));
  return a;
}

describe("partner with the Monad Card on", () => {
  it("the card is on in this file", () => assert.equal(MONAD_CARD_ENABLED, true));

  it("a card holder stays a card holder (card bucket, welcome as before) and the list isn't read", async () => {
    const a = await fresh();
    cards.add(a);
    held.add(`${skrumpeys}:${a}`);
    const p = await walletProfile(a);
    assert.equal(p.category, "card");
    assert.equal(communityBucket(p), "card");
    assert.equal(p.partner, null);
    assert.equal(multicalls, 0);
    const w = await welcomeStatus(p);
    assert.equal(w.status, "granted");
  });

  it("without the card the same wallet is a partner in amu", async () => {
    const a = await fresh();
    held.add(`${skrumpeys}:${a}`);
    const p = await walletProfile(a);
    assert.equal(p.category, "partner");
    assert.equal(communityBucket(p), "amu");
    assert.equal(multicalls, 1);
  });

  it("the refusal names the card next to the list and the 50+ transactions", async () => {
    const a = await fresh();
    const p = await walletProfile(a);
    assert.equal(p.category, "none");
    const e = notEligible(p);
    assert.match(e.message, /hold an nft from Simp Cult, .* tokens, or a monad card, or make 50\+ transactions on monad\./);
  });
});
