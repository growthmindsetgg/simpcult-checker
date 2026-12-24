/**
 * Keone's jerseys: what each one looks like (JERSEYS) and the painter that draws it, whole, onto one
 * sheet: the body as a single wrap from hem to collar, and the two sleeves. outfit.ts builds the shells
 * that wear the sheet.
 *
 * Everything is placed in metres on the cloth, and the shells map the sheet by distance along the
 * fabric, so nothing stretches: a 14 cm number on the sheet is a 14 cm number on his back. The sheet's
 * seams lie where a real shirt's do (the body's down his right side, a sleeve's on the inside).
 *
 * Every jersey carries both marks: Monad's logomark on the chest and the right sleeve, Simp Cult on the
 * left sleeve, and the two together over the hem at the back (the side the hero camera sees). The
 * community jerseys are lettering and pattern only, no logos of theirs.
 */
import { BRAND, HEART_PATH, calloutFont, drawBrandLockup, drawMonadGlyph } from "@/lib/brand/marks";
import type { TeeId } from "./look";

type Ctx = CanvasRenderingContext2D;

/** the sheet, in metres: the body's cell (once round him, hem to collar) and under it the two sleeves' */
export const SHEET = {
  /** once round the body at its widest */
  round: 1.0859,
  /** body heights: 0 at the chest joint, down to the hem's edge, up over the shoulders */
  t0: -0.285,
  t1: 0.25,
  /** a sleeve: once round, and from its hem over the shoulder cap */
  sleeveRound: 0.3864,
  sleeveH: 0.21,
} as const;
const BODY_H = SHEET.t1 - SHEET.t0;
export const SHEET_H = BODY_H + SHEET.sleeveH;
/** the sheet's height for a width in pixels */
export const sheetHeight = (w: number) => Math.round((w * SHEET_H) / SHEET.round);

/** texture coordinates of a point on the body: a = turns from his right side seam (front ¼, back ¾) */
export const bodyUV = (a: number, t: number): [number, number] => [a, 1 - (SHEET.t1 - t) / SHEET_H];
/** …and on a sleeve: a = turns from the inside seam (½ is the outside), t up from the sleeve's hem */
export const sleeveUV = (left: boolean, a: number, t: number): [number, number] => [
  ((left ? 0 : 1) + a) * (SHEET.sleeveRound / SHEET.round),
  Math.max(0.002, Math.min(1, t / SHEET.sleeveH) * (SHEET.sleeveH / SHEET_H) * 0.996),
];

export type Jersey = {
  /** the cloth, and what the plain parts under the shells are tinted */
  base: string;
  sheen: string;
  /** collar and sleeve hems */
  trim: string;
  trimSheen: string;
  sleeve: string;
  /** side panels (null: none) and the piping that edges them and the shoulders */
  side: string | null;
  piping: string;
  ink: string;
  edge: string;
  name: string;
  number: string;
  glyph: string;
  /** the pattern woven into the body, under panels and lettering */
  pattern(p: Pen): void;
  shoulders(p: Pen): void;
  /** bands round a sleeve: [from, to, colour] in metres up from its hem */
  bands: [number, number, string][];
};

/** draws in metres: x from the front's (or back's) centre, y up */
type Pen = {
  g: Ctx;
  /** metres → pixels */
  m(v: number): number;
  /** body: turns round → px, height → px */
  X(a: number): number;
  Y(t: number): number;
  w: number;
};
const FRONT = 0.25;
const BACK = 0.75;
const turn = (x: number) => x / SHEET.round;

function poly(p: Pen, pts: [number, number][], fill: string) {
  p.g.fillStyle = fill;
  p.g.beginPath();
  pts.forEach(([a, t], i) => (i ? p.g.lineTo(p.X(a), p.Y(t)) : p.g.moveTo(p.X(a), p.Y(t))));
  p.g.closePath();
  p.g.fill();
}
/** a line round the whole body whose height is f(turns) */
function round(p: Pen, f: (a: number) => number, width: number, color: string, n = 256) {
  p.g.strokeStyle = color;
  p.g.lineWidth = p.m(width);
  p.g.lineJoin = "round";
  p.g.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = i / n;
    if (i) p.g.lineTo(p.X(a), p.Y(f(a)));
    else p.g.moveTo(p.X(a), p.Y(f(a)));
  }
  p.g.stroke();
}
/** everything above f(turns), up to the collar */
function above(p: Pen, f: (a: number) => number, color: string, n = 256) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) pts.push([i / n, f(i / n)]);
  poly(p, [...pts, [1, SHEET.t1], [0, SHEET.t1]], color);
}
/** a yoke's edge: low over the shoulders' outside, rising to the middle of the chest and the back */
const yoke = (low: number, high: number) => (a: number) => low + (high - low) * Math.abs(Math.cos(a * 2 * Math.PI + Math.PI / 2)) ** 1.5;
/** a plain round zigzag, `n` points round the body */
const zig = (n: number, lo: number, hi: number) => (a: number) => {
  const f = (((a * n) % 1) + 1) % 1;
  return lo + (hi - lo) * Math.abs(f * 2 - 1);
};
const piped = (p: Pen, f: (a: number) => number, fill: string, line: string) => {
  above(p, f, fill);
  round(p, f, 0.0052, line);
};

