"use client";
/**
 * The show without WebGL (and the poster under the 3D stage while it loads): for a fight, the
 * round, its clock, HP bars, the knockdown count, the callouts, landed/thrown and the KO; for a
 * race (2–10 runners, whatever the field), lanes with the lap and the places, and a photo finish
 * held like the 3D one (the picture frozen on the line, no places on the print's runners until the
 * judge's call). Your picks are lit. Driven by the same timeline as the 3D scenes.
 *
 * Chog Fight v3 also shows the corner rest counting down to the bell, a fighter on the mat, the
 * referee's count over a cover (and the kick-out), and its endings: the pin, and the decision's
 * judges' cards (each score with its corner, "28 RED – 29 BLUE"), the suspense and
 * the raise, then how it was won (timeline.methodOf).
 *
 * Chog Fight v6 adds each fighter's specialty under its name, and a dive off the top rope as it
 * happens: to the corner, up the ropes, a moment up top (the fighter raised off the canvas), the leap.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { cornerOf } from "@/lib/rules/corners";
import { ARENA_GAMES, SPECIALTY_INFO } from "../config";
import { arenaShow, arenaStage } from "./showStore";
import { photoAt, photoHeld, photoPlanOf } from "./three/molandak/photo";
import { cardLabel, fightFrame, fightOf, fightPlan, methodOf, raceFrame, showDuration, type FightFrame, type FightPlan, type RopePart } from "./timeline";
import s from "./arena.module.css";

/** v3: the big line under the round clock (null: nothing to add) */
function statusV3(f: FightFrame): string | null {
  if (f.phase === "break") return f.cardT > 0 ? (f.nextRound === f.rounds ? "FINAL ROUND" : `ROUND ${f.nextRound}`) : `END OF ROUND ${f.round} · ${Math.ceil(f.breakLeftMs / 1000)}`;
  if (f.phase === "ko") return "K.O.!";
  if (f.phase === "outro" && f.outro) {
    const o = f.outro;
    if (o.kind === "pin") return "PINFALL!";
    if (o.phase === "bell") return "FINAL BELL";
    if (o.phase === "cards") return "THE JUDGES' CARDS";
    if (o.phase === "suspense") return o.split ? "SPLIT DECISION…" : "UNANIMOUS DECISION…";
    return o.split ? "SPLIT DECISION!" : "DECISION!";
  }
  if (f.pin) return f.pin.kicked ? "KICK-OUT!" : f.pin.count > 0 ? `${f.pin.count}…` : "COVER!";
  if (f.down && f.down.count > 0) return `DOWN · ${f.down.count}`;
  if (f.move?.top && f.move.rope) return ROPE_TEXT[f.move.rope];
  return f.callout?.text ?? null;
}

/** v6: a dive off the top rope, part by part (timeline.TOP_ROPE) */
const ROPE_TEXT: Record<RopePart, string> = { corner: "TO THE CORNER…", climb: "UP THE ROPES…", perch: "UP TOP!", leap: "OFF THE TOP!" };
/** v6: the flyer's card during a dive off the top: raised off the canvas up there, then flying at the other one */
function ropeStyle(f: FightFrame | null, i: number): CSSProperties | undefined {
  const m = f?.move;
  if (!m || !m.top || !m.rope || m.by !== i) return undefined;
  const toward = i === 0 ? 1 : -1;
  if (m.rope === "corner") return { transform: `translateX(${-12 * toward}px)`, transition: "transform 0.3s" };
  if (m.rope === "climb") return { transform: `translate(${-14 * toward}px, -16px)`, transition: "transform 0.4s" };
  if (m.rope === "perch") return { transform: `translate(${-14 * toward}px, -26px) scale(1.06)`, transition: "transform 0.2s" };
  return { transform: `translate(${34 * toward}px, -10px) rotate(${18 * toward}deg)`, transition: "transform 0.35s ease-in" };
}

