"use client";
/**
 * "Live now" strip for the lobby: which live game is on and which is taking bets, closing soonest.
 * Pure clock maths (live/schedule.ts): no request, no Redis.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { ARENA_GAMES } from "../config";
import { phaseAt, roundsAt } from "../live/schedule";
import { betsCloseAt } from "./liveRules";
import s from "./arena.module.css";

export const mmss = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export function LiveBanner() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 1000);
    void Promise.resolve().then(tick);
    return () => window.clearInterval(id);
  }, []);
  if (now === null) return <div className={s.liveBanner} aria-hidden data-empty="1" />;
  const rounds = roundsAt(now);
  const on = rounds.find((r) => phaseAt(r, now) === "showing");
  const open = rounds.filter((r) => phaseAt(r, now) === "betting" && betsCloseAt(r) > now).sort((a, b) => a.lockAt - b.lockAt);
  const parts: string[] = [];
  if (on) parts.push(`${ARENA_GAMES[on.game].name} is live now`);
  // the same moment the room counts to: the page stops taking bets a few seconds before the off
  if (open[0]) parts.push(`${ARENA_GAMES[open[0].game].name}: bets close in ${mmss(Math.max(0, betsCloseAt(open[0]) - now))}`);
  if (open[1] && !on) parts.push(`${ARENA_GAMES[open[1].game].name} in ${mmss(open[1].lockAt - now)}`);
  return (
    <Link href="/games/live" className={s.liveBanner}>
      <span className={s.liveDot} aria-hidden />
      <strong>Live arena</strong>
      <span>{parts.join(" · ")}</span>
      <span className={s.liveGo}>Watch and bet</span>
    </Link>
  );
}
