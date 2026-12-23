"use client";
/**
 * Every surface of the table is painted on a canvas here. The site's own Bodoni
 * (next/font) prints the felt, the cards and the neon; the mon animals are the
 * slot's symbol art (casino/character/monArt.ts), loaded once before painting.
 *
 * Painting is split into small steps (generators) so the stage can run each
 * one in a task of its own: the card atlas alone is 53 faces.
 */
import { drawMon, type Mon } from "@/casino/character/monArt";
import { BRAND, HEART_PATH, drawBrandLockup, drawMonadGlyph } from "@/lib/brand/marks";
import { CARD, FELT, FELT_BOUNDS, SPOT_Z, feltUV, handX } from "./layout";

// ── fonts ───────────────────────────────────────────────────────────────────

let family = "";
/** the next/font family name behind --font-bodoni, plus fallbacks */
export function display(): string {
  if (!family) {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--font-bodoni").trim() || getComputedStyle(document.body).getPropertyValue("--font-bodoni").trim();
    family = `${v ? v + ", " : ""}"Bodoni Moda", Didot, "Bodoni 72", Georgia, serif`;
  }
  return family;
}

/**
 * Resolves once Bodoni can draw (or after 2.5 s with a fallback serif); never rejects. Only the
 * face itself is loaded: next/font lists a stand-in made from local("Arial") after it, and where
 * Arial isn't installed (most Android phones) that one fails the whole load.
 */
