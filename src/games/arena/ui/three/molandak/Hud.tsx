"use client";
/**
 * The race's live graphics, laid over the canvas as plain DOM (no React re-render per frame):
 *   cards    along the top, broadcast.ts: a card as each lap begins, and the winner's banner once
 *            the result is official (the lap box and the board make way for them on a phone)
 *   lap      "LAP 2/3", the bell on the last lap, "FINISH" after the post
 *   board    the running order, 1st..last (2–10 runners): lane chip in the racer's colours, name,
 *            the gap in lengths (frozen at the line once a racer has finished); rows glide when
 *            places swap. A short stage shows the top few, and always your lead pick in the last
 *            row; your runners' rows are lit gold (the lead pick brightest) with a star
 *   ticker   one commentary line from the story (the off, lead changes, surges, the bell, the run-in,
 *            the finish with its true margin)
 *   photo    a white flash and a "finish" frame as the winner hits the line, then the winner's card.
 *            A photo finish (photo.ts) lights a blinking PHOTO lamp, slides in the photo-finish
 *            print (the noses at the line, true margins) and holds the result (the card, the
 *            board's WIN) until the judge's call, which the print stamps
 * Text only changes when its value does; the board's gaps tick at most ~7 times a second. Sized for
 * a 390 px phone (compact: smaller rows, no gap column) up to the desktop stage.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { WINNER_MS, buildBroadcast, lapCardAt, paintLapCard, paintWinner, placeBroadcast, type Broadcast } from "./broadcast";
import type { ShowFrame } from "./frame";
import { LAP, LAPS, LENGTH_M, MAX_FIELD, lapOf } from "./layout";
import { boardOrder, printBands } from "./photo";
import { captionAt, eventAt, lengthsText, shotAt } from "./story";
import { drawPhotoPrint } from "./textures";

const FONT = "var(--display)";
const MONO = `var(--f-mono, ui-monospace, Menlo, monospace)`;

/** the stage's full-screen key (arena.module.css .screenKey) has the top right corner: 8 px in, 44 px wide */
const KEY_ROOM = 60;

/** px from the stage's lower edge; full screen on a phone on its side lays the call over that edge (arena.module.css) */
const lift = (px: number) => `calc(${px}px + var(--hud-lift, 0px))`;

