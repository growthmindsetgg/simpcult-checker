"use client";

import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { colorOf } from "../config";
import { SPOTS } from "../bets";
import { BOARD_SPOTS, cellRect, lineIsHorizontal, spotCenter, ASPECT, type BoardSpot, type Orientation } from "./boardGeometry";
import { fmt, type Layout, type Result } from "./useRouletteGame";
import { devCount } from "./devCount";
import { SimpEyes } from "@/components/brand/SimpEyes";
import { MONAD_GLYPH_BOX, MONAD_GLYPH_PATH } from "@/lib/brand/marks";
import styles from "./roulette.module.css";

/**
 * The felt. Every legal spot is a real button: numbers and outside bets as cells, splits,
 * streets, corners and lines as small zones on the lines between numbers. Both orientations are
 * in the markup as CSS custom properties and a media query picks one, so the server-rendered
 * board (the page's first paint) is already the right shape on a phone.
 *
 * Keyboard: the board is one tab stop; arrow keys walk to the nearest spot in that direction
 * (lines and corners included), Enter or Space places the selected chip, Delete or Backspace
 * takes one back.
 *
 * Pointing at a spot (mouse, finger or keyboard) lights every number it covers. That runs outside
 * React, straight on the attributes: 157 buttons don't re-render because a mouse crossed the felt.
 */

const pct = (v: number) => `${(v * 100).toFixed(4)}%`;

/** the two blocks of the grid that hold no bet (under the zero, beside the columns): a logo and an animal each */
const BLANKS = (
  [
    [0, ["monad", "chog"]],
    [13, ["eyes", "molandak"]],
  ] as const
).map(([c0, marks]) => {
  const style: Record<string, string> = {};
  for (const [o, p] of [
    ["wide", "w"],
    ["tall", "t"],
  ] as const) {
    const r = cellRect(o, { type: "cell", c0, c1: c0 + 1, r0: 3, r1: 5 });
    Object.assign(style, { [`--${p}x`]: pct(r.x), [`--${p}y`]: pct(r.y), [`--${p}w`]: pct(r.w), [`--${p}h`]: pct(r.h) });
  }
  return { style, marks };
});
const GLYPH = MONAD_GLYPH_BOX.join(" ");
const Logomark = () => (
  <svg viewBox={GLYPH} width="100%" height="100%">
    <path d={MONAD_GLYPH_PATH} fill="currentColor" fillRule="evenodd" />
  </svg>
);

/** the cloth under the grid: a fine gold lattice, the two logos and two of the animals inlaid. Nothing here takes a tap. */
const Cloth = memo(function Cloth() {
  return (
    <>
      <div className={styles.felt} aria-hidden>
        <i className={styles.weave} />
      </div>
      {BLANKS.map((b) => (
        <div key={b.marks[0]} className={styles.inlay} style={b.style} aria-hidden>
          {b.marks.map((m) => (
            <i key={m} data-mark={m}>
              {m === "monad" ? <Logomark /> : m === "eyes" ? <SimpEyes className={styles.eyes} /> : null}
            </i>
          ))}
        </div>
      ))}
    </>
  );
});

const TALL_QUERY = "(max-width: 639px)";
const orientation = (): Orientation => (typeof window !== "undefined" && window.matchMedia(TALL_QUERY).matches ? "tall" : "wide");

type Pos = Record<string, string>;
function placement(s: BoardSpot): { style: Pos; lines: { w: string; t: string } } {
  const style: Pos = {};
  const lines = { w: "cell", t: "cell" };
  for (const [o, p] of [
    ["wide", "w"],
    ["tall", "t"],
  ] as const) {
    if (s.shape.type === "cell") {
      const r = cellRect(o, s.shape);
      style[`--${p}x`] = pct(r.x);
      style[`--${p}y`] = pct(r.y);
      style[`--${p}w`] = pct(r.w);
      style[`--${p}h`] = pct(r.h);
    } else {
      const c = spotCenter(o, s.shape);
      style[`--${p}x`] = pct(c.x);
      style[`--${p}y`] = pct(c.y);
      lines[p] = s.shape.along === "corner" ? "corner" : lineIsHorizontal(o, s.shape.along) ? "h" : "v";
    }
  }
  return { style, lines };
}

const PLACED = BOARD_SPOTS.map((s) => ({ ...s, ...placement(s), spec: SPOTS.get(s.key)! }));
// cells first (underneath), then the line and corner zones on top of them
PLACED.sort((a, b) => (a.shape.type === b.shape.type ? 0 : a.shape.type === "cell" ? -1 : 1));

