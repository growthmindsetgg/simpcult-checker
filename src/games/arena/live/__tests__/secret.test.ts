/** The live rounds' secret: one that's too short is reported loudly, and the games go on with it. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

test("live arena: a secret that is too short is one loud line in the log, without the value", async () => {
  const { freshStores } = await import("@/lib/server/__tests__/harness");
  freshStores();
  const env = process.env as Record<string, string | undefined>;
  const was = { ...env };
  const errors = mock.method(console, "error", () => {});
  const warns = mock.method(console, "warn", () => {});
  try {
    env.NODE_ENV = "production";
    env.VERCEL_ENV = "production";
    env.LIVE_ARENA_SECRET = "only-a-few";
    const { live } = await import("../server");
    const a = await live().round("chog-fight", 3_000);
    await live().round("chog-fight", 3_001);
    assert.match(a.hash, /^[0-9a-f]{64}$/);
    const said = errors.mock.calls.map((c) => c.arguments.join(" ")).filter((x) => x.includes("LIVE_ARENA_SECRET"));
    assert.equal(said.length, 1);
    assert.match(said[0], /too short.*32/i);
    assert.ok(!said[0].includes("only-a-few"));
    assert.equal(warns.mock.calls.filter((c) => c.arguments.join(" ").includes("LIVE_ARENA_SECRET")).length, 0);
  } finally {
    for (const k of ["NODE_ENV", "VERCEL_ENV", "LIVE_ARENA_SECRET"]) {
      if (was[k] === undefined) delete env[k];
      else env[k] = was[k];
    }
    mock.restoreAll();
  }
});