export async function fontsReady() {
  try {
    const f = display().split(",")[0];
    await Promise.race([
      Promise.all([document.fonts.load(`italic 700 80px ${f}`), document.fonts.load(`700 80px ${f}`), document.fonts.load(`600 40px ${f}`)]),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  } catch {}
}

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

/** a tile of fine per-pixel noise, for fibres and grain */
function noiseTile(size: number, amp: number, seed = 1): HTMLCanvasElement {
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (rnd() - 0.5) * 2 * amp;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** the house heart, `w` wide, centred on (cx, cy) */
function heart(g: CanvasRenderingContext2D, cx: number, cy: number, w: number, fill: string) {
  g.save();
  g.translate(cx - w / 2, cy - w * 0.44);
  g.scale(w / 16, w / 16);
  g.fillStyle = fill;
  g.fill(new Path2D(HEART_PATH));
  g.restore();
}

/** one repeat of a twill weave: faint diagonal ribs, light on one side and dark on the other */
function twill(px: number): HTMLCanvasElement {
  const n = px * 2;
  const c = canvas(n, n);
  const g = c.getContext("2d")!;
  g.lineWidth = px * 0.55;
  for (const [style, off] of [
    ["rgba(255,255,255,0.045)", 0],
    ["rgba(8,2,40,0.1)", px],
  ] as const) {
    g.strokeStyle = style;
    for (const k of [-n, 0, n]) {
      g.beginPath();
      g.moveTo(k + off - 2, n + 2);
      g.lineTo(k + off + n + 2, -2);
      g.stroke();
    }
  }
  return c;
}

// ── felt ────────────────────────────────────────────────────────────────────

/** the two inlaid animals: centre (± x, z) and diameter, in metres */
const MON_X = 0.55;
const MON_Z = 0.13;
const MON_D = 0.25;

export type FeltCanvases = { color: HTMLCanvasElement; orm: HTMLCanvasElement };

/**
 * The felt and its printing. `color` is the cloth with the brass-gold print;
 * `orm` carries roughness (G) and metalness (B): the print is a satin foil, the
 * cloth stays matte.
 */
export function paintFelt(w: number): FeltCanvases {
  const h = Math.round((w * (FELT_BOUNDS.z1 - FELT_BOUNDS.z0)) / (FELT_BOUNDS.x1 - FELT_BOUNDS.x0));
  const color = canvas(w, h);
  const orm = canvas(w, h);
  const X = (x: number) => feltUV(x, 0)[0] * w;
  const Y = (z: number) => (1 - feltUV(0, z)[1]) * h;
  const S = (m: number) => (m / (FELT_BOUNDS.x1 - FELT_BOUNDS.x0)) * w; // metres → px

  // cloth: Monad purple, lighter under the lamp, woven in a fine twill, fibres on top
  const g = color.getContext("2d")!;
  const bg = g.createRadialGradient(X(0), Y(0.08), S(0.05), X(0), Y(0.08), S(1.05));
  bg.addColorStop(0, "#4a39b8");
  bg.addColorStop(0.45, "#36289a");
  bg.addColorStop(0.8, "#241a6c");
  bg.addColorStop(1, "#150e42");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // a quiet all-over: Monad's logomark and the house heart on a half-drop repeat
  const step = S(0.112);
  g.globalAlpha = 0.16;
  for (let r = 0, y = 0; y < h + step; r++, y += step * 0.5) {
    for (let k = 0, x = r % 2 ? step / 2 : 0; x < w + step; k++, x += step) {
      if ((k + r) % 3 === 0) heart(g, x, y, step * 0.17, "#ff9ad0");
      else drawMonadGlyph(g, x - step * 0.12, y - step * 0.12, step * 0.24, step * 0.24, "#a493ff");
    }
  }
  g.globalAlpha = 1;
  g.fillStyle = g.createPattern(twill(Math.max(4, Math.round(w / 340))), "repeat")!;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.2;
  g.globalCompositeOperation = "overlay";
  g.fillStyle = g.createPattern(noiseTile(256, 60, 7), "repeat")!;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = "source-over";
  g.globalAlpha = 1;

  // the mon animals, inlaid either side of your hand: a lighter disc of cloth in a double ring
  const inlay = (k: Mon, x: number, z: number, d: number, flip = false) => {
    const disc = g.createRadialGradient(X(x), Y(z), 0, X(x), Y(z), S(d / 2));
    disc.addColorStop(0, "rgba(139,118,255,0.5)");
    disc.addColorStop(1, "rgba(110,84,255,0.26)");
    g.fillStyle = disc;
    g.beginPath();
    g.arc(X(x), Y(z), S(d / 2), 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 0.94;
    drawMon(g, k, X(x), Y(z), S(d * 0.82), flip);
    g.globalAlpha = 1;
  };
  inlay("chog", -MON_X, MON_Z, MON_D);
  inlay("moyaki", MON_X, MON_Z, MON_D);
  // the betting circle's own cloth: lighter, with the logomark woven in, so the chips' place is plain
  const seat = g.createRadialGradient(X(0), Y(SPOT_Z), 0, X(0), Y(SPOT_Z), S(0.075));
  seat.addColorStop(0, "rgba(150,132,255,0.5)");
  seat.addColorStop(1, "rgba(110,84,255,0.3)");
  g.fillStyle = seat;
  g.beginPath();
  g.arc(X(0), Y(SPOT_Z), S(0.07), 0, Math.PI * 2);
  g.fill();
  drawMonadGlyph(g, X(-0.036), Y(SPOT_Z - 0.036), S(0.072), S(0.072), "#d9cfff");

  const o = orm.getContext("2d")!;
  o.fillStyle = "rgb(0, 235, 0)"; // cloth: roughness 0.92, metalness 0
  o.fillRect(0, 0, w, h);

  // everything printed is drawn twice: gold on the cloth, "foil" in the orm map
  const print = (fn: (c: CanvasRenderingContext2D) => void) => {
    g.save();
    g.fillStyle = g.strokeStyle = "#f0c667";
    fn(g);
    g.restore();
    o.save();
    o.fillStyle = o.strokeStyle = "rgb(0, 150, 120)"; // roughness 0.59, metalness 0.47: a satin foil that never flares
    fn(o);
    o.restore();
  };

  const f = display();
  const arcText = (c: CanvasRenderingContext2D, text: string, cx: number, cz: number, radius: number, px: number, font: string, spacing: number) => {
    c.font = font;
    const widths = [...text].map((ch) => c.measureText(ch).width + spacing);
    const total = widths.reduce((s, x) => s + x, 0) - spacing;
    const R = S(radius);
    let a = -total / 2 / R; // radians along the arc, centred
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (let i = 0; i < text.length; i++) {
      const mid = a + widths[i] / 2 / R;
      c.save();
      // the arc's centre is toward the dealer, so letters stand with their tops toward it
      c.translate(X(cx) + Math.sin(mid) * R, Y(cz) + Math.cos(mid) * R);
      c.rotate(-mid);
      c.fillText(text[i], 0, 0);
      c.restore();
      a += widths[i] / R;
    }
    void px;
  };

  print((c) => {
    arcText(c, "BLACKJACK PAYS 3 TO 2", 0, -0.62, 0.61, S(0.05), `700 ${Math.round(S(0.054))}px ${f}`, S(0.012));
    arcText(c, "Dealer must draw to 16 and stand on all 17s", 0, -0.62, 0.7, S(0.024), `italic 600 ${Math.round(S(0.03))}px ${f}`, S(0.003));
    // the betting circle (double rule) and the two split spots
    c.lineWidth = S(0.004);
    c.beginPath();
    c.arc(X(0), Y(SPOT_Z), S(0.07), 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = S(0.0018);
    c.beginPath();
    c.arc(X(0), Y(SPOT_Z), S(0.079), 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([S(0.008), S(0.008)]);
    for (const hand of [0, 1]) {
      c.beginPath();
      c.arc(X(handX(hand, 2)), Y(SPOT_Z), S(0.05), 0, Math.PI * 2);
      c.stroke();
    }
    c.setLineDash([]);
    // the rings round the two animals
    for (const x of [-MON_X, MON_X]) {
      c.lineWidth = S(0.0045);
      c.beginPath();
      c.arc(X(x), Y(MON_Z), S(MON_D / 2), 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = S(0.0018);
      c.beginPath();
      c.arc(X(x), Y(MON_Z), S(MON_D / 2 + 0.009), 0, Math.PI * 2);
      c.stroke();
    }
    // two border lines following the felt's edge, the marks running between them
    for (const [inset, lw] of [
      [0.03, 0.004],
      [0.092, 0.002],
    ]) {
      c.lineWidth = S(lw);
      c.beginPath();
      for (let i = 0; i <= 96; i++) {
        const t = (i / 96) * Math.PI;
        const x = (FELT.a - inset) * Math.cos(t);
        const z = FELT.z0 + (FELT.b - inset) * Math.sin(t);
        if (i === 0) c.moveTo(X(x), Y(z));
        else c.lineTo(X(x), Y(z));
      }
      c.stroke();
    }
  });
  // between the border lines: heart, logomark, heart, all the way round
  const N = 35;
  for (let i = 1; i < N; i++) {
    const t = (i / N) * Math.PI;
    const x = X((FELT.a - 0.061) * Math.cos(t));
    const y = Y(FELT.z0 + (FELT.b - 0.061) * Math.sin(t));
    if (i % 2) heart(g, x, y, S(0.026), BRAND.simpPink);
    else drawMonadGlyph(g, x - S(0.017), y - S(0.017), S(0.034), S(0.034), "#a493ff");
  }
  // the house's name under the dealer's cards
  drawBrandLockup(g, X(0), Y(-0.315), S(0.026), { color: "#efe9ff", glyph: "#a493ff" });
  return { color, orm };
}

// ── wood, leather ───────────────────────────────────────────────────────────

/** lacquered mahogany: long grain running round the apron */
export function paintWood(w = 1024, h = 256): HTMLCanvasElement {
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#4a1d12");
  bg.addColorStop(0.5, "#3a150d");
  bg.addColorStop(1, "#2a0e09");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  let s = 11;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 150; i++) {
    const y0 = rnd() * h;
    const amp = 2 + rnd() * 8;
    const freq = 0.002 + rnd() * 0.01;
    const ph = rnd() * 10;
    g.strokeStyle = rnd() > 0.5 ? `rgba(120, 55, 30, ${0.08 + rnd() * 0.18})` : `rgba(20, 5, 3, ${0.1 + rnd() * 0.25})`;
    g.lineWidth = 0.6 + rnd() * 2.2;
    g.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 3.1 + ph * 2) * amp * 0.25;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
}

/** pebbled leather, as a bump map */
export const paintLeatherBump = () => {
  const c = noiseTile(256, 90, 3);
  const g = c.getContext("2d")!;
  g.filter = "blur(1px)";
  g.drawImage(c, 0, 0);
  g.filter = "none";
  return c;
};

// ── chips ───────────────────────────────────────────────────────────────────

export const CHIP_STYLE: Record<number, { base: string; spot: string; ink: string; label: string }> = {
  10: { base: "#ece4f6", spot: "#6e54ff", ink: "#3a2a7a", label: "10" },
  50: { base: "#5b45e0", spot: "#f1e4cc", ink: "#f1e4cc", label: "50" },
  100: { base: "#c81c74", spot: "#f8efdd", ink: "#fff2f8", label: "100" },
  500: { base: "#1f1029", spot: "#d9a845", ink: "#f6dc95", label: "500" },
  1000: { base: "#b8862a", spot: "#2a0b1f", ink: "#2a0b1f", label: "1K" },
};

/** the chip's top: base clay, six edge spots, a gold inlay ring, the value on a cream centre */
export function paintChipTop(denom: number, size = 256): HTMLCanvasElement {
  const st = CHIP_STYLE[denom];
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  const R = size / 2;
  g.fillStyle = st.base;
  g.fillRect(0, 0, size, size);
  g.translate(R, R);
  // edge spots
  g.fillStyle = st.spot;
  for (let i = 0; i < 6; i++) {
    g.save();
    g.rotate((i / 6) * Math.PI * 2);
    g.fillRect(-R * 0.13, -R, R * 0.26, R * 0.2);
    g.restore();
  }
  // inlay
  g.strokeStyle = "rgba(217,168,69,0.9)";
  g.lineWidth = R * 0.03;
  g.setLineDash([R * 0.06, R * 0.04]);
  g.beginPath();
  g.arc(0, 0, R * 0.7, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = "#f4ead6";
  g.beginPath();
  g.arc(0, 0, R * 0.52, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = st.base;
  g.lineWidth = R * 0.035;
  g.beginPath();
  g.arc(0, 0, R * 0.46, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = denom === 10 ? "#3a2a7a" : st.base === "#1f1029" ? "#1f1029" : st.base;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `italic 700 ${Math.round(R * (st.label.length > 2 ? 0.42 : 0.5))}px ${display()}`;
  g.fillText(st.label, 0, R * 0.03);
  return c;
}

/** the chip's edge, wrapping once round: the six spots as stripes */
export function paintChipSide(denom: number, w = 256, h = 16): HTMLCanvasElement {
  const st = CHIP_STYLE[denom];
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  g.fillStyle = st.base;
  g.fillRect(0, 0, w, h);
  g.fillStyle = st.spot;
  for (let i = 0; i < 6; i++) g.fillRect(((i + 0.5) / 6) * w - w * 0.022, 0, w * 0.044, h);
  // a darker seam at the faces
  g.fillStyle = "rgba(0,0,0,0.25)";
  g.fillRect(0, 0, w, 1);
  g.fillRect(0, h - 1, w, 1);
  return c;
}

// ── neon, curtain, shadows ──────────────────────────────────────────────────

/** "21" in a neon tube (a luminance mask: white core, soft glow); the material tints and pushes it past bloom */
export function paintNeon(w = 512, h = 384): HTMLCanvasElement {
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineCap = "round";
  g.font = `italic 600 ${Math.round(h * 0.62)}px ${display()}`;
  const x = w / 2;
  const y = h * 0.44;
  g.shadowColor = "rgba(255,255,255,0.9)";
  g.shadowBlur = 26;
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 15;
  g.strokeText("21", x, y);
  g.shadowBlur = 9;
  g.strokeStyle = "rgba(255,255,255,0.75)";
  g.lineWidth = 6.5;
  g.strokeText("21", x, y);
  g.shadowBlur = 0;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 2.4;
  g.strokeText("21", x, y);
  // a small script line under it
  g.font = `italic 500 ${Math.round(h * 0.11)}px ${display()}`;
  g.shadowColor = "rgba(255,255,255,0.8)";
  g.shadowBlur = 8;
  g.lineWidth = 2;
  g.strokeStyle = "rgba(255,255,255,0.7)";
  g.strokeText("the back room", x, h * 0.86);
  g.shadowBlur = 0;
  g.lineWidth = 1;
  g.strokeStyle = "#fff";
  g.strokeText("the back room", x, h * 0.86);
  return c;
}

/** velvet pleats: soft vertical light and shade */
export function paintCurtain(w = 512, h = 64): HTMLCanvasElement {
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, w, 0);
  const pleats = 14;
  for (let i = 0; i <= pleats * 2; i++) {
    const t = i / (pleats * 2);
    grad.addColorStop(t, i % 2 ? "#5a1844" : "#1e0716");
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  return c;
}

/** a soft halo ring for the felt under a winning hand (white; the material tints it) */
export function paintGlow(size = 256): HTMLCanvasElement {
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, "rgba(255,255,255,0)");
  r.addColorStop(0.4, "rgba(255,255,255,0)");
  r.addColorStop(0.5, "rgba(255,255,255,0.35)");
  r.addColorStop(0.56, "rgba(255,255,255,1)");
  r.addColorStop(0.62, "rgba(255,255,255,0.35)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
  return c;
}

/** a soft contact shadow (alpha in the red channel is not needed: drawn black with alpha) */
export function paintBlob(size = 128): HTMLCanvasElement {
  const c = canvas(size, size);
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, "rgba(0,0,0,0.55)");
  r.addColorStop(0.55, "rgba(0,0,0,0.3)");
  r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
  return c;
}

// ── cards ───────────────────────────────────────────────────────────────────

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 7;
export const BACK_CELL = 52;
const RANKS = "A23456789TJQK";
const SUITS = "SHDC";
export const cellOf = (code: string) => SUITS.indexOf(code[1]) * 13 + RANKS.indexOf(code[0]);

export type Atlas = { canvas: HTMLCanvasElement; cellW: number; cellH: number };

export function createAtlas(cellW: number): Atlas {
  const cellH = Math.round((cellW * CARD.h) / CARD.w);
  return { canvas: canvas(cellW * ATLAS_COLS, cellH * ATLAS_ROWS), cellW, cellH };
}

/** atlas cell → uv rectangle [u0, v0, u1, v1] (flipY textures: v = 0 at the canvas bottom) */
export function cellUV(cell: number): [number, number, number, number] {
  const col = cell % ATLAS_COLS;
  const row = Math.floor(cell / ATLAS_COLS);
  const inset = 0.0015; // keep mip bleed from the neighbour off the edge
  return [col / ATLAS_COLS + inset, 1 - (row + 1) / ATLAS_ROWS + inset, (col + 1) / ATLAS_COLS - inset, 1 - row / ATLAS_ROWS - inset];
}

// suit shapes on a unit box centred at 0 (−0.5..0.5), drawn as paths so they're crisp at any size
function suitPath(g: CanvasRenderingContext2D, suit: string, cx: number, cy: number, s: number) {
  g.save();
  g.translate(cx, cy);
  g.scale(s, s);
  g.beginPath();
  if (suit === "H") {
    g.moveTo(0, 0.42);
    g.bezierCurveTo(-0.12, 0.28, -0.5, 0.06, -0.5, -0.18);
    g.bezierCurveTo(-0.5, -0.4, -0.3, -0.5, -0.17, -0.48);
    g.bezierCurveTo(-0.07, -0.46, 0, -0.38, 0, -0.3);
    g.bezierCurveTo(0, -0.38, 0.07, -0.46, 0.17, -0.48);
    g.bezierCurveTo(0.3, -0.5, 0.5, -0.4, 0.5, -0.18);
    g.bezierCurveTo(0.5, 0.06, 0.12, 0.28, 0, 0.42);
  } else if (suit === "D") {
    g.moveTo(0, -0.5);
    g.quadraticCurveTo(0.16, -0.2, 0.38, 0);
    g.quadraticCurveTo(0.16, 0.2, 0, 0.5);
    g.quadraticCurveTo(-0.16, 0.2, -0.38, 0);
    g.quadraticCurveTo(-0.16, -0.2, 0, -0.5);
  } else if (suit === "S") {
    g.moveTo(0, -0.5);
    g.bezierCurveTo(0.12, -0.32, 0.5, -0.12, 0.5, 0.1);
    g.bezierCurveTo(0.5, 0.3, 0.32, 0.38, 0.18, 0.36);
    g.bezierCurveTo(0.1, 0.35, 0.05, 0.3, 0.03, 0.25);
    g.quadraticCurveTo(0.05, 0.42, 0.16, 0.5);
    g.lineTo(-0.16, 0.5);
    g.quadraticCurveTo(-0.05, 0.42, -0.03, 0.25);
    g.bezierCurveTo(-0.05, 0.3, -0.1, 0.35, -0.18, 0.36);
    g.bezierCurveTo(-0.32, 0.38, -0.5, 0.3, -0.5, 0.1);
    g.bezierCurveTo(-0.5, -0.12, -0.12, -0.32, 0, -0.5);
  } else {
    // club: three lobes and a stem
    g.arc(0, -0.24, 0.22, 0, Math.PI * 2);
    g.moveTo(-0.04, 0.05);
    g.arc(-0.24, 0.07, 0.22, 0, Math.PI * 2);
    g.moveTo(0.46, 0.07);
    g.arc(0.24, 0.07, 0.22, 0, Math.PI * 2);
    g.moveTo(0.04, 0);
    g.quadraticCurveTo(0.05, 0.38, 0.17, 0.5);
    g.lineTo(-0.17, 0.5);
    g.quadraticCurveTo(-0.05, 0.38, -0.04, 0);
  }
  g.fill();
  g.restore();
}

const RED = "#c5102f";
const BLACK = "#120c1a";
const PAPER = "#f6f0e6";

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** who sits on the court cards, and the crown's colour */
const COURT: Record<string, { mon: Mon; wash: [string, string] }> = {
  J: { mon: "moyaki", wash: ["#ffe3f1", "#f3c6e2"] },
  Q: { mon: "chog", wash: ["#e9e2ff", "#cfc2fb"] },
  K: { mon: "molandak", wash: ["#fdeecb", "#efd592"] },
};

/** a small gold crown sitting on (cx, y) */
function crown(g: CanvasRenderingContext2D, cx: number, y: number, w: number) {
  g.save();
  g.translate(cx, y);
  g.beginPath();
  g.moveTo(-w / 2, 0);
  g.lineTo(-w * 0.56, -w * 0.46);
  g.lineTo(-w * 0.25, -w * 0.2);
  g.lineTo(0, -w * 0.6);
  g.lineTo(w * 0.25, -w * 0.2);
  g.lineTo(w * 0.56, -w * 0.46);
  g.lineTo(w / 2, 0);
  g.closePath();
  g.fillStyle = "#f2bd3b";
  g.fill();
  g.lineWidth = w * 0.06;
  g.lineJoin = "round";
  g.strokeStyle = "#7a4d0c";
  g.stroke();
  g.restore();
}

/**
 * Large-index faces: the rank and suit fill the top left corner (the strip a fanned hand leaves
 * showing), and one big suit, or a crowned mon animal on J, Q and K, fills the rest. A hand reads at
 * a phone's 35 px card as well as on a desktop.
 */
function paintFace(g: CanvasRenderingContext2D, code: string, x: number, y: number, w: number, h: number) {
  const r = code[0];
  const s = code[1];
  const ink = s === "H" || s === "D" ? RED : BLACK;
  const f = display();
  const paper = g.createLinearGradient(x, y, x + w * 0.4, y + h);
  paper.addColorStop(0, "#fffbf3");
  paper.addColorStop(1, PAPER);
  g.fillStyle = paper;
  g.fillRect(x, y, w, h);
  // a hairline frame just inside the rounded edge
  g.strokeStyle = "rgba(43, 19, 32, 0.22)";
  g.lineWidth = Math.max(1, w * 0.01);
  roundRect(g, x + w * 0.015, y + w * 0.015, w * 0.97, h - w * 0.03, w * 0.075);
  g.stroke();

  const court = COURT[r];
  if (court) {
    // the court panel: a wash in the card's lower right, the animal on it, its crown on top
    const px = x + w * 0.33;
    const py = y + h * 0.25;
    const pw = w * 0.61;
    const ph = h * 0.69;
    const wash = g.createLinearGradient(px, py, px, py + ph);
    wash.addColorStop(0, court.wash[0]);
    wash.addColorStop(1, court.wash[1]);
    g.fillStyle = wash;
    roundRect(g, px, py, pw, ph, w * 0.06);
    g.fill();
    g.strokeStyle = "#b8892f";
    g.lineWidth = w * 0.014;
    g.stroke();
    const cx = px + pw / 2;
    const cy = py + ph * 0.56;
    if (!drawMon(g, court.mon, cx, cy, pw * 1.08)) {
      g.fillStyle = ink;
      suitPath(g, s, cx, cy, pw * 0.7);
    }
    crown(g, cx + (r === "K" ? pw * 0.08 : 0), py + ph * (r === "Q" ? 0.3 : 0.32), pw * (r === "K" ? 0.4 : r === "Q" ? 0.32 : 0.24));
  } else {
    g.fillStyle = ink;
    suitPath(g, s, x + w * 0.62, y + h * 0.65, w * (r === "A" ? 0.6 : 0.52));
    if (r === "A") drawMonadGlyph(g, x + w * 0.53, y + h * 0.65 - w * (s === "H" ? 0.13 : 0.08), w * 0.18, w * 0.18, "#fffbf3");
  }

  // the corner: Bodoni's hairlines vanish at this size, so the figure is stroked a little heavier
  g.fillStyle = g.strokeStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.lineJoin = "round";
  const cx = x + w * 0.165;
  const label = r === "T" ? "10" : r;
  g.font = `700 ${Math.round(w * 0.36)}px ${f}`;
  g.lineWidth = w * 0.018;
  g.save();
  // "10" is squeezed into the same strip
  g.translate(cx, y + w * 0.33);
  if (label.length > 1) g.scale(0.68, 1);
  g.fillText(label, 0, 0);
  g.strokeText(label, 0, 0);
  g.restore();
  suitPath(g, s, cx, y + w * 0.5, w * 0.22);
}

function paintBack(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  g.fillStyle = PAPER;
  g.fillRect(x, y, w, h);
  const m = w * 0.06;
  const bx = x + m;
  const by = y + m;
  const bw = w - m * 2;
  const bh = h - m * 2;
  const grad = g.createLinearGradient(bx, by, bx + bw, by + bh);
  grad.addColorStop(0, "#6a4cf0");
  grad.addColorStop(1, "#34188f");
  g.fillStyle = grad;
  roundRect(g, bx, by, bw, bh, w * 0.05);
  g.fill();
  g.save();
  g.clip();
  // hearts and logomarks on a half drop
  const step = w * 0.19;
  g.globalAlpha = 0.5;
  for (let r = 0, yy = by + step * 0.1; yy < by + bh + step; r++, yy += step * 0.5) {
    for (let xx = bx + (r % 2 ? step / 2 : 0); xx < bx + bw + step; xx += step) {
      if (r % 2) heart(g, xx, yy, step * 0.24, "#ff8fca");
      else drawMonadGlyph(g, xx - step * 0.16, yy - step * 0.16, step * 0.32, step * 0.32, "#b9acff");
    }
  }
  g.restore();
  g.strokeStyle = "#f0c667";
  g.lineWidth = w * 0.014;
  roundRect(g, bx + w * 0.035, by + w * 0.035, bw - w * 0.07, bh - w * 0.07, w * 0.035);
  g.stroke();
  // the monogram: Monad's logomark on a dark disc
  g.fillStyle = "#1d0c55";
  g.beginPath();
  g.arc(x + w / 2, y + h / 2, w * 0.25, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  drawMonadGlyph(g, x + w * 0.35, y + h / 2 - w * 0.15, w * 0.3, w * 0.3, "#efe9ff");
}

/** paints the atlas a few cards per step (each step is one task in the stage's mount) */
export function* paintAtlas(atlas: Atlas, perStep = 6): Generator<void> {
  const g = atlas.canvas.getContext("2d")!;
  const { cellW: w, cellH: h } = atlas;
  let n = 0;
  for (let cell = 0; cell <= BACK_CELL; cell++) {
    const x = (cell % ATLAS_COLS) * w;
    const y = Math.floor(cell / ATLAS_COLS) * h;
    if (cell === BACK_CELL) paintBack(g, x, y, w, h);
    else paintFace(g, RANKS[cell % 13] + SUITS[Math.floor(cell / 13)], x, y, w, h);
    if (++n % perStep === 0) yield;
  }
}
