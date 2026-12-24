/**
 * What the projector shows: the latest from Monad, who leads on points, market data, and the adverts
 * that are running. Pure, so the order and the empty cases can be tested; feed.ts brings the data.
 *
 * Adverts arrive through GET /api/news like on the Derby's board (approved and paid ones only), each
 * under its own "Ad" tag. An empty board or a silent news feed still gets a slide of its own.
 */
import { short } from "@/lib/config";
import type { NewsItem } from "@/lib/news/types";

export type Row = { name: string; value: string };
export type Slide = { kicker: string; title: string; note?: string; ad?: true } | { kicker: string; rows: readonly Row[]; note?: string };

/** the parts of GET /api/points/leaderboard that are read here */
type Who = { address: string; name?: string };
export type WeekAnswer = { rows?: (Who & { net?: number })[]; lastWeek?: { winners?: (Who & { prize?: number })[]; checking?: boolean } | null };
export type SeasonAnswer = { rows?: (Who & { points?: number })[] };

export type Board = { title: string; rows: Row[]; note: string };

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const who = (r: Who) => (r.name ? `@${r.name}` : short(r.address));

/** last week's winners first, then whoever leads this week, then the season; null while nobody has scored */
export function boardOf(week: WeekAnswer | null | undefined, season: SeasonAnswer | null | undefined): Board | null {
  const won = week?.lastWeek?.checking ? [] : (week?.lastWeek?.winners ?? []);
  if (won.length)
    return { title: "Last week's winners", rows: won.slice(0, 5).map((r) => ({ name: who(r), value: r.prize ? `+${whole.format(r.prize)}` : "" })), note: "Bonus paid, in SIMP Points" };
  const now = (week?.rows ?? []).filter((r) => (r.net ?? 0) > 0);
  if (now.length) return { title: "Leading this week", rows: now.slice(0, 5).map((r) => ({ name: who(r), value: `+${whole.format(r.net!)}` })), note: "Won in the games this week, in SIMP Points" };
  const all = (season?.rows ?? []).filter((r) => (r.points ?? 0) > 0);
  if (all.length) return { title: "Leading this season", rows: all.slice(0, 5).map((r) => ({ name: who(r), value: whole.format(r.points!) })), note: "SIMP Points this season" };
  return null;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const sourceLine = (i: Pick<NewsItem, "source" | "at" | "kind">) => (i.at && i.kind === "news" ? `${i.source}, ${day.format(new Date(i.at))}` : i.source);

/** the parts of the news feed that the tour shows */
export function pickNews(items: readonly NewsItem[]) {
  const of = (k: NewsItem["kind"], n: number) => items.filter((i) => i.kind === k).slice(0, n);
  return { news: of("news", 3), market: of("market", 1), ads: of("ad", 8) };
}

export function slidesOf(items: readonly NewsItem[], board: Board | null): Slide[] {
  const { news, market, ads } = pickNews(items);
  const line = (kicker: string, i: NewsItem): Slide => ({ kicker, title: i.title, note: sourceLine(i) });
  const slides: Slide[] = [
    news[0] ? line("Latest from Monad", news[0]) : { kicker: "Latest from Monad", title: "No news just now", note: "This screen reads Monad's own channels" },
    board ? { kicker: board.title, rows: board.rows, note: board.note } : { kicker: "Points board", title: "Nobody is on the board yet", note: "Win a round this week and it could be you" },
    ...news.slice(1, 2).map((i) => line("Also from Monad", i)),
    ...market.map((i) => line("Market", i)),
  ];
  // the adverts spread through the lap, never in front of the news
  const step = slides.length / Math.max(1, ads.length);
  ads.forEach((a, k) => slides.splice(Math.max(1, Math.round((k + 1) * step) + k), 0, { kicker: a.source, title: a.title, ad: true }));
  return slides;
}
