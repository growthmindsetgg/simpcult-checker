"use client";
/**
 * The race's live graphics, laid over the canvas as plain DOM (no React re-render per frame):
 *   lap      "LAP 2/3", the bell on the last lap, "FINISH" after the post
 *   board    the running order, 1st..6th: lane chip in the racer's colours, name, the gap in
 *            lengths (frozen at the line once a racer has finished); rows glide when places swap
 *   ticker   one commentary line from the story (the off, lead changes, surges, the bell, the run-in,
 *            the finish with its true margin)
 *   photo    a white flash and a "photo" frame as the winner hits the line, then the winner's card
 * Text only changes when its value does; the board's gaps tick at most ~7 times a second. Sized for
 * a 390 px phone (compact: smaller rows, no gap column) up to the desktop stage.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { ShowFrame } from "./frame";
import { LANES, LAP, LAPS, LENGTH_M, lapOf } from "./layout";
import { eventAt, eventText, lengthsText } from "./story";

const FONT = `var(--f-sans, "Helvetica Neue", Arial, sans-serif)`;
const MONO = `var(--f-mono, ui-monospace, Menlo, monospace)`;

type Els = {
  root: HTMLDivElement;
  lap: HTMLDivElement;
  lapNum: HTMLSpanElement;
  lapSub: HTMLSpanElement;
  board: HTMLDivElement;
  rows: { el: HTMLDivElement; chip: HTMLSpanElement; name: HTMLSpanElement; gap: HTMLSpanElement; place: HTMLSpanElement }[];
  ticker: HTMLDivElement;
  tickerText: HTMLSpanElement;
  flash: HTMLDivElement;
  photo: HTMLDivElement;
  card: HTMLDivElement;
};

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);
const div = (parent: HTMLElement, s: Partial<CSSStyleDeclaration> = {}) => {
  const d = document.createElement("div");
  css(d, s);
  parent.appendChild(d);
  return d;
};
const span = (parent: HTMLElement, s: Partial<CSSStyleDeclaration> = {}) => {
  const d = document.createElement("span");
  css(d, s);
  parent.appendChild(d);
  return d;
};

function inkFor(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const L = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return L > 150 ? "#1a0b24" : "#ffffff";
}

function build(host: HTMLElement): Els {
  const root = div(host, {
    position: "absolute",
    inset: "0",
    pointerEvents: "none",
    fontFamily: FONT,
    color: "#fbf6ec",
    zIndex: "2",
    overflow: "hidden",
    userSelect: "none",
  });
  root.setAttribute("aria-hidden", "true");
  root.dataset.molandakHud = "1";
  const glass = {
    background: "rgba(16, 8, 26, 0.72)",
    border: "1px solid rgba(233, 191, 90, 0.45)",
    borderRadius: "10px",
  } as Partial<CSSStyleDeclaration>;

  const lap = div(root, { position: "absolute", left: "10px", top: "10px", padding: "5px 10px 6px", display: "flex", flexDirection: "column", lineHeight: "1", ...glass, transition: "opacity 300ms" });
  const lapNum = span(lap, { fontFamily: MONO, fontWeight: "700", letterSpacing: "0.04em", color: "#ffd36e", fontVariantNumeric: "tabular-nums" });
  const lapSub = span(lap, { fontSize: "10px", letterSpacing: "0.12em", textTransform: "uppercase", opacity: "0.8", marginTop: "3px" });

  const board = div(root, { position: "absolute", right: "10px", top: "10px", ...glass, padding: "4px", transition: "opacity 300ms" });
  const rows: Els["rows"] = [];
  for (let i = 0; i < LANES; i++) {
    const el = div(board, { position: "absolute", left: "4px", right: "4px", top: "4px", display: "flex", alignItems: "center", gap: "6px", transition: "transform 380ms cubic-bezier(.2,.8,.2,1)", whiteSpace: "nowrap" });
    const place = span(el, { fontFamily: MONO, fontWeight: "700", opacity: "0.75", textAlign: "right", fontVariantNumeric: "tabular-nums" });
    const chip = span(el, { display: "inline-grid", placeItems: "center", borderRadius: "50%", fontFamily: MONO, fontWeight: "800", boxSizing: "border-box", flex: "none" });
    const name = span(el, { fontWeight: "600", overflow: "hidden", textOverflow: "ellipsis", flex: "1" });
    const gap = span(el, { fontFamily: MONO, opacity: "0.8", textAlign: "right", fontVariantNumeric: "tabular-nums" });
    rows.push({ el, chip, name, gap, place });
  }

  const ticker = div(root, { position: "absolute", left: "50%", bottom: "10px", transform: "translateX(-50%)", maxWidth: "calc(100% - 20px)", padding: "6px 12px", ...glass, borderRadius: "999px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", transition: "opacity 250ms" });
  const tickerText = span(ticker, { fontWeight: "600", display: "inline-block" });

  const flash = div(root, { position: "absolute", inset: "0", background: "#fff", opacity: "0" });
  const photo = div(root, { position: "absolute", inset: "14%", border: "2px solid rgba(255,255,255,0.0)", borderRadius: "4px", transition: "border-color 200ms" });
  const photoLabel = span(photo, { position: "absolute", left: "8px", top: "6px", fontFamily: MONO, fontSize: "11px", letterSpacing: "0.18em" });
  photoLabel.textContent = "● PHOTO";
  const card = div(root, { position: "absolute", left: "50%", top: "10px", transform: "translate(-50%, 0) scale(0.9)", opacity: "0", transition: "opacity 300ms, transform 400ms cubic-bezier(.2,1.4,.3,1)", textAlign: "center", padding: "10px 18px 12px", ...glass, borderColor: "rgba(255, 211, 110, 0.9)", boxShadow: "0 0 40px rgba(255, 190, 90, 0.35)" });
  return { root, lap, lapNum, lapSub, board, rows, ticker, tickerText, flash, photo, card };
}

export function Hud({ frame, reduced }: { frame: RefObject<ShowFrame>; reduced: boolean }) {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const els = useRef<Els | null>(null);
  const last = useRef({ lap: "", sub: "", order: "", gaps: "", gapAt: 0, ticker: "", card: "", compact: -1, phase: "", names: "", showBoard: -1, photo: -1 });

  useEffect(() => {
    const canvas = gl.domElement;
    const host = (canvas.parentElement?.parentElement ?? canvas.parentElement) as HTMLElement | null;
    if (!host) return;
    const e = build(host);
    els.current = e;
    last.current = { lap: "", sub: "", order: "", gaps: "", gapAt: 0, ticker: "", card: "", compact: -1, phase: "", names: "", showBoard: -1, photo: -1 };
    return () => {
      e.root.remove();
      els.current = null;
    };
  }, [gl]);

  const compact = size.width < 560 ? 1 : 0;
  const dims = useMemo(
    () =>
      compact
        ? { rowH: 17, chip: 15, font: 10.5, place: 12, name: 52, gap: 0, lap: 15, ticker: 11.5 }
        : { rowH: 24, chip: 20, font: 13, place: 16, name: 76, gap: 44, lap: 20, ticker: 14 },
    [compact],
  );

  useFrame(() => {
    const e = els.current;
    const f = frame.current;
    if (!e) return;
    const L = last.current;
    const d = dims;

    // layout (on mount and when the stage crosses the compact width)
    if (L.compact !== compact) {
      L.compact = compact;
      L.order = "";
      L.names = "";
      css(e.lapNum, { fontSize: `${d.lap}px` });
      css(e.lapSub, { fontSize: compact ? "8.5px" : "10px" });
      css(e.board, { width: `${8 + d.place + d.chip + d.name + d.gap + 6 * (d.gap ? 3 : 2)}px`, height: `${8 + d.rowH * LANES}px`, borderRadius: compact ? "8px" : "10px" });
      for (const r of e.rows) {
        css(r.el, { height: `${d.rowH}px`, fontSize: `${d.font}px`, gap: compact ? "4px" : "6px" });
        css(r.place, { width: `${d.place}px` });
        css(r.chip, { width: `${d.chip}px`, height: `${d.chip}px`, fontSize: `${d.chip * 0.56}px` });
        css(r.name, { maxWidth: `${d.name}px` });
        css(r.gap, { width: `${d.gap}px`, display: d.gap ? "inline" : "none" });
      }
      css(e.tickerText, { fontSize: `${d.ticker}px` });
      css(e.ticker, { bottom: compact ? "8px" : "12px", padding: compact ? "4px 10px" : "6px 14px" });
      css(e.lap, { left: compact ? "8px" : "10px", top: compact ? "8px" : "10px" });
      css(e.board, { right: compact ? "8px" : "10px", top: compact ? "8px" : "10px" });
      // on a phone the card sits above the ticker, clear of the lap and the board
      css(e.card, compact ? { fontSize: "11.5px", top: "auto", bottom: "40px", left: "50%", padding: "6px 14px 8px" } : { fontSize: "15px", top: "10px", bottom: "auto", left: "50%", padding: "10px 18px 12px" });
    }

    const names = f.names;
    const colors = f.colors;
    if (names.length !== LANES || colors.length !== LANES) return;
    const nameKey = names.join("|") + colors.map((c) => c.accent + c.body).join("");
    if (nameKey !== L.names) {
      L.names = nameKey;
      L.order = "";
      for (let lane = 0; lane < LANES; lane++) {
        const r = e.rows[lane];
        r.name.textContent = names[lane];
        r.chip.textContent = String(lane + 1);
        css(r.chip, { background: colors[lane].accent, color: inkFor(colors[lane].accent), border: `2px solid ${colors[lane].body}` });
      }
    }

    // phase for tests
    const phase = !f.round ? "betting" : f.celebrate >= 0 ? "finish" : f.started ? "run" : "intro";
    if (phase !== L.phase) {
      L.phase = phase;
      e.root.dataset.phase = phase;
    }

    // lap
    const lead = f.order[0];
    const leadS = f.s[lead];
    const lapN = f.round && f.started ? lapOf(leadS) : 0;
    const lapTxt = !f.round ? `${LAPS} LAPS` : f.celebrate >= 0 ? "FINISH" : f.started ? `LAP ${lapN}/${LAPS}` : `LAP 1/${LAPS}`;
    const finalLap = lapN === LAPS && f.celebrate < 0;
    const subTxt = !f.round ? "Molandak Derby" : f.celebrate >= 0 ? "result" : finalLap ? "final lap" : f.started ? `${Math.max(0, Math.round(LAPS * LAP - leadS))} m to go` : "in the gate";
    if (lapTxt !== L.lap) {
      L.lap = lapTxt;
      e.lapNum.textContent = lapTxt;
    }
    if (e.root.dataset.lap !== String(lapN)) e.root.dataset.lap = String(lapN);
    if (subTxt !== L.sub) {
      L.sub = subTxt;
      e.lapSub.textContent = subTxt;
      css(e.lap, { borderColor: finalLap ? "rgba(255, 95, 160, 0.95)" : "rgba(233, 191, 90, 0.45)" });
      css(e.lapSub, { color: finalLap ? "#ff8ec0" : "" });
    }

    // board: order (rows glide), gaps (throttled)
    const showBoard = f.round ? 1 : 0;
    if (showBoard !== L.showBoard) {
      L.showBoard = showBoard;
      css(e.board, { opacity: showBoard ? "1" : "0.0" });
    }
    const orderKey = f.order.join("");
    if (orderKey !== L.order) {
      L.order = orderKey;
      f.order.forEach((lane, k) => {
        const r = e.rows[lane];
        css(r.el, { transform: `translateY(${k * d.rowH}px)` });
        r.place.textContent = String(k + 1);
        css(r.name, { color: k === 0 ? "#ffe08a" : "" });
      });
    }
    if (f.round && d.gap && f.t - L.gapAt > 0.14) {
      L.gapAt = f.t;
      const st = f.story;
      f.order.forEach((lane, k) => {
        let g: string;
        if (f.place[lane] >= 0 && st) g = f.place[lane] === 0 ? "WIN" : `+${st.behind[lane].toFixed(1)}`;
        else if (k === 0) g = f.started ? "LEAD" : "";
        else g = `+${Math.max(0, (f.s[lead] - f.s[lane]) / LENGTH_M).toFixed(1)}`;
        if (e.rows[lane].gap.textContent !== g) e.rows[lane].gap.textContent = g;
      });
    }
    // highlight the picked racer's row
    for (let lane = 0; lane < LANES; lane++) {
      const want = f.pick === lane ? "rgba(255, 207, 110, 0.18)" : "";
      if (e.rows[lane].el.style.background !== want) css(e.rows[lane].el, { background: want, borderRadius: "6px" });
    }

    // ticker
    const ev = f.story && f.round ? eventAt(f.story, f.ms) : null;
    const tTxt = !f.round ? "6 runners · 3 laps · pick your Molandak" : ev ? eventText(ev, (l) => names[l]) : "They're loading into the gate…";
    if (tTxt !== L.ticker) {
      L.ticker = tTxt;
      e.tickerText.textContent = tTxt;
      e.tickerText.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
      const hot = ev && (ev.kind === "finish" || ev.kind === "bell");
      css(e.ticker, { borderColor: hot ? "rgba(255, 95, 160, 0.95)" : "rgba(233, 191, 90, 0.45)" });
    }

    // the photo moment: flash at the line, the frame, then the winner's card
    const c = f.celebrate;
    const flash = !reduced && c >= 0 && c < 0.45 ? 0.75 * (1 - c / 0.45) : 0;
    const fl = flash.toFixed(2);
    if (e.flash.style.opacity !== fl) e.flash.style.opacity = fl;
    const photoOn = c >= 0 && c < 1.3 ? 1 : 0;
    if (photoOn !== L.photo) {
      L.photo = photoOn;
      css(e.photo, { borderColor: photoOn ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0)" });
      (e.photo.firstChild as HTMLElement).style.opacity = String(photoOn);
    }
    const w = f.winner;
    // on a phone the ticker already says it, and the card would sit on the winner's face
    const cardTxt = !compact && c >= 1.3 && w >= 0 && f.story ? `${w}|${names[w]}|${f.story.margin.toFixed(2)}` : "";
    if (cardTxt !== L.card) {
      L.card = cardTxt;
      if (cardTxt && f.story) {
        const m = f.story.margin;
        const won = f.won;
        e.card.innerHTML = "";
        const k = span(e.card, { display: "block", fontSize: "0.7em", letterSpacing: "0.22em", color: "#ffd36e", fontFamily: MONO });
        k.textContent = "WINNER";
        const line = span(e.card, { display: "flex", alignItems: "center", gap: "8px", justifyContent: "center", marginTop: "4px" });
        const chip = span(line, { display: "inline-grid", placeItems: "center", width: "1.6em", height: "1.6em", borderRadius: "50%", fontFamily: MONO, fontWeight: "800", background: colors[w].accent, color: inkFor(colors[w].accent), border: `2px solid ${colors[w].body}` });
        chip.textContent = String(w + 1);
        const nm = span(line, { fontSize: "1.5em", fontWeight: "700" });
        nm.textContent = names[w];
        const by = span(e.card, { display: "block", marginTop: "4px", fontSize: "0.8em", opacity: "0.85" });
        by.textContent = `by ${lengthsText(m)}${won ? " · your pick!" : ""}`;
        css(e.card, { opacity: "1", transform: "translate(-50%, 0) scale(1)" });
      } else css(e.card, { opacity: "0", transform: "translate(-50%, 0) scale(0.9)" });
    }
  });

  return null;
}
