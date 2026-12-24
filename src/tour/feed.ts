"use client";
/**
 * The projector's data. The news is the browser's one shared copy (lib/news/client.ts, also behind
 * the Derby's boards). The points board is asked for once per visit and kept: the season's board only
 * when the week has nobody on it.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useNews } from "@/lib/news/client";
import { api } from "@/lib/useSession";
import { type SeasonAnswer, type WeekAnswer, boardOf, pickNews, slidesOf } from "./slides";

const ONCE = { staleTime: Infinity, gcTime: Infinity, retry: 1, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export function useFeed() {
  const items = useNews();
  const week = useQuery({ queryKey: ["tour", "board", "week"], queryFn: () => api<WeekAnswer>("/api/points/leaderboard?board=week"), ...ONCE });
  const quiet = week.isError || (week.isSuccess && !boardOf(week.data, null));
  const season = useQuery({ queryKey: ["tour", "board", "season"], queryFn: () => api<SeasonAnswer>("/api/points/leaderboard?board=season"), enabled: quiet, ...ONCE });
  return useMemo(() => {
    const board = boardOf(week.data, season.data);
    return { ...pickNews(items), board, slides: slidesOf(items, board) };
  }, [items, week.data, season.data]);
}
export type Feed = ReturnType<typeof useFeed>;
