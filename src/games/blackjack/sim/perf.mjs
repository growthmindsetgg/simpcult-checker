// Load + frame-rate numbers for /games/blackjack (system Chrome via Playwright + CDP).
//   desktop: 1440x900, no throttling (and the same at 4x CPU for the freeze budget)
//   phone:   390x844 mobile, Fast 4G (9 Mbps down, 1.5 up, 60 ms RTT), 4x CPU, 3D switched on
// Reports FCP, LCP, the longest main-thread task, tasks over 200 ms, when the 3D table drew its
// first frame, and fps at rest and while a hand is dealt.
//
//   BJ_BASE=http://localhost:3061 node src/games/blackjack/sim/perf.mjs [desktop|desktop4x|phone|all]
import { chromium } from "playwright";
import { createHmac, randomBytes } from "node:crypto";

const BASE = process.env.BJ_BASE ?? "http://localhost:3061";
const SECRET = process.env.SESSION_SECRET ?? "dev-secret-dev-secret-dev-secret-dev-secret";
const ADMIN = "0x1111111111111111111111111111111111111111";
const which = process.argv[2] ?? "all";

function session(address) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ address, method: "siwe", balance: 1, iat: now, exp: now + 7200 })).toString("base64url");
  return `${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
}
async function grant(address, amount) {
  const r = await fetch(`${BASE}/api/admin/points/grant`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `simp_session=${session(ADMIN)}` },
    body: JSON.stringify({ address, amount, bucket: "active", note: "21 perf", mode: "grant", refId: `bjperf-${randomBytes(6).toString("hex")}` }),
  });
  if (!r.ok) throw new Error(`grant ${r.status}`);
}

const PROFILES = {
  desktop: { ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, cpu: 1, net: null },
  desktop4x: { ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, cpu: 4, net: null },
  phone: {
    ctx: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
    },
    cpu: 4,
    net: { offline: false, latency: 60, downloadThroughput: (9e6 / 8) | 0, uploadThroughput: (1.5e6 / 8) | 0 },
  },
};

const OBSERVE = () => {
  const p = { lcp: 0, fcp: 0, tasks: [] };
  window.__perf = p;
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (p.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "first-contentful-paint" && (p.fcp = e.startTime))).observe({ type: "paint", buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => p.tasks.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: "longtask", buffered: true });
  // when the 3D table's own chunk (src/games/blackjack/ui/three) starts downloading, and how big the JS is
  p.chunks = [];
  new PerformanceObserver((l) =>
    l.getEntries().forEach((e) => {
      if (/\.js(\?|$)/.test(e.name)) p.chunks.push([e.name.replace(/^.*\//, "").slice(0, 70), Math.round(e.startTime), e.transferSize || e.encodedBodySize || 0]);
    }),
  ).observe({ type: "resource", buffered: true });
};

async function fps(page, ms) {
  return page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        let n = 0;
        let worst = 0;
        let last = performance.now();
        const t0 = last;
        const loop = (t) => {
          n++;
          worst = Math.max(worst, t - last);
          last = t;
          if (t - t0 < ms) requestAnimationFrame(loop);
          else resolve({ fps: Math.round((n * 10000) / (t - t0)) / 10, worstFrameMs: Math.round(worst) });
        };
        requestAnimationFrame(loop);
      }),
    ms,
  );
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
const results = {};
try {
  for (const name of which === "all" ? ["desktop", "desktop4x", "phone"] : [which]) {
    const prof = PROFILES[name];
    const address = `0x${randomBytes(20).toString("hex")}`;
    await grant(address, 5_000);
    const ctx = await browser.newContext(prof.ctx);
    await ctx.addCookies([{ name: "simp_session", value: session(address), url: BASE }]);
    await ctx.addInitScript(() => localStorage.setItem("simp.3d", "on"));
    await ctx.addInitScript(OBSERVE);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
    if (prof.net) await cdp.send("Network.emulateNetworkConditions", prof.net);
    // warm the dev server's compile for this route without throttling, then measure a cold-ish load
    await page.goto(`${BASE}/games/blackjack`, { waitUntil: "load", timeout: 300_000 });
    await page.waitForSelector("[data-testid=bj-stage][data-ready]", { timeout: 120_000 }).catch(() => {});
    if (prof.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: prof.cpu });
    await page.goto(`${BASE}/games/blackjack`, { waitUntil: "load", timeout: 300_000 });
    let readyAt = null;
    try {
      await page.waitForSelector("[data-testid=bj-stage][data-ready]", { timeout: 120_000 });
      readyAt = await page.evaluate(() => window.__bjReadyAt ?? null);
    } catch {}
    await page.waitForTimeout(2500);
    const perf = await page.evaluate(() => ({ ...window.__perf, tier: document.querySelector("[data-testid=bj-room]")?.getAttribute("data-mode") }));
    const rest = await fps(page, 5000);
    await page.click("[data-testid=bj-deal]").catch(() => {});
    const dealing = await fps(page, 3000);
    const longest = perf.tasks.reduce((m, t) => Math.max(m, t[1]), 0);
    const three = perf.chunks.filter((c) => /blackjack_ui_three|TableStage/.test(c[0]));
    const beforeFcp = perf.chunks.filter((c) => c[1] <= perf.fcp);
    const r = {
      fcp: Math.round(perf.fcp),
      lcp: Math.round(perf.lcp),
      readyAt: readyAt === null ? null : Math.round(readyAt),
      readyAfterFcp: readyAt === null ? null : Math.round(readyAt - perf.fcp),
      longestTask: longest,
      tasksOver200: perf.tasks.filter((t) => t[1] > 200).length,
      tasksOver1000: perf.tasks.filter((t) => t[1] > 1000).length,
      top5: perf.tasks.sort((a, b) => b[1] - a[1]).slice(0, 5),
      mode: perf.tier,
      tableChunkStartsAt: three.length ? Math.min(...three.map((c) => c[1])) : null,
      tableChunks: three.map((c) => c[0]),
      jsBeforeFcpKB: Math.round(beforeFcp.reduce((s, c) => s + c[2], 0) / 1024),
      jsTotalKB: Math.round(perf.chunks.reduce((s, c) => s + c[2], 0) / 1024),
      fpsRest: rest,
      fpsDealing: dealing,
    };
    results[name] = r;
    console.log(name, JSON.stringify(r));
    if (prof.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
