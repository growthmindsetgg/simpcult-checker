import test from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "./harness";

const { rateLimit, localLimit } = await import("../ratelimit");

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
