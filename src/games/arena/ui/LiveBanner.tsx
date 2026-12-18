"use client";
/**
 * "Live now" strip for the lobby and the solo arena pages: what the shared live round is running
 * and how long until the next. Pure clock maths (live/schedule.ts): no request, no Redis.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { ARENA_GAMES } from "../config";
import { phaseAt, slotAt, slotInfo } from "../live/schedule";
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
  const info = slotInfo(slotAt(now));
  const phase = phaseAt(info, now);
  const name = ARENA_GAMES[info.game].name;
  const next = ARENA_GAMES[slotInfo(info.slot + 1).game].name;
  return (
    <Link href="/games/live" className={s.liveBanner}>
      <span className={s.liveDot} aria-hidden />
      <strong>Live arena</strong>
      <span>
        {phase === "betting" ? `${name}: bets close in ${mmss(info.lockAt - now)}` : `${name} is on now · next: ${next} in ${mmss(info.closeAt - now)}`}
      </span>
      <span className={s.liveGo}>Watch &amp; bet →</span>
    </Link>
  );
}
