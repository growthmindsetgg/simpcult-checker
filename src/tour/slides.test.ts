import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NewsItem, NewsKind } from "@/lib/news/types";
import { boardOf, pickNews, slidesOf, sourceLine } from "./slides";

const item = (kind: NewsKind, n: number, at?: string): NewsItem => ({ id: `${kind}-${n}`, kind, title: `${kind} ${n}`, source: `${kind}.example`, url: "https://example.com", at });
const A = "0x1111111111111111111111111111111111111111";
const ads = (n: number) => Array.from({ length: n }, (_, i) => item("ad", i));

describe("the points board on the screen", () => {
  it("shows last week's winners first, then this week, then the season", () => {
    const week = { rows: [{ address: A, name: "ann", net: 1200 }], lastWeek: { winners: [{ address: A, name: "bob", prize: 5000 }] } };
    const season = { rows: [{ address: A, name: "cat", points: 90 }] };
    assert.deepEqual(boardOf(week, season)?.rows, [{ name: "@bob", value: "+5,000" }]);
    assert.deepEqual(boardOf({ ...week, lastWeek: null }, season)?.rows, [{ name: "@ann", value: "+1,200" }]);
    assert.deepEqual(boardOf({ rows: [] }, season)?.rows, [{ name: "@cat", value: "90" }]);
  });
  it("names nobody a winner while last week is still being checked", () => {
    const b = boardOf({ rows: [{ address: A, name: "ann", net: 5 }], lastWeek: { checking: true, winners: [{ address: A, name: "bob", prize: 5 }] } }, null);
    assert.equal(b?.title, "Leading this week");
  });
  it("leaves out whoever is not ahead, shortens a bare address, and stops at five", () => {
    assert.equal(boardOf({ rows: [{ address: A, net: 0 }, { address: A, net: -40 }] }, { rows: [{ address: A, points: 0 }] }), null);
    const b = boardOf({ rows: Array.from({ length: 9 }, () => ({ address: A, net: 3 })) }, null);
    assert.equal(b?.rows.length, 5);
    assert.ok(b!.rows[0].name.length < A.length && b!.rows[0].name.startsWith("0x"));
  });
  it("is empty when neither answer came", () => assert.equal(boardOf(null, undefined), null));
});

describe("the slides", () => {
  it("still has two of its own when nothing came in", () => {
    const s = slidesOf([], null);
    assert.deepEqual(s.map((x) => x.kicker), ["Latest from Monad", "Points board"]);
    assert.ok(s.every((x) => "title" in x && x.title));
  });
  it("opens with the newest line, then the board", () => {
    const s = slidesOf([item("house", 0), item("news", 0), item("news", 1), item("market", 0)], { title: "Leading this week", rows: [], note: "" });
    assert.deepEqual(s.map((x) => x.kicker), ["Latest from Monad", "Leading this week", "Also from Monad", "Market"]);
    assert.equal("title" in s[0] && s[0].title, "news 0");
  });
  it("shows every advert up to the board's eight, marked as one, and never first", () => {
    for (const news of [[], [item("news", 0), item("news", 1), item("market", 0)]])
      for (let n = 0; n <= 10; n++) {
        const s = slidesOf([...ads(n), ...news], null);
        const shown = s.filter((x) => "ad" in x && x.ad);
        assert.equal(shown.length, Math.min(8, n), `${n} adverts`);
        assert.ok(!("ad" in s[0]), `${n} adverts: the first slide`);
        assert.equal(new Set(shown.map((x) => "title" in x && x.title)).size, shown.length);
      }
  });
  it("keeps the site's own lines off the screen", () => {
    const p = pickNews([item("house", 0), item("news", 0)]);
    assert.deepEqual([...p.news, ...p.market, ...p.ads].map((i) => i.kind), ["news"]);
  });
  it("dates the news and nothing else", () => {
    assert.equal(sourceLine(item("news", 0, "2026-12-15T10:00:00Z")), "news.example, 15 Dec");
    assert.equal(sourceLine(item("market", 0, "2026-12-15T10:00:00Z")), "market.example");
    assert.equal(sourceLine(item("news", 0)), "news.example");
  });
});
