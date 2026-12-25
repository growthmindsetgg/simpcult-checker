/** What a line on the board is: news from Monad's own channels, market data, the site's own lines, or a paid advert. */
export type NewsKind = "news" | "market" | "house" | "ad";

export type NewsItem = {
  id: string;
  kind: NewsKind;
  /** one clean line of plain text, never HTML */
  title: string;
  /** who says it, shown small beside the line; an advert's is the host its link goes to */
  source: string;
  /** an https address, or a path on this site ("/games") for a house line */
  url: string;
  /** ISO date, when the source gives one */
  at?: string;
};

/** the answer of GET /api/news */
export type NewsAnswer = { updatedAt: string; items: NewsItem[] };
