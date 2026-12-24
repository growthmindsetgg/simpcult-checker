/**
 * What the projector shows: this site's newest build and what is being built next (builds.ts), then
 * the latest from Monad, who leads on points, market data, and the adverts that are running. Pure,
 * so the order, the empty cases and the fit can be tested; feed.ts brings the data.
 *
 * Adverts arrive through GET /api/news like on the Derby's board (approved and paid ones only), each
 * under its own "Ad" tag. An empty board or a silent news feed still gets a slide of its own.
 */
import { short } from "@/lib/config";
import type { NewsItem } from "@/lib/news/types";
import { type Art, NEXT, SHIPPED, type Shipped } from "./builds";

export type Row = { name: string; value: string };
/** `tag`: the small gold label beside the kicker; `art`: the drawing on the right */
export type Slide = { kicker: string; title: string; note?: string; ad?: true; tag?: string; art?: Art } | { kicker: string; rows: readonly Row[]; note?: string };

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
const fullDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const sourceLine = (i: Pick<NewsItem, "source" | "at" | "kind">) => (i.at && i.kind === "news" ? `${i.source}, ${day.format(new Date(i.at))}` : i.source);

/** the parts of the news feed that the tour shows */
export function pickNews(items: readonly NewsItem[]) {
  const of = (k: NewsItem["kind"], n: number) => items.filter((i) => i.kind === k).slice(0, n);
  return { news: of("news", 3), market: of("market", 1), ads: of("ad", 8) };
}

export const buildDay = (b: Pick<Shipped, "day">) => fullDay.format(new Date(b.day));
const buildSlide = (kicker: string, b: Shipped): Slide => ({ kicker, title: b.line, tag: `v${b.version}`, note: buildDay(b), art: b.art });

export function slidesOf(items: readonly NewsItem[], board: Board | null): Slide[] {
  const { news, market, ads } = pickNews(items);
  const line = (kicker: string, i: NewsItem): Slide => ({ kicker, title: i.title, note: sourceLine(i) });
  const slides: Slide[] = [
    buildSlide("Just shipped", SHIPPED[0]),
    { kicker: "Coming next", title: NEXT.line, note: NEXT.note, art: NEXT.art },
    news[0] ? line("Latest from Monad", news[0]) : { kicker: "Latest from Monad", title: "No news just now", note: "This screen reads Monad's own channels" },
    board ? { kicker: board.title, rows: board.rows, note: board.note } : { kicker: "Points board", title: "Nobody is on the board yet", note: "Win a round this week and it could be you", art: "podium" },
    ...news.slice(1, 2).map((i) => line("Also from Monad", i)),
    ...market.map((i) => line("Market", i)),
    ...SHIPPED.slice(1, 2).map((b) => buildSlide("Also new", b)),
  ];
  // the adverts spread through the rest of the lap: the first two slides are always the site's own
  const own = 2;
  const step = (slides.length - own) / Math.max(1, ads.length);
  ads.forEach((a, k) => slides.splice(own + Math.max(1, Math.round((k + 1) * step)) + k, 0, { kicker: a.source, title: a.title, ad: true }));
  return slides;
}

/* ── how a sentence sits on the screen ───────────────────────────────────────────────── */

export type Fit = { px: number; lines: string[] };

/** the words of `text` in lines no wider than `w` */
function breakAt(measure: (t: string) => number, words: readonly string[], w: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > w) {
      out.push(line);
      line = word;
    } else line = next;
  }
  return [...out, line];
}

/**
 * The largest lettering, from `most` down to `least`, at which the text fits a box, in lines of about
 * the same length (no last word left on its own). What doesn't fit even then ends in an ellipsis.
 * `measure(text, px)` is the canvas's own ruler.
 */
export function fitText(measure: (text: string, px: number) => number, text: string, box: { w: number; h: number; lead: number; max: number }, most: number, least: number): Fit {
  const words = text.trim().split(/\s+/);
  for (let px = most; ; px = Math.max(least, px - 4)) {
    const ruler = (t: string) => measure(t, px);
    const lines = breakAt(ruler, words, box.w);
    const rows = Math.max(1, Math.min(box.max, Math.floor(box.h / (px * box.lead))));
    const wide = Math.max(...lines.map(ruler));
    if (lines.length <= rows && wide <= box.w) {
      // the narrowest column that needs no more lines evens them out
      let [lo, hi] = [box.w * 0.4, box.w];
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        const got = breakAt(ruler, words, mid);
        if (got.length > lines.length || Math.max(...got.map(ruler)) > box.w) lo = mid;
        else hi = mid;
      }
      return { px, lines: breakAt(ruler, words, hi) };
    }
    if (px > least) continue;
    const cut = lines.slice(0, rows).map((t, i) => {
      const last = i === rows - 1 && lines.length > rows;
      if (!last && ruler(t) <= box.w) return t;
      let s = t;
      while (s.length > 1 && ruler(`${s}…`) > box.w) s = s.slice(0, -1).trimEnd();
      return `${s}…`;
    });
    return { px, lines: cut };
  }
}
