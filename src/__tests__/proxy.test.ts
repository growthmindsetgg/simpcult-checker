import test from "node:test";
import assert from "node:assert/strict";
import "@/lib/server/__tests__/harness";

/**
 * src/proxy.ts is the only origin check some write routes have (the solo game POSTs test
 * `content-type.includes("application/json")`, which `text/plain; x=application/json` also passes),
 * so its rules are pinned here.
 */
const { proxy } = await import("@/proxy");
const { NextRequest } = await import("next/server");

const post = (path: string, headers: Record<string, string>, body = "{}") =>
  proxy(new NextRequest(`https://simpcult.com${path}`, { method: "POST", headers: { host: "simpcult.com", ...headers }, body }));

const status = (r: Response) => (r.headers.get("x-middleware-next") ? "next" : r.status);

test("proxy: cross-site writes to the API are refused", async () => {
  assert.equal(status(await post("/api/games/slot/spin", { origin: "https://evil.example", "content-type": "text/plain; x=application/json", "content-length": "2" })), 403);
  assert.equal(status(await post("/api/games/slot/spin", { "sec-fetch-site": "cross-site", "content-length": "2" })), 403);
  assert.equal(status(await post("/api/games/slot/spin", { "sec-fetch-site": "same-site", "content-length": "2" })), 403, "a sibling subdomain is not this site");
  assert.equal(status(await post("/api/points/checkin", { origin: "null", "content-length": "2" })), 403, "an opaque origin");
});

test("proxy: same-origin writes and server-to-server calls pass", async () => {
  assert.equal(status(await post("/api/games/slot/spin", { origin: "https://simpcult.com", "sec-fetch-site": "same-origin", "content-length": "2" })), "next");
  assert.equal(status(await post("/api/games/slot/spin", { "content-length": "2" })), "next", "no Origin (curl)");
  assert.equal(status(await post("/api/telegram/webhook", { origin: "https://evil.example", "content-length": "2" })), "next", "the webhook has its own secret");
});

test("proxy: bodies are capped and must declare a length", async () => {
  assert.equal(status(await post("/api/games/slot/spin", { origin: "https://simpcult.com", "content-length": String(65 * 1024) })), 413);
  assert.equal(status(await post("/api/games/slot/spin", { origin: "https://simpcult.com", "content-length": "1e3" })), 413);
  assert.equal(status(await post("/api/games/slot/spin", { origin: "https://simpcult.com", "transfer-encoding": "chunked" })), 411);
});

test("proxy: reads pass, pages get a nonce CSP", async () => {
  const r = await proxy(new NextRequest("https://simpcult.com/api/games/arena/live?game=chog-fight", { headers: { origin: "https://evil.example" } }));
  assert.equal(status(r), "next");
  const page = await proxy(new NextRequest("https://simpcult.com/arena", {}));
  const csp = page.headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  assert.match(csp, /frame-ancestors 'none'/);
});
