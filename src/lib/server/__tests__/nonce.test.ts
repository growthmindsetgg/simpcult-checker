import test from "node:test";
import assert from "node:assert/strict";
import "./harness";

/** Sign-in codes while the database refuses everything: sealed in the browser's own cookie. */
const { NONCE_RE, openNonce, sealNonce } = await import("../nonce");
const { rateLimit } = await import("../ratelimit");
const { decodeSession, newNonce } = await import("../session");

const NOW = Date.UTC(2026, 11, 22, 8);
const A = "0x00000000000000000000000000000000000000AA" as const;
const B = "0x00000000000000000000000000000000000000bb";

test("a sealed code opens only for its own nonce, untouched and in time", () => {
  const nonce = newNonce();
  assert.match(nonce, NONCE_RE);
  const cookie = sealNonce(nonce, {}, NOW + 300_000);
  assert.ok(openNonce(cookie, nonce, NOW));
  assert.equal(openNonce(cookie, newNonce(), NOW), null, "another code");
  assert.equal(openNonce(cookie, nonce, NOW + 300_000), null, "expired");
  assert.equal(openNonce(cookie.replace(String(NOW + 300_000), String(NOW + 600_000)), nonce, NOW), null, "made to last longer");
  assert.equal(openNonce(cookie.slice(0, -1) + (cookie.endsWith("A") ? "B" : "A"), nonce, NOW), null, "tampered with");
  assert.equal(openNonce("a".repeat(64), nonce, NOW), null, "an ordinary cookie");
  assert.equal(openNonce(undefined, nonce, NOW), null);
});

test("a code issued for one address can't be moved to another, or stripped of it", () => {
  const nonce = newNonce();
  const cookie = sealNonce(nonce, { a: A }, NOW + 900_000);
  assert.equal(openNonce(cookie, nonce, NOW)?.a, A);
  assert.equal(openNonce(cookie.replace(A, B), nonce, NOW), null);
  assert.equal(openNonce(cookie.replace(A, ""), nonce, NOW), null);
  assert.equal(decodeSession(cookie), null, "never a session");
});

test("the rate limit still counts while the database refuses, and other failures still surface", async () => {
  const prev = globalThis.__simpKV;
  const failing = (msg: string) => ({ incr: async () => Promise.reject(new Error(msg)), hwriteIf() {}, hincr() {} }) as never;
  try {
    globalThis.__simpKV = failing("ERR max requests limit exceeded. Limit: 500000");
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await rateLimit("nonce-test", "1.2.3.4", 3, 3600));
    assert.deepEqual(got, [true, true, true, false]);
    globalThis.__simpKV = failing("fetch failed");
    await assert.rejects(rateLimit("nonce-test", "5.6.7.8", 3, 3600), /fetch failed/);
  } finally {
    globalThis.__simpKV = prev;
  }
});
