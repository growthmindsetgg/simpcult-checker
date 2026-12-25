import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, cut, decodeEntities, safeDate, safeUrl } from "../clean";
import { MAX_BODY, blogNews, coingeckoPrice, crshVolume, forumNews, paprikaPrice, parseAtom, parseBlog, parseNewsroom, parseRss, pressNews, releaseNews, shortUsd, usd } from "../feeds";
import { MAX_ITEMS, mix, newestFirst, weave } from "../mix";
import type { NewsItem } from "../types";

const { SOURCES, newsAnswer } = await import("../server");
const { crashmarketLine, houseLines } = await import("../house");
const { MemoryKV } = await import("@/lib/server/store");

const NOW = Date.parse("2026-12-24T12:00:00Z");

const item = (title: string, link: string, date = "Tue, 15 Dec 2026 13:09:03 +0000") => `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`;
const rss = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title><link>https://forum.monad.xyz/latest</link>${items.join("")}</channel></rss>`;
test("titles: entities, tags and hidden characters are gone, long ones end at a word", () => {
  assert.equal(cleanTitle("Tom &amp; Jerry &#8217;s  <b>big</b>\n day"), "Tom & Jerry ’s big day");
  assert.equal(cleanTitle("&lt;script&gt;alert(1)&lt;/script&gt;Hello"), "alert(1) Hello");
  assert.equal(cleanTitle("&amp;lt;img src=x onerror=alert(1)&amp;gt;Twice escaped"), "Twice escaped");
  assert.doesNotMatch(cleanTitle("<<b>script>x</<b>script> <img src=x"), /[<>]/);
  assert.equal(cleanTitle("safe\u202Etxt.exe\u200B\u0000"), "safetxt.exe");
  assert.equal(cleanTitle("Fast \u2014 and cheap"), "Fast - and cheap");
  assert.equal(cleanTitle({ toString: () => "x" }), "");
  const long = cleanTitle("word ".repeat(400));
  assert.ok([...long].length <= 90 && long.endsWith("word…"));
  assert.equal([...cut("😀".repeat(200), 10)].length, 10, "never half a character");
  assert.equal(decodeEntities("&#xD800;&#0;&#99999999;&bogus;"), "&#99999999;&bogus;");
});

test("links: https on a listed host only", () => {
  assert.equal(safeUrl("https://monad.xyz/blog/a#top"), "https://monad.xyz/blog/a");
  for (const bad of [
    "http://monad.xyz/blog/a", "javascript:alert(1)", "data:text/html,x", "//monad.xyz/a", "https://monad.xyz.evil.com/a", "https://evil.com/monad.xyz",
    "https://user:pw@monad.xyz/", "https://monad.xyz@evil.com/", "https://monad.xyz:8443/", "https://github.com/somebody/monad", "https://mоnad.xyz/", `https://monad.xyz/${"a".repeat(600)}`, 7, null,
  ]) assert.equal(safeUrl(bad), null, String(bad).slice(0, 60));
  assert.ok(safeUrl("https://github.com/category-labs/monad/releases/tag/v1.0.0"));
});

test("dates: nonsense, prehistoric and far-future ones are dropped", () => {
  assert.equal(safeDate("Tue, 15 Dec 2026 13:09:03 +0000", NOW), "2026-12-15T13:09:03.000Z");
  for (const bad of ["soon", "1970-01-01", "2099-01-01", "", 5]) assert.equal(safeDate(bad, NOW), undefined);
});

test("RSS: reads items, CDATA too, and leaves the channel's own title alone", () => {
  const got = parseRss(rss(item("<![CDATA[MIP-27: Lower <i>fees</i>]]>", "https://forum.monad.xyz/t/mip-27/1"), item("MIP-26: Other", "https://forum.monad.xyz/t/mip-26/2")), NOW);
  assert.deepEqual(got.map((e) => e.title), ["MIP-27: Lower fees", "MIP-26: Other"]);
  assert.equal(got[0].at, "2026-12-15T13:09:03.000Z");
});

