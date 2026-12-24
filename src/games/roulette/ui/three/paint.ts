"use client";
/**
 * Canvas painting for the wheel: no image downloads, nothing to decode. Each painter is one
 * short task, so the staged mount can run them in slots of their own.
 *
 *  - numerals: the rotor's number ring and pocket floors, one 4096 × 256 strip. Band A (top) is
 *    the lacquered number ring, band B the pocket floors. u runs around the wheel, segment k
 *    (WHEEL_ORDER[k]) spans u ∈ [k/37, (k+1)/37]; the glyph's top faces the rim, as on a real wheel.
 *  - wood: violet-stained veneer with long figured grain and pores, tiling around the bowl.
 *  - hub: the turning cone and the cap on the turret: the mon animals and Monad's logomark.
 *  - felt: Monad-purple twill with a quiet all-over of logomarks and hearts, a small tile.
 *  - inlay: the printed ring on the felt around the wheel, with the animals set into it.
 *  - sign: "roulette" in neon script, for an additive plane whose tube cores sit above bloom.
 */
import { HEART_PATH, drawMonadGlyph } from "@/lib/brand/marks";
import { drawMon, type Mon } from "@/casino/character/monArt";
import { POCKETS, WHEEL_ORDER, colorOf } from "../../config";

export const NUM_W = 4096;
export const NUM_H = 256;
/** band A (numbers) rows [0, A_END), band B (pocket floors) rows [B_START, NUM_H) */
export const A_END = 150;
export const B_START = 160;

const FILL = { red: "#8f1426", black: "#120c15", green: "#0b5a39" } as const;
const FLOOR = { red: "#6e0f1d", black: "#0d0910", green: "#08452b" } as const;

let displayFamily = "";
/** the site's Bodoni (next/font), loaded before painting; Georgia if it doesn't arrive in time */
export async function loadDisplayFont(timeoutMs = 2000): Promise<string> {
  if (displayFamily) return displayFamily;
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-bodoni").trim();
  const family = v ? `${v}, Didot, Georgia, serif` : "Didot, Georgia, serif";
  // only the face itself: next/font's stand-in after it is local("Arial"), and where that isn't
  // installed (most Android phones) it fails the whole load
  const face = family.split(",")[0];
  try {
    await Promise.race([
      Promise.all([document.fonts.load(`700 120px ${face}`), document.fonts.load(`italic 600 120px ${face}`)]),
      new Promise((r) => setTimeout(r, timeoutMs)),
    ]);
  } catch {}
  displayFamily = family;
  return family;
}