/** v3 decision: the cards read so far, one a line, each score with its corner */
function cardsV3(f: FightFrame, plan: FightPlan): string | null {
  if (!f.outro || f.outro.kind !== "decision" || plan.end.how !== "decision" || !f.outro.cardsShown) return null;
  return plan.end.cards
    .slice(0, f.outro.cardsShown)
    .map((c, k) => `JUDGE ${k + 1}   ${cardLabel(c)}`)
    .join("\n");
}

/** a field this big runs in slim lanes (ten fit a 375 px phone's stage) */
const MANY_LANES = 6;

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
  // your runners / fighter: the ones you back (gold), and the card you're looking at while betting
  const mine = (i: number) => (st.picks ? st.picks.includes(i) : st.pick === i);
  const eyed = (i: number) => !round && st.pick === i && !mine(i);

  // a fight or a race by the game (a 2-runner Derby is still a race), else by the show
  const fight = round ? round.script.kind === "fight" : (ARENA_GAMES[L.game]?.kind ?? (L.entrants.length === 2 ? "fight" : "race")) === "fight";
  if (fight) {
    const script = round ? fightOf(round.script) : null;
    const f = script ? fightFrame(script, Math.max(0, ms)) : null;
    const plan = script ? fightPlan(script) : null;
    const ev = f && plan && f.event >= 0 && f.phase === "fight" ? plan.events[f.event] : null;
    const hp = f?.hp ?? [100, 100];
    const v3 = !!plan?.v3;
    // the one being hit right now (contact passed, within the beat; v3: a slam or a flying move too)
    const lands = ev && (ev.k === "strike" || ev.k === "flying" || ev.k === "takedown") && ev.out === "hit";
    const struck = ev && (lands || ev.k === "ground") && ms >= ev.hit && ms < ev.hit + 260 ? 1 - ev.by : -1;
    const status = !f
      ? null
      : f.phase === "intro"
        ? "ROUND 1"
        : v3
          ? statusV3(f)
          : f.phase === "break"
            ? f.cardT > 0
              ? f.nextRound === f.rounds
                ? "FINAL ROUND"
                : `ROUND ${f.nextRound}`
              : plan?.rests[f.round - 1]
                ? `END OF ROUND ${f.round} · ${Math.ceil(f.breakLeftMs / 1000)}`
                : `END OF ROUND ${f.round}`
            : f.phase === "ko"
              ? "K.O.!"
              : f.down && f.down.count > 0
                ? `DOWN · ${f.down.count}`
                : (f.callout?.text ?? null);
    // v3: how it was won, once the end is known (the KO contact, the three, the hand raise)
    const method = v3 && f?.end && round ? methodOf(round.script) : null;
    const cards = v3 && f && plan ? cardsV3(f, plan) : null;
    const big = f ? f.phase === "ko" || f.phase === "outro" || f.cardT > 0 || !!f.pin : false;
    const won = (i: number) => !!f && round!.winner === i && (v3 ? !!f.end && (f.phase === "ko" || f.phase === "outro") : f.phase === "ko");
    const winText = !v3 || !plan ? "wins by KO" : plan.end.how === "ko" ? "wins by KO" : plan.end.how === "pin" ? "wins by pin" : "wins on the cards";
    return (
      <div className={s.flat} aria-hidden>
        {f ? (
          <div style={{ position: "absolute", top: 10, left: 0, right: 0, textAlign: "center", fontWeight: 800, letterSpacing: "0.06em", fontVariantNumeric: "tabular-nums", pointerEvents: "none" }}>
            <div style={{ fontSize: 13, opacity: 0.85 }}>
              {method ?? (f.phase === "ko" ? `R${f.round} · KO` : f.phase === "outro" ? `R${f.round} / ${f.rounds}` : `R${f.round} / ${f.rounds} · ${clock(f.phase === "fight" ? f.roundLeftMs : f.phase === "intro" ? f.roundLength : 0)}`)}
            </div>
            {status ? <div style={{ fontSize: big ? 30 : 20, color: "#ffd27a", textShadow: "0 2px 0 #1a0620" }}>{status}</div> : null}
            {cards ? <div style={{ fontSize: 18, marginTop: 4, whiteSpace: "pre" }}>{cards}</div> : null}
          </div>
        ) : null}
        <div className={s.flatFight}>
          {L.entrants.map((e, i) => (
            <div
              key={e.id}
              className={s.flatFighter}
              data-side={i}
              data-hit={struck === i ? "1" : undefined}
              data-mine={mine(i) ? "1" : undefined}
              data-eyed={eyed(i) ? "1" : undefined}
              style={f?.down?.who === i ? { opacity: 0.55, transform: "rotate(-12deg)" } : f?.mat?.who === i ? { opacity: 0.7, transform: "rotate(-80deg) scale(0.92)" } : ropeStyle(f, i)}
            >
              {/* v0.6: the corner, as on the cards and the bet key (entrant 0 = RED, 1 = BLUE) */}
              <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: "0.12em", color: cornerOf(i)?.ink }}>{cornerOf(i)?.name}</span>
              <span className={s.flatAvatar} style={{ background: `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 70%)` }} />
              <span className={s.flatName}>{e.name}</span>
              {plan?.spec ? <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.75 }}>{SPECIALTY_INFO[plan.spec[i]].label}</span> : null}
              <span className={s.flatBar}>
                <span style={{ width: `${hp[i]}%`, background: e.colors.accent }} />
              </span>
              {f ? (
                <span style={{ fontSize: 11, opacity: 0.8, fontVariantNumeric: "tabular-nums" }}>
                  {f.stats[i].landed}/{f.stats[i].thrown} landed{f.stats[i].knockdowns ? ` · ${f.stats[i].knockdowns} KD` : ""}
                </span>
              ) : null}
              {won(i) && <span className={s.flatWin}>{winText}</span>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const script = round?.script.kind === "race" ? round.script : null;
  const t = Math.max(0, ms);
  // a photo finish (v4): the picture holds on the line, then creeps on, as on the 3D stage; until
  // the judge's call the runners on the print show no place
  const photo = script && round ? photoPlanOf(script, round.winner) : null;
  const vms = photo && round ? photoAt(photo, t, round.speed <= 1).vms : t;
  const held = photoHeld(photo, t);
  const r = script ? raceFrame(script, vms) : null;
  const n = L.entrants.length;
  return (
    <div className={s.flat} aria-hidden data-race="1" data-many={n > MANY_LANES ? "1" : undefined}>
      {r ? (
        <div style={{ position: "absolute", top: 8, left: 0, right: 0, textAlign: "center", fontWeight: 800, fontSize: 13, letterSpacing: "0.06em", pointerEvents: "none" }}>
          {held ? "PHOTO" : r.phase === "finish" || r.finished.length ? "FINISH" : r.leaderLap === r.laps && r.laps > 1 ? `FINAL LAP · ${r.leaderLap} / ${r.laps}` : `LAP ${r.leaderLap} / ${r.laps}`}
        </div>
      ) : null}
      <div className={s.flatRace}>
        {L.entrants.map((e, i) => {
          const p = r ? (r.progress[i] ?? 0) : 0;
          const undecided = held && !!photo?.lanes.includes(i);
          return (
            <div key={e.id} className={s.flatLane} data-mine={mine(i) ? "1" : undefined} data-eyed={eyed(i) ? "1" : undefined}>
              <span className={s.flatName}>{e.name}</span>
              <span className={s.flatTrack}>
                <span className={s.flatRunner} style={{ left: `calc(${p * 100}% - ${p} * var(--runner))`, background: e.colors.body, borderColor: e.colors.accent }} />
              </span>
              {r && r.phase !== "intro" && (
                <span className={s.flatPlace} style={r.finished.includes(i) && !undecided ? undefined : { opacity: 0.6 }}>
                  {undecided ? "–" : `#${r.positions.indexOf(i) + 1}`}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