type Els = {
  root: HTMLDivElement;
  lap: HTMLDivElement;
  lapNum: HTMLSpanElement;
  lapSub: HTMLSpanElement;
  board: HTMLDivElement;
  rows: { el: HTMLDivElement; chip: HTMLSpanElement; name: HTMLSpanElement; gap: HTMLSpanElement; place: HTMLSpanElement; star: HTMLSpanElement }[];
  ticker: HTMLDivElement;
  tickerText: HTMLSpanElement;
  flash: HTMLDivElement;
  photo: HTMLDivElement;
  photoLabel: HTMLSpanElement;
  card: HTMLDivElement;
  /** the PHOTO lamp, and the photo-finish print */
  sign: HTMLDivElement;
  print: HTMLDivElement;
  printCanvas: HTMLCanvasElement;
  cast: Broadcast;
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

  const board = div(root, { position: "absolute", right: "10px", top: "10px", ...glass, padding: "4px", transition: "opacity 300ms, height 380ms cubic-bezier(.2,.8,.2,1)" });
  const rows: Els["rows"] = [];
  for (let i = 0; i < MAX_FIELD; i++) {
    const el = div(board, { position: "absolute", left: "4px", right: "4px", top: "4px", display: "flex", alignItems: "center", gap: "6px", transition: "transform 380ms cubic-bezier(.2,.8,.2,1), opacity 250ms", whiteSpace: "nowrap", boxSizing: "border-box" });
    const place = span(el, { fontFamily: MONO, fontWeight: "700", opacity: "0.75", textAlign: "right", fontVariantNumeric: "tabular-nums" });
    const chip = span(el, { display: "inline-grid", placeItems: "center", borderRadius: "50%", fontFamily: MONO, fontWeight: "800", boxSizing: "border-box", flex: "none" });
    const star = span(el, { display: "none", color: "#ffd36e", fontWeight: "900", flex: "none", lineHeight: "1", textShadow: "0 0 6px rgba(255, 190, 90, 0.8)" });
    star.textContent = "★";
    const name = span(el, { fontWeight: "600", overflow: "hidden", textOverflow: "ellipsis", flex: "1" });
    const gap = span(el, { fontFamily: MONO, opacity: "0.8", textAlign: "right", fontVariantNumeric: "tabular-nums" });
    rows.push({ el, chip, name, gap, place, star });
  }

  const ticker = div(root, { position: "absolute", left: "50%", bottom: "10px", transform: "translateX(-50%)", maxWidth: "calc(100% - 20px)", padding: "6px 12px", ...glass, borderRadius: "999px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", transition: "opacity 250ms" });
  const tickerText = span(ticker, { fontWeight: "600", display: "inline-block" });

  const flash = div(root, { position: "absolute", inset: "0", background: "#fff", opacity: "0" });
  const photo = div(root, { position: "absolute", inset: "14%", border: "2px solid rgba(255,255,255,0.0)", borderRadius: "4px", transition: "border-color 200ms" });
  const photoLabel = span(photo, { position: "absolute", left: "8px", top: "6px", fontFamily: MONO, fontSize: "11px", letterSpacing: "0.18em" });
  photoLabel.textContent = "● FINISH";
  const card = div(root, { position: "absolute", left: "50%", top: "10px", transform: "translate(-50%, 0) scale(0.9)", opacity: "0", transition: "opacity 300ms, transform 400ms cubic-bezier(.2,1.4,.3,1)", textAlign: "center", padding: "10px 18px 12px", ...glass, borderColor: "rgba(255, 211, 110, 0.9)", boxShadow: "0 0 40px rgba(255, 190, 90, 0.35)" });
  // the PHOTO lamp: an amber box, blinking until the call
  const sign = div(root, { position: "absolute", left: "50%", top: "10px", transform: "translate(-50%, -6px)", opacity: "0", transition: "opacity 120ms, transform 250ms", padding: "4px 14px 5px", background: "#ffb43a", color: "#1a0b24", fontFamily: MONO, fontWeight: "900", letterSpacing: "0.3em", borderRadius: "4px", border: "2px solid #fff1c8", boxShadow: "0 0 24px rgba(255, 170, 60, 0.75), inset 0 0 8px rgba(255,255,255,0.5)" });
  sign.textContent = "PHOTO";
  // the photo-finish print, over the bottom of the picture (above the ticker)
  const print = div(root, { position: "absolute", left: "50%", transform: "translate(-50%, 14px)", opacity: "0", transition: "opacity 260ms, transform 360ms cubic-bezier(.2,1.2,.3,1)", borderRadius: "6px", overflow: "hidden", border: "2px solid rgba(251, 246, 236, 0.92)", boxShadow: "0 6px 28px rgba(0,0,0,0.55)", background: "#1a0b24" });
  const printCanvas = document.createElement("canvas");
  css(printCanvas, { display: "block", width: "100%", height: "100%" });
  print.appendChild(printCanvas);
  const cast = buildBroadcast(root);
  return { cast, root, lap, lapNum, lapSub, board, rows, ticker, tickerText, flash, photo, photoLabel, card, sign, print, printCanvas };
}