/** small deterministic PRNG, so the wood is the same on every visit */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function paintNumerals(family: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = NUM_W;
  c.height = NUM_H;
  const g = c.getContext("2d")!;
  const seg = NUM_W / POCKETS;
  for (let k = 0; k < POCKETS; k++) {
    const n = WHEEL_ORDER[k];
    const col = colorOf(n);
    const x0 = k * seg;
    // band A: lacquered colour, a soft lift toward the rim, the gold numeral
    const grad = g.createLinearGradient(0, 0, 0, A_END);
    grad.addColorStop(0, FILL[col]);
    grad.addColorStop(1, col === "red" ? "#7a1020" : col === "green" ? "#094a2f" : "#0c080e");
    g.fillStyle = grad;
    g.fillRect(x0, 0, seg + 1, A_END);
    // band B: the pocket floor, a touch darker, with a worn centre
    const fg = g.createLinearGradient(0, B_START, 0, NUM_H);
    fg.addColorStop(0, FLOOR[col]);
    fg.addColorStop(0.5, FILL[col]);
    fg.addColorStop(1, FLOOR[col]);
    g.fillStyle = fg;
    g.fillRect(x0, A_END, seg + 1, NUM_H - A_END);

    g.save();
    g.translate(x0 + seg / 2, A_END * 0.52);
    const label = String(n);
    g.font = `700 ${label.length > 1 ? 92 : 100}px ${family}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    // two-digit numbers set condensed to fit the segment, like the stencils on a real wheel
    const w = g.measureText(label).width;
    const maxW = seg * 0.84;
    if (w > maxW) g.scale(maxW / w, 1);
    g.shadowColor = "rgba(0,0,0,0.55)";
    g.shadowBlur = 6;
    g.shadowOffsetY = 2;
    const gold = g.createLinearGradient(0, -46, 0, 46);
    gold.addColorStop(0, "#fff3cf");
    gold.addColorStop(0.45, "#f1d38a");
    gold.addColorStop(1, "#c79a3e");
    g.fillStyle = gold;
    g.fillText(label, 0, 4);
    g.restore();
  }
  // gold separators between segments, in band A only (band B gets real brass frets)
  g.fillStyle = "rgba(240, 205, 130, 0.9)";
  for (let k = 0; k <= POCKETS; k++) g.fillRect(Math.round(k * seg) - 2, 0, 4, A_END);
  // hairlines at the band edges
  g.fillStyle = "rgba(240, 205, 130, 0.8)";
  g.fillRect(0, 0, NUM_W, 4);
  g.fillRect(0, A_END - 4, NUM_W, 4);
  return c;
}

export function paintWood(seed = 7, w = 1024, h = 512, tone: "dark" | "light" = "dark"): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const rnd = rng(seed);
  const base = tone === "dark" ? ["#1f0d4a", "#341a72", "#29135c"] : ["#4a34a6", "#6250c4", "#5440b2"];
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, base[0]);
  grad.addColorStop(0.5, base[1]);
  grad.addColorStop(1, base[2]);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  // broad figure: soft bands of lighter and darker wood
  for (let i = 0; i < 26; i++) {
    const y = rnd() * h;
    const bh = 10 + rnd() * 60;
    g.fillStyle = rnd() > 0.5 ? `rgba(120, 88, 255, ${0.08 + rnd() * 0.12})` : `rgba(8, 2, 28, ${0.1 + rnd() * 0.15})`;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += 64) g.lineTo(x, y + Math.sin(x * 0.006 + i) * 6 + (rnd() - 0.5) * 3);
    g.lineTo(w, y + bh);
    for (let x = w; x >= 0; x -= 64) g.lineTo(x, y + bh + Math.sin(x * 0.006 + i * 1.7) * 6);
    g.closePath();
    g.fill();
  }
  // fine grain lines: long, slightly wavy, tiling in u (x)
  g.lineCap = "round";
  for (let i = 0; i < 420; i++) {
    const y = rnd() * h;
    const amp = 1 + rnd() * 4;
    const freq = (Math.PI * 2 * (1 + Math.floor(rnd() * 3))) / w;
    const ph = rnd() * Math.PI * 2;
    g.strokeStyle = rnd() > 0.35 ? `rgba(8, 2, 30, ${0.12 + rnd() * 0.3})` : `rgba(150, 125, 255, ${0.08 + rnd() * 0.16})`;
    g.lineWidth = 0.6 + rnd() * 1.6;
    g.beginPath();
    for (let x = 0; x <= w; x += 16) {
      const yy = y + Math.sin(x * freq + ph) * amp;
      if (x === 0) g.moveTo(x, yy);
      else g.lineTo(x, yy);
    }
    g.stroke();
  }
  // pores
  g.fillStyle = "rgba(6, 1, 22, 0.35)";
  for (let i = 0; i < 2600; i++) g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.5, 0.8);
  return c;
}

const GOLD = "#f0c667";

/** the house heart, `w` wide, centred on (cx, cy) */
function heart(g: CanvasRenderingContext2D, cx: number, cy: number, w: number, fill: string) {
  g.save();
  g.translate(cx - w / 2, cy - w * 0.44);
  g.scale(w / 16, w / 16);
  g.fillStyle = fill;
  g.fill(new Path2D(HEART_PATH));
  g.restore();
}
/** the logomark, `w` across, centred */
const glyph = (g: CanvasRenderingContext2D, cx: number, cy: number, w: number, color: string) => drawMonadGlyph(g, cx - w / 2, cy - w / 2, w, w, color);

const square = (size: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return [c, c.getContext("2d")!];
};

/** one tile of the cloth: every motif sits inside it or is drawn on both sides of the seam */
export function paintFelt(size = 512): HTMLCanvasElement {
  const [c, g] = square(size);
  g.fillStyle = "#4a2fb0";
  g.fillRect(0, 0, size, size);
  // twill: diagonal ribs, light on one side and dark on the other
  const rib = size / 64;
  g.lineWidth = rib * 0.6;
  for (let k = -size; k < size * 2; k += rib * 2) {
    for (const [off, style] of [
      [0, "rgba(255, 255, 255, 0.05)"],
      [rib, "rgba(8, 2, 40, 0.14)"],
    ] as const) {
      g.strokeStyle = style;
      g.beginPath();
      g.moveTo(k + off, size + 2);
      g.lineTo(k + off + size + 4, -2);
      g.stroke();
    }
  }
  // logomarks and hearts on a half-drop repeat, two to a tile each way
  const step = size / 2;
  g.globalAlpha = 0.3;
  for (let r = 0; r <= 4; r++)
    for (let k = 0; k <= 2; k++) {
      const x = k * step + (r % 2 ? step / 2 : 0);
      const y = (r * step) / 2;
      if (r % 2) heart(g, x, y, step * 0.13, "#ff9ad0");
      else glyph(g, x, y, step * 0.2, "#a493ff");
    }
  g.globalAlpha = 1;
  // fibres
  const img = g.getImageData(0, 0, size, size);
  const rnd = rng(11);
  for (let i = 0; i < img.data.length; i += 4) {
    const k = 0.86 + rnd() * 0.28;
    img.data[i] *= k;
    img.data[i + 1] *= k;
    img.data[i + 2] *= k;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** an animal (or the logomark) on a lighter disc in a double gold ring, `d` across */
function medallion(g: CanvasRenderingContext2D, k: Mon | "monad", x: number, y: number, d: number, flip = false) {
  g.save();
  const disc = g.createRadialGradient(x, y, 0, x, y, d / 2);
  const pale = k !== "monad"; // the animals are violet and plum: they need a light ground
  disc.addColorStop(0, pale ? "#ddd4ff" : "#8f7cff");
  disc.addColorStop(0.55, pale ? "#b5a4ff" : "#7460f0");
  disc.addColorStop(1, pale ? "#7e68f2" : "#5a45d6");
  g.fillStyle = disc;
  g.beginPath();
  g.arc(x, y, d / 2, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = GOLD;
  g.lineWidth = d * 0.045;
  g.stroke();
  g.lineWidth = d * 0.014;
  g.beginPath();
  g.arc(x, y, d * 0.44, 0, Math.PI * 2);
  g.stroke();
  // no picture yet: the logomark stands in
  if (k === "monad" || !drawMon(g, k, x, y, d * 0.78, flip)) glyph(g, x, y, d * 0.5, "#ffffff");
  g.restore();
}

/** the cap's artwork fills the sheet's middle (under the turret's foot, where the cone never shows) */
export const HUB_CAP = 0.27;
/**
 * The turning cone from straight above, edge to edge: three animals and the logomark in the four
 * gaps between the spokes, heads toward the hub, so the one nearest you is the right way up.
 */
export function paintHub(size = 1024): HTMLCanvasElement {
  const [c, g] = square(size);
  const R = size / 2;
  const base = g.createRadialGradient(R, R, R * 0.3, R, R, R);
  base.addColorStop(0, "#3a22a0");
  base.addColorStop(0.75, "#2a1580");
  base.addColorStop(1, "#1a0b58");
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  g.translate(R, R);
  // fine rays, like a turned rosewood marquetry
  for (let i = 0; i < 48; i++) {
    g.rotate((Math.PI * 2) / 48);
    g.fillStyle = i % 2 ? "rgba(150, 130, 255, 0.1)" : "rgba(8, 2, 40, 0.12)";
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, R, 0, (Math.PI * 2) / 48);
    g.fill();
  }
  g.strokeStyle = GOLD;
  for (const [r, w] of [
    [0.965, 0.012],
    [0.93, 0.005],
    [0.37, 0.01],
  ]) {
    g.lineWidth = R * w;
    g.beginPath();
    g.arc(0, 0, R * r, 0, Math.PI * 2);
    g.stroke();
  }
  // under each spoke, a line of hearts running out
  (["chog", "molandak", "moyaki", "monad"] as const).forEach((k) => {
    medallion(g, k, 0, R * 0.655, R * 0.52);
    g.rotate(Math.PI / 4);
    heart(g, 0, R * 0.86, R * 0.08, "#ff7cc0");
    g.rotate(Math.PI / 4);
  });
  // the cap
  const cap = g.createRadialGradient(0, 0, 0, 0, 0, R * HUB_CAP);
  cap.addColorStop(0, "#7d67ff");
  cap.addColorStop(1, "#4a34d0");
  g.fillStyle = cap;
  g.beginPath();
  g.arc(0, 0, R * HUB_CAP, 0, Math.PI * 2);
  g.fill();
  glyph(g, 0, 0, R * HUB_CAP * 1.16, "#ffffff");
  return c;
}

/** the printed ring's sheet: this many metres across, the wheel's axis in the middle */
export const INLAY_M = 1.8;
/**
 * The printing on the felt around the wheel, on a clear sheet: a deeper band between gold lines,
 * logomarks and hearts running round it, and four medallions where the camera looks. `edge` (the
 * croupier's side) stops the printing short of the table's rail.
 */
export function paintInlay(size: number, edge: { phi: number; c: number } | null): HTMLCanvasElement {
  const [c, g] = square(size);
  const m = size / INLAY_M;
  g.translate(size / 2, size / 2);
  if (edge) {
    // the sheet's x is the world's x, its y the world's z
    g.beginPath();
    const a = Math.atan2(Math.cos(edge.phi), Math.sin(edge.phi));
    g.rotate(a);
    g.rect(-size, -size, size + (edge.c - 0.045) * m, size * 2);
    g.rotate(-a);
    g.clip();
  }
  const IN = 0.565;
  const OUT = 0.675;
  g.beginPath();
  g.arc(0, 0, OUT * m, 0, Math.PI * 2);
  g.arc(0, 0, IN * m, 0, Math.PI * 2, true);
  g.fillStyle = "rgba(24, 10, 88, 0.72)";
  g.fill();
  g.strokeStyle = GOLD;
  for (const [r, w] of [
    [IN, 0.0045],
    [OUT, 0.0045],
    [OUT + 0.012, 0.0016],
  ]) {
    g.lineWidth = w * m;
    g.beginPath();
    g.arc(0, 0, r * m, 0, Math.PI * 2);
    g.stroke();
  }
  const mid = ((IN + OUT) / 2) * m;
  const N = 40;
  for (let i = 0; i < N; i++) {
    g.save();
    g.rotate((i / N) * Math.PI * 2);
    if (i % 2) heart(g, 0, mid, 0.034 * m, "#ff5fae");
    else glyph(g, 0, mid, 0.042 * m, "#b7a9ff");
    g.restore();
  }
  // by azimuth from the front: always the right way up to the player
  for (const [k, deg, flip] of [
    ["chog", -40, false],
    ["moyaki", 40, true],
    ["molandak", -92, false],
    ["monad", 84, false],
  ] as const) {
    const phi = (deg * Math.PI) / 180;
    medallion(g, k, Math.sin(phi) * 0.665 * m, Math.cos(phi) * 0.665 * m, 0.2 * m, flip);
  }
  return c;
}

/** the neon: a bright core over a wide soft glow, on black (drawn additively) */
export function paintSign(family: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 320;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.font = `italic 600 168px ${family}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const x = c.width / 2;
  const y = c.height / 2 - 10;
  g.lineJoin = "round";
  // glow (stays under the bloom threshold once scaled), then the tube, then its hot core
  g.shadowColor = "rgba(255, 63, 174, 0.9)";
  g.shadowBlur = 30;
  g.strokeStyle = "rgba(255, 63, 174, 0.55)";
  g.lineWidth = 14;
  g.strokeText("roulette", x, y);
  g.shadowBlur = 16;
  g.strokeStyle = "rgba(255, 110, 200, 0.95)";
  g.lineWidth = 7;
  g.strokeText("roulette", x, y);
  g.shadowBlur = 0;
  g.strokeStyle = "rgba(255, 230, 245, 1)";
  g.lineWidth = 2.6;
  g.strokeText("roulette", x, y);
  // the Monad-purple underline tube
  g.shadowColor = "rgba(110, 84, 255, 0.9)";
  g.shadowBlur = 24;
  g.strokeStyle = "rgba(150, 130, 255, 0.95)";
  g.lineWidth = 6;
  // ... broken in the middle by the logomark, bent from the same tube
  const tube = () => {
    g.beginPath();
    g.moveTo(250, 262);
    g.lineTo(466, 262);
    g.moveTo(558, 262);
    g.lineTo(774, 262);
    g.stroke();
  };
  tube();
  glyph(g, x, 262, 62, "rgba(165, 146, 255, 0.95)");
  g.shadowBlur = 0;
  g.strokeStyle = "rgba(235, 230, 255, 1)";
  g.lineWidth = 2;
  tube();
  return c;
}

/** a soft round contact shadow */
export function paintBlob(size = 64): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, "rgba(0,0,0,0.85)");
  r.addColorStop(0.45, "rgba(0,0,0,0.45)");
  r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
  return c;
}
