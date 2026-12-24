"use client";

import { useSyncExternalStore } from "react";
import { houseLines } from "./house";
import type { NewsItem, NewsKind } from "./types";

/**
 * The browser's one copy of GET /api/news, shared by everything that shows it (the Derby's boards,
 * the board's own page): fetched when the first one appears, asked again every ten minutes while the
 * page is in view, and kept through a failed answer. Until the first answer, and if none ever comes,
 * the site's own lines stand in, so a board is never blank.
 */
const EVERY_MS = 10 * 60_000;
/** after a failure */
const RETRY_MS = 60_000;

const KINDS: readonly NewsKind[] = ["news", "market", "house", "ad"];

/** what a page may show and link to: plain strings, and an https address or a path on this site */
export function readNews(json: unknown): NewsItem[] {
  const list = (json as { items?: unknown } | null)?.items;
  if (!Array.isArray(list)) return [];
  return list
    .filter((i): i is NewsItem => {
      const n = i as Partial<NewsItem> | null;
      return (
        !!n &&
        typeof n.id === "string" &&
        KINDS.includes(n.kind as NewsKind) &&
        typeof n.title === "string" &&
        n.title.length > 0 &&
        typeof n.source === "string" &&
        typeof n.url === "string" &&
        /^(https:\/\/|\/(?!\/))/.test(n.url)
      );
    })
    .slice(0, 24);
}

const NONE: NewsItem[] = [];
let items: NewsItem[] = NONE;
let askedAt = 0;
let failed = false;
let asking = false;
let timer: ReturnType<typeof setInterval> | undefined;
const watchers = new Set<() => void>();

async function ask() {
  if (asking || document.hidden || Date.now() - askedAt < (failed ? RETRY_MS : EVERY_MS)) return;
  asking = true;
  askedAt = Date.now();
  try {
    const r = await fetch("/api/news");
    const next = r.ok ? readNews(await r.json()) : NONE;
    failed = !next.length;
    if (next.length) {
      items = next;
      watchers.forEach((w) => w());
    }
  } catch {
    failed = true;
  } finally {
    asking = false;
  }
}

/** the lines to show right now */
export function newsNow(): NewsItem[] {
  if (items === NONE && typeof window !== "undefined") items = houseLines(Date.now());
  return items;
}

/** keep the lines fresh while someone is showing them; returns the way to stop */
export function watchNews(onChange: () => void = () => {}): () => void {
  // (its own function each time, so two watchers with the same callback are still two)
  const w = () => onChange();
  watchers.add(w);
  if (watchers.size === 1) {
    timer = setInterval(ask, RETRY_MS);
    document.addEventListener("visibilitychange", ask);
  }
  void ask();
  return () => {
    watchers.delete(w);
    if (watchers.size) return;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", ask);
  };
}

export const useNews = () => useSyncExternalStore(watchNews, newsNow, () => NONE);
