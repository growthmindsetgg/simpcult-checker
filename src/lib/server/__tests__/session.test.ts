import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import "./harness";

/**
 * Without LIVE_ARENA_SECRET the live arena's round seed is HMAC(SESSION_SECRET, "<tag>:<game>:<slot>"),
 * and every seed is published at its lock. That is the same key and MAC as a session cookie's
 * signature, so a revealed seed is a valid signature over the string "<tag>:<game>:<slot>". This pins
 * that such a string can never decode as a session (it isn't base64url JSON), so no published seed
 * can be turned into a cookie. A dedicated LIVE_ARENA_SECRET removes the overlap altogether.
 */
const { decodeSession, encodeSession } = await import("../session");
const { LIVE, LIVE_GAMES } = await import("@/games/arena/live/schedule");

test("a published live seed can't be replayed as a session cookie", () => {
  const prev = process.env.SESSION_SECRET;
  const secret = "x".repeat(40);
  process.env.SESSION_SECRET = secret;
  try {
    // sanity: the forge recipe below does produce valid tokens for a real payload
    const real = encodeSession({ address: "0x00000000000000000000000000000000000000aa", method: "siwe", balance: 0 });
    assert.ok(decodeSession(real));
    for (const game of LIVE_GAMES) {
      for (const slot of [0, 1, 7, 288, 12_345, 999_999]) {
        const msg = `${LIVE.tag}:${game}:${slot}`;
        const seedHex: string = createHmac("sha256", secret).update(msg).digest("hex");
        const forged: string = `${msg}.${Buffer.from(seedHex, "hex").toString("base64url")}`;
        assert.equal(decodeSession(forged), null, msg);
      }
    }
  } finally {
    if (prev === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prev;
  }
});
