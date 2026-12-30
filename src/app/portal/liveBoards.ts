"use client";
/**
 * Keeping a leaderboard current while it's on screen, and putting your own freshly read line into
 * the shared board until that has caught up.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, retryPolicy } from "./lib";
import { mergeSeason, mergeWeek, type MineSeason, type MineWeek } from "./boardMerge";
import type { BoardKind, LeaderRow, WeekRow } from "./lib";

/** how often a board on screen asks again (react-query stops by itself in a hidden tab) */
export const BOARD_POLL_MS = 9_000;
/** a freshly read own line counts until the shared board is this much newer */
const MINE_MS = 20_000;

/** true while the element is on screen. Returns the ref to put on it. */
export function useOnScreen(): [(el: Element | null) => void, boolean] {
  const [el, setEl] = useState<Element | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el) return;
    const o = new IntersectionObserver(([e]) => setSeen(e.isIntersecting));
    o.observe(el);
    return () => o.disconnect();
  }, [el]);
  return [setEl, seen];
}

/** a shared board: polled only while `onScreen`, and asked at once when it comes back into view */
export function useBoardQuery<T>(board: BoardKind, onScreen: boolean, enabled: boolean) {
  const q = useQuery({
    queryKey: ["points", "leaderboard", board],
    queryFn: () => api<T>(`/api/points/leaderboard?board=${board}`),
    refetchInterval: onScreen ? BOARD_POLL_MS : false,
    retry: retryPolicy,
    enabled,
  });
  const { refetch, dataUpdatedAt } = q;
  useEffect(() => {
    if (onScreen && enabled && dataUpdatedAt && Date.now() - dataUpdatedAt > BOARD_POLL_MS) void refetch();
    // only on coming into view: the interval does the rest
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onScreen]);
  return q;
}

/** your own line, read when the board comes into view */
export function useMine<T>(board: BoardKind, me: string | undefined, onScreen: boolean) {
  const q = useQuery({
    queryKey: ["points", "mine", board === "week" ? "week" : "season", me ?? ""],
    queryFn: () => api<T>(`/api/points/leaderboard/mine?board=${board}`),
    staleTime: 5_000,
    retry: false,
    enabled: !!me && onScreen,
  });
  return { data: q.data, at: q.dataUpdatedAt };
}

export function withMySeason(rows: LeaderRow[], board: "games" | "season", mine: { data?: MineSeason; at: number }, boardAt: number) {
  return mine.data && mine.at + MINE_MS > boardAt ? mergeSeason(rows, board, mine.data) : rows;
}
export function withMyWeek(rows: WeekRow[], min: number, week: string | undefined, mine: { data?: MineWeek; at: number }, boardAt: number) {
  return mine.data && mine.data.week === week && mine.at + MINE_MS > boardAt ? mergeWeek(rows, min, mine.data) : rows;
}
