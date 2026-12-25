import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** scripts/points-upstash-test.mjs plays whole seasons into the database it is given: only ever into that one */
test("the points test script asks the Upstash database it was given, not the site's own", async (t) => {
  const asked: string[] = [];
  let first = () => {};
  const once = new Promise<void>((done) => (first = done));
  const listen = async (name: string) => {
    const s = createServer((_, res) => {
      asked.push(name);
      res.writeHead(500).end();
      first();
    });
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
    t.after(() => {
      s.closeAllConnections();
      s.close();
    });
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  const [given, own, older] = [await listen("given"), await listen("the site's own"), await listen("the older one")];

  const run = spawn(process.execPath, ["scripts/points-upstash-test.mjs"], {
    stdio: "ignore",
    env: {
      ...process.env,
      UPSTASH_REDIS_REST_URL: given,
      UPSTASH_REDIS_REST_TOKEN: "test",
      POINTS_DB_URL: own,
      POINTS_DB_TOKEN: "test",
      SIMPDB_KV_REST_API_URL: older,
      SIMPDB_KV_REST_API_TOKEN: "test",
    },
  });
  const over = new Promise<void>((done) => run.once("exit", () => done()));
  await Promise.race([once, over]);
  run.kill();
  await over;
  assert.ok(asked.length > 0, "the script asked a database");
  assert.deepEqual([...new Set(asked)], ["given"]);
});
