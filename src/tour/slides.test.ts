import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NewsItem, NewsKind } from "@/lib/news/types";
import { NEXT, SHIPPED } from "./builds";
import { boardOf, fitText, pickNews, slidesOf, sourceLine } from "./slides";
import { BOX, LEAST, MOST, boxOf } from "./world/projector";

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
  it("still has its own when nothing came in", () => {
    const s = slidesOf([], null);
    assert.deepEqual(s.map((x) => x.kicker), ["Just shipped", "Coming next", "Latest from Monad", "Points board", "Also new"]);
    assert.ok(s.every((x) => "title" in x && x.title));
  });
  it("opens with the newest build, then what comes next, then the news and the board", () => {
    const s = slidesOf([item("house", 0), item("news", 0), item("news", 1), item("market", 0)], { title: "Leading this week", rows: [], note: "" });
    assert.deepEqual(s.map((x) => x.kicker), ["Just shipped", "Coming next", "Latest from Monad", "Leading this week", "Also from Monad", "Market", "Also new"]);
    assert.equal("title" in s[0] && s[0].title, SHIPPED[0].line);
    assert.equal("tag" in s[0] && s[0].tag, `v${SHIPPED[0].version}`);
    assert.equal("title" in s[1] && s[1].title, NEXT.line);
    assert.equal("title" in s[2] && s[2].title, "news 0");
  });
  it("shows every advert up to the board's eight, marked as one, and never before the site's own two", () => {
    for (const news of [[], [item("news", 0), item("news", 1), item("market", 0)]])
      for (let n = 0; n <= 10; n++) {
        const s = slidesOf([...ads(n), ...news], null);
        const shown = s.filter((x) => "ad" in x && x.ad);
        assert.equal(shown.length, Math.min(8, n), `${n} adverts`);
        assert.deepEqual(s.slice(0, 2).map((x) => x.kicker), ["Just shipped", "Coming next"], `${n} adverts`);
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

describe("the list of builds", () => {
  const num = (v: string) => v.split(".").reduce((a, n) => a * 1000 + Number(n), 0);
  it("runs from the newest down, each with a real version and day", () => {
    SHIPPED.forEach((b, i) => {
      assert.match(b.version, /^\d+\.\d+\.\d+$/);
      assert.equal(new Date(b.day).toISOString().slice(0, 10), b.day);
      const older = SHIPPED[i + 1];
      if (older) assert.ok(num(b.version) > num(older.version) && b.day >= older.day, `${b.version} after ${older.version}`);
    });
  });
  it("says one sentence each, and promises no day, price or return", () => {
    for (const line of [...SHIPPED.map((b) => b.line), NEXT.line]) assert.ok(/^[A-Z].*\.$/.test(line) && line.length <= 90, line);
    assert.doesNotMatch(`${NEXT.line} ${NEXT.note}`, /\d|airdrop|price|token|return|soon|tomorrow|week|month/i);
  });
});

describe("lettering on the screen", () => {
  // the heading face is narrow: a letter is about .44 of its size; .5 leaves room for a wider stand-in
  const ruler = (t: string, px: number) => t.length * px * 0.5;
  const long = "Category Labs explains how the execution client keeps reading while the consensus client is still agreeing on the order of a very long list of transactions in one block";
  it("never leaves its box, at any length", () => {
    const own = slidesOf([], null).flatMap((s) => ("title" in s ? [[s.title, boxOf(s)] as const] : []));
    for (const [text, box] of [...own, ["Go", BOX], [long, BOX], ["https://example.com/" + "a".repeat(120), BOX], [long + long, BOX]] as const) {
      const f = fitText(ruler, text, box, MOST, LEAST);
      assert.ok(f.px >= LEAST && f.px <= MOST);
      assert.ok(f.lines.length <= box.max && f.lines.length * f.px * box.lead <= box.h + 0.01, `${f.lines.length} lines of ${f.px}`);
      for (const l of f.lines) assert.ok(ruler(l, f.px) <= box.w, l);
    }
  });
  it("keeps every word of the site's own lines, large enough to read from the floor", () => {
    for (const s of slidesOf([], null))
      if ("title" in s) {
        const f = fitText(ruler, s.title, boxOf(s), MOST, LEAST);
        assert.equal(f.lines.join(" "), s.title);
        assert.ok(f.px >= 56, `${s.title}: ${f.px}`);
      }
  });
  it("leaves no word alone on the last line when it can share one", () => {
    const f = fitText(ruler, "Nobody is on the board yet", BOX, MOST, LEAST);
    assert.ok(f.lines.at(-1)!.includes(" "), f.lines.join(" / "));
  });
});