function heart(g: Ctx, cx: number, cy: number, w: number, fill: string) {
  g.save();
  g.translate(cx - w / 2, cy - w * 0.44);
  g.scale(w / 16, w / 16);
  g.fillStyle = fill;
  g.fill(new Path2D(HEART_PATH));
  g.restore();
}

export const JERSEYS: Record<Exclude<TeeId, "plain">, Jersey> = {
  // black home shirt: hearts rising out of the hem, hot pink sides
  simp: {
    base: "#17141c",
    sheen: "#5a4a62",
    trim: "#ff4fa3",
    trimSheen: "#ffb4d8",
    sleeve: "#17141c",
    side: "#e8358c",
    piping: "#fff1f8",
    ink: "#fff4fa",
    edge: "#ff4fa3",
    name: "SIMP CULT",
    number: "421",
    glyph: "#ffffff",
    pattern(p) {
      const step = 0.031;
      for (let r = 0; r < 12; r++) {
        const t = SHEET.t0 + 0.03 + r * step * 0.62;
        const size = 0.0165 * (1 - r / 12);
        for (let a = 0, k = 0; a < 1; a += turn(step), k++) heart(p.g, p.X(a + (r % 2 ? turn(step / 2) : 0)), p.Y(t), p.m(size), k % 3 ? "#7c1f52" : "#c72c7c");
      }
    },
    shoulders(p) {
      piped(p, yoke(0.095, 0.135), "#231b2b", "#ff4fa3");
    },
    bands: [
      [0.014, 0.024, "#ff4fa3"],
      [0.028, 0.032, "#fff1f8"],
    ],
  },
  // deep purple away shirt: chevrons down the chest, the logomark woven through
  monad: {
    base: "#2f1a86",
    sheen: "#7a62d8",
    trim: "#efeaff",
    trimSheen: "#ffffff",
    sleeve: "#6e54ff",
    side: "#1c0d57",
    piping: "#b9a8ff",
    ink: "#ffffff",
    edge: "#1c0d57",
    name: "MONAD",
    number: "143",
    glyph: "#ffffff",
    pattern(p) {
      const step = 0.036;
      p.g.globalAlpha = 0.5;
      for (let r = 0, t = SHEET.t0; t < SHEET.t1; r++, t += step / 2)
        for (let a = r % 2 ? turn(step / 2) : 0; a < 1; a += turn(step)) drawMonadGlyph(p.g, p.X(a) - p.m(0.0055), p.Y(t) - p.m(0.0055), p.m(0.011), p.m(0.011), "#4a30b4");
      p.g.globalAlpha = 1;
      for (const c of [FRONT, BACK])
        [
          ["#6e54ff", 0, 0.026],
          ["#8b76ff", 0.034, 0.01],
        ].forEach(([color, up, h]) => {
          const o = (up as number) - 0.255;
          const e = (h as number) + o;
          poly(p, [[c - 0.25, o + 0.12], [c, o], [c + 0.25, o + 0.12], [c + 0.25, e + 0.12], [c, e], [c - 0.25, e + 0.12]], color as string);
        });
    },
    shoulders(p) {
      piped(p, yoke(0.09, 0.15), "#6e54ff", "#efeaff");
    },
    bands: [
      [0.014, 0.022, "#efeaff"],
      [0.026, 0.034, "#1c0d57"],
    ],
  },
  // cream ballpark shirt: pinstripes, a buttoned front, red edging
  r3tard: {
    base: "#dcd7cb",
    sheen: "#6d675c",
    trim: "#c3202f",
    trimSheen: "#ff9a9a",
    sleeve: "#dcd7cb",
    side: null,
    piping: "#c3202f",
    ink: "#c3202f",
    edge: "#1b1a2b",
    name: "R3TARD",
    number: "3",
    glyph: "#1b1a2b",
    pattern(p) {
      const n = 44;
      p.g.fillStyle = "#35334d";
      for (let i = 0; i < n; i++) p.g.fillRect(p.X((i + 0.5) / n) - p.m(0.0009), p.Y(SHEET.t1), p.m(0.0018), p.m(BODY_H));
      // the front opening: its fold, two red lines and the buttons
      const x = p.X(FRONT);
      p.g.fillStyle = "#e6e1d5";
      p.g.fillRect(x - p.m(0.013), p.Y(SHEET.t1), p.m(0.026), p.m(BODY_H));
      p.g.fillStyle = "#c3202f";
      for (const s of [-1, 1]) p.g.fillRect(x + s * p.m(0.013) - p.m(0.0014), p.Y(SHEET.t1), p.m(0.0028), p.m(BODY_H));
    },
    shoulders(p) {
      round(p, yoke(0.112, 0.15), 0.005, "#c3202f");
    },
    bands: [
      [0.013, 0.02, "#c3202f"],
      [0.023, 0.026, "#1b1a2b"],
    ],
  },
  // orange club shirt: broad stripes, a dark chest band, brown shoulders
  skrumpeys: {
    base: "#e97f1c",
    sheen: "#c9803c",
    trim: "#40200c",
    trimSheen: "#a56a3c",
    sleeve: "#40200c",
    side: null,
    piping: "#ffe3b8",
    ink: "#fff0d6",
    edge: "#40200c",
    name: "SKRUMPEYS",
    number: "7",
    glyph: "#fff0d6",
    pattern(p) {
      const n = 20;
      p.g.fillStyle = "#cf6a10";
      for (let i = 0; i < n; i++) p.g.fillRect(p.X((i + 0.25) / n), p.Y(SHEET.t1), p.w / n / 2, p.m(BODY_H));
      // the band runs round the front only: the back keeps its number clear
      poly(p, [[0, 0.044], [0.5, 0.044], [0.5, -0.03], [0, -0.03]], "#40200c");
      for (const t of [0.048, -0.034]) poly(p, [[0, t + 0.0022], [0.5, t + 0.0022], [0.5, t - 0.0022], [0, t - 0.0022]], "#ffe3b8");
    },
    shoulders(p) {
      piped(p, yoke(0.092, 0.14), "#40200c", "#ffe3b8");
    },
    bands: [
      [0.016, 0.03, "#e97f1c"],
      [0.034, 0.038, "#ffe3b8"],
    ],
  },
  // violet shirt with a mane of dark spikes off the shoulders and up from the hem
  chog: {
    base: "#7a62ff",
    sheen: "#a99bff",
    trim: "#241250",
    trimSheen: "#8f7be0",
    sleeve: "#241250",
    side: null,
    piping: "#ffe9cf",
    ink: "#fff3e2",
    edge: "#241250",
    name: "CHOG",
    number: "1",
    glyph: "#ffffff",
    pattern(p) {
      const up = zig(26, SHEET.t0 + 0.028, SHEET.t0 + 0.085);
      const pts: [number, number][] = [];
      for (let i = 0; i <= 26 * 8; i++) pts.push([i / (26 * 8), up(i / (26 * 8))]);
      poly(p, [...pts, [1, SHEET.t0], [0, SHEET.t0]], "#4b34c9");
    },
    shoulders(p) {
      piped(p, zig(24, 0.114, 0.158), "#241250", "#ffe9cf");
    },
    bands: [
      [0.014, 0.024, "#7a62ff"],
      [0.028, 0.032, "#ffe9cf"],
    ],
  },
  // teal rugby shirt: wide hoops, gold edging, a white collar
  molandak: {
    base: "#17796d",
    sheen: "#5fb5a8",
    trim: "#f4efe0",
    trimSheen: "#ffffff",
    sleeve: "#17796d",
    side: null,
    piping: "#eebc4e",
    ink: "#fdf7e6",
    edge: "#0b3b39",
    name: "MOLANDAK",
    number: "10",
    glyph: "#fdf7e6",
    pattern(p) {
      const h = 0.052;
      for (let i = 0, t = SHEET.t0 + 0.024; t < SHEET.t1; i++, t += h) {
        if (i % 2) continue;
        poly(p, [[0, t], [1, t], [1, t + h], [0, t + h]], "#0f544e");
        for (const e of [t, t + h]) poly(p, [[0, e + 0.0014], [1, e + 0.0014], [1, e - 0.0014], [0, e - 0.0014]], "#eebc4e");
      }
    },
    shoulders(p) {
      piped(p, yoke(0.105, 0.148), "#0b3b39", "#eebc4e");
    },
    bands: [
      [0.014, 0.034, "#0f544e"],
      [0.036, 0.0395, "#eebc4e"],
    ],
  },
};

