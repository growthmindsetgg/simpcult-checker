"use client";
/**
 * The show without WebGL (and the poster under the 3D stage while it loads): for a fight, the
 * round, its clock, HP bars, the knockdown count, the callouts, landed/thrown and the KO; for a
 * race, lanes with the lap and the places. Driven by the same timeline as the 3D scenes.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { arenaShow, arenaStage } from "./showStore";
import { fightFrame, fightOf, fightPlan, raceFrame, showDuration } from "./timeline";
import s from "./arena.module.css";

const clock = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

function useShowClock(): number {
  const [ms, setMs] = useState(-1);
  const raf = useRef(0);
  const round = useSyncExternalStore(arenaShow.subscribe, () => arenaShow.get().round, () => null);
  useEffect(() => {
    if (!round) return;
    const end = showDuration(round.script);
    let idle = 0;
    const tick = () => {
      const now = arenaShow.elapsed();
      // hidden under a live 3D stage: no React render per frame, just a slow check in case the
      // stage drops out and the flat view has to take over
      if (arenaStage.ready) {
        idle = window.setTimeout(() => (raf.current = requestAnimationFrame(tick)), 500);
        return;
      }
      setMs(now);
      // the show is over: one last frame, then stop
      if (now >= end) return;
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf.current);
      clearTimeout(idle);
    };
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
    const script = round ? fightOf(round.script) : null;
    const f = script ? fightFrame(script, Math.max(0, ms)) : null;
    const plan = script ? fightPlan(script) : null;
    const ev = f && plan && f.event >= 0 && f.phase === "fight" ? plan.events[f.event] : null;
    const hp = f?.hp ?? [100, 100];
    // the one being hit right now (contact passed, within the beat)
    const struck = ev && ev.k === "strike" && ev.out === "hit" && ms >= ev.hit && ms < ev.hit + 260 ? 1 - ev.by : -1;
    const status = !f
      ? null
      : f.phase === "intro"
        ? "ROUND 1"
        : f.phase === "break"
          ? f.cardT > 0
            ? f.nextRound === f.rounds
              ? "FINAL ROUND"
              : `ROUND ${f.nextRound}`
            : `END OF ROUND ${f.round}`
          : f.phase === "ko"
            ? "K.O.!"
            : f.down && f.down.count > 0
              ? `DOWN · ${f.down.count}`
              : (f.callout?.text ?? null);
    return (
      <div className={s.flat} aria-hidden>
        {f ? (
          <div style={{ position: "absolute", top: 10, left: 0, right: 0, textAlign: "center", fontWeight: 800, letterSpacing: "0.06em", fontVariantNumeric: "tabular-nums", pointerEvents: "none" }}>
            <div style={{ fontSize: 13, opacity: 0.85 }}>{f.phase === "ko" ? `R${f.round} · KO` : `R${f.round} / ${f.rounds} · ${clock(f.phase === "fight" ? f.roundLeftMs : f.phase === "intro" ? f.roundLength : 0)}`}</div>
            {status ? <div style={{ fontSize: f.phase === "ko" || f.cardT > 0 ? 30 : 20, color: "#ffd27a", textShadow: "0 2px 0 #1a0620" }}>{status}</div> : null}
          </div>
        ) : null}
        <div className={s.flatFight}>
          {L.entrants.map((e, i) => (
            <div key={e.id} className={s.flatFighter} data-side={i} data-hit={struck === i ? "1" : undefined} style={f?.down?.who === i ? { opacity: 0.55, transform: "rotate(-12deg)" } : undefined}>
              <span className={s.flatAvatar} style={{ background: `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 70%)` }} />
              <span className={s.flatName}>{e.name}</span>
              <span className={s.flatBar}>
                <span style={{ width: `${hp[i]}%`, background: e.colors.accent }} />
              </span>
              {f ? (
                <span style={{ fontSize: 11, opacity: 0.8, fontVariantNumeric: "tabular-nums" }}>
                  {f.stats[i].landed}/{f.stats[i].thrown} landed{f.stats[i].knockdowns ? ` · ${f.stats[i].knockdowns} KD` : ""}
                </span>
              ) : null}
              {f?.phase === "ko" && round!.winner === i && <span className={s.flatWin}>wins by KO</span>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const r = round?.script.kind === "race" ? raceFrame(round.script, Math.max(0, ms)) : null;
  return (
    <div className={s.flat} aria-hidden>
      {r ? (
        <div style={{ position: "absolute", top: 8, left: 0, right: 0, textAlign: "center", fontWeight: 800, fontSize: 13, letterSpacing: "0.06em", pointerEvents: "none" }}>
          {r.phase === "finish" ? "FINISH" : r.leaderLap === r.laps && r.laps > 1 ? `FINAL LAP · ${r.leaderLap} / ${r.laps}` : `LAP ${r.leaderLap} / ${r.laps}`}
        </div>
      ) : null}
      <div className={s.flatRace}>
        {L.entrants.map((e, i) => (
          <div key={e.id} className={s.flatLane}>
            <span className={s.flatName}>{e.name}</span>
            <span className={s.flatTrack}>
              <span className={s.flatRunner} style={{ left: `calc(${(r?.progress[i] ?? 0) * 100}% - ${(r?.progress[i] ?? 0) * 22}px)`, background: e.colors.body, borderColor: e.colors.accent }} />
            </span>
            {r && r.phase !== "intro" && (
              <span className={s.flatPlace} style={r.finished.includes(i) ? undefined : { opacity: 0.6 }}>
                #{r.positions.indexOf(i) + 1}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