/** where the winning number's marker stands: the cell's own place */
const CELL_STYLE = new Map(PLACED.filter((p) => p.kind === "straight").map((p) => [p.spec.numbers[0], p.style as CSSProperties]));
const SPOT_AT = new Map(PLACED.map((p) => [p.key, p]));

/** chips are set down by hand: each spot's lands a few degrees off, always the same way */
const tilt = (key: string) => {
  let h = 7;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `${(h % 17) - 8}deg`;
};

const CELL_LABEL: Record<string, string> = {
  "dozen:1": "1st 12",
  "dozen:2": "2nd 12",
  "dozen:3": "3rd 12",
  "column:1": "2 to 1",
  "column:2": "2 to 1",
  "column:3": "2 to 1",
  low: "1–18",
  even: "Even",
  odd: "Odd",
  high: "19–36",
};

/** the chip colour for a stack: the largest denomination it could be made of */
export function chipTone(amount: number): string {
  if (amount >= 5000) return "5000";
  if (amount >= 1000) return "1000";
  if (amount >= 500) return "500";
  if (amount >= 100) return "100";
  if (amount >= 25) return "25";
  return "10";
}
export const chipText = (amount: number) => (amount >= 10000 ? `${Math.round(amount / 1000)}k` : amount >= 1000 ? `${(amount / 1000).toFixed(amount % 1000 ? 1 : 0)}k` : `${amount}`);

type Props = {
  layout: Layout;
  result: Result | null;
  chip: number;
  onPlace(spot: string): void;
  onRemove(spot: string): void;
  disabledReason?: string | null;
};

