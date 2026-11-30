// Real-play screenshots of /games/blackjack against a dev server (system Chrome via Playwright).
// Signs a dev session, grants test points through the admin route, then plays real hands through
// the HUD until it has each shot: the deal, a player blackjack, a bust, a split and a win.
//
//   NEXT_DIST_DIR=.next-bj POINTS_ADMINS=0x1111111111111111111111111111111111111111 npx next dev -p 3061
//   BJ_OUT=<dir> node src/games/blackjack/sim/ui-shots.mjs [desktop|phone|both]
import { chromium } from "playwright";
import { createHmac, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const BASE = process.env.BJ_BASE ?? "http://localhost:3061";
const OUT = process.env.BJ_OUT ?? join(process.cwd(), "screenshots", "blackjack");
const SECRET = process.env.SESSION_SECRET ?? "dev-secret-dev-secret-dev-secret-dev-secret";
const ADMIN = "0x1111111111111111111111111111111111111111";
const which = process.argv[2] ?? "both";
// ?quality= pins the casino tier (no runtime step-down): a loaded test machine would otherwise drop to the DOM table
const QUALITY = process.env.BJ_QUALITY ? `?quality=${process.env.BJ_QUALITY}` : "";
await mkdir(OUT, { recursive: true });

function session(address) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ address, method: "siwe", balance: 1, iat: now, exp: now + 7200 })).toString("base64url");
  return `${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
}
async function grant(address, amount) {
  const r = await fetch(`${BASE}/api/admin/points/grant`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `simp_session=${session(ADMIN)}` },
    body: JSON.stringify({ address, amount, bucket: "active", note: "21 screenshots", mode: "grant", refId: `bjshot-${randomBytes(6).toString("hex")}` }),
  });
  if (!r.ok) throw new Error(`grant ${r.status} ${await r.text()}`);
}

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" },
};

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"] });
try {
  for (const tag of which === "both" ? ["desktop", "phone"] : [which]) {
    const address = `0x${randomBytes(20).toString("hex")}`;
    await grant(address, 8_000);
    const ctx = await browser.newContext({ ...VIEWPORTS[tag] });
    await ctx.addCookies([{ name: "simp_session", value: session(address), url: BASE }]);
    // phones start on the DOM table (the casino's tiering); the 3D switch opts them in, like a visitor would
    // BJ_DEFAULT_TIER=1: leave the 3D switch alone (the shared tier decides, as for a first-time visitor)
    if (process.env.BJ_DEFAULT_TIER !== "1") await ctx.addInitScript(() => localStorage.setItem("simp.3d", "on"));
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(`[${tag}] pageerror ${e.message}`));
    page.on("console", (m) => m.type() === "error" && console.log(`[${tag}] console ${m.text().slice(0, 300)}`));
    const pending = new Map();
    page.on("request", (r) => r.url().includes("/api/") && pending.set(r, Date.now()));
    page.on("requestfinished", (r) => pending.delete(r));
    page.on("requestfailed", (r) => {
      console.log(`[${tag}] request failed ${r.url()} ${r.failure()?.errorText}`);
      pending.delete(r);
    });
    await page.goto(`${BASE}/games/blackjack${QUALITY}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    const t0 = Date.now();
    try {
      await page.waitForSelector("[data-testid=bj-stage][data-ready]", { timeout: 120_000 });
      console.log(`[${tag}] 3D ready after ${Date.now() - t0} ms (mode ${await page.locator("[data-testid=bj-room]").getAttribute("data-mode")})`);
    } catch {
      console.log(`[${tag}] no 3D table (DOM table only)`);
    }
    try {
      await page.waitForSelector("[data-testid=bj-deal]:not([disabled])", { timeout: 180_000 });
    } catch (e) {
      await page.screenshot({ path: join(OUT, `${tag}-stuck.png`) });
      console.log(`[${tag}] HUD status:`, await page.locator("[data-bj-hud]").getAttribute("data-status"));
      throw e;
    }
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(OUT, `${tag}-0-idle.png`) });

    const idle = async () => {
      await page.waitForTimeout(150);
      try {
        await page.waitForSelector("[data-bj-hud]:not([data-busy])", { timeout: 120_000 });
      } catch (e) {
        for (const [r, t] of pending) console.log(`[${tag}] still pending after ${Date.now() - t} ms: ${r.method()} ${r.url()}`);
        console.log(`[${tag}] voice: ${await text("bj-voice")}`);
        await page.screenshot({ path: join(OUT, `${tag}-stuck.png`) });
        throw e;
      }
    };
    const text = (id) => page.locator(`[data-testid=${id}]`).innerText().catch(() => "");
    const enabled = (id) => page.locator(`[data-testid=${id}]`).isEnabled().catch(() => false);
    // BJ_NEED=blackjack,win picks the shots to take (default: all five)
    const need = new Set((process.env.BJ_NEED ?? "deal,blackjack,bust,split,win").split(","));
    let frozenByPage = false;
    // a result freezes the 3D frame in the page 700 ms after it lands (chips paid, felt lit)
    const armFreeze = () => page.evaluate(() => (window.__bjAutoFreeze = 700));
    const shot = async (name, wait = 350) => {
      // hold the 3D frame still: a loaded machine can take seconds to capture, and the chips move on
      // (results freeze themselves in the page, `wait` ms after they land: see __bjAutoFreeze)
      if (!frozenByPage) {
        await page.waitForTimeout(wait);
        await page.evaluate(() => window.__bjFreeze?.(true));
      }
      await page.screenshot({ path: join(OUT, `${tag}-${name}.png`) });
      const banner = await page.locator("[data-testid=bj-banner]").count();
      if (banner) console.log(`[${tag}] ${name}: banner showing, totals quiet: ${await page.locator("[data-bj-hud] [data-quiet]").count()} quiet elements`);
      if (!frozenByPage) await page.evaluate(() => window.__bjFreeze?.(false));
      need.delete(name);
      console.log(`[${tag}] shot ${name}`);
    };

    for (let hand = 0; hand < 140 && need.size > 0; hand++) {
      // a shared dev server recompiles when other files change: wait for the table to be ready again
      await page.waitForSelector("[data-testid=bj-deal]:not([disabled])", { timeout: 180_000 });
      await page.evaluate(() => window.__bjFreeze?.(false));
      frozenByPage = false;
      await armFreeze();
      await page.click("[data-testid=bj-deal]");
      await idle();
      let split = false;
      if (await enabled("bj-hit")) {
        if (need.has("deal")) await shot("deal", 200);
        if (need.has("split") && (await enabled("bj-split"))) {
          await page.evaluate(() => (window.__bjAutoFreeze = 700));
          await page.click("[data-testid=bj-split]");
          await idle();
          split = true;
          await shot("split", 250);
        }
        // play it out: hit toward a bust while we still need one, otherwise stand on 12+
        while (await enabled("bj-hit")) {
          const v = await text("bj-voice");
          const total = Number((/you have (?:soft )?(\d+)/.exec(v) ?? [])[1] ?? 0);
          const hit = total < 12 || (need.has("bust") && !split);
          await armFreeze();
          await page.click(`[data-testid=${hit ? "bj-hit" : "bj-stand"}]`);
          await idle();
        }
      }
      const voice = await text("bj-voice");
      const net = await text("bj-net");
      // the hand is over: give the page's own freeze time to happen
      await page.waitForTimeout(900);
      frozenByPage = true;
      if (need.has("blackjack") && /blackjack\. /.test(voice) && !/dealer blackjack/.test(voice)) await shot("blackjack", 650);
      else if (need.has("bust") && /^bust/.test(voice)) await shot("bust", 150);
      else if (need.has("win") && net.startsWith("+") && !/blackjack/.test(voice)) await shot("win", 650);
      await page.waitForTimeout(300);
    }
    if (need.size) console.log(`[${tag}] missing: ${[...need].join(", ")}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
