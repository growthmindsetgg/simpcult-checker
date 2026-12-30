"use client";
/** What lies over the 3D rooms: the way out, the tour's card with its next and previous, the reactions, the map. */
import Link from "next/link";
import { type CSSProperties, type RefObject, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useCoarsePointer } from "@/components/motion";
import { ECOSYSTEM, FOUNDERS, GALLERY, MUSEUM_CARDS, OFFICES, PLACES } from "./data";
import { EMOJI, REACTIONS, REACTION_LABEL, type Reaction, officeLine } from "./hours";
import { HALL, MAP, MUSEUM, MUSEUM_WAY, OFFICE, OFFICE_WAY, PIN, STOPS, type StopId, WINDOW, stopIndex } from "./plan";
import { goTo, say, tour, turnBoard, useTour } from "./store";
import s from "./tour.module.css";
import type { Hours } from "./useHours";

type Chip = { label: string; spot?: string; href?: string; act?: () => void };
const card = (t: { id: string; name: string }): Chip => ({ label: t.name, spot: t.id, act: () => tour.set({ open: { kind: "thing", id: t.id } }) });
const door = (id: string): Chip => {
  const p = PLACES.find((q) => q.id === id)!;
  return { label: p.cta, spot: id, href: p.href };
};
/** the same buttons as the things in the room, for each stop: nothing there needs a mouse */
const CHIPS: Readonly<Record<StopId, readonly Chip[]>> = {
  floor: FOUNDERS.map(card),
  window: OFFICES.map(card),
  monanimals: ["Chog", "Molandak", "Moyaki"].map((name, i) => ({ label: `Pet ${name}`, spot: `mon-${i}`, act: () => say({ kind: "poke", who: "mon", i }) })),
  tables: [door("roulette"), door("table21")],
  arena: [door("arena")],
  slots: [door("slots")],
  screen: [{ label: "Read the screen", spot: "screen", act: () => tour.set({ open: { kind: "screen" } }) }],
  atm: [{ label: "Open the ATM", spot: "atm", act: () => tour.set({ open: { kind: "atm" } }) }],
  office: [],
  board: [{ label: "Next slide", spot: "board-turn", act: turnBoard }, { label: `See all ${ECOSYSTEM.length} apps`, href: "#apps" }],
  gallery: [{ label: `See all ${GALLERY.length} collections`, href: "#nfts" }],
  museum: [{ label: `See all ${MUSEUM_CARDS.length} cards`, href: "#museum" }],
};

const react = (emoji: Reaction) => say({ kind: "react", emoji });

function ChipButton({ c }: { c: Chip }) {
  const on = () => c.spot && tour.set({ hover: c.spot });
  const off = () => c.spot && tour.get().hover === c.spot && tour.set({ hover: null });
  const p = { className: s.chip, onPointerEnter: on, onPointerLeave: off, onFocus: on, onBlur: off };
  if (c.href?.startsWith("#"))
    return (
      <a href={c.href} {...p}>
        {c.label}
      </a>
    );
  return c.href ? (
    <Link href={c.href} {...p}>
      {c.label}
    </Link>
  ) : (
    <button type="button" onClick={c.act} {...p}>
      {c.label}
    </button>
  );
}

function Reactions({ className }: { className: string }) {
  return (
    <div className={className} role="group" aria-label="Get a reaction from everyone">
      {REACTIONS.map((r) => (
        <button key={r} type="button" className={s.emoji} onClick={() => react(r)} aria-label={REACTION_LABEL[r]} title={REACTION_LABEL[r]}>
          <span aria-hidden>{EMOJI[r]}</span>
        </button>
      ))}
    </div>
  );
}

