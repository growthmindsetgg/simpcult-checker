"use client";
/**
 * The show without WebGL (and the poster under the 3D stage while it loads): health bars for a
 * fight, lanes for a race, driven by the same timeline as the 3D scenes.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { arenaShow } from "./showStore";
import { fightFrame, raceFrame } from "./timeline";
import s from "./arena.module.css";

function useShowClock(): number {
  const [ms, setMs] = useState(-1);
  const raf = useRef(0);
  const round = useSyncExternalStore(arenaShow.subscribe, () => arenaShow.get().round, () => null);
  useEffect(() => {
    if (!round) return;
    const tick = () => {
      setMs(arenaShow.elapsed());
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [round]);
  return round ? ms : -1;
}

export function FlatShow() {
  const st = useSyncExternalStore(arenaShow.subscribe, arenaShow.get, arenaShow.get);
  const ms = useShowClock();
  const L = st.lineup;
  if (!L) return <div className={s.flat} aria-hidden />;
  const round = st.round;

  if (round?.script.kind === "fight" || (!round && L.entrants.length === 2)) {
    const f = round?.script.kind === "fight" ? fightFrame(round.script, Math.max(0, ms)) : null;
    const hp = f?.hp ?? [100, 100];
    return (
      <div className={s.flat} aria-hidden>
        <div className={s.flatFight}>
          {L.entrants.map((e, i) => (
            <div key={e.id} className={s.flatFighter} data-side={i} data-hit={f && f.blow >= 0 && f.blowT > 0.4 && f.blowT < 0.7 && round!.script.kind === "fight" && round!.script.blows[f.blow]?.by !== i ? "1" : undefined}>
              <span className={s.flatAvatar} style={{ background: `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 70%)` }} />
              <span className={s.flatName}>{e.name}</span>
              <span className={s.flatBar}>
                <span style={{ width: `${hp[i]}%`, background: e.colors.accent }} />
              </span>
              {f?.phase === "ko" && round!.winner === i && <span className={s.flatWin}>wins</span>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const r = round?.script.kind === "race" ? raceFrame(round.script, Math.max(0, ms)) : null;
  return (
    <div className={s.flat} aria-hidden>
      <div className={s.flatRace}>
        {L.entrants.map((e, i) => (
          <div key={e.id} className={s.flatLane}>
            <span className={s.flatName}>{e.name}</span>
            <span className={s.flatTrack}>
              <span className={s.flatRunner} style={{ left: `calc(${(r?.progress[i] ?? 0) * 100}% - ${(r?.progress[i] ?? 0) * 22}px)`, background: e.colors.body, borderColor: e.colors.accent }} />
            </span>
            {r && r.finished.includes(i) && <span className={s.flatPlace}>#{r.finished.indexOf(i) + 1}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
