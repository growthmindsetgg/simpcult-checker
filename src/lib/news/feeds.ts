/**
 * Readers for each source, all pure: text in, items out, and an odd page gives fewer items, never an
 * error. They look for fixed marks with indexOf instead of running patterns over a whole page, so a
 * broken or hostile page can't tie the server up.
 */
import { cleanTitle, safeDate, safeUrl } from "./clean";
import type { NewsItem } from "./types";

/** the most of one answer that is read at all */
export const MAX_BODY = 1_500_000;
const MAX_ENTRIES = 40;

/** stable across refetches, so the board knows it is the same line */
export function idFor(url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** the pieces between `open` and `close`, at most MAX_ENTRIES of them */
function blocks(text: string, open: string, close: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (out.length < MAX_ENTRIES) {
    const a = text.indexOf(open, i);
    if (a < 0) break;
    const b = text.indexOf(close, a + open.length);
    if (b < 0) break;
    out.push(text.slice(a, b));
    i = b + close.length;
  }
  return out;
}

/** the text of the first <name …>…</name> in a block, out of its CDATA */
function tag(block: string, name: string): string {
  let a = -1;
  for (let from = 0; ; ) {
    a = block.indexOf(`<${name}`, from);
    if (a < 0) return "";
    // <title> and <title type="html">, not <titles>
    if (/[\s>]/.test(block[a + name.length + 1] ?? "")) break;
    from = a + 1;
  }
  const start = block.indexOf(">", a) + 1;
  const end = start ? block.indexOf(`</${name}>`, start) : -1;
  if (end < 0) return "";
  const inner = block.slice(start, end).trim();
  return inner.startsWith("<![CDATA[") ? inner.slice(9, inner.endsWith("]]>") ? -3 : undefined) : inner;
}

type Entry = { title: string; url: string; at?: string };

/** RSS 2.0 */
export function parseRss(xml: string, now: number): Entry[] {
  const out: Entry[] = [];
  for (const b of blocks(xml.slice(0, MAX_BODY), "<item>", "</item>")) {
    const title = cleanTitle(tag(b, "title"));
    const url = safeUrl(tag(b, "link"));
    if (title && url) out.push({ title, url, at: safeDate(tag(b, "pubDate"), now) });
  }
  return out;
}

/** Atom */
export function parseAtom(xml: string, now: number): Entry[] {
  const out: Entry[] = [];
  for (const b of blocks(xml.slice(0, MAX_BODY), "<entry>", "</entry>")) {
    const title = cleanTitle(tag(b, "title"));
    const link = blocks(b, "<link", ">").find((l) => !l.includes("rel=") || l.includes('rel="alternate"'));
    const url = safeUrl(link?.match(/href="([^"]{1,500})"/)?.[1]);
    if (title && url) out.push({ title, url, at: safeDate(tag(b, "updated"), now) });
  }
  return out;
}

const DATED = /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]{0,6} \d{1,2}, \d{4})$/;
const LINKED = /^\[[^\]]{1,300}\]\((https:\/\/[^\s)]{1,400})\)$/;

/**
 * Monad's blog as the Markdown page it publishes for readers like this one: a date, a heading, a
 * paragraph we leave alone, and mostly a link. The featured posts at the top come without their
 * link, so those lead to the blog itself.
 */
export function parseBlog(md: string, now: number): Entry[] {
  const out: Entry[] = [];
  let date: string | undefined;
  let last: Entry | null = null;
  for (const raw of md.slice(0, MAX_BODY).split("\n")) {
    if (raw.length > 500) continue;
    const line = raw.trim();
    const heading = /^#{2,4} (.+)$/.exec(line);
    if (heading) {
      last = null;
      // "All posts" and the like are headings without a date before them
      const title = date ? cleanTitle(heading[1]) : "";
      if (title) out.push((last = { title, url: BLOG, at: safeDate(`${date} UTC`, now) }));
      date = undefined;
      if (out.length > MAX_ENTRIES) break;
      continue;
    }
    const link = last?.url === BLOG ? safeUrl(LINKED.exec(line)?.[1]) : null;
    if (last && link) last.url = link;
    else if (line.length < 90) date = DATED.exec(line)?.[1] ?? date;
  }
  return out.slice(0, MAX_ENTRIES);
}
const BLOG = "https://monad.xyz/blog";