test("RSS: hostile links, missing parts, unclosed and endless feeds", () => {
  assert.deepEqual(parseRss(rss(item("MIP-1: a", "javascript:alert(1)"), item("", "https://forum.monad.xyz/t/1"), "<item><title>MIP-2: no link</title></item>"), NOW), []);
  assert.deepEqual(parseRss("<item><title>never closed", NOW), []);
  assert.deepEqual(parseRss("", NOW), []);
  assert.ok(parseRss(rss(...Array.from({ length: 5_000 }, (_, i) => item(`MIP-${i}: x`, `https://forum.monad.xyz/t/${i}`))), NOW).length <= 40);
  const t = performance.now();
  parseRss("<item><title>".repeat(200_000), NOW);
  parseAtom("<entry><link ".repeat(200_000), NOW);
  cleanTitle("<".repeat(500_000));
  assert.ok(performance.now() - t < 1_500, "a hostile page can't tie the server up");
});

test("the forum: only numbered proposals are news, never a stranger's post", () => {
  const got = forumNews(rss(item("Buy cheap MON here", "https://forum.monad.xyz/t/ad/9"), item("MIP-27: Fees", "https://forum.monad.xyz/t/m/1"), item("Re MIP-27: hi", "https://forum.monad.xyz/t/m/2")), NOW);
  assert.deepEqual(got.map((i) => [i.title, i.kind, i.source]), [["MIP-27: Fees", "news", "Monad forum"]]);
});

test("Atom: releases by plain version number, the newest only", () => {
  const entry = (t: string, href: string, rel = 'rel="alternate"') => `<entry><updated>2026-12-16T15:43:10Z</updated><link ${rel} type="text/html" href="${href}"/><title type="html">${t}</title></entry>`;
  const xml = `<feed><title>Release notes</title>${entry("nightly build", "https://github.com/category-labs/monad/releases/tag/n")}${entry("v0.17.1", "https://github.com/category-labs/monad/releases/tag/v0.17.1")}${entry("v0.17.0", "https://github.com/category-labs/monad/releases/tag/v0.17.0")}${entry("v9.9.9", "https://evil.com/v9")}</feed>`;
  assert.equal(parseAtom(xml, NOW).length, 3);
  assert.deepEqual(releaseNews(xml, NOW).map((i) => i.title), ["Monad client v0.17.1 released"]);
});

test("the blog: title, date and link only; a featured post without a link leads to the blog", () => {
  const md = [
    "---", 'title: "Monad | Blog"', "---", "# Blog", "post-quantum · Dec 9, 2026", "## Quantum &amp; you", "Read [this](https://evil.com/a) by Dec 1, 2026 please.", "[Read post](https://monad.xyz/blog/one)",
    "news Dec 2, 2026", "### Ecosystem highlights", "A body we never show.", "ai Nov 25, 2026", "### Open <b>models</b>", "## All posts",
    "- Nov 24, 2026", "", "  ### Trade privately", "  Body.", "  [Trade privately](https://monad.xyz/blog/two)", "- Nov 20, 2026", "  ### Bad link", "  [Bad link](javascript:alert(1))", "  [Bad link](https://evil.com/x)",
  ].join("\n");
  assert.deepEqual(parseBlog(md, NOW), [
    { title: "Quantum & you", url: "https://monad.xyz/blog/one", at: "2026-12-09T00:00:00.000Z" },
    { title: "Ecosystem highlights", url: "https://monad.xyz/blog", at: "2026-12-02T00:00:00.000Z" },
    { title: "Open models", url: "https://monad.xyz/blog", at: "2026-11-25T00:00:00.000Z" },
    { title: "Trade privately", url: "https://monad.xyz/blog/two", at: "2026-11-24T00:00:00.000Z" },
    { title: "Bad link", url: "https://monad.xyz/blog", at: "2026-11-20T00:00:00.000Z" },
  ]);
  const ids = blogNews(md, NOW).map((i) => i.id);
  assert.equal(new Set(ids).size, 5, "two posts at the blog's own address stay two lines");
  assert.equal(newestFirst(blogNews(md, NOW)).length, 5);
  assert.deepEqual(parseBlog("<html><h2>maintenance</h2></html>", NOW), []);
  const t = performance.now();
  parseBlog("Dec 9, 2026\n## x\n[".repeat(100_000), NOW);
  parseBlog("[".repeat(1_400_000), NOW);
  assert.ok(performance.now() - t < 1_500);
  assert.ok(parseBlog("Dec 9, 2026\n## x\n".repeat(500), NOW).length <= 40);
});

