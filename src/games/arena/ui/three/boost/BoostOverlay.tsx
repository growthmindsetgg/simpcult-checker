"use client";
/**
 * BoostOverlay (v0.6): the power boost's banner over the stage ("POWER BOOST · Spike · by
 * 0x12ab…cdef", in the boosted corner's colour) for every boost playing (ui/three/boost/store.ts),
 * and, on the flat view (no WebGL, or before the 3D stage has drawn), a glow up the boosted
 * fighter's side of the stage (red corner left, blue right), standing in for the 3D aura.
 *
 * Mount it once inside the stage box (position: relative), over both the 3D canvas and the flat
 * poster: `<BoostOverlay game={game} />`. It renders nothing for the Derby, and nothing while no
 * boost plays. Pointer-transparent; announced politely to screen readers once per boost.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { arenaStage } from "../../showStore";
import { boostBanner, cornerOf, isBoostGame } from "../../../live/boost";
import type { LiveGame } from "../../../live/schedule";
import { boostEnvelope, boostStage, type BoostOnStage } from "./store";
import s from "./boost.module.css";

/** the banners on screen now, newest first (re-read every 200 ms while any plays) */
function usePlaying(game: LiveGame): BoostOnStage[] {
  const items = useSyncExternalStore(boostStage.subscribe, () => boostStage.get().items, () => EMPTY);
  const [now, setNow] = useState(0);
  const live = items.some((b) => b.start >= 0 && b.game === game);
  useEffect(() => {
    if (!live) return;
    const tick = () => setNow(performance.now());
    const id = window.setInterval(tick, 200);
    void Promise.resolve().then(tick);
    return () => window.clearInterval(id);
  }, [live]);
  if (!now) return [];
  return items.filter((b) => b.game === game && b.start >= 0 && boostEnvelope(now - b.start) > 0).sort((a, b) => b.start - a.start);
}
const EMPTY: BoostOnStage[] = [];

export function BoostOverlay({ game }: { game: LiveGame }) {
  const playing = usePlaying(game);
  const drawn3d = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  if (!isBoostGame(game) || !playing.length) return null;
  const top = playing[0];
  const corners = new Set(playing.map((b) => cornerOf(b.pick)));
  return (
    <div className={s.overlay}>
      {!drawn3d
        ? [...corners].map((c) => <span key={c} className={s.sideGlow} data-corner={c} aria-hidden />)
        : null}
      <p key={top.id} className={s.banner} data-corner={cornerOf(top.pick)} data-mine={top.mine ? "1" : undefined} role="status" aria-live="polite">
        <svg className={s.bolt} viewBox="0 0 16 24" aria-hidden>
          <path d="M10 0 1 14h6l-2 10 10-15H9z" />
        </svg>
        {boostBanner(top.fighter || `${cornerOf(top.pick)} corner`, top.mine ? "you" : top.name)}
        {playing.length > 1 ? <span className={s.more}>+{playing.length - 1}</span> : null}
      </p>
    </div>
  );
}