// ── lettering ───────────────────────────────────────────────────────────────

/** block lettering `h` tall (cap height), at most `wide`, centred on (cx, cy): a thick edge, then the ink */
function block(p: Pen, text: string, cx: number, cy: number, h: number, wide: number, ink: string, edge: string, edgeW: number, track = 0) {
  const { g } = p;
  g.save();
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.lineJoin = "round";
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.font = calloutFont(200, 800);
  const box = g.measureText("H").actualBoundingBoxAscent || 140;
  const size = (200 * p.m(h)) / box;
  g.font = calloutFont(size, 800);
  if (track && "letterSpacing" in g) g.letterSpacing = `${size * track}px`;
  const tw = g.measureText(text).width;
  g.translate(cx, cy + p.m(h) / 2);
  g.scale(Math.min(1, p.m(wide) / tw), 1);
  const x = track ? (size * track) / 2 : 0;
  g.lineWidth = p.m(edgeW) * 2;
  g.strokeStyle = edge;
  g.strokeText(text, x, 0);
  g.fillStyle = ink;
  g.fillText(text, x, 0);
  g.restore();
}

/** a stitched round patch */
function badge(p: Pen, cx: number, cy: number, r: number, fill: string, line: string) {
  const { g } = p;
  g.fillStyle = fill;
  g.beginPath();
  g.arc(cx, cy, p.m(r), 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = line;
  g.lineWidth = p.m(0.0022);
  g.stroke();
}

/** knit holes and a whisper of vertical ribbing over a whole cell */
function knit(p: Pen, x: number, y: number, w: number, h: number) {
  const s = Math.max(3, Math.round(p.m(0.0032)));
  const c = document.createElement("canvas");
  c.width = s * 2;
  c.height = s * 2;
  const k = c.getContext("2d");
  if (!k) return;
  k.fillStyle = "rgba(10,4,24,0.16)";
  for (const [a, b] of [
    [s * 0.5, s * 0.5],
    [s * 1.5, s * 1.5],
  ]) {
    k.beginPath();
    k.arc(a, b, s * 0.26, 0, Math.PI * 2);
    k.fill();
  }
  k.fillStyle = "rgba(255,255,255,0.03)";
  k.fillRect(0, 0, s, s * 2);
  const tile = p.g.createPattern(c, "repeat");
  if (!tile) return;
  p.g.fillStyle = tile;
  p.g.fillRect(x, y, w, h);
}

function stitches(p: Pen, x0: number, x1: number, y: number, color: string) {
  p.g.save();
  p.g.strokeStyle = color;
  p.g.lineWidth = p.m(0.0011);
  p.g.setLineDash([p.m(0.004), p.m(0.0024)]);
  p.g.beginPath();
  p.g.moveTo(x0, y);
  p.g.lineTo(x1, y);
  p.g.stroke();
  p.g.restore();
}

// ── the sheet ───────────────────────────────────────────────────────────────

/** paints a whole jersey onto a sheet w × sheetHeight(w) */
export function paintJersey(g: Ctx, w: number, h: number, j: Jersey) {
  const k = w / SHEET.round;
  const m = (v: number) => v * k;
  const p: Pen = { g, m, X: (a) => a * w, Y: (t) => m(SHEET.t1 - t), w };
  const bodyPx = m(BODY_H);
  g.clearRect(0, 0, w, h);

  // ── body ──
  g.save();
  g.beginPath();
  g.rect(0, 0, w, bodyPx);
  g.clip();
  g.fillStyle = j.base;
  g.fillRect(0, 0, w, bodyPx);
  j.pattern(p);

  // side panels: narrow at the waist, opening to the arm and the hem
  if (j.side) {
    const wide = (t: number) => 0.03 + 0.055 * Math.abs((t + 0.1) / 0.24) ** 1.6;
    for (const c of [0, 0.5, 1]) {
      const l: [number, number][] = [];
      const r: [number, number][] = [];
      for (let i = 0; i <= 40; i++) {
        const t = SHEET.t0 + (BODY_H * i) / 40;
        l.push([c - turn(wide(t)), t]);
        r.push([c + turn(wide(t)), t]);
      }
      poly(p, [...l, ...r.slice().reverse()], j.side);
      for (const e of [l, r]) {
        g.strokeStyle = j.piping;
        g.lineWidth = m(0.0042);
        g.beginPath();
        e.forEach(([a, t], i) => (i ? g.lineTo(p.X(a), p.Y(t)) : g.moveTo(p.X(a), p.Y(t))));
        g.stroke();
      }
    }
  }
  j.shoulders(p);
  knit(p, 0, 0, w, bodyPx);

  // the hem: a band of the trim, and two rows of stitching above it
  g.fillStyle = j.trim;
  g.fillRect(0, p.Y(SHEET.t0 + 0.02), w, m(0.03));
  stitches(p, 0, w, p.Y(SHEET.t0 + 0.0245), j.piping);

  // cloth shading: the sides turn away, a soft fall under the chest
  for (const c of [0, 0.5, 1]) {
    const s = g.createLinearGradient(p.X(c) - m(0.07), 0, p.X(c) + m(0.07), 0);
    s.addColorStop(0, "rgba(8,2,20,0)");
    s.addColorStop(0.5, "rgba(8,2,20,0.26)");
    s.addColorStop(1, "rgba(8,2,20,0)");
    g.fillStyle = s;
    g.fillRect(p.X(c) - m(0.07), 0, m(0.14), bodyPx);
  }

  // front: Monad on his right, the name across, the number under it (his heart pin is the other crest)
  const fx = p.X(FRONT);
  drawMonadGlyph(g, fx - m(0.107), p.Y(0.087), m(0.03), m(0.03), j.glyph);
  if (j.name === "R3TARD") {
    // over the buttons, as real ones are lettered: split either side of the opening
    block(p, "R3T", fx - m(0.059), p.Y(0.007), 0.05, 0.088, j.ink, j.edge, 0.0026);
    block(p, "ARD", fx + m(0.059), p.Y(0.007), 0.05, 0.088, j.ink, j.edge, 0.0026);
    block(p, j.number, fx + m(0.06), p.Y(-0.058), 0.054, 0.08, j.ink, j.edge, 0.0026);
    for (const t of [0.105, 0.045, -0.015, -0.075, -0.15, -0.21]) {
      badge(p, fx, p.Y(t), 0.0046, "#fbf8f0", "#8d8778");
      g.fillStyle = "#8d8778";
      for (const s of [-1, 1]) g.fillRect(fx + s * m(0.0014) - m(0.0005), p.Y(t) - m(0.0005), m(0.001), m(0.001));
    }
  } else {
    block(p, j.name, fx, p.Y(0.007), 0.05, 0.215, j.ink, j.edge, 0.0028, 0.02);
    block(p, j.number, fx, p.Y(-0.058), 0.054, 0.16, j.ink, j.edge, 0.003);
  }

  // back: name, a big number, both marks over the hem
  const bx = p.X(BACK);
  block(p, j.name, bx, p.Y(0.093), 0.029, 0.2, j.ink, j.edge, 0.0022, 0.05);
  block(p, j.number, bx, p.Y(-0.005), 0.132, 0.2, j.ink, j.edge, 0.0052);
  drawBrandLockup(g, bx, p.Y(-0.162), m(0.0185), { color: j.ink, glyph: j.glyph });
  g.restore();

  // ── sleeves ──
  const sw = m(SHEET.sleeveRound);
  const Sy = (t: number) => h - m(t);
  for (const left of [true, false]) {
    const x0 = left ? 0 : sw;
    g.save();
    g.beginPath();
    g.rect(x0, bodyPx, sw, h - bodyPx);
    g.clip();
    g.fillStyle = j.sleeve;
    g.fillRect(x0, bodyPx, sw, h - bodyPx);
    if (j.name === "R3TARD") {
      g.fillStyle = "#35334d";
      for (let i = 0; i < 16; i++) g.fillRect(x0 + (sw * (i + 0.5)) / 16 - m(0.0009), bodyPx, m(0.0018), h - bodyPx);
    }
    g.fillStyle = j.trim;
    g.fillRect(x0, Sy(0.0095), sw, m(0.0095));
    for (const [a, b, c] of j.bands) {
      g.fillStyle = c;
      g.fillRect(x0, Sy(b), sw, m(b - a));
    }
    knit(p, x0, bodyPx, sw, h - bodyPx);
    // the sleeve patches: Simp Cult's heart on his left arm, Monad's logomark on his right
    const cx = x0 + sw / 2;
    const cy = Sy(0.07);
    badge(p, cx, cy, 0.021, left ? "#2a0a3a" : BRAND.monadPurple, left ? BRAND.simpPink : "#ffffff");
    if (left) heart(g, cx, cy + m(0.001), m(0.024), BRAND.simpPink);
    else drawMonadGlyph(g, cx - m(0.0125), cy - m(0.0125), m(0.025), m(0.025), "#ffffff");
    g.restore();
  }
}
