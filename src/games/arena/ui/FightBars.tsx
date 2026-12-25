"use client";
/**
 * The health bars over a 3D fight: one pair for both rings, always at the same place (under the
 * corner tags, clear of the clock and the full-screen key), red on the left and blue on the right.
 * Each bar empties toward its own edge, with a pale trail for the last blow, and a thin gold line
 * under it for stamina. On a phone the fighter's name is on the bar (the tag above it only has
 * room for the corner).
 *
 * Read from the same frame as the 3D scene (timeline.fightFrame), so it can't tell more than the
 * picture does. It steps aside for the replays, the judges and the winner's card. The flat view
 * (FlatShow) has bars of its own, so this renders nothing until the 3D stage has drawn.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { arenaShow, arenaStage } from "./showStore";
import { staminaV3 } from "./three/chog/v3";
import { staminaAt } from "./three/fight/stamina";
import { fightFrame, fightOf, fightPlan, type FightFrame } from "./timeline";
import s from "./fightBars.module.css";

const DEV = process.env.NODE_ENV !== "production";
const EVERY_MS = 80;
/** after the K.O. blow the bar has this long to run empty */
const KO_MS = 900;

/** off the picture: a look back at the round, and everything after the end of the fight */
export function barsAside(f: FightFrame): boolean {
  if (f.phase === "break") return !!f.replay;
  if (f.phase === "ko") return f.koMs > KO_MS;
  return f.phase === "outro" && f.outro?.phase !== "bell";
}

export function FightBars({ names }: { names: string[] }) {
  const round = useSyncExternalStore(arenaShow.subscribe, () => arenaShow.get().round, () => null);
  const ready = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  const script = ready && round ? fightOf(round.script) : null;
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!script) return;
    const plan = fightPlan(script);
    // straight to the elements: a React render several times a second is not needed for two widths
    const tick = () => {
      const el = root.current;
      if (!el) return;
      // dev only: the clock a still is pinned at, like the scenes
      const pinned = DEV ? (window as Window & { __arenaT?: number }).__arenaT : undefined;
      const ms = Math.max(0, pinned ?? arenaShow.elapsed());
      const f = fightFrame(script, ms);
      const stam = plan.v3 ? staminaV3(plan, ms) : staminaAt(plan, ms);
      el.toggleAttribute("data-aside", barsAside(f));
      for (const i of [0, 1] as const) {
        const bar = el.children[i] as HTMLElement;
        bar.style.setProperty("--hp", (f.hp[i] / 100).toFixed(3));
        bar.style.setProperty("--stamina", stam[i].toFixed(2));
      }
    };
    tick();
    const id = window.setInterval(tick, EVERY_MS);
    return () => window.clearInterval(id);
  }, [script]);

  if (!script) return null;
  return (
    <div className={s.bars} ref={root} aria-hidden>
      {[0, 1].map((i) => (
        <div key={i} className={s.bar} data-corner={i}>
          <span className={s.health}>
            <i className={s.trail} />
            <i className={s.fill} />
            <b className={s.name}>{names[i]}</b>
          </span>
          <span className={s.stamina}>
            <i />
          </span>
        </div>
      ))}
    </div>
  );
}
