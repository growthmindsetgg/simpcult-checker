import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddress, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { TreasuryState } from "@/lib/treasury/discover";
import { sendMon } from "@/lib/treasury/actions";
import { safeTypedData, toSafeTx, type SafeTx } from "@/lib/treasury/safe";
import { keyMessage, removeMessage } from "@/lib/treasury/wire";
import { addKeyProof, addSignature, keyProofs, removeWaiting, waiting } from "../treasury";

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