export const Board = memo(function Board({ layout, result, chip, onPlace, onRemove }: Props) {
  devCount("Board");
  const ref = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState("straight:17");
  const readout = useRef<ReadoutHandle>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  const sheen = useRef<HTMLElement>(null);
  const lit = useRef<{ key: string | null; els: HTMLElement[]; timer: number }>({ key: null, els: [], timer: 0 });
  // press and hold a number (touch): every inside bet on it as a full-size key, for fingers that
  // can't hit a 12 px line between two numbers
  const [picker, setPicker] = useState<number | null>(null);
  const press = useRef<{ timer: number; fired: boolean; touch: boolean }>({ timer: 0, fired: false, touch: false });
  const endPress = () => clearTimeout(press.current.timer);
  const pickerSpots = useMemo(() => (picker === null ? [] : PLACED.filter((p) => INSIDE.has(p.kind) && p.spec.numbers.includes(picker))), [picker]);
  const closePicker = useCallback(() => {
    const n = picker;
    setPicker(null);
    if (n !== null) ref.current?.querySelector<HTMLButtonElement>(`[data-spot="straight:${n}"]`)?.focus({ preventScroll: true });
  }, [picker]);

  /** light a spot and every number it covers, and name the bet on the rail; null puts it all out */
  const light = useCallback((key: string | null) => {
    const l = lit.current;
    clearTimeout(l.timer);
    if (l.key === key) return;
    for (const el of l.els) {
      delete el.dataset.lit;
      delete el.dataset.cover;
    }
    l.key = key;
    l.els = [];
    readout.current?.show(key);
    if (!key || !ref.current) return;
    const at = (spot: string) => ref.current?.querySelector<HTMLElement>(`[data-spot="${spot}"]`);
    const src = at(key);
    if (src) {
      src.dataset.lit = "";
      l.els.push(src);
    }
    for (const n of SPOTS.get(key)?.numbers ?? []) {
      const el = at(`straight:${n}`);
      if (!el) continue;
      el.dataset.cover = "";
      l.els.push(el);
    }
  }, []);
  useEffect(() => {
    const l = lit.current;
    return () => clearTimeout(l.timer);
  }, []);

  /** the chip in hand, shown see-through where a click would set it (mouse only); not over a stack that's there */
  const hold = useCallback((key: string | null) => {
    const g = ghost.current;
    if (!g) return;
    const spot = key ? SPOT_AT.get(key) : undefined;
    if (!spot || ref.current?.querySelector(`[data-spot="${spot.key}"][data-chips]`)) {
      delete g.dataset.on;
      return;
    }
    const c = spotCenter(orientation(), spot.shape);
    g.style.transform = `translate(${(c.x * 100).toFixed(3)}cqw, ${(c.y * 100).toFixed(3)}cqh)`;
    g.dataset.on = "";
  }, []);

  /** the lamp over the felt leans toward the mouse: one gradient, moved by transform */
  const lean = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !sheen.current || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    sheen.current.style.transform = `translate(${Math.round(e.clientX - r.left)}px, ${Math.round(e.clientY - r.top)}px)`;
    sheen.current.dataset.on = "";
  };

  const move = useCallback(
    (dx: number, dy: number) => {
      const o = orientation();
      const ax = ASPECT[o]; // fractions → a square-ish space
      const from = PLACED.find((p) => p.key === focusKey) ?? PLACED[0];
      const a = spotCenter(o, from.shape);
      let best: string | null = null;
      let bestScore = Infinity;
      for (const p of PLACED) {
        if (p.key === from.key) continue;
        const b = spotCenter(o, p.shape);
        const vx = (b.x - a.x) * ax;
        const vy = b.y - a.y;
        const along = vx * dx + vy * dy;
        if (along <= 1e-4) continue;
        const across = Math.abs(vx * dy - vy * dx);
        if (across > along * 1.8) continue;
        const score = along + across * 2.4;
        if (score < bestScore) {
          bestScore = score;
          best = p.key;
        }
      }
      if (best) {
        setFocusKey(best);
        ref.current?.querySelector<HTMLButtonElement>(`[data-spot="${best}"]`)?.focus();
      }
    },
    [focusKey],
  );

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = dirs[e.key];
    if (d) {
      e.preventDefault();
      move(d[0], d[1]);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      const spot = (e.target as HTMLElement).closest<HTMLElement>("[data-spot]")?.dataset.spot;
      if (spot) {
        e.preventDefault();
        onRemove(spot);
      }
    }
  };

  return (
    <>
      <div
        ref={ref}
        className={styles.board}
        role="group"
        aria-label={`Betting table. Arrow keys move between spots, Enter places a ${fmt(chip)} chip, Delete takes one back`}
        onKeyDown={onKey}
        data-result={result ? true : undefined}
        onPointerMove={lean}
        onPointerLeave={() => {
          // the mouse goes, the keyboard's own spot stays lit
          light(ref.current?.querySelector<HTMLElement>("[data-spot]:focus-visible")?.dataset.spot ?? null);
          hold(null);
          delete sheen.current?.dataset.on;
        }}
        onBlur={() => light(null)}
      >
        <Cloth />
        <span className={styles.lamp} aria-hidden>
          <i ref={sheen} />
        </span>
        {PLACED.map((p) => {
          const amount = layout[p.key] ?? 0;
          const isNumber = p.kind === "straight";
          const n = isNumber ? p.spec.numbers[0] : -1;
          const color = isNumber ? colorOf(n) : p.kind === "red" ? "red" : p.kind === "black" ? "black" : undefined;
          const won = result ? (result.won[p.key] ?? 0) : 0;
          const hit = result && isNumber && result.pocket === n;
          const label = `${p.spec.label}, pays ${p.spec.payout} to 1${amount ? `, ${fmt(amount)} points on it` : ""}${won ? `, won ${fmt(won)}` : ""}`;
          return (
            <button
              key={p.key}
              type="button"
              data-spot={p.key}
              className={p.shape.type === "cell" ? styles.cell : styles.zone}
              data-kind={p.kind}
              data-color={color}
              data-wline={p.lines.w}
              data-tline={p.lines.t}
              data-hit={hit || undefined}
              data-chips={amount > 0 || undefined}
              data-won={won > 0 || undefined}
              data-lost={result && amount > 0 && !won ? true : undefined}
              style={p.style as CSSProperties}
              tabIndex={p.key === focusKey ? 0 : -1}
              aria-label={label}
              onClick={() => {
                if (press.current.fired) {
                  press.current.fired = false; // the hold opened the picker: this isn't a tap
                  return;
                }
                setFocusKey(p.key);
                hold(null);
                onPlace(p.key);
              }}
              onPointerDown={(e) => {
                press.current.touch = e.pointerType !== "mouse";
                press.current.fired = false;
                if (press.current.touch) light(p.key);
                // no picker mid-spin (the room's data-phase says so; not a prop, so the felt doesn't re-render)
                if (!isNumber || e.pointerType === "mouse" || ref.current?.closest('[data-phase="spinning"]')) return;
                endPress();
                press.current.timer = window.setTimeout(() => {
                  press.current.fired = true;
                  navigator.vibrate?.(8);
                  setPicker(n);
                }, 420);
              }}
              onPointerUp={(e) => {
                endPress();
                // a finger lets go: the numbers stay lit long enough to be seen beside it
                if (e.pointerType !== "mouse") lit.current.timer = window.setTimeout(() => light(null), 700);
              }}
              onPointerCancel={(e) => {
                endPress();
                if (e.pointerType !== "mouse") light(null);
              }}
              onPointerLeave={endPress}
              onContextMenu={(e) => {
                e.preventDefault();
                // a long press on a phone is the picker, not "take a chip back"
                if (!press.current.touch) onRemove(p.key);
              }}
              onPointerEnter={(e) => {
                if (e.pointerType !== "mouse") return;
                light(p.key);
                hold(p.key);
              }}
              onFocus={(e) => {
                setFocusKey(p.key);
                if (e.currentTarget.matches(":focus-visible")) light(p.key);
              }}
            >
              {p.shape.type === "cell" && (
                <span className={styles.tile} aria-hidden>
                  {isNumber ? (
                    <span className={styles.num} data-n={n}>
                      {n}
                    </span>
                  ) : p.kind === "red" || p.kind === "black" ? (
                    <i className={styles.gem} data-color={p.kind} />
                  ) : (
                    <span className={styles.word}>{CELL_LABEL[p.key]}</span>
                  )}
                </span>
              )}
              {amount > 0 && (
                <span
                  className={styles.chipStack}
                  data-tone={chipTone(amount)}
                  data-layers={amount >= 3 * chip ? 3 : amount > chip ? 2 : 1}
                  style={{ "--tilt": tilt(p.key) } as CSSProperties}
                  key={amount}
                  aria-hidden
                >
                  <span className={styles.chipFace}>{chipText(amount)}</span>
                </span>
              )}
              {won > 0 && (
                <span className={styles.payTag} aria-hidden>
                  {chipText(won)}
                </span>
              )}
            </button>
          );
        })}
        {/* the round's end: the rest of the felt goes quiet and a brass marker is set on the number */}
        <i className={styles.shade} aria-hidden />
        {result && (
          <span key={result.spinId} className={styles.dolly} style={CELL_STYLE.get(result.pocket)} aria-hidden>
            <i />
          </span>
        )}
        <span ref={ghost} className={styles.ghost} data-tone={chipTone(chip)} aria-hidden>
          <span className={styles.chipFace}>{chipText(chip)}</span>
        </span>
        {picker !== null && (
          <Picker n={picker} spots={pickerSpots} layout={layout} chip={chip} onPlace={onPlace} onClose={closePicker} />
        )}
      </div>
      <Readout ref={readout} />
    </>
  );
});

