import Link from "next/link";
import type { ReactNode } from "react";
import type { NewsItem } from "@/lib/news/types";
import { NEXT, SHIPPED } from "./builds";
import type { Feed } from "./feed";
import { buildDay, sourceLine } from "./slides";
import s from "./tour.module.css";

/** a line's link: out in a new tab, or a page of this site */
function To({ item, children }: { item: NewsItem; children: ReactNode }) {
  if (item.url.startsWith("/")) return <Link href={item.url}>{children}</Link>;
  // an advert is a paid link, and search engines ask for those to be marked
  return (
    <a href={item.url} target="_blank" rel={item.kind === "ad" ? "sponsored noopener noreferrer" : "noopener noreferrer"}>
      {children}
    </a>
  );
}

/** everything the projector shows, as text with its links */
export function ScreenText({ feed }: { feed: Feed }) {
  return (
    <div className={s.screenText}>
      <section>
        <h3>New on this site</h3>
        <ul>
          {SHIPPED.slice(0, 2).map((b) => (
            <li key={b.version}>
              <span>{b.line}</span>
              <small>
                v{b.version}, {buildDay(b)}
              </small>
            </li>
          ))}
          <li>
            <span>{NEXT.line}</span>
            <small>{NEXT.note}</small>
          </li>
        </ul>
      </section>
      <section>
        <h3>Latest from Monad</h3>
        {feed.news.length ? (
          <ul>
            {[...feed.news, ...feed.market].map((i) => (
              <li key={i.id}>
                <To item={i}>{i.title}</To>
                <small>{sourceLine(i)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p>No news just now.</p>
        )}
      </section>
      <section>
        <h3>{feed.board?.title ?? "Points board"}</h3>
        {feed.board ? (
          <>
            <ol>
              {feed.board.rows.map((r) => (
                <li key={r.name}>
                  <span>{r.name}</span>
                  <b>{r.value}</b>
                </li>
              ))}
            </ol>
            <small>{feed.board.note}</small>
          </>
        ) : (
          <p>
            Nobody is on the board yet. <Link href="/games">Play a game</Link> and it could be you.
          </p>
        )}
      </section>
      {feed.ads.length > 0 && (
        <section>
          <h3>Adverts</h3>
          <ul>
            {feed.ads.map((i) => (
              <li key={i.id}>
                <To item={i}>{i.title}</To>
                <small>Ad, {i.source}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
