import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeAbiParameters, encodeFunctionResult, getAddress, multicall3Abi, zeroAddress, zeroHash, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { NFT_ADDRESS } from "@/lib/config";
import type { TreasuryState } from "@/lib/treasury/discover";
import { sendMon } from "@/lib/treasury/actions";
import { launchOf } from "@/lib/treasury/launcher";
import { safeTypedData, toSafeTx, type SafeTx } from "@/lib/treasury/safe";
import { keyMessage, removeMessage } from "@/lib/treasury/wire";
import { GET } from "@/app/api/treasury/txs/route";
import { addKeyProof, addSignature, keyProofs, provedLaunch, removeWaiting, waiting, waitingShown } from "../treasury";

const [main, second, stranger] = Array.from({ length: 3 }, () => privateKeyToAccount(generatePrivateKey()));
const to = getAddress(`0x${"5".repeat(40)}`);
let n = 0;
const newTreasury = () => getAddress(`0x${(++n).toString(16).padStart(40, "7")}`);
const state = (nonce = 0n): TreasuryState => ({
  owners: [main.address, second.address],
  threshold: 2,
  nonce,
  mainWallet: main.address,
  agentOn: true,
  tested: [],
  ownsNft: true,
});
const pay = (nonce: bigint, amount = 1n) => toSafeTx([sendMon(to, amount)], nonce);
const sign = (who: typeof main, treasury: Address, tx: SafeTx) => who.signTypedData(safeTypedData(treasury, tx));

test("two signers' signatures end up on one waiting transaction", async () => {
  const t = newTreasury();
  const tx = pay(0n);
  assert.ok("hash" in (await addSignature(t, state(), tx, await sign(main, t, tx))));
  assert.ok("hash" in (await addSignature(t, state(), tx, await sign(second, t, tx))));
  assert.ok("hash" in (await addSignature(t, state(), tx, await sign(second, t, tx))), "signing twice is harmless");
  const [one, ...more] = await waiting(t);
  assert.equal(more.length, 0);
  assert.deepEqual(one.signatures.map((s) => getAddress(s.signer)).sort(), [main.address, second.address].sort());
  assert.deepEqual(await waiting(newTreasury()), [], "another treasury has its own list");
});

test("nobody else's signature is kept, nor one for another treasury or another payment", async () => {
  const t = newTreasury();
  const tx = pay(0n);
  const refused = async (sig: `0x${string}`, x = tx) => (await addSignature(t, state(), x, sig)) as { status: number };
  assert.equal((await refused(await sign(stranger, t, tx))).status, 403);
  assert.equal((await refused(await sign(main, newTreasury(), tx))).status, 403);
  assert.equal((await refused(await sign(main, t, pay(0n, 2n)))).status, 403);
  assert.equal((await refused(`0x${"00".repeat(65)}`)).status, 400);
  assert.deepEqual(await waiting(t), []);
});

test("used numbers go, far ones are refused, and only a signer can take one off", async () => {
  const t = newTreasury();
  for (const nonce of [0n, 1n]) await addSignature(t, state(), pay(nonce), await sign(main, t, pay(nonce)));
  assert.equal(((await addSignature(t, state(1n), pay(0n), await sign(main, t, pay(0n)))) as { status: number }).status, 409);
  assert.equal(((await addSignature(t, state(), pay(99n), await sign(main, t, pay(99n)))) as { status: number }).status, 400);
  await addSignature(t, state(1n), pay(1n), await sign(second, t, pay(1n)));
  const list = await waiting(t);
  assert.deepEqual(list.map((x) => x.tx.nonce), ["1"], "number 0 has been used, so it left the list");

  const hash = list[0].hash;
  const message = removeMessage(hash);
  assert.equal(((await removeWaiting(t, state(1n), hash, await stranger.signMessage({ message }))) as { status: number }).status, 403);
  assert.equal((await waiting(t)).length, 1);
  assert.deepEqual(await removeWaiting(t, state(1n), hash, await second.signMessage({ message })), { removed: true });
  assert.deepEqual(await waiting(t), []);
});