const Arrow = ({ back }: { back?: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={back ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
  </svg>
);

export function step(by: 1 | -1) {
  const n = STOPS.length;
  const { stop, last } = tour.get();
  // after a walk, "next" goes on from the stop where the walk began
  goTo(STOPS[(stopIndex(stop ?? last) + by + n) % n].id);
}

export function Hud({ cardRef, you, hours }: { cardRef: RefObject<HTMLDivElement | null>; you: RefObject<HTMLSpanElement | null>; hours: Hours | null }) {
  const stop = useTour((t) => t.stop);
  const last = useTour((t) => t.last);
  const ready = useTour((t) => t.ready);
  const coarse = useCoarsePointer();
  const [faces, setFaces] = useState(false);
  // Escape only closes things: the tray first
  useEffect(() => {
    if (!faces) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !tour.get().open) setFaces(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [faces]);
  const at = STOPS[stopIndex(last)];
  const walking = stop === null;
  const chips = walking ? [] : CHIPS[at.id];
  const text = walking
    ? coarse
      ? "Tap the floor to walk and drag to look. Tap anything that lights up."
      : "Click the floor or use W A S D to walk. Drag to look."
    : at.id === "office" && hours
      ? officeLine(hours.mode, hours.at)
      : at.text;
  return (
    <>
      <div className={s.top}>
        <Link href="/" className={s.topButton}>
          <Icon name="back" />
          Leave
        </Link>
        <a href="#everything" className={s.topButton}>
          <Icon name="menu" />
          <span className={s.wide}>Everything in here</span>
          <span className={s.narrow}>List</span>
        </a>
      </div>
      <TourMap you={you} stop={stop} />
      {ready && <Hint coarse={coarse} />}
      <div className={s.deck} ref={cardRef} data-faces={faces}>
        <div className={s.plaque} aria-live="polite">
          <p className={s.stopName}>{walking ? "Having a look around" : at.title}</p>
          <p className={s.stopText}>{text}</p>
        </div>
        {(chips.length > 0 || walking || at.id === "office") && (
          <div className={s.chips}>
            {walking && (
              <button type="button" className={s.chip} onClick={() => goTo(last)}>
                Back to the tour
              </button>
            )}
            {chips.map((c) => (
              <ChipButton key={c.label} c={c} />
            ))}
            {!walking && at.id === "office" && <Reactions className={s.inline} />}
          </div>
        )}
        <div className={s.controls}>
          <button type="button" className={s.round} data-toggle aria-expanded={faces} aria-label="Reactions" onClick={() => setFaces((v) => !v)}>
            <span aria-hidden>{EMOJI.wave}</span>
          </button>
          <button type="button" className={s.round} onClick={() => step(-1)} aria-label="Previous stop">
            <Arrow back />
          </button>
          <span className={s.count}>
            <span className="sr-only">Stop </span>
            {stopIndex(last) + 1}
            <span aria-hidden>/</span>
            <span className="sr-only"> of </span>
            {STOPS.length}
          </span>
          <button type="button" className={s.round} data-next onClick={() => step(1)} aria-label="Next stop">
            <Arrow />
          </button>
        </div>
        {faces && <Reactions className={s.tray} />}
      </div>
      <Reactions className={s.corner} />
    </>
  );
}

/** how to move, said once and gone with the first touch */
function Hint({ coarse }: { coarse: boolean }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const off = () => setOn(false);
    const t = setTimeout(off, 9000);
    const stop = tour.subscribe(() => tour.get().stop !== "floor" && off());
    return () => {
      clearTimeout(t);
      stop();
    };
  }, []);
  return on ? <p className={s.hint}>{coarse ? "Drag to look. Tap the floor to walk." : "Drag to look. Click the floor to walk."}</p> : null;
}

/** the floor plan with every stop on it, and where you stand (Scene.tsx moves the marker) */
function TourMap({ you, stop }: { you: RefObject<HTMLSpanElement | null>; stop: StopId | null }) {
  const { k, x0, z0, w, d } = MAP;
  const X = (x: number) => (x - x0) * k;
  const Z = (z: number) => (z - z0) * k;
  const room = (r: { x0: number; x1: number; z0: number; z1: number }) => <rect x={X(r.x0)} y={Z(r.z0)} width={(r.x1 - r.x0) * k} height={(r.z1 - r.z0) * k} rx="2" />;
  return (
    <nav className={s.map} aria-label="Stops on the floor plan" style={{ "--w": `${w * k}px`, "--h": `${d * k}px` } as CSSProperties}>
      <svg width={w * k} height={d * k} aria-hidden>
        <g className={s.walls}>
          {room(HALL)}
          {room(OFFICE)}
          {room(MUSEUM)}
        </g>
        <g className={s.gaps}>
          <path d={`M${X(HALL.x1) + 0.8} ${Z(MUSEUM_WAY.z0)}V${Z(MUSEUM_WAY.z1)}`} />
        </g>
        <path className={s.glass} d={`M${X(WINDOW.x0)} ${Z(HALL.z1)}H${X(WINDOW.x1)}M${X(HALL.x0)} ${Z(OFFICE_WAY.z0)}V${Z(OFFICE_WAY.z1)}`} />
      </svg>
      <span className={s.you} ref={you} aria-hidden />
      {STOPS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={s.pin}
          style={{ left: X(PIN[t.id][0]), top: Z(PIN[t.id][1]) }}
          aria-current={t.id === stop ? "step" : undefined}
          aria-label={t.title}
          data-name={t.title}
          onClick={() => goTo(t.id)}
        />
      ))}
    </nav>
  );
}