test("the newsroom: Monad's own releases of the last three months, not what the papers wrote", () => {
  const md = "# Newsroom\n\n## Press releases\n\n- 2026-11-10: [Monad joins a program](https://monad.xyz/newsroom/a) — body text\n- 2026-11-09: [Elsewhere](https://evil.com/b)\n- 2026-02-17: [Old hires](https://monad.xyz/newsroom/c) — body\n\n## Coverage\n\n- 2026-12-01: [A paper on Monad](https://monad.xyz/newsroom/d)\n";
  assert.deepEqual(parseNewsroom(md, NOW).map((e) => e.title), ["Monad joins a program", "Old hires"]);
  assert.deepEqual(pressNews(md, NOW).map((i) => [i.title, i.source, i.at]), [["Monad joins a program", "Monad newsroom", "2026-11-10T00:00:00.000Z"]]);
  assert.deepEqual(parseNewsroom("- 2026-11-10: [No heading](https://monad.xyz/x)", NOW), []);
});

test("market lines: plain figures, and nothing at all from a broken answer", () => {
  assert.equal(coingeckoPrice('{"monad":{"usd":0.00837593,"usd_24h_change":2.22}}', NOW)?.title, "MON $0.00838, up 2.2% in 24 h");
  assert.equal(coingeckoPrice('{"monad":{"usd":0.02,"usd_24h_change":-3}}', NOW)?.title, "MON $0.0200, down 3.0% in 24 h");
  assert.equal(coingeckoPrice('{"monad":{"usd":1.5}}', NOW)?.title, "MON $1.50");
  assert.equal(paprikaPrice('{"quotes":{"USD":{"price":0.01,"percent_change_24h":0.04}}}', NOW)?.source, "CoinPaprika");
  for (const bad of ["", "null", "[]", "{}", '{"monad":null}', '{"monad":{"usd":"0.01"}}', '{"monad":{"usd":0}}', '{"monad":{"usd":-1}}', '{"monad":{"usd":1e99}}', "<html>"]) assert.equal(coingeckoPrice(bad, NOW), null, bad);
  assert.equal(usd(12.345), "$12.35");
  assert.deepEqual([950, 12_400, 8_610_620, 2e9].map(shortUsd), ["$950", "$12.4K", "$8.6M", "$2B"]);
});

test("CRSH Market: the past week when there was one, the total otherwise, and no figure without either", () => {
  assert.equal(crshVolume('{"name":"CRSHMARKET","total7d":0,"totalAllTime":8610620}'), "$8.6M bet since it opened");
  assert.equal(crshVolume('{"name":"CRSHMARKET","total7d":125000,"totalAllTime":8610620}'), "$125K bet in the past 7 days");
  for (const bad of ['{"name":"Other","total7d":125000}', '{"name":"CRSHMARKET"}', '{"name":"CRSHMARKET","totalAllTime":1e15}', ""]) assert.equal(crshVolume(bad), null);
  const a = crashmarketLine(NOW, "$8.6M bet since it opened");
  assert.deepEqual([a.title, a.source, a.url], ["CRSH Market on Monad: $8.6M bet since it opened", "DefiLlama", "https://crshmarket.com/"]);
  assert.deepEqual([crashmarketLine(NOW).title, crashmarketLine(NOW).source], ["CRSH Market: livestream prediction market on Monad", "crshmarket.com"]);
});

const line = (id: string, kind: NewsItem["kind"], at?: string): NewsItem => ({ id, kind, title: `Line ${id}`, source: "s", url: `https://monad.xyz/${id}`, ...(at ? { at } : {}) });
const many = (n: number, kind: NewsItem["kind"]) => Array.from({ length: n }, (_, i) => line(`${kind}${i}`, kind, new Date(NOW - i * 86_400_000).toISOString()));

