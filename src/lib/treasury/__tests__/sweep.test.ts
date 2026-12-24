import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, getAddress, parseEther, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { currentStep, FEW as SHOWN } from "@/app/treasury/setup/step";
import { NFT_ADDRESS } from "@/lib/config";
import { nftAbi, tokenAbi } from "../abi";
import { checkTx, mon, type Tx } from "../check";
import { launchOf } from "../launcher";
import { FEW, fewMover, fewMoverTx } from "../mover";
import { findTokens, keyOf, monToMove, readTokens, sweep, type Item, type Progress } from "../sweep";
import { TOKENS } from "../tokens";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const [me, main, treasury, junk, odd] = [a(1), a(2), a(3), a(4), a(5)];
const GWEI = 10n ** 9n;
const SMART = "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b" as Hex;

type World = {
  mon: bigint;
  /** the code the wallet has now and had four blocks ago */
  code: [now: Hex, before: Hex];
  /** in how many more looks the wallet counts as having just sent something */
  restless: number;
  tokens: Record<Address, bigint>;
  nfts: Set<number>;
  gas: bigint;
  refuses: Set<Address>;
  busy: boolean;
};
/** a wallet on a make-believe chain; `send` changes it like the real one would */
function world(over: Partial<World> = {}) {
  const w: World = { mon: parseEther("50"), code: ["0x", "0x"], restless: 0, tokens: {}, nfts: new Set(), gas: 41_000n, refuses: new Set(), busy: false, ...over };
  const client = {
    getBalance: async () => w.mon,
    getCode: async ({ blockNumber }: { blockNumber?: bigint }) => (blockNumber === undefined ? w.code[0] : w.code[1]),
    getBlockNumber: async () => 100n,
    getTransactionCount: async ({ blockNumber }: { blockNumber?: bigint }) => (blockNumber === undefined ? 9 : w.restless-- > 0 ? 8 : 9),
    getGasPrice: async () => 100n * GWEI,
    estimateGas: async () => w.gas,
    call: async ({ to }: { to: Address }) => {
      if (w.busy) throw new Error("fetch failed");
      if (w.refuses.has(to)) throw new Error("execution reverted");
      return { data: undefined };
    },
    readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args: [never] }) =>
      functionName === "ownerOf" ? (w.nfts.has(Number(args[0])) ? me : treasury) : (w.tokens[address] ?? 0n),
  } as unknown as PublicClient;
  const sent: Tx[] = [];
  const send = async (tx: Tx, gas: bigint) => {
    sent.push(tx);
    w.mon -= (tx.value ?? 0n) + gas * 100n * GWEI;
    if (tx.to in w.tokens) w.tokens[tx.to] = 0n;
    w.restless = 3;
  };
  return { w, client, send, sent };
}
const token = (address: Address): Item => ({ kind: "token", token: { address, symbol: "X", decimals: 18 }, amount: 5n });
const run = async (x: ReturnType<typeof world>, items: Item[], over: Partial<Parameters<typeof sweep>[0]> = {}) => {
  const seen: Record<string, Progress> = {};
  const r = await sweep({ client: x.client, from: me, treasury, main, items, send: x.send, on: (k, p) => void (seen[k] = p), pause: async () => {}, ...over });
  return { ...r, seen };
};
const MON: Item = { kind: "mon", amount: 1n };

test("a wallet is emptied one thing at a time, MON last, and only to the treasury", async () => {
  const x = world({ tokens: { [junk]: 5n }, nfts: new Set([7]) });
  const r = await run(x, [MON, token(junk), { kind: "nft", id: 7 }]);
  assert.deepEqual([r.refused, r.monKept], [0, false]);
  assert.deepEqual(x.sent.map((t) => getAddress(t.to)), [getAddress(NFT_ADDRESS), junk, treasury]);
  assert.deepEqual(decodeFunctionData({ abi: nftAbi, data: x.sent[0].data }).args?.slice(0, 3), [me, treasury, 7n]);
  assert.deepEqual(decodeFunctionData({ abi: tokenAbi, data: x.sent[1].data }).args, [treasury, 5n]);
  assert.ok(x.w.mon > 0n && x.w.mon < parseEther("0.03"), `${mon(x.w.mon)} MON left`);
  assert.deepEqual(Object.values(r.seen), ["done", "done", "done"]);
});

test("nothing is ever taken out of the main wallet or the treasury this way", async () => {
  const x = world();
  await assert.rejects(run(x, [MON], { from: main }), /stay with it/);
  await assert.rejects(run(x, [MON], { from: treasury }), /treasury itself/);
  assert.equal(x.sent.length, 0);
});

