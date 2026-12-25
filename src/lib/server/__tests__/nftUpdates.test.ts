import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFunctionData, getAddress, zeroAddress, type Address, type Hex } from "viem";
import { NFT_BASE } from "@/lib/nft/media";
import { updateCalls } from "@/lib/nft/update";
import { sendMon } from "@/lib/treasury/actions";
import { safeAbi } from "@/lib/treasury/abi";
import { toSafeTx, type Call } from "@/lib/treasury/safe";
import { noteUpdate, nftUpdates } from "../nftUpdates";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const [treasury, friend, stranger] = [a(0x111), a(0x222), a(0x333)];
const RAN = "0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e";
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

/** a make-believe chain with one transaction on it */
function chain(calls: Call[], over: { to?: Address; status?: string; from?: Address; topic?: string; at?: number } = {}) {
  const tx = toSafeTx(calls, 3n);
  const input = encodeFunctionData({
    abi: safeAbi,
    functionName: "execTransaction",
    args: [tx.to, tx.value, tx.data, tx.operation, 0n, 0n, 0n, zeroAddress, zeroAddress, "0x"],
  });
  return {
    getTransaction: async () => ({ to: over.to ?? treasury, input }),
    getTransactionReceipt: async () => ({ status: over.status ?? "success", blockNumber: 9n, logs: [{ address: over.from ?? treasury, topics: [over.topic ?? RAN] }] }),
    getBlock: async () => ({ timestamp: BigInt(over.at ?? 1000) }),
  } as unknown as Parameters<typeof noteUpdate>[2];
}

test("only what the treasury really did gets on the record, once", async () => {
  const update = updateCalls(treasury, true, [{ id: 1, to: friend }]);
  const refused = [
    chain(update, { status: "reverted" }),
    chain(update, { to: stranger }),
    // the Safe's own "it failed inside" event, or the right event from another contract
    chain(update, { topic: hash(5) }),
    chain(update, { from: stranger }),
    chain([sendMon(friend, 1n)]),
  ];
  for (const c of refused) assert.equal(((await noteUpdate(treasury, hash(1), c)) as { status: number }).status, 400);
  const gone = { ...chain(update), getTransaction: async () => { throw new Error("not found"); } } as Parameters<typeof noteUpdate>[2];
  assert.equal(((await noteUpdate(treasury, hash(1), gone)) as { status: number }).status, 404);
  assert.deepEqual(await nftUpdates(), []);

  await noteUpdate(treasury, hash(1), chain(update));
  await noteUpdate(treasury, hash(1), chain(update));
  await noteUpdate(treasury, hash(2), chain(updateCalls(treasury, false, [{ id: 2, to: friend }]), { at: 2000 }));
  assert.deepEqual(await nftUpdates(), [
    { hash: hash(2), at: 2_000_000, moves: [{ id: 2, to: friend }] },
    { hash: hash(1), at: 1_000_000, base: NFT_BASE, moves: [{ id: 1, to: friend }] },
  ]);
});
