import test, { afterEach } from "node:test";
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

/** X as the free lookup shows it: a post → what its account is called now, or why there is no answer */
const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
function fakeX(posts: Record<string, string | 404 | 503>) {
  const reads: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const id = new URL(new URL(String(input)).searchParams.get("url")!).pathname.split("/")[3];
    reads.push(id);
    const is = posts[id] ?? 404;
    return typeof is === "number" ? new Response("", { status: is }) : Response.json({ author_url: `https://x.com/${is}`, author_name: is, html: "" });
  }) as typeof fetch;
  return { posts, reads };
}
let clock = Date.now() - 1_000_000;
/** linked with a proof post, each one later than the last */
async function linkWith(addr: string, handle: string, post: string) {
  const at = (clock += 1000);
  await store().set(K.xHandle(addr), { handle, verified: true, code: "simp-000000", at, verifiedAt: at, post });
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

test("a new name on X is still the same account", async () => {
  freshStores();
  const a = wallet(0xf11), b = wallet(0xf12);
  const x = fakeX({ "11": "Before", "12": "After" });
  await linkWith(a, "Before", "11");
  assert.equal(await claimFollow(a, "monad"), 500);
  // the account is renamed and proves its new name for another wallet
  x.posts["11"] = "After";
  await linkWith(b, "After", "12");
  await assert.rejects(claimFollow(b, "monad"), { status: 409, message: /already got these points/ });
  assert.equal(await claimFollow(b, "categorylabs"), 500, "what it never collected is still open");
  // and the first wallet can't go on under the name that is gone
  await assert.rejects(claimFollow(a, "categorylabs"), { status: 409, message: /called @after now/ });
  assert.equal(await getBalance(a) + await getBalance(b), 1000);
});

test("whoever really changed their name links it again and goes on", async () => {
  freshStores();
  const a = wallet(0xf13);
  const x = fakeX({ "13": "old_me", "14": "new_me" });
  await linkWith(a, "old_me", "13");
  assert.equal(await claimFollow(a, "monad"), 500);
  x.posts["13"] = "new_me";
  await linkWith(a, "new_me", "14");
  assert.equal(await claimFollow(a, "monad"), 0);
  assert.equal(await claimFollow(a, "lambe1981"), 1000);
});

test("going back to the old name doesn't make it a new account either", async () => {
  freshStores();
  const [a, b, c] = [0xf21, 0xf22, 0xf23].map((n) => wallet(n));
  const x = fakeX({ "41": "nameone", "42": "nametwo", "43": "other" });
  await linkWith(a, "nameone", "41");
  await claimFollow(a, "monad");
  x.posts["41"] = "nametwo";
  await linkWith(b, "nametwo", "42");
  await claimFollow(b, "categorylabs");
  await linkWith(c, "other", "43");
  await claimFollow(c, "monad");
  x.posts["41"] = x.posts["42"] = "nameone";
  await assert.rejects(claimFollow(a, "categorylabs"), { status: 409, message: /already got these points/ });
  await assert.rejects(claimFollow(b, "monad"), { status: 409, message: /called @nameone now/ });
});

test("a reward from before posts were kept still counts, by a post that was paid", async () => {
  freshStores();
  const a = wallet(0xf31), b = wallet(0xf32);
  await link(a, "early");
  await store().zincrby(K.lb(seasonAt()), 100, a);
  await store().hsetStr(K.follows(a), "monad", "1");
  await store().set(K.followedBy("early", "monad"), a);
  await store().set(K.sub("s1"), { id: "s1", kind: "simp_post", address: a, status: "approved", tweetId: "51", handle: "Early", handleVerified: true, at: 1 });
  await store().zadd(K.subsUser(a), 1, "s1");
  fakeX({ "51": "later", "52": "later" });
  await linkWith(b, "later", "52");
  await assert.rejects(claimFollow(b, "monad"), { status: 409, message: /already got these points/ });
});

test("each account is compared with the earlier ones once", async () => {
  freshStores();
  const [a, b, c] = [0xf14, 0xf15, 0xf16].map((n) => wallet(n));
  const x = fakeX({ "21": "one", "22": "two", "23": "three" });
  await linkWith(a, "one", "21");
  await linkWith(b, "two", "22");
  await linkWith(c, "three", "23");
  await claimFollow(a, "monad");
  await claimFollow(b, "monad");
  await claimFollow(b, "categorylabs");
  await claimFollow(c, "monad");
  assert.equal(x.reads.filter((id) => id === "21").length, 3, "its own claim, then once for b and once for c");
});

test("no answer from X pays nobody, and the next try goes on; a deleted post stops nobody", async () => {
  freshStores();
  const a = wallet(0xf17), b = wallet(0xf18);
  const x = fakeX({ "31": "first", "32": "second" });
  await linkWith(a, "first", "31");
  await claimFollow(a, "monad");
  await linkWith(b, "second", "32");
  x.posts["31"] = 503;
  await assert.rejects(claimFollow(b, "monad"), { status: 503 });
  assert.equal(await getBalance(b), 0);
  assert.equal(await store().get(K.followedBy("second", "monad")), null, "nothing is taken by a try that failed");
  x.posts["31"] = 404;
  assert.equal(await claimFollow(b, "monad"), 500);
});

test("only the listed accounts", async () => {
  freshStores();
  for (const t of ["", "toString", "elonmusk"]) await assert.rejects(claimFollow(wallet(0xf05), t), { status: 400 });
});
