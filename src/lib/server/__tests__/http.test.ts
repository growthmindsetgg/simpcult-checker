import test from "node:test";
import assert from "node:assert/strict";
import { fail, guard } from "../http";
import { StorageUnconfiguredError } from "../store";

const answer = async (e: unknown) => {
  const r = await guard(async () => {
    throw e;
  })();
  return [r.status, ((await r.json()) as { error: string }).error];
};

test("without a database, or on a preview that may not write, the answer is 503; any other trouble is 502", async (t) => {
  const quiet = console.error;
  console.error = () => {};
  t.after(() => void (console.error = quiet));
  const offline = [503, "sign-in is offline for a moment. try again soon."];
  assert.deepEqual(await answer(new StorageUnconfiguredError()), offline);
  assert.deepEqual(await answer(Object.assign(new Error("a preview doesn't write to the database"), { code: "storage-unconfigured" })), offline);
  for (const e of [new Error("no answer"), null, "text"]) assert.equal((await answer(e))[0], 502);
  assert.equal((await guard(async () => fail(404, "not here"))()).status, 404);
});