test("order: newest first, repeats once, undated last", () => {
  const a = line("a", "news", "2026-12-01T00:00:00.000Z");
  const b = line("b", "news", "2026-12-20T00:00:00.000Z");
  assert.deepEqual(newestFirst([line("u", "news"), a, b, { ...b, id: "b2" }, { ...a, id: "a2", url: "https://monad.xyz/other", title: "LINE  a!" }]).map((i) => i.id), ["b", "a", "u"]);
});

test("the mix: 12 lines, news in order, every advert in and none side by side", () => {
  const lap = mix({ news: many(9, "news"), market: many(2, "market"), house: many(4, "house"), ads: [] });
  assert.equal(lap.length, MAX_ITEMS);
  assert.equal(lap[0].id, "news0");
  assert.deepEqual(lap.filter((i) => i.kind === "news").map((i) => i.id), ["news0", "news1", "news2", "news3", "news4", "news5"]);
  for (let ads = 1; ads <= 6; ads++) {
    const l = mix({ news: many(9, "news"), market: many(2, "market"), house: many(4, "house"), ads: many(ads, "ad") });
    assert.equal(l.filter((i) => i.kind === "ad").length, ads);
    assert.ok(l.every((i, n) => !(i.kind === "ad" && l[n + 1]?.kind === "ad")), `${ads} adverts keep apart`);
    assert.ok(l.length <= MAX_ITEMS + 2);
  }
  assert.deepEqual(mix({ news: [], market: [], house: many(2, "house"), ads: [] }).map((i) => i.id), ["house0", "house1"]);
  assert.deepEqual(weave([], many(2, "ad")).length, 2);
});

test("house lines: from the settings, and only what is open", () => {
  const open = houseLines(NOW).map((i) => i.title);
  assert.deepEqual(open, [
    "6 games are open, all played with SIMP Points",
    "First place on the weekly game board: 100,000 SIMP Points",
    "From Monday 28 December, a weekly prize is never higher than what you bet that week",
    "Check in 11 days in a row and each check-in counts 2×",
    "Your line on this board: 7 days for 10,000 MON",
  ]);
  const after = houseLines(Date.parse("2026-12-28T00:00:00Z")).map((i) => i.title);
  assert.equal(after[1], "First place on the weekly game board: up to 100,000 SIMP Points");
  assert.equal(after.length, open.length - 1, "the announcement goes once the limit runs");
  assert.equal(houseLines(Date.parse("2026-01-01")).length, 2, "nothing about earning before the season opens");
  assert.ok(houseLines(NOW).every((i) => i.url.startsWith("/") && !i.url.startsWith("//")));
});

const answers: Record<string, string> = {
  "monad.xyz": "news Dec 2, 2026\n## One\n[Read post](https://monad.xyz/blog/one)",
  "forum.monad.xyz": rss(item("MIP-27: Fees", "https://forum.monad.xyz/t/m/1")),
  "github.com": "<feed></feed>",
  "api.coingecko.com": '{"monad":{"usd":0.01,"usd_24h_change":1}}',
  "api.coinpaprika.com": '{"quotes":{"USD":{"price":0.02,"percent_change_24h":1}}}',
  "api.llama.fi": '{"name":"CRSHMARKET","total7d":0,"totalAllTime":8610620}',
};
let calls: string[] = [];
const good = async (url: string) => {
  calls.push(url);
  return new Response(answers[new URL(url).hostname]);
};
const down = async (url: string): Promise<Response> => {
  calls.push(url);
  throw new Error("network");
};
beforeEach(() => {
  calls = [];
  globalThis.__simpNews = undefined;
  globalThis.__simpLiveAds = undefined;
  globalThis.__simpKV = new MemoryKV(() => NOW);
  console.warn = () => {};
});