/** Monad's own press releases: "- 2026-11-10: [Title](link)". What the papers wrote sits under another heading and stays there. */
export function parseNewsroom(md: string, now: number): Entry[] {
  const out: Entry[] = [];
  const text = md.slice(0, MAX_BODY);
  const from = text.indexOf("\n## Press releases");
  if (from < 0) return out;
  const end = text.indexOf("\n## ", from + 5);
  for (const line of text.slice(from, end < 0 ? undefined : end).split("\n").slice(0, 200)) {
    const m = /^- (\d{4}-\d{2}-\d{2}): \[([^\]]{1,400})\]\((https:\/\/[^\s)]{1,400})\)/.exec(line);
    const title = cleanTitle(m?.[2]);
    const url = safeUrl(m?.[3]);
    if (title && url && out.length < MAX_ENTRIES) out.push({ title, url, at: safeDate(m?.[1], now) });
  }
  return out;
}

// several posts can share the blog's own address, so the title is part of the name
const asNews = (e: Entry, source: string, title = e.title): NewsItem => ({ id: `news-${idFor(e.url === BLOG ? e.title : e.url)}`, kind: "news", title, source, url: e.url, ...(e.at ? { at: e.at } : {}) });

const byDate = (a: Entry, b: Entry) => Date.parse(b.at ?? "") - Date.parse(a.at ?? "") || 0;
export const blogNews = (md: string, now: number): NewsItem[] => parseBlog(md, now).sort(byDate).slice(0, 6).map((e) => asNews(e, "Monad blog"));

/** A handful a year: after three months a press release isn't news. */
export const pressNews = (md: string, now: number): NewsItem[] =>
  parseNewsroom(md, now).filter((e) => e.at && now - Date.parse(e.at) < 90 * 86_400_000).slice(0, 2).map((e) => asNews(e, "Monad newsroom"));

/** The forum is open to anyone, adverts included; only the numbered improvement proposals are news. */
export const forumNews = (xml: string, now: number): NewsItem[] =>
  parseRss(xml, now).filter((e) => /^(MIP|MRC)-\d+/.test(e.title)).slice(0, 2).map((e) => asNews(e, "Monad forum"));

/** Only a plain version number: a release with any other name isn't one for this board. */
export const releaseNews = (xml: string, now: number): NewsItem[] =>
  parseAtom(xml, now).filter((e) => /^v\d+\.\d+(\.\d+)?$/.test(e.title)).slice(0, 1).map((e) => asNews(e, "GitHub", `Monad client ${e.title} released`));

function parsed(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json.slice(0, MAX_BODY));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** "$0.00838": enough digits to mean something at any size */
export const usd = (n: number) => `$${n >= 1 ? n.toFixed(2) : n.toPrecision(3)}`;

function priceLine(price: number | null, change: number | null, source: string, url: string, now: number): NewsItem | null {
  // outside this range it is a broken answer, not a price
  if (price === null || price < 0.000001 || price > 100_000) return null;
  const moved = change === null || Math.abs(change) > 1_000 ? "" : `, ${change < 0 ? "down" : "up"} ${Math.abs(change).toFixed(1)}% in 24 h`;
  return { id: "market-mon", kind: "market", title: `MON ${usd(price)}${moved}`, source, url, at: new Date(now).toISOString() };
}

export function coingeckoPrice(json: string, now: number): NewsItem | null {
  const m = parsed(json)?.monad as Record<string, unknown> | undefined;
  return priceLine(num(m?.usd), num(m?.usd_24h_change), "CoinGecko", "https://www.coingecko.com/en/coins/monad", now);
}

export function paprikaPrice(json: string, now: number): NewsItem | null {
  const q = (parsed(json)?.quotes as { USD?: Record<string, unknown> } | undefined)?.USD;
  return priceLine(num(q?.price), num(q?.percent_change_24h), "CoinPaprika", "https://coinpaprika.com/coin/mon-monad", now);
}

/** "$8.6M", "$12.4K" */
export function shortUsd(n: number): string {
  for (const [size, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) if (n >= size) return `$${(n / size).toFixed(1).replace(/\.0$/, "")}${unit}`;
  return `$${Math.round(n)}`;
}

/**
 * What was bet on CRSH Market, as DefiLlama counts it: the past week when there was any, the total
 * since it opened otherwise, and the words say which.
 */
export function crshVolume(json: string): string | null {
  const d = parsed(json);
  if (d?.name !== "CRSHMARKET") return null;
  const week = num(d.total7d) ?? 0;
  const all = num(d.totalAllTime) ?? 0;
  if (Math.max(week, all) > 1e12) return null;
  return week >= 1_000 ? `${shortUsd(week)} bet in the past 7 days` : all >= 1_000 ? `${shortUsd(all)} bet since it opened` : null;
}
