/**
 * The games' existing self-test scripts, run as child processes (they print a report and set a
 * non-zero exit code on failure). Only the fast, self-contained ones: never --api / --live-api
 * (they need a dev server) or --kv (it needs real Upstash credentials). The child inherits the
 * test runner's environment, which scripts/test-hooks.mjs has already stripped of KV credentials.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";

const SIMS: { name: string; args: string[]; env?: Record<string, string> }[] = [
  { name: "arena engine self-test (--test)", args: ["src/games/arena/sim/run.mjs", "--test"] },
  { name: "live arena: 5-minute cycle, bots, concurrent bets, settlement (--live)", args: ["src/games/arena/sim/run.mjs", "--live"] },
  { name: "roulette engine, fairness and ball-plan self-test (--test)", args: ["src/games/roulette/sim/run.mjs", "--test"] },
  { name: "blackjack rules and fairness (SIM_ENTRY=test.ts)", args: ["src/games/blackjack/sim/run.mjs"], env: { SIM_ENTRY: "test.ts" } },
];

describe("sim self-tests", { concurrency: true }, () => {
  for (const s of SIMS)
    it(s.name, () => {
      const r = spawnSync(process.execPath, s.args, { encoding: "utf8", env: { ...process.env, ...s.env }, timeout: 90_000 });
      const tail = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
      assert.equal(r.error, undefined, String(r.error));
      assert.equal(r.status, 0, `exit ${r.status}\n${tail}`);
    });
});