type ReadoutHandle = { show(key: string | null): void };

/**
 * The brass plate on the near rail: the bet under the mouse, finger or keyboard, and what it pays.
 * Its own small component, so pointing around the felt re-renders this and nothing else. Hidden
 * from screen readers: every spot's own label already says the same.
 */
function Readout({ ref }: { ref: Ref<ReadoutHandle> }) {
  const [key, setKey] = useState<string | null>(null);
  useImperativeHandle(ref, () => ({ show: setKey }), []);
  const spec = key ? SPOTS.get(key) : undefined;
  return (
    <p className={styles.readout} data-on={!!spec || undefined} aria-hidden>
      {spec ? (
        <>
          <b>{cap(spec.label)}</b> pays {spec.payout} to 1
        </>
      ) : (
        <>
          <span data-for="mouse">Tap a number, or a line between numbers to cover both</span>
          <span data-for="touch">Hold a number for splits, streets and corners</span>
        </>
      )}
    </p>
  );
}

const INSIDE = new Set(["straight", "split", "street", "trio", "corner", "four", "line"]);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function Picker({
  n,
  spots,
  layout,
  chip,
  onPlace,
  onClose,
}: {
  n: number;
  spots: typeof PLACED;
  layout: Layout;
  chip: number;
  onPlace(spot: string): void;
  onClose(): void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  /** a press began in this panel. The hold that opened it lets go over one of its keys, and that isn't a bet */
  const pressed = useRef(false);
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    // caught on the way down: this Escape closes the panel, not the full screen around it
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);
  return (
    <div
      ref={panel}
      className={styles.picker}
      role="dialog"
      aria-label={`Bets on ${n}`}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDownCapture={() => {
        pressed.current = true;
      }}
      onClickCapture={(e) => {
        // detail 0: a keyboard or a screen reader, which press nothing first
        if (pressed.current || e.detail === 0) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className={styles.pickerHead}>
        <span>
          Bets on <b>{n}</b> · {fmt(chip)} a tap
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <div className={styles.pickerGrid}>
        {spots.map((p) => (
          <button key={p.key} type="button" className={styles.pickerKey} onClick={() => onPlace(p.key)} aria-label={`${p.spec.label}, pays ${p.spec.payout} to 1`}>
            <span>{cap(p.spec.label)}</span>
            <small>
              {p.spec.payout} to 1{layout[p.key] ? ` · ${fmt(layout[p.key])} on it` : ""}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}
