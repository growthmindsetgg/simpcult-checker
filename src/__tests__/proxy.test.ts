import test from "node:test";
import assert from "node:assert/strict";
import "@/lib/server/__tests__/harness";

/**
 * src/proxy.ts is the only origin check some write routes have (the solo game POSTs test
 * `content-type.includes("application/json")`, which `text/plain; x=application/json` also passes),
 * so its rules are pinned here.
 */
const { proxy, config } = await import("@/proxy");
const { NextRequest } = await import("next/server");
const { unstable_doesMiddlewareMatch: matches } = await import("next/experimental/testing/server.js");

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

test("proxy: a preview answers every write with a plain no, and still shows everything", async (t) => {
  t.after(() => {
    delete process.env.VERCEL_ENV;
    delete process.env.PREVIEW_WRITES;
  });
  process.env.VERCEL_ENV = "preview";
  for (const path of ["/api/points/checkin", "/api/auth/verify", "/api/shop/claim", "/api/telegram/webhook", "/api/cron/recheck"]) {
    const r = await post(path, own);
    assert.equal(status(r), 503, path);
    assert.deepEqual(await r.json(), { error: "this is a preview. it doesn't change anything." });
  }
  assert.equal(status(await get("/api/points/leaderboard", "192.0.2.1")), "next");
  assert.equal(status(await get("/arena", "192.0.2.1")), "next");
  process.env.PREVIEW_WRITES = "1";
  assert.equal(status(await post("/api/points/checkin", own)), "next", "a preview with a database of its own");
  delete process.env.PREVIEW_WRITES;
  process.env.VERCEL_ENV = "production";
  assert.equal(status(await post("/api/points/checkin", own)), "next", "the site itself");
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

test("proxy: a page fetched ahead by the browser is a page like any other", () => {
  const seen = (url: string, headers = {}) => matches({ config, url, headers });
  for (const path of ["/", "/arena", "/treasury/setup"]) {
    assert.equal(seen(path), true, path);
    assert.equal(seen(path, { purpose: "prefetch", "sec-purpose": "prefetch;prerender" }), true, `${path} fetched ahead`);
  }
  assert.equal(seen("/arena", { rsc: "1", "next-router-prefetch": "1" }), false, "what a link fetches ahead is data");
  for (const path of ["/_next/static/chunks/a.js", "/casino/hero-poster-wide.webp", "/icon.svg"]) assert.equal(seen(path), false, path);
});

const get = (path: string, ip: string, method = "GET") => proxy(new NextRequest(`https://simpcult.com${path}`, { method, headers: { host: "simpcult.com", "x-real-ip": ip } }));
const own = { origin: "https://simpcult.com", "content-length": "2" };

test("proxy: API addresses are plain text, one with a coded character isn't found", async () => {
  for (const path of ["/api/points/%6de", "/api/points%2Fme", "/%61pi/points/me", "/api/points/me%2f"]) {
    assert.equal(status(await get(path, "192.0.2.1")), 404, path);
    assert.equal(status(await post(path, own)), 404, path);
    assert.equal(status(await post(path, { ...own, origin: "https://evil.example" })), 404, `${path}, before any other rule`);
  }
  assert.equal(status(await get("/api/points/leaderboard?week=2026%2D12", "192.0.2.1")), "next", "the part after ? may hold them");
  assert.equal(status(await get("/caf%C3%A9", "192.0.2.1")), "next", "and so may a page");
});

test("proxy: a full venue behind one address is served, a flood is not, and other addresses don't notice", async () => {
  globalThis.__simpRlLocal?.clear();
  const venue = "192.0.2.10";
  // ten minutes of sixty people with three tabs each: what the pages ask for, and every person's writes
  const tabs: [string, number][] = [["/api/points/me", 4], ["/api/games/arena/live/me", 4], ["/api/games/slot/state", 1], ["/api/games/roulette/state", 1], ["/api/games/blackjack/state", 1]];
  for (const [path, each] of tabs) for (let i = 0; i < 180 * each; i++) if (status(await get(path, venue)) !== "next") assert.fail(`${path} refused at ${i}`);
  // two rounds a person with ten bets or changes of mind in each; the evening's sign-in, names, check-in and post
  const people: [string, number][] = [["/api/games/arena/live/cancel", 20], ["/api/auth/verify", 3], ["/api/points/checkin", 1], ["/api/points/follow", 2], ["/api/points/x-handle", 2], ["/api/points/submit", 1], ["/api/shop/quote", 3]];
  for (const [path, each] of people) for (let i = 0; i < 60 * each; i++) if (status(await post(path, { ...own, "x-real-ip": venue })) !== "next") assert.fail(`${path} refused at ${i}`);

  let served = 0;
  while (served < 10_000 && status(await get("/api/points/me", "192.0.2.11")) === "next") served++;
  assert.equal(served, 1_000);
  const refused = await get("/api/points/me", "192.0.2.11");
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("cache-control"), "no-store");
  const wait = Number(refused.headers.get("retry-after"));
  assert.ok(wait > 0 && wait <= 600);
  assert.equal(((await refused.json()) as { code: string }).code, "rate_limited");
  assert.equal(status(await get("/api/points/me", "192.0.2.11", "HEAD")), 429, "HEAD runs the same route");
  assert.equal(status(await get("/api/points/me", "192.0.2.12")), "next");
  assert.equal(status(await get("/api/points/season", "192.0.2.11")), "next", "what everyone shares isn't counted");
});

test("proxy: tables that kept asking while they couldn't load open again within ten minutes", async (t) => {
  globalThis.__simpRlLocal?.clear();
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 20, 0) });
  const table = async () => status(await get("/api/games/blackjack/state", "192.0.2.15"));
  // sixty open tables, each asking every 20 seconds for half an hour
  let last: string | number = "next";
  for (let s = 0; s < 1_800; s += 20) {
    for (let i = 0; i < 60; i++) last = await table();
    t.mock.timers.tick(20_000);
  }
  assert.equal(last, 429);
  t.mock.timers.tick(600_000);
  assert.equal(await table(), "next");
});

test("proxy: a move in an open hand and the collecting of a paid order are never counted", async () => {
  globalThis.__simpRlLocal?.clear();
  for (const path of ["/api/games/blackjack/action", "/api/shop/claim"])
    for (let i = 0; i < 7_000; i++) if (status(await post(path, { ...own, "x-real-ip": "192.0.2.20" })) !== "next") assert.fail(`${path} refused at ${i}`);
});

test("page view counts go on to PostHog without cookies", async () => {
  assert.ok(config.matcher.includes("/ingest/:path*"), "whatever the file ending");
  const res = await proxy(new NextRequest("https://simpcult.com/ingest/flags/?v=2", { method: "POST", headers: { cookie: "a=1; b=2", authorization: "x", "user-agent": "ua" } }));
  const kept = (res.headers.get("x-middleware-override-headers") ?? "").split(",");
  assert.ok(kept.includes("user-agent"));
  assert.equal(kept.includes("cookie") || kept.includes("authorization"), false);
  const page = await proxy(new NextRequest("https://simpcult.com/ingestion", { headers: { cookie: "a=1" } }));
  assert.ok((page.headers.get("x-middleware-override-headers") ?? "").split(",").includes("cookie"), "a page keeps them");
});