test("the answer: one round of asking per quarter of an hour, however many ask", async () => {
  const [a] = await Promise.all([newsAnswer({ now: NOW, get: good }), newsAnswer({ now: NOW, get: good }), newsAnswer({ now: NOW + 60_000, get: good })]);
  assert.equal(calls.length, SOURCES.length);
  assert.ok(a.items.some((i) => i.title === "One") && a.items.some((i) => i.title.startsWith("MON $0.01")));
  assert.equal(a.updatedAt, new Date(NOW).toISOString());
  await newsAnswer({ now: NOW + 16 * 60_000, get: good });
  assert.equal(calls.length, SOURCES.length * 2);
});

test("the answer: a source that fails keeps its last good lines, old prices excepted", async () => {
  await newsAnswer({ now: NOW, get: good });
  const later = await newsAnswer({ now: NOW + 3600_000, get: down });
  assert.ok(later.items.some((i) => i.title === "One") && later.items.some((i) => i.id === "market-mon"));
  const nextDay = await newsAnswer({ now: NOW + 86_400_000, get: down });
  assert.ok(nextDay.items.some((i) => i.title === "One") && !nextDay.items.some((i) => i.id === "market-mon"));
  assert.ok(nextDay.items.some((i) => i.title === "CRSH Market: livestream prediction market on Monad"), "the name stays, yesterday's figure goes");
});

test("the answer: everything down from the start still gives our own lines", async () => {
  const a = await newsAnswer({ now: NOW, get: down });
  assert.deepEqual(a.items.map((i) => i.id).sort(), ["house-board", "house-games", "house-limit", "house-streak", "house-week", "market-crashmarket"]);
  const b = await newsAnswer({ now: NOW + 3600_000, get: async () => new Response("x", { status: 500 }) });
  assert.equal(b.items.length, a.items.length);
});

test("the answer: the spare price source steps in, a redirect to another host doesn't count, a huge body is cut", async () => {
  const a = await newsAnswer({ now: NOW, get: async (u) => (u.includes("coingecko") ? new Response("", { status: 429 }) : good(u)) });
  assert.equal(a.items.find((i) => i.id === "market-mon")?.source, "CoinPaprika");
  globalThis.__simpNews = undefined;
  const moved = await newsAnswer({
    now: NOW,
    get: async (u) => {
      const r = await good(u);
      if (u.includes("/blog")) Object.defineProperty(r, "url", { value: "https://evil.com/blog" });
      return r;
    },
  });
  assert.ok(!moved.items.some((i) => i.title === "One"));
  globalThis.__simpNews = undefined;
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(c) { sent += 65_536; c.enqueue(new Uint8Array(65_536).fill(97)); } }));
  await newsAnswer({ now: NOW, get: async (u) => (u.includes("/blog") ? endless() : good(u)) });
  assert.ok(sent < MAX_BODY + 300_000);
});

test("sources: https, and none of the addresses their owners ask readers to leave alone", () => {
  for (const u of SOURCES.flatMap((s) => [s.url, ...(s.spare ? [s.spare.url] : [])]).map((u) => new URL(u))) {
    assert.equal(u.protocol, "https:");
    if (u.hostname === "forum.monad.xyz") assert.doesNotMatch(u.pathname, /^\/(c|t)\//);
    if (u.hostname === "monad.xyz") assert.doesNotMatch(u.pathname, /^\/api\//);
    assert.notEqual(u.hostname, "www.youtube.com");
  }
});

test("the answer: running adverts are in it, labelled, with the site their link opens", async () => {
  await globalThis.__simpKV!.set("billboard:live", [
    { id: "aaaaaaaaaaaa", text: "Fresh hats <3", link: "https://www.hats.xyz/shop", startsAt: NOW - 1, endsAt: NOW + 1000 },
    { id: "bbbbbbbbbbbb", text: "Over", link: "https://old.xyz/", startsAt: NOW - 9, endsAt: NOW },
  ]);
  const a = await newsAnswer({ now: NOW, get: down });
  assert.deepEqual(a.items.filter((i) => i.kind === "ad").map((i) => [i.title, i.source, i.url]), [["Fresh hats <3", "hats.xyz", "https://www.hats.xyz/shop"]]);
});
