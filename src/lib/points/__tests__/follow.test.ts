import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/** follow rewards: a linked X account, once per target for the wallet and for the X account */
const { claimFollow, followState, FOLLOWS } = await import("@/lib/points/follow");
const { getBalance } = await import("@/lib/points");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");
const { seasonAt } = await import("@/lib/points/config");

async function link(addr: string, handle: string) {
  await store().set(K.xHandle(addr), { handle, verified: true });
  await store().set(K.xOwner(handle), addr);
}

test("the six accounts pay what the tour promises", () => {
  assert.deepEqual(Object.values(FOLLOWS).map((f) => f.points), [500, 500, 1000, 1000, 1000, 1000]);
});

test("nothing without a linked X account", async () => {
  freshStores();
  const a = wallet(0xf01);
  await assert.rejects(claimFollow(a, "monad"), { status: 403 });
  assert.equal(await getBalance(a), 0);
  assert.deepEqual(await followState(a), { xLinked: false, done: [] });
});

test("paid once, off the season board", async () => {
  freshStores();
  const a = wallet(0xf02);
  await link(a, "somebody");
  assert.equal(await claimFollow(a, "monad"), 500);
  assert.equal(await claimFollow(a, "monad"), 0);
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => claimFollow(a, "lambe1981")))).sort(), [0, 0, 1000]);
  assert.equal(await getBalance(a), 1500);
  assert.equal(await store().zscore(K.lb(seasonAt(Date.now())), a), null);
  assert.deepEqual((await followState(a)).done, ["monad", "lambe1981"]);
});

test("one X account can't collect again from a second wallet", async () => {
  freshStores();
  const a = wallet(0xf03), b = wallet(0xf04);
  await link(a, "hopper");
  assert.equal(await claimFollow(a, "monad"), 500);
  await link(b, "Hopper");
  await assert.rejects(claimFollow(b, "monad"), { status: 409 });
  assert.equal(await claimFollow(b, "categorylabs"), 500, "a target it never claimed is still open");
});

test("only the listed accounts", async () => {
  freshStores();
  for (const t of ["", "toString", "elonmusk"]) await assert.rejects(claimFollow(wallet(0xf05), t), { status: 400 });
});
