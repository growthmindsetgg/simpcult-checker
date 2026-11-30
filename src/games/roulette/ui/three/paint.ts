"use client";
/**
 * Canvas painting for the wheel: no image downloads, nothing to decode. Each painter is one
 * short task, so the staged mount can run them in slots of their own.
 *
 *  - numerals: the rotor's number ring and pocket floors, one 4096 × 256 strip. Band A (top) is
 *    the lacquered number ring, band B the pocket floors. u runs around the wheel, segment k
 *    (WHEEL_ORDER[k]) spans u ∈ [k/37, (k+1)/37]; the glyph's top faces the rim, as on a real wheel.
 *  - wood: mahogany with long figured grain and pores, tiling around the bowl.
 *  - felt: plum velvet noise, a small tile.
 *  - sign: "roulette" in neon script, for an additive plane whose tube cores sit above bloom.
 */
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
  try {
    await Promise.race([
      Promise.all([document.fonts.load(`700 120px ${family}`), document.fonts.load(`italic 600 120px ${family}`)]),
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

export function paintWood(seed = 7, w = 1024, h = 512, tone: "mahogany" | "light" = "mahogany"): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const rnd = rng(seed);
  const base = tone === "mahogany" ? ["#3b1209", "#5a1f0e", "#4a170b"] : ["#7a3a18", "#9a5226", "#86431c"];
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
    g.fillStyle = rnd() > 0.5 ? `rgba(120, 45, 20, ${0.08 + rnd() * 0.12})` : `rgba(20, 5, 2, ${0.1 + rnd() * 0.15})`;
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
    g.strokeStyle = rnd() > 0.35 ? `rgba(18, 4, 1, ${0.12 + rnd() * 0.3})` : `rgba(150, 70, 35, ${0.08 + rnd() * 0.16})`;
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
  g.fillStyle = "rgba(10, 2, 0, 0.35)";
  for (let i = 0; i < 2600; i++) g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2.5, 0.8);
  return c;
}

export function paintFelt(size = 256): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const img = g.createImageData(size, size);
  const rnd = rng(11);
  for (let i = 0; i < size * size; i++) {
    const v = rnd();
    const k = 0.82 + v * 0.36;
    img.data[i * 4] = Math.min(255, 70 * k);
    img.data[i * 4 + 1] = Math.min(255, 34 * k);
    img.data[i * 4 + 2] = Math.min(255, 92 * k);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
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
  g.beginPath();
  g.moveTo(250, 262);
  g.lineTo(774, 262);
  g.stroke();
  g.shadowBlur = 0;
  g.strokeStyle = "rgba(235, 230, 255, 1)";
  g.lineWidth = 2;
  g.stroke();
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
