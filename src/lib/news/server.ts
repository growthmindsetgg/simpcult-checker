import "server-only";
import { liveAds } from "@/lib/billboard/ads";
import { hostOf, type LiveAd } from "@/lib/billboard/rules";
import { MAX_BODY, blogNews, coingeckoPrice, crshVolume, forumNews, paprikaPrice, pressNews, releaseNews } from "./feeds";
import { CRASHMARKET, crashmarketLine, houseLines } from "./house";
import { mix } from "./mix";
import type { NewsAnswer, NewsItem } from "./types";

/**
 * The news on the Derby's board and the tour's projector: Monad's own channels, two lines of market
 * data, the site's own lines and the adverts that are running. No key, no account, and nothing kept
 * in the points database: Next's fetch cache holds each source, and this server's memory holds the
 * last good answer of each for when a source is down.
 *
 * Every address here is one its owner publishes for reading and its robots.txt allows. The forum's
 * feeds for one category or topic are not (/c/*.rss, /t/*.rss), so it is the whole forum's.
 */
const FRESH_S = 900;
/** headlines change once a day at most, so their sources are asked once an hour */
const ASK_S = { news: 3_600, market: FRESH_S } as const;
const TIMEOUT_MS = 6_000;

type Read = (body: string, now: number) => NewsItem[];
type Source = { name: string; kind: "news" | "market"; url: string; read: Read; /** asked only when the first gives nothing */ spare?: { url: string; read: Read } };

const one = (read: (body: string, now: number) => NewsItem | null): Read => (body, now) => [read(body, now)].filter((i) => i !== null);

export const SOURCES: readonly Source[] = [
  { name: "blog", kind: "news", url: "https://monad.xyz/blog.md", read: blogNews },
  { name: "newsroom", kind: "news", url: "https://monad.xyz/newsroom.md", read: pressNews },
  { name: "forum", kind: "news", url: "https://forum.monad.xyz/latest.rss", read: forumNews },
  { name: "releases", kind: "news", url: "https://github.com/category-labs/monad/releases.atom", read: releaseNews },
  {
    name: "price", kind: "market", read: one(coingeckoPrice),
    url: "https://api.coingecko.com/api/v3/simple/price?ids=monad&vs_currencies=usd&include_24hr_change=true",
    spare: { url: "https://api.coinpaprika.com/v1/tickers/mon-monad", read: one(paprikaPrice) },
  },
  {
    name: "crashmarket", kind: "market", url: CRASHMARKET.volume,
    read: one((body, now) => {
      const volume = crshVolume(body);
      return volume ? crashmarketLine(now, volume) : null;
    }),
  },
];

/** a price from yesterday is worse than none; a headline isn't */
const KEEP_MS = { news: 7 * 86_400_000, market: 2 * 3600_000 } as const;

type Kept = { at: number; items: NewsItem[] };
declare global {
  var __simpNews: { good: Map<string, Kept>; answer: { at: number; news: NewsItem[]; market: NewsItem[] } | null; building: Promise<void> | null } | undefined;
}
const state = () => (globalThis.__simpNews ??= { good: new Map(), answer: null, building: null });

export type Fetcher = (url: string, init: RequestInit & { next?: { revalidate: number } }) => Promise<Response>;

/** the body as text, cut off at MAX_BODY however long the source goes on */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = "";
  while (out.length < MAX_BODY) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    out += decoder.decode(value, { stream: true });
  }
  void reader.cancel().catch(() => {});
  return out.slice(0, MAX_BODY);
}

async function ask(url: string, kind: Source["kind"], read: Read, now: number, get: Fetcher): Promise<NewsItem[]> {
  const res = await get(url, {
    next: { revalidate: ASK_S[kind] },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": "Mozilla/5.0 (compatible; news-reader)", accept: "text/markdown,application/json,application/xml;q=0.9,*/*;q=0.5" },
  });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  // a redirect to somewhere else isn't the source any more
  if (res.url && new URL(res.url).hostname !== new URL(url).hostname) throw new Error("moved to another host");
  return read(await readCapped(res), now);
}

/** one source, falling back to its spare, then to its last good answer */
async function gather(s: Source, now: number, get: Fetcher): Promise<NewsItem[]> {
  const { good } = state();
  for (const t of [s, ...(s.spare ? [s.spare] : [])]) {
    try {
      const items = await ask(t.url, s.kind, t.read, now, get);
      if (items.length) {
        good.set(s.name, { at: now, items });
        return items;
      }
      console.warn(`[news] ${s.name}: nothing readable`);
    } catch (e) {
      console.warn(`[news] ${s.name}:`, (e as Error).message.slice(0, 120));
    }
  }
  const last = good.get(s.name);
  return last && now - last.at < KEEP_MS[s.kind] ? last.items : [];
}

async function build(now: number, get: Fetcher): Promise<void> {
  const lists = await Promise.all(SOURCES.map((s) => gather(s, now, get)));
  const of = (kind: Source["kind"]) => lists.flatMap((l, i) => (SOURCES[i].kind === kind ? l : []));
  state().answer = { at: now, news: of("news"), market: of("market") };
}

/** the line exactly as the admin read it; its own rules (rules.ts) already keep it to plain visible text */
export const adItem = (a: LiveAd): NewsItem => ({ id: `ad-${a.id}`, kind: "ad", title: a.text, source: hostOf(a.link), url: a.link, at: new Date(a.startsAt).toISOString() });

/**
 * The whole answer. Never throws: with every source down it is the last good news, and with none of
 * that either it is the site's own lines. One build at a time, however many people ask.
 */
export async function newsAnswer({ now = Date.now(), get = fetch as Fetcher }: { now?: number; get?: Fetcher } = {}): Promise<NewsAnswer> {
  const s = state();
  if (!s.answer || now - s.answer.at >= FRESH_S * 1000 || now < s.answer.at) {
    s.building ??= build(now, get).catch((e) => console.warn("[news] build:", (e as Error).message)).finally(() => (s.building = null));
    await s.building;
  }
  const ads = (await liveAds(now)).map(adItem);
  const market = [...(s.answer?.market ?? [])];
  if (!market.some((m) => m.id === crashmarketLine(now).id)) market.push(crashmarketLine(now));
  const items = mix({ news: s.answer?.news ?? [], market, house: houseLines(now), ads });
  return { updatedAt: new Date(s.answer?.at ?? now).toISOString(), items };
}
