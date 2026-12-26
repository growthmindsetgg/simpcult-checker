import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import { collect } from "@/lib/shop/settle";

/** The shop's doors: what they refuse, in which order, and what the page makes of it. */
const { POST } = await import("../claim/route");
const { paused } = await import("@/lib/shop/server");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");

const TX = `0x${"ab".repeat(32)}` as const;
const claim = async (tx: unknown) => {
  const r = await POST(send("/api/shop/claim", { tx }));
  return { status: r.status, ...((await r.json()) as { error?: string; code?: string }) };
};
const signIn = (n: number) => jar.set(SESSION_COOKIE, encodeSession({ address: wallet(n) as `0x${string}`, method: "siwe", balance: 0 }));

const realFetch = globalThis.fetch;
let stores = freshStores();
let asked = 0;
beforeEach(() => {
  stores = freshStores();
  jar.clear();
  globalThis.__simpRlLocal?.clear();
  asked = 0;
  // Monad doesn't answer in these tests
  globalThis.fetch = (async () => (asked++, new Response("busy", { status: 400 }))) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a number that can't be a transaction is refused before anything is asked", async () => {
  for (const tx of [undefined, 5, "", "0x12", `${TX}0`, TX.slice(2), { tx: TX }]) assert.equal((await claim(tx)).code, "bad_tx", JSON.stringify(tx));
  assert.deepEqual([stores.total(), stores.pts.applies, asked], [0, 0, 0]);
  assert.equal((await claim(TX)).status, 401, "a real one needs a sign-in");
});

test("asked too often, a payment is told to wait, and the page keeps it", async (t) => {
  // the count starts again on every fifth minute of the clock, so the clock stands still here
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  signIn(0xb1);
  for (let i = 0; i < 60; i++) assert.equal((await claim(TX)).status, 503);
  const before = asked;
  const no = await claim(TX);
  assert.equal(no.status, 429);
  assert.match(no.error!, /Nothing is lost/);
  assert.equal(asked, before, "nobody else is asked");
  // the page asks again later instead of dropping it
  let tries = 0;
  assert.equal(await collect(TX, { tries: 3, wait: async () => {}, ask: async () => (tries++, Promise.reject(Object.assign(new Error(no.error), no))) }), null);
  assert.equal(tries, 3);
  signIn(0xb2);
  assert.equal((await claim(TX)).status, 503, "another buyer is not held up");
});

test("SHOP_PAUSED takes any yes, and nothing else", () => {
  const before = process.env.SHOP_PAUSED;
  try {
    for (const yes of ["1", "true", "TRUE", "yes", " on "]) assert.equal(((process.env.SHOP_PAUSED = yes), paused()), true, yes);
    for (const no of ["", "0", "false", "off", "no"]) assert.equal(((process.env.SHOP_PAUSED = no), paused()), false, no);
    delete process.env.SHOP_PAUSED;
    assert.equal(paused(), false);
  } finally {
    if (before === undefined) delete process.env.SHOP_PAUSED;
    else process.env.SHOP_PAUSED = before;
  }
});
