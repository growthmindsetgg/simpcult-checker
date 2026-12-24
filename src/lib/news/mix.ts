import type { NewsItem } from "./types";

/** lines in one lap of the board, adverts aside */
export const MAX_ITEMS = 12;

const day = (i: NewsItem) => (i.at ? Date.parse(i.at) : 0);

/** newest first; undated lines keep their place at the end; the same line (its id comes from its address) or the same words only once */
export function newestFirst(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items
    .map((i, n) => ({ i, n }))
    .sort((a, b) => day(b.i) - day(a.i) || a.n - b.n)
    .map(({ i }) => i)
    .filter((i) => {
      const words = i.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (seen.has(i.id) || seen.has(words)) return false;
      seen.add(i.id).add(words);
      return true;
    });
}

/** `extra` spread evenly through `base`, both keeping their order */
export function weave(base: NewsItem[], extra: NewsItem[]): NewsItem[] {
  if (!extra.length) return base;
  const out: NewsItem[] = [];
  const total = base.length + extra.length;
  let b = 0;
  let e = 0;
  for (let i = 0; i < total; i++) {
    // the next extra is due once its share of the lap has passed
    const due = Math.floor(((i + 1) * extra.length) / total) > e;
    if ((due && e < extra.length) || b >= base.length) out.push(extra[e++]);
    else out.push(base[b++]);
  }
  return out;
}

/**
 * One lap of the board: the news newest first, with the market and house lines spread between, then
 * the adverts spread through all of it. Paid adverts are never dropped; each one takes the place of
 * a line of news or our own, down to a floor, so a full board still reads as news.
 */
export function mix({ news, market, house, ads }: { news: NewsItem[]; market: NewsItem[]; house: NewsItem[]; ads: NewsItem[] }): NewsItem[] {
  const others = [...weave(market, house)];
  const room = Math.max(8, MAX_ITEMS - ads.length);
  const list = newestFirst(news).slice(0, Math.max(3, room - others.length));
  return weave(weave(list, others.slice(0, Math.max(0, room - list.length))), ads);
}