export function Hud({ frame, reduced }: { frame: RefObject<ShowFrame>; reduced: boolean }) {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const els = useRef<Els | null>(null);
  const last = useRef({ lap: "", sub: "", order: "", gaps: "", gapAt: 0, ticker: "", card: "", compact: -1, phase: "", names: "", showBoard: -1, photo: -1, picks: "", rows: -1, sign: -1, print: "", printOn: -1, undecided: -1 });
  /** the board's order this frame (photo.boardOrder) */
  const ordRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = gl.domElement;
    const host = (canvas.parentElement?.parentElement ?? canvas.parentElement) as HTMLElement | null;
    if (!host) return;
    const e = build(host);
    els.current = e;
    last.current = { lap: "", sub: "", order: "", gaps: "", gapAt: 0, ticker: "", card: "", compact: -1, phase: "", names: "", showBoard: -1, photo: -1, picks: "", rows: -1, sign: -1, print: "", printOn: -1, undecided: -1 };
    return () => {
      e.root.remove();
      els.current = null;
    };
  }, [gl]);

  // a phone, either way up: a landscape phone's stage is wide enough for the desktop HUD (~590 px)
  // but only ~290 px tall, where the desktop rows, card and ticker crowd the picture
  const compact = size.width < 560 || size.height < 340 ? 1 : 0;
  const dims = useMemo(
    () =>
      compact
        ? { rowH: 17, chip: 15, font: 10.5, place: 12, name: 52, gap: 0, lap: 15, ticker: 11.5 }
        : { rowH: 24, chip: 20, font: 13, place: 16, name: 76, gap: 44, lap: 20, ticker: 14 },
    [compact],
  );
  // a phone held upright: the board would cover the leader (the Director's `slim`)
  const slim = size.width < size.height * 1.5;
  // how many board rows fit: about half the stage (a phone keeps six), never fewer than four
  const maxRows = Math.max(4, Math.min(compact ? 6 : MAX_FIELD, Math.floor((size.height * (compact ? 0.42 : 0.5) - 8) / dims.rowH)));

  useFrame(() => {
    const e = els.current;
    const f = frame.current;
    if (!e) return;
    const L = last.current;
    const d = dims;
    const ord = ordRef.current;

    // layout (on mount and when the stage crosses the compact width)
    if (L.compact !== compact) {
      L.compact = compact;
      L.order = "";
      L.names = "";
      css(e.lapNum, { fontSize: `${d.lap}px` });
      css(e.lapSub, { fontSize: compact ? "8.5px" : "10px" });
      L.rows = -1;
      css(e.board, { width: `${8 + d.place + d.chip + d.name + d.gap + 6 * (d.gap ? 3 : 2)}px`, borderRadius: compact ? "8px" : "10px" });
      for (const r of e.rows) {
        css(r.el, { height: `${d.rowH}px`, fontSize: `${d.font}px`, gap: compact ? "4px" : "6px" });
        css(r.place, { width: `${d.place}px` });
        css(r.chip, { width: `${d.chip}px`, height: `${d.chip}px`, fontSize: `${d.chip * 0.56}px` });
        css(r.name, { maxWidth: `${d.name}px` });
        css(r.gap, { width: `${d.gap}px`, display: d.gap ? "inline" : "none" });
        css(r.star, { fontSize: `${d.font}px`, marginLeft: compact ? "-2px" : "-3px", marginRight: compact ? "-2px" : "-2px" });
      }
      // clear of the ticker below and the stage's mute button at bottom left (10–54 px in)
      css(e.print, compact ? { left: "calc(50% + 26px)", width: "calc(100% - 68px)", maxWidth: "", height: "66px", bottom: lift(46) } : { left: "50%", width: "min(58%, 480px)", maxWidth: "", height: "104px", bottom: lift(60) });
      L.print = "";
      css(e.tickerText, { fontSize: `${d.ticker}px` });
      // a long ticker line never runs under the stage's mute button (bottom left, 10–54 px in): on a
      // phone it's centred in the room right of the button (like the print), on a wider stage it
      // keeps the middle with the same margin both sides
      css(e.ticker, compact ? { bottom: lift(8), padding: "4px 10px", left: "calc(50% + 28px)", maxWidth: "calc(100% - 76px)" } : { bottom: lift(12), padding: "6px 14px", left: "50%", maxWidth: "calc(100% - 132px)" });
      placeBroadcast(e.cast, compact === 1, KEY_ROOM);
      L.card = "";
      css(e.lap, { left: compact ? "8px" : "10px", top: compact ? "8px" : "10px" });
      css(e.board, { right: `${KEY_ROOM}px`, top: compact ? "8px" : "10px" });
      // on a phone the card sits above the ticker, clear of the lap and the board; on a wider stage
      // it sits between them at the top, never wider than the room the board leaves (a long name
      // shrinks to fit, then ellipsises)
      const boardW = 8 + d.place + d.chip + d.name + d.gap + 6 * (d.gap ? 3 : 2);
      // the middle of the top row, or left of it when a narrower stage brings the board that far in
      const mid = `min(50%, calc(100% - ${KEY_ROOM + boardW + 122}px))`;
      // the PHOTO lamp: on a phone under the lap box (the board has the rest of the top row)
      css(e.sign, compact ? { fontSize: "11px", top: "50px", left: "46px" } : { fontSize: "15px", top: "10px", left: mid });
      css(
        e.card,
        compact
          ? { fontSize: "11.5px", top: "auto", bottom: lift(40), left: "50%", padding: "6px 14px 8px", maxWidth: "calc(100% - 24px)", boxSizing: "border-box" }
          : { fontSize: "15px", top: "10px", bottom: "auto", left: mid, padding: "10px 18px 12px", maxWidth: `max(190px, calc(100% - ${2 * (KEY_ROOM + boardW + 12)}px))`, boxSizing: "border-box" },
      );
    }

    const names = f.names;
    const colors = f.colors;
    const n = f.n;
    if (names.length < n || colors.length < n) return;
    const nameKey = names.join("|") + colors.map((c) => c.accent + c.body).join("");
    if (nameKey !== L.names) {
      L.names = nameKey;
      L.order = "";
      for (let lane = 0; lane < MAX_FIELD; lane++) {
        const r = e.rows[lane];
        if (lane >= n) {
          css(r.el, { display: "none" });
          continue;
        }
        css(r.el, { display: "flex" });
        r.name.textContent = names[lane];
        r.chip.textContent = String(lane + 1);
        css(r.chip, { background: colors[lane].accent, color: inkFor(colors[lane].accent), border: `2px solid ${colors[lane].body}` });
      }
    }
    // the board shows the top few on a short stage (and always your lead pick, in the last row), and
    // folds to three while the big LED board goes by behind it; an upright phone has the first three
    // and your pick until the finish
    const ledBoard = f.round && f.story !== null && f.px[f.order[0]] < 0 && shotAt(f.story, f.ms).kind === "back";
    const rowsShown = Math.min(n, ledBoard ? 3 : slim && f.celebrate < 0 ? 3 + Math.min(1, f.picks.length) : maxRows);
    if (rowsShown !== L.rows) {
      L.rows = rowsShown;
      L.order = "";
      css(e.board, { height: `${8 + d.rowH * rowsShown}px` });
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
    // a photo, from the line to the judge's call: the runners on the print lead in lane order with
    // no places, so the board doesn't call it first (photo.boardOrder)
    const undecided = boardOrder(f.order, n, f.round ? f.photo : null, f.ms, ord);
    const orderKey = `${ord.join(",")}|${undecided}|${rowsShown}|${f.picks.join(",")}`;
    if (orderKey !== L.order) {
      L.order = orderKey;
      // your runners always, the rest of the rows from the front, in running order
      const mine = ord.filter((lane) => f.picks.includes(lane));
      const shown: number[] = [];
      for (const lane of ord) {
        if (shown.length >= rowsShown) break;
        if (mine.includes(lane) || shown.length + mine.filter((m) => !shown.includes(m)).length < rowsShown) shown.push(lane);
      }
      ord.forEach((lane, k) => {
        const r = e.rows[lane];
        const slot = shown.indexOf(lane);
        css(r.el, { transform: `translateY(${(slot >= 0 ? slot : rowsShown) * d.rowH}px)`, opacity: slot >= 0 ? "1" : "0" });
        r.place.textContent = k < undecided ? "–" : String(k + 1);
        css(r.name, { color: k === 0 && !undecided ? "#ffe08a" : "" });
      });
    }
    // a photo holds the WIN (and every margin on the print) until the judge's call
    if (f.round && d.gap && (f.t - L.gapAt > 0.14 || undecided !== L.undecided)) {
      L.gapAt = f.t;
      L.undecided = undecided;
      const st = f.story;
      // once the winner is home every gap is the finish margin (where each was as the winner hit the
      // line): measured against a winner easing up past the post, the gaps of those still running
      // would shrink and jump
      const home = f.place.some((p) => p >= 0);
      ord.forEach((lane, k) => {
        let g: string;
        if (k < undecided) g = "PHOTO";
        else if ((f.place[lane] >= 0 || home) && st) g = f.place[lane] === 0 ? "WIN" : `+${st.behind[lane].toFixed(1)}`;
        else if (k === 0) g = f.started ? "LEAD" : "";
        else g = `+${Math.max(0, (f.s[lead] - f.s[lane]) / LENGTH_M).toFixed(1)}`;
        if (e.rows[lane].gap.textContent !== g) e.rows[lane].gap.textContent = g;
      });
    }
    // your runners' rows: lit gold with a star, the lead pick brightest
    const picksKey = f.picks.join(",");
    if (picksKey !== L.picks) {
      L.picks = picksKey;
      for (let lane = 0; lane < MAX_FIELD; lane++) {
        const r = e.rows[lane];
        const k = f.picks.indexOf(lane);
        const lit = k === 0 ? { background: "rgba(255, 207, 110, 0.32)", boxShadow: "inset 0 0 0 1.5px rgba(255, 214, 120, 0.95)" } : k > 0 ? { background: "rgba(255, 207, 110, 0.14)", boxShadow: "inset 0 0 0 1px rgba(255, 214, 120, 0.5)" } : { background: "", boxShadow: "" };
        css(r.el, { ...lit, borderRadius: "6px", paddingRight: k >= 0 ? "3px" : "" });
        css(r.star, { display: k >= 0 ? "inline" : "none", opacity: k === 0 ? "1" : "0.6" });
        css(r.name, { fontWeight: k >= 0 ? "800" : "600" });
      }
    }

    // ticker
    const ev = f.story && f.round ? eventAt(f.story, f.ms) : null;
    const tTxt = !f.round ? (f.n === 2 ? "Match race · 3 laps · pick your Molandak" : `${f.n} runners · 3 laps · pick your Molandak`) : (ev && f.story && captionAt(f.story, f.ms, (l) => names[l])) || "They're loading into the gate…";
    if (tTxt !== L.ticker) {
      L.ticker = tTxt;
      e.tickerText.textContent = tTxt;
      e.tickerText.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "ease-out" });
      const hot = ev && (ev.kind === "finish" || ev.kind === "bell" || ev.kind === "photo");
      css(e.ticker, { borderColor: hot ? "rgba(255, 95, 160, 0.95)" : "rgba(233, 191, 90, 0.45)" });
    }

    // the finish: flash at the line, the frame, then the winner's card (a photo: the lamp, the
    // print, and the card only once the judge has called it)
    const c = f.celebrate;
    const ph = f.photo;
    const pn = f.photoNow;
    const callAt = ph ? (ph.resolve - ph.from) / 1000 : 1.3;
    const flash = !reduced && c >= 0 && c < 0.45 ? 0.75 * (1 - c / 0.45) : 0;
    const fl = flash.toFixed(2);
    if (e.flash.style.opacity !== fl) e.flash.style.opacity = fl;
    const photoOn = c >= 0 && c < callAt ? 1 : 0;
    if (photoOn !== L.photo) {
      L.photo = photoOn;
      css(e.photo, { borderColor: photoOn ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0)" });
      e.photoLabel.textContent = ph ? "● PHOTO" : "● FINISH";
      e.photoLabel.style.opacity = String(photoOn);
    }
    // the PHOTO lamp, blinking (steady with reduced motion) until the call
    const signOn = pn && pn.x >= 0 && !pn.resolved ? (reduced || Math.floor(pn.x / 260) % 2 === 0 ? 1 : 0.35) : 0;
    if (signOn !== L.sign) {
      L.sign = signOn;
      css(e.sign, { opacity: String(signOn), transform: signOn ? "translate(-50%, 0)" : "translate(-50%, -6px)" });
    }
    // the photo-finish print: develops, then the call is stamped on it
    const printOn = ph && pn && pn.strip ? 1 : 0;
    if (printOn !== L.printOn) {
      L.printOn = printOn;
      css(e.print, { opacity: String(printOn), transform: printOn ? "translate(-50%, 0)" : "translate(-50%, 14px)" });
    }
    if (ph && pn && printOn) {
      const dev = reduced ? 1 : pn.develop;
      const call = pn.resolved ? `BY ${lengthsText(ph.behind[1] ?? 0).toUpperCase()}` : null;
      const pw = e.print.clientWidth;
      const phh = e.print.clientHeight;
      const key = `${ph.from}|${dev.toFixed(3)}|${call}|${pw}x${phh}`;
      if (key !== L.print && pw > 0 && phh > 0) {
        L.print = key;
        // the bands in lane order (as the slit camera sees the track), the places stamped only on the call
        drawPhotoPrint(
          e.printCanvas,
          pw,
          phh,
          Math.min(2, window.devicePixelRatio || 1),
          printBands(ph).map((b) => ({ ...b, name: names[b.lane] ?? "", body: colors[b.lane]?.body ?? "#6b21a8", accent: colors[b.lane]?.accent ?? "#facc15" })),
          dev,
          call,
        );
      }
    }
    const w = f.winner;
    // the top of the picture: the lap card, then (only once the result is official) the winner
    const official = c >= callAt && f.called && w >= 0 && !!f.story;
    const winnerAge = official ? (c - callAt) * 1000 : -1;
    const winnerUp = paintWinner(
      e.cast,
      official ? { lane: w, name: names[w], accent: colors[w].accent, body: colors[w].body, ink: inkFor(colors[w].accent), margin: lengthsText(f.story!.margin), mine: f.won } : null,
      winnerAge,
      reduced,
    );
    const lapUp = paintLapCard(e.cast, f.round && f.script && c < 0 ? lapCardAt(f.script, f.ms) : null, reduced);
    // a phone has no room for both: the lap box and the board make way. A wider stage only hands
    // the board's room over if the card would reach it
    const under = Math.max(winnerUp, lapUp);
    const way = compact ? under : size.width < 900 ? under : 0;
    const dim = way > 0.001 ? `opacity(${(1 - way).toFixed(3)})` : "";
    if (e.lap.style.filter !== dim) {
      e.lap.style.filter = dim;
      e.board.style.filter = dim;
    }
    // on a phone the ticker already says it, and the card would sit on the winner's face
    // (the desktop's card follows the banner, which says the same thing bigger)
    const cardTxt = !compact && official && winnerAge >= WINNER_MS - 200 && f.story ? `${w}|${names[w]}|${f.story.margin.toFixed(2)}|${f.won ? 1 : 0}` : "";
    if (cardTxt !== L.card) {
      L.card = cardTxt;
      // the card and the caption say the same thing: one at a time
      css(e.ticker, { opacity: cardTxt ? "0" : "1" });
      if (cardTxt && f.story) {
        const m = f.story.margin;
        const won = f.won;
        e.card.innerHTML = "";
        const k = span(e.card, { display: "block", fontSize: "0.7em", letterSpacing: "0.22em", color: "#ffd36e", fontFamily: MONO });
        k.textContent = "WINNER";
        const line = span(e.card, { display: "flex", alignItems: "center", gap: "8px", justifyContent: "center", marginTop: "4px" });
        const chip = span(line, { display: "inline-grid", placeItems: "center", width: "1.6em", height: "1.6em", borderRadius: "50%", fontFamily: MONO, fontWeight: "800", background: colors[w].accent, color: inkFor(colors[w].accent), border: `2px solid ${colors[w].body}` });
        chip.textContent = String(w + 1);
        const nm = span(line, { fontSize: names[w].length > 12 ? "1.2em" : "1.5em", fontWeight: "700", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
        nm.textContent = names[w];
        const by = span(e.card, { display: "block", marginTop: "4px", fontSize: "0.8em", opacity: "0.85" });
        by.textContent = `by ${lengthsText(m)}${won ? " · your pick!" : ""}`;
        css(e.card, { opacity: "1", transform: "translate(-50%, 0) scale(1)" });
      } else css(e.card, { opacity: "0", transform: "translate(-50%, 0) scale(0.9)" });
    }
  });

  return null;
}
