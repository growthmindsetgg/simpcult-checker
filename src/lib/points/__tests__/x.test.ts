/** Links to posts, and what X answers about them. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

const { parseStatusUrl, readPost } = await import("../x");

const real = globalThis.fetch;
afterEach(() => void (globalThis.fetch = real));
const answers = (body: string) => void (globalThis.fetch = (async () => new Response(body)) as typeof fetch);

describe("a link to a post", () => {
  it("names one post by one number, however the number is written", () => {
    const plain = parseStatusUrl("https://x.com/simp/status/1890000000000000000")!;
    const padded = parseStatusUrl("https://twitter.com/simp/status/0001890000000000000000?s=20")!;
    assert.equal(plain.id, "1890000000000000000");
    assert.deepEqual(padded, plain);
  });
});

describe("what X says about a post", () => {
  const post = { author_url: "https://twitter.com/simp", author_name: "Simp", html: "<blockquote><p>simp</p></blockquote>" };

  it("is read as before", async () => {
    answers(JSON.stringify(post));
    const r = await readPost("https://x.com/simp/status/1");
    assert.ok(r.ok && r.authorHandle === "simp" && r.text.includes("simp"));
  });

  it("is not read on past a million characters", async () => {
    answers(JSON.stringify({ ...post, more: "x".repeat(1_000_001) }));
    assert.deepEqual(await readPost("https://x.com/simp/status/1"), { ok: false, reason: "unreachable" });
  });
});
