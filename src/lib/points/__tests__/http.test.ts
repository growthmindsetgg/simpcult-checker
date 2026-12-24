import test from "node:test";
import assert from "node:assert/strict";
import "@/lib/server/__tests__/harness";

const { isCron } = await import("@/lib/points/http");

const req = (auth?: string) => new Request("https://simpcult.com/api/cron/live-settle", { headers: auth === undefined ? {} : { authorization: auth } });

test("isCron: only the exact bearer secret passes, and no secret means nobody is cron", () => {
  const prev = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    assert.equal(isCron(req("Bearer ")), false, "no secret configured");
    assert.equal(isCron(req("Bearer undefined")), false);

    process.env.CRON_SECRET = "s3cret-value-for-tests";
    assert.equal(isCron(req("Bearer s3cret-value-for-tests")), true);
    assert.equal(isCron(req()), false, "no header");
    assert.equal(isCron(req("")), false);
    assert.equal(isCron(req("Bearer s3cret-value-for-test")), false, "a prefix");
    assert.equal(isCron(req("Bearer s3cret-value-for-tests-and-more")), false, "longer");
    assert.equal(isCron(req("bearer s3cret-value-for-tests")), false, "scheme is exact");
    assert.equal(isCron(req("s3cret-value-for-tests")), false);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  }
});
