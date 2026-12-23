"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { colorOf } from "../config";
import { SPOTS } from "../bets";
import { BOARD_SPOTS, cellRect, lineIsHorizontal, spotCenter, ASPECT, type BoardSpot, type Orientation } from "./boardGeometry";
import { fmt, type Layout, type Result } from "./useRouletteGame";
import { devCount } from "./devCount";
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
 */

const pct = (v: number) => `${(v * 100).toFixed(4)}%`;

/** the two blocks of the grid that hold no bet (under the zero, beside the columns): the animals go there */
const BLANKS = (
  [
    [0, ["chog", "molandak"]],
    [13, ["moyaki", "monad"]],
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

/** the cloth under the grid: Monad's logomark woven all over, the mon animals inlaid. Nothing here takes a tap. */
const Cloth = memo(function Cloth() {
  return (
    <div className={styles.felt} aria-hidden>
      <svg className={styles.weave}>
        <defs>
          <pattern id="rl-weave" width="52" height="52" patternUnits="userSpaceOnUse">
            {[7, 33].map((at) => (
              <svg key={at} x={at} y={at} width="12" height="12" viewBox={GLYPH}>
                <path d={MONAD_GLYPH_PATH} fill="#a493ff" fillRule="evenodd" />
              </svg>
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#rl-weave)" />
      </svg>
      {BLANKS.map((b) => (
        <div key={b.marks[0]} className={styles.inlay} style={b.style}>
          {b.marks.map((m) => (
            <i key={m} data-mark={m}>
              {m === "monad" && <Logomark />}
            </i>
          ))}
        </div>
      ))}
    </div>
  );
});

const TALL_QUERY = "(max-width: 639px)";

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
  const [hover, setHover] = useState<string | null>(null);
  const covered = useMemo(() => new Set(hover ? (SPOTS.get(hover)?.numbers ?? []) : []), [hover]);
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

  const orientation = (): Orientation => (typeof window !== "undefined" && window.matchMedia(TALL_QUERY).matches ? "tall" : "wide");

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
    <div
      ref={ref}
      className={styles.board}
      role="group"
      aria-label={`Betting table. Arrow keys move between spots, Enter places a ${fmt(chip)} chip, Delete takes one back`}
      onKeyDown={onKey}
      data-result={result ? true : undefined}
      onPointerLeave={() => setHover(null)}
    >
      <Cloth />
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
            data-cover={covered.has(n) && isNumber ? true : undefined}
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
              onPlace(p.key);
            }}
            onPointerDown={(e) => {
              press.current.touch = e.pointerType !== "mouse";
              press.current.fired = false;
              // no picker mid-spin (the room's data-phase says so; not a prop, so the felt doesn't re-render)
              if (!isNumber || e.pointerType === "mouse" || ref.current?.closest('[data-phase="spinning"]')) return;
              endPress();
              press.current.timer = window.setTimeout(() => {
                press.current.fired = true;
                navigator.vibrate?.(8);
                setPicker(n);
              }, 420);
            }}
            onPointerUp={endPress}
            onPointerCancel={endPress}
            onPointerLeave={endPress}
            onContextMenu={(e) => {
              e.preventDefault();
              // a long press on a phone is the picker, not "take a chip back"
              if (!press.current.touch) onRemove(p.key);
            }}
            onPointerEnter={(e) => e.pointerType === "mouse" && setHover(p.key)}
            onFocus={() => setFocusKey(p.key)}
          >
            {p.shape.type === "cell" && (
              <span className={styles.cellLabel} aria-hidden>
                {isNumber ? n : p.kind === "red" || p.kind === "black" ? <i className={styles.diamond} data-color={p.kind} /> : CELL_LABEL[p.key]}
              </span>
            )}
            {amount > 0 && (
              <span className={styles.chipStack} data-tone={chipTone(amount)} data-layers={amount >= 3 * chip ? 3 : amount > chip ? 2 : 1} key={amount} aria-hidden>
                <span className={styles.chipFace}>{chipText(amount)}</span>
              </span>
            )}
            {won > 0 && (
              <span className={styles.payTag} aria-hidden>
                +{chipText(won)}
              </span>
            )}
          </button>
        );
      })}
      {picker !== null && (
        <Picker n={picker} spots={pickerSpots} layout={layout} chip={chip} onPlace={onPlace} onClose={closePicker} />
      )}
    </div>
  );
});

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
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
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
