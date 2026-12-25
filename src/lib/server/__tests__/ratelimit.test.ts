import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "./harness";

const { rateLimit, localLimit } = await import("../ratelimit");

// the middle of an hour, and it stays there: no window ends while a test is counting
mock.timers.enable({ apis: ["Date"], now: 1_800_001_800_000 });

test("rateLimit: once a window is over, the rest of it is refused without a Redis command", async () => {
  const { kv } = freshStores();
  globalThis.__simpRlBlocked?.clear();
  const got: boolean[] = [];
  for (let i = 0; i < 6; i++) got.push(await rateLimit("t1", "who", 2, 60));
  assert.deepEqual(got, [true, true, false, false, false, false]);
  assert.equal(kv.calls.incr, 3, "two allowed + the first refusal; the other refusals come from memory");
});

test("rateLimit: separate ids and scopes count separately", async () => {
  freshStores();
  globalThis.__simpRlBlocked?.clear();
  assert.equal(await rateLimit("t2", "a", 1, 60), true);
  assert.equal(await rateLimit("t2", "a", 1, 60), false);
  assert.equal(await rateLimit("t2", "b", 1, 60), true);
  assert.equal(await rateLimit("t3", "a", 1, 60), true);
});

test("localLimit: counts in memory per scope and id", () => {
  globalThis.__simpRlLocal?.clear();
  const a = Array.from({ length: 5 }, () => localLimit("l1", "x", 3, 60));
  assert.deepEqual(a, [true, true, true, false, false]);
  assert.equal(localLimit("l1", "y", 3, 60), true);
  assert.equal(localLimit("l2", "x", 3, 60), true);
});

test("rateLimit: a window of a minute stays in the database's memory, a longer one is stored", async () => {
  const { kv } = freshStores();
  await rateLimit("t4", "a", 5, 60);
  await rateLimit("t4", "a", 5, 3600);
  assert.equal((await kv.keys("rl:t4:")).length, 1);
  assert.equal((await kv.keys("rlk:t4:")).length, 1);
});

test("rateLimit: a strict one passes the database's refusal on instead of counting here", async () => {
  const { kv } = freshStores();
  kv.incr = async () => Promise.reject(new Error("ERR max requests limit exceeded. Limit: 500000"));
  assert.equal(await rateLimit("t5", "a", 5, 3600), true);
  await assert.rejects(rateLimit("t5", "a", 5, 3600, { strict: true }), /max requests limit/);
});

test("localLimit: thousands of new callers don't push out one who is being counted", () => {
  globalThis.__simpRlLocal?.clear();
  for (let i = 0; i < 3; i++) localLimit("l3", "x", 3, 3600);
  for (let i = 0; i < 19_000; i++) localLimit("l3", `n${i}`, 3, 3600);
  assert.equal(localLimit("l3", "x", 3, 3600), false);
  for (let i = 0; i < 100_000; i++) localLimit("l4", `n${i}`, 3, 3600);
  assert.ok(globalThis.__simpRlLocal!.size <= 20_001, "and the list stays bounded");
  globalThis.__simpRlLocal?.clear();
});