test("what is gone already is not sent again", async () => {
  const x = world({ tokens: { [junk]: 0n } });
  const r = await run(x, [token(junk), { kind: "nft", id: 7 }]);
  assert.equal(x.sent.length, 0);
  assert.deepEqual(Object.values(r.seen), ["done", "done"]);
});

test("a token that refuses is skipped, and MON waits, because trying again costs fees", async () => {
  const x = world({ tokens: { [junk]: 5n, [odd]: 5n }, refuses: new Set([junk]) });
  const r = await run(x, [MON, token(junk), token(odd)]);
  assert.deepEqual([r.refused, r.monKept], [1, true]);
  assert.deepEqual(x.sent.map((t) => t.to), [odd]);
  assert.equal(typeof r.seen[junk], "object");
  assert.equal(r.seen.mon, undefined);
});

test("a token that wants a huge fee is left alone", async () => {
  const x = world({ tokens: { [junk]: 5n }, gas: 25_000_000n });
  const r = await run(x, [token(junk)]);
  assert.equal(r.refused, 1);
  assert.equal(x.sent.length, 0);
});

test("a no in the wallet, or no answer from Monad, ends it there", async () => {
  const x = world({ tokens: { [junk]: 5n, [odd]: 5n } });
  let asked = 0;
  const no = async () => {
    asked++;
    throw new Error("User rejected the request.");
  };
  await assert.rejects(run(x, [MON, token(junk), token(odd)], { send: no }), /rejected/);
  assert.equal(asked, 1);
  await assert.rejects(run(world({ tokens: { [junk]: 5n }, busy: true }), [token(junk)]), /Couldn't check/);
  const left = world({ tokens: { [junk]: 5n, [odd]: 5n } });
  await run(left, [token(junk), token(odd)], { going: () => left.sent.length === 0 });
  assert.equal(left.sent.length, 1, "stops when the page is gone");
});

test("a wallet with a smart account keeps its 10 MON", async () => {
  const x = world({ code: [SMART, SMART] });
  const all = await monToMove(x.client, me, treasury);
  assert.ok(all < parseEther("40") && all > parseEther("39.9"));
  await run(x, [MON]);
  assert.ok(x.w.mon >= parseEther("10") && x.w.mon < parseEther("10.03"));
  assert.equal(await monToMove(world({ mon: parseEther("9"), code: [SMART, SMART] }).client, me, treasury), 0n);
  assert.equal(await monToMove(world({ mon: 5n }).client, me, treasury), 0n);
});

test("a payment that leaves less than 10 MON is only let through where Monad allows it", async () => {
  const pay = { to: treasury, data: "0x" as Hex, value: parseEther("45") };
  const said = async (over: Partial<World>, tx: Tx = pay) => checkTx(world(over).client, me, tx);
  assert.equal((await said({})).ok, true);
  const no = async (over: Partial<World>, why: RegExp) => {
    const r = await said(over);
    assert.ok(!r.ok && r.later && why.test(r.why), JSON.stringify(r.ok ? "let through" : r));
  };
  await no({ code: [SMART, SMART] }, /smart account/);
  await no({ code: ["0x", SMART] }, /short break/);
  await no({ restless: 1 }, /short break/);
  assert.equal((await said({ code: [SMART, SMART] }, { ...pay, value: parseEther("39") })).ok, true, "10 stay");
  assert.equal((await said({ mon: parseEther("5"), code: [SMART, SMART] }, { to: junk, data: "0x" })).ok, true, "a fee alone may go below");
  const poor = await said({ mon: parseEther("45") });
  assert.ok(!poor.ok && poor.later);
});

/** Monad's list, asked in bundles: each entry is what one bundle gets, and after the last one it is down */
const NO = { error: { code: -32601, message: "Method not found" } };
const answer = (...bundles: unknown[][]) => {
  const asked: unknown[][] = [];
  const ask = (async (_: string, init: { body: string }) => {
    asked.push(JSON.parse(init.body).map((q: { params: unknown }) => q.params));
    const b = bundles.shift();
    if (!b) throw new Error("down");
    return { json: async () => b };
  }) as unknown as typeof fetch;
  return { find: () => findTokens(me, ask, async () => {}), asked };
};
const held = (contractAddress: string, tokenBalance: string | null) => ({ contractAddress, tokenBalance });
const page = (tokenBalances: unknown[], pageKey?: string) => ({ result: { tokenBalances, pageKey } });

test("the list of tokens is read page by page, without empty ones, and says when it isn't complete", async () => {
  const two = answer([page([held(junk, `0x${"0".repeat(63)}a`), held(a(8), zeroHash), held(a(9), null), held("nonsense", "0x1")], "k")], [page([held(odd, "0x01")])]);
  assert.deepEqual(await two.find(), { found: [junk, odd], all: true });
  assert.deepEqual(two.asked.map((q) => q[0]), [[me, "erc20"], [me, "erc20", { pageKey: "k" }]]);
  assert.deepEqual(await answer([page([held(junk, "0x1")], "k")]).find(), { found: [junk], all: false });
});

test("the list is asked again while the machines that answer don't know the question, but not for ever", async () => {
  const late = answer([NO, NO], [NO, page([held(junk, "0x1")]), NO]);
  assert.deepEqual(await late.find(), { found: [junk], all: true });
  assert.equal(late.asked.length, 2);
  const never = answer(...Array.from({ length: 50 }, () => [NO]));
  assert.deepEqual(await never.find(), { found: [], all: false });
  assert.equal(never.asked.length, 8);
  assert.deepEqual(await answer().find(), { found: [], all: false });
});

test("only real tokens are offered: no NFT collection, and never the Simp Cult one as a token", async () => {
  const about: Record<string, Record<string, unknown>> = {
    [TOKENS[0].address]: { balanceOf: 3n },
    [junk]: { balanceOf: 4n, symbol: "a very long name that goes on", decimals: 6 },
    [odd]: { balanceOf: 1n, symbol: "NFTS" },
    [a(6)]: { balanceOf: 1n, symbol: "TRICK", decimals: 0, supportsInterface: true },
    [a(7)]: { balanceOf: 0n, decimals: 18 },
  };
  const asked = new Set<string>();
  const client = {
    multicall: async ({ contracts }: { contracts: { address: Address; functionName: string }[] }) =>
      contracts.map(({ address, functionName }) => {
        asked.add(address.toLowerCase());
        const result = about[address]?.[functionName];
        return result === undefined ? { status: "failure" } : { status: "success", result };
      }),
  } as unknown as PublicClient;
  const got = await readTokens(client, me, [junk, odd, a(6), a(7), TOKENS[0].address, getAddress(NFT_ADDRESS)]);
  assert.deepEqual(got, [
    { token: TOKENS[0], amount: 3n },
    { token: { address: junk, symbol: "a very long name tha", decimals: 6 }, amount: 4n },
  ]);
  assert.ok(!asked.has(NFT_ADDRESS.toLowerCase()));
  const dead = { multicall: async ({ contracts }: { contracts: unknown[] }) => contracts.map(() => ({ status: "failure" })) } as unknown as PublicClient;
  await assert.rejects(readTokens(dead, me, []), "no answer is not an empty wallet");
});

test("every item has its own key", () => {
  assert.equal(new Set([MON, token(junk), token(odd), { kind: "nft", id: 1 } as const, { kind: "nft", id: 2 } as const].map(keyOf)).size, 5);
});

// ------------------------------------------------------------ the second mover and where the setup stands
const settings = { mainWallet: getAddress("0xbb4d7477A43E26328cF4Cb811dCD6d03e6965786"), secondKey: a(11), backupKey: a(12), nft: getAddress(NFT_ADDRESS), keep: 50n, salt: zeroHash };

test("the second mover belongs to one treasury and leaves the number the page shows", () => {
  assert.equal(BigInt(SHOWN), FEW);
  const l = launchOf(settings);
  const tx = fewMoverTx(l);
  assert.ok(tx.data.endsWith(FEW.toString(16).padStart(64, "0")), "the number comes last in its settings");
  for (const x of [l.treasury, l.guard, l.settings.mainWallet, l.settings.nft]) assert.ok(tx.data.toLowerCase().includes(x.slice(2).toLowerCase()));
  assert.notEqual(fewMover(l), l.mover);
  assert.notEqual(fewMover(l), fewMover(launchOf({ ...settings, secondKey: a(13) })));
});

test("the setup goes on only when the NFTs have moved and no mover may touch the rest", () => {
  const launch = launchOf(settings);
  const state = { ownsNft: true, tested: [1, 2, 3], owners: [1, 2, 3] } as never;
  const at = (n: number, keep: number, one = false, two = false, fundsDone = true) =>
    currentStep({ launch, state, connected: true, saved: { fundsDone }, nfts: { ids: Array.from({ length: n }, (_, i) => i), approved: one }, few: { approved: two }, keep });
  assert.equal(at(130, 50, false, false, false), 6);
  assert.equal(at(130, 50), 7);
  assert.equal(at(50, 50), 8);
  assert.equal(at(50, 50, true), 7);
  assert.equal(at(50, 5), 7);
  assert.equal(at(5, 5, false, true), 7);
  assert.equal(at(5, 5), 8);
  assert.equal(at(5, 50), 8);
});
