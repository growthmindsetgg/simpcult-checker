import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "@/lib/server/__tests__/harness";
import { send } from "@/lib/server/__tests__/browser";

/** The faces on the reels: pictures are rationed per visitor, and the database is never asked. */
const { GET } = await import("../route");

test("a visitor's share of new faces is counted without the database", async () => {
  const stores = freshStores();
  globalThis.__simpRlLocal?.clear();
  const { fetch } = globalThis;
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T12:00:00Z") }); // the share is per minute: stay in one
  globalThis.fetch = (async () => new Response("busy", { status: 400 })) as typeof fetch;
  try {
    const face = async (id: number | string, ip?: string) => (await GET(send(`/api/face?id=${id}`, undefined, ip))).status;
    for (let id = 1; id <= 60; id++) assert.equal(await face(id), 404, `face ${id}`);
    assert.equal(await face(61), 429);
    assert.equal(await face(61, "192.0.2.2"), 404, "the next visitor has a share of their own");
    assert.equal(await face("x"), 400);
  } finally {
    globalThis.fetch = fetch;
    mock.timers.reset();
  }
  assert.equal(stores.total(), 0);
});