test("a pairing code collects only keys that signed for that main wallet", async () => {
  const code = "ab".repeat(16);
  const proof = await second.signMessage({ message: keyMessage(main.address, second.address) });
  assert.deepEqual(await addKeyProof(code, main.address, second.address, proof), { ok: true });
  assert.equal(((await addKeyProof(code, main.address, stranger.address, proof)) as { status: number }).status, 400);
  assert.equal(((await addKeyProof(code, stranger.address, second.address, proof)) as { status: number }).status, 400);
  assert.deepEqual((await keyProofs(code)).map((k) => getAddress(k.address)), [second.address]);
  assert.deepEqual(await keyProofs("cd".repeat(16)), []);
});

test("the pages share one list for a few seconds, and see a signature or a removal at once", async () => {
  const t = newTreasury();
  const tx = pay(0n);
  const none = await waitingShown(t);
  assert.deepEqual(none, []);
  assert.equal(await waitingShown(t), none, "the same answer, not a second read");
  const r = (await addSignature(t, state(), tx, await sign(main, t, tx))) as { hash: `0x${string}` };
  const one = await waitingShown(t);
  assert.deepEqual(one.map((p) => p.hash), [r.hash]);
  globalThis.__simpMemo!.get(`waiting:${t.toLowerCase()}`)!.at -= 5_000;
  assert.notEqual(await waitingShown(t), one, "read again after five seconds");
  await removeWaiting(t, state(), r.hash, await second.signMessage({ message: removeMessage(r.hash) }));
  assert.deepEqual(await waitingShown(t), []);
});

test("an address that is no treasury of ours is looked up once for the pages, and again for every signature", async () => {
  const launcher = getAddress(`0x${"9".repeat(40)}`);
  const real = globalThis.fetch;
  let looks = 0;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const one = (q: { id: number; method: string }) => {
      if (q.method === "eth_getCode") looks++;
      return { jsonrpc: "2.0", id: q.id, result: "0x" };
    };
    const body = JSON.parse(String(init!.body));
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    for (let i = 0; i < 3; i++) assert.equal((await GET(new Request(`https://simpcult.com/api/treasury/txs?launcher=${launcher}`))).status, 404);
    assert.equal(looks, 1);
    assert.equal(await provedLaunch(launcher, { fresh: true }), null);
    assert.equal(looks, 2);
  } finally {
    globalThis.fetch = real;
  }
});

test("a venue with its treasury pages open is always answered, and asks the chain once", async (t) => {
  const settings = { mainWallet: main.address, secondKey: second.address, backupKey: zeroAddress, nft: NFT_ADDRESS, keep: 50n, salt: zeroHash };
  const { launcher } = launchOf(settings);
  // the six settings, in the order they are read
  const six = [settings.mainWallet, settings.secondKey, settings.backupKey, settings.nft]
    .map((a) => encodeAbiParameters([{ type: "address" }], [a]))
    .concat(encodeAbiParameters([{ type: "uint256" }], [settings.keep]), settings.salt);
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const one = (q: { id: number; method: string }) => {
      asked.push(q.method);
      const result = q.method === "eth_getCode" ? "0x60" : encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: six.map((returnData) => ({ success: true, returnData })) });
      return { jsonrpc: "2.0", id: q.id, result };
    };
    const body = JSON.parse(String(init!.body));
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.mock.timers.enable({ apis: ["Date"], now: Math.ceil(Date.now() / 60_000) * 60_000 });
  try {
    // three minutes of sixty people behind one address, two pages each on screen: every page asks once in six seconds
    for (let round = 0; round < 3 * 10; round++) {
      for (let page = 0; page < 120; page++) {
        const r = await GET(new Request(`https://simpcult.com/api/treasury/txs?launcher=${launcher}`, { headers: { "x-forwarded-for": "203.0.113.60" } }));
        assert.equal(r.status, 200, `page ${page} in round ${round}`);
        if (!page) assert.deepEqual(await r.json(), { waiting: [] });
      }
      t.mock.timers.tick(6_000);
    }
    assert.deepEqual(asked, ["eth_getCode", "eth_call"]);
  } finally {
    globalThis.fetch = real;
  }
});
