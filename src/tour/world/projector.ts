/**
 * The projector's slides. Everything is laid out on a sheet of 1024 by 576; the canvas behind it is
 * half as large again on a sharp or wide screen, so the lettering stays crisp up close.
 *
 * One pattern for every slide: a heading line with its tag, the sentence as large as it fits, a
 * footer with the source and the dots. The few that are the site's own also have a drawing.
 */
import { drawMon } from "@/casino/character/monArt";
import { calloutFont, uiFont } from "@/games/arena/ui/three/crowd/faces";
import type { Art } from "../builds";
import { type Slide, fitText } from "../slides";
import { type G, fitFont, heart, rr } from "./ink";

const W = 1024;
const H = 576;
/** the boxes a sentence may fill: the whole sheet, or what a drawing leaves */
export const BOX = { x: 60, y: 122, w: 904, h: 350, lead: 1.06, max: 4 } as const;
export const BOX_ART = { ...BOX, w: 528, max: 6 } as const;
export const [MOST, LEAST] = [112, 46] as const;
export const boxOf = (s: Slide) => ("title" in s && s.art ? BOX_ART : BOX);

/** the canvas: 1024 wide on a phone, 1536 where there are pixels to show it */
export function screenSize(): [number, number] {
  const k = window.innerWidth * Math.min(2, window.devicePixelRatio) >= 1200 ? 1.5 : 1;
  return [W * k, H * k];
}

const TAU = Math.PI * 2;
const GOLD = "#f6dc95";

/** a soft pool of light behind a drawing */
function pool(g: G, x: number, y: number, r: number, color: string, a = 0.55) {
  const p = g.createRadialGradient(x, y, 0, x, y, r);
  p.addColorStop(0, color);
  p.addColorStop(1, "rgba(20,6,60,0)");
  g.globalAlpha = a;
  g.fillStyle = p;
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.globalAlpha = 1;
}
function sweep(g: G, x0: number, y0: number, x1: number, y1: number, ...stops: string[]) {
  const l = g.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c));
  return l;
}
const gold = (g: G, x0: number, y0: number, x1: number, y1: number) => sweep(g, x0, y0, x1, y1, "#fff0bf", "#e2b04e", "#a8701f", "#f3cf7c");
function disc(g: G, r: number, fill: string | CanvasGradient) {
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = fill;
  g.fill();
}

/** a roulette wheel seen from above, r = 1 */
function wheel(g: G) {
  disc(g, 1, gold(g, -1, -1, 1, 1));
  disc(g, 0.965, sweep(g, -0.7, -0.9, 0.7, 0.9, "#7a35c9", "#2a0f6e", "#4a1a94"));
  disc(g, 0.8, gold(g, 1, -1, -1, 1));
  const n = 37;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - TAU / 4;
    g.beginPath();
    g.arc(0, 0, 0.78, a - TAU / n / 2, a + TAU / n / 2);
    g.arc(0, 0, 0.45, a + TAU / n / 2, a - TAU / n / 2, true);
    g.closePath();
    g.fillStyle = i === 0 ? "#22b07d" : i % 2 ? "#ec2f93" : "#1d0b48";
    g.fill();
    g.strokeStyle = "rgba(246,220,149,.85)";
    g.lineWidth = 0.008;
    g.stroke();
  }
  // the pockets' inner step
  g.beginPath();
  g.arc(0, 0, 0.6, 0, TAU);
  g.lineWidth = 0.016;
  g.strokeStyle = "rgba(255,240,191,.7)";
  g.stroke();
  disc(g, 0.45, gold(g, -0.5, -0.5, 0.5, 0.5));
  disc(g, 0.425, sweep(g, -0.4, -0.4, 0.4, 0.4, "#8a45dc", "#36127f"));
  for (let i = 0; i < 8; i++) {
    g.save();
    g.rotate((i / 8) * TAU);
    g.beginPath();
    g.moveTo(0, -0.045);
    g.lineTo(0.4, 0);
    g.lineTo(0, 0.045);
    g.fillStyle = i % 2 ? "#e2b04e" : "#ffe9ae";
    g.fill();
    g.restore();
  }
  disc(g, 0.12, gold(g, -0.12, -0.12, 0.12, 0.12));
  disc(g, 0.055, "#fff6d8");
  // the ball, home in a pocket
  g.save();
  g.translate(0.41, -0.55);
  g.shadowColor = "rgba(0,0,0,.6)";
  g.shadowBlur = 10;
  g.shadowOffsetY = 4;
  disc(g, 0.062, sweep(g, -0.05, -0.05, 0.05, 0.05, "#ffffff", "#ffffff", "#c9c0e6"));
  g.restore();
  // light across the lacquer
  g.beginPath();
  g.arc(0, 0, 0.885, TAU * 0.54, TAU * 0.72);
  g.lineWidth = 0.07;
  g.lineCap = "round";
  g.strokeStyle = "rgba(255,255,255,.28)";
  g.stroke();
}

/** the derby's lanes running to the line, with the mascot in front */
function derby(g: G) {
  g.save();
  rr(g, -1, -0.82, 2, 1.7, 0.14);
  g.fillStyle = sweep(g, 0, -0.8, 0, 0.9, "#1b0a4a", "#4a1d9c");
  g.fill();
  g.clip();
  const y0 = -0.32;
  const at = (k: number, y: number) => k * (0.34 + ((y - y0) / (0.9 - y0)) * 1.35);
  for (let i = -3; i < 3; i++) {
    g.beginPath();
    g.moveTo(at(i / 3, y0), y0);
    g.lineTo(at((i + 1) / 3, y0), y0);
    g.lineTo(at((i + 1) / 3, 0.9), 0.9);
    g.lineTo(at(i / 3, 0.9), 0.9);
    g.closePath();
    g.fillStyle = i % 2 ? "#e02f95" : "#b01f7c";
    g.fill();
    g.strokeStyle = "rgba(255,236,250,.8)";
    g.lineWidth = 0.014;
    g.stroke();
  }
  // the finish: two posts and a chequered board
  g.fillStyle = gold(g, -0.5, -0.7, 0.5, -0.2);
  for (const s of [-1, 1]) g.fillRect(s * 0.4 - 0.018, -0.68, 0.036, 0.4);
  for (let i = 0; i < 12; i++)
    for (let k = 0; k < 2; k++) {
      g.fillStyle = (i + k) % 2 ? "#fff" : "#1d0b48";
      g.fillRect(-0.42 + i * 0.07, -0.7 + k * 0.07, 0.071, 0.071);
    }
  g.restore();
  rr(g, -1, -0.82, 2, 1.7, 0.14);
  g.lineWidth = 0.026;
  g.strokeStyle = gold(g, -1, -1, 1, 1);
  g.stroke();
  drawMon(g, "molandak", 0, 0.32, 1.35);
}

/** the machine's screen: one coin in, MON out */
function swap(g: G) {
  g.save();
  g.rotate(-0.045);
  g.shadowColor = "rgba(10,0,40,.55)";
  g.shadowBlur = 40;
  g.shadowOffsetY = 18;
  rr(g, -0.92, -0.86, 1.84, 1.72, 0.16);
  g.fillStyle = gold(g, -1, -1, 1, 1);
  g.fill();
  g.shadowColor = "transparent";
  rr(g, -0.875, -0.815, 1.75, 1.63, 0.125);
  g.fillStyle = sweep(g, 0, -0.8, 0, 0.8, "#1a0a4e", "#3a1691");
  g.fill();
  const row = (y: number, text: string, edge: string, fill: string, ink: string) => {
    rr(g, -0.74, y, 1.48, 0.46, 0.1);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 0.016;
    g.strokeStyle = edge;
    g.stroke();
    // lettering below one pixel is rounded away, so it is set large and scaled down
    g.save();
    g.translate(0, y + 0.235);
    g.scale(0.01, 0.01);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = ink;
    fitFont(g, text, 128, 27, (px) => calloutFont(px));
    g.fillText(text, 0, 1);
    g.restore();
  };
  row(-0.63, "USDC / AUSD", "#7fd9ff", "rgba(127,217,255,.14)", "#e9f9ff");
  row(0.21, "MON", "#ff8ee4", "#ec2f93", "#fff");
  // down it goes
  g.beginPath();
  g.moveTo(0, 0.125);
  g.lineTo(-0.12, 0);
  g.lineTo(-0.045, 0);
  g.lineTo(-0.045, -0.105);
  g.lineTo(0.045, -0.105);
  g.lineTo(0.045, 0);
  g.lineTo(0.12, 0);
  g.closePath();
  g.fillStyle = GOLD;
  g.fill();
  g.restore();
  heart(g, 0.86, -0.8, 0.42, sweep(g, 0, 0, 0, 16, "#ff9fe0", "#ff2fa6"));
}

/** three steps, and the top one is free */
function podium(g: G) {
  const step = (x: number, top: number, n: string, a: string, b: string) => {
    g.fillStyle = sweep(g, 0, top, 0, 0.8, a, b);
    rr(g, x - 0.31, top, 0.62, 0.82 - top, 0.05);
    g.fill();
    g.fillStyle = "rgba(255,255,255,.35)";
    g.fillRect(x - 0.27, top + 0.018, 0.54, 0.018);
    g.save();
    g.translate(x, top + 0.26);
    g.scale(0.01, 0.01);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = calloutFont(34);
    g.fillStyle = "rgba(29,11,72,.82)";
    g.fillText(n, 0, 0);
    g.restore();
  };
  step(-0.62, 0.16, "2", "#d9ccff", "#7d5bd6");
  step(0.62, 0.32, "3", "#ffb3e8", "#c23a93");
  step(0, -0.12, "1", "#ffe9ae", "#d99a35");
  heart(g, 0, -0.5, 0.56, sweep(g, 0, 0, 0, 16, "#ff9fe0", "#ff2fa6"));
}

const ART: Record<Art, { draw: (g: G) => void; r: number; glow: string }> = {
  wheel: { draw: wheel, r: 178, glow: "#ff4fb8" },
  derby: { draw: derby, r: 178, glow: "#a07bff" },
  swap: { draw: swap, r: 172, glow: "#4fb8ff" },
  podium: { draw: podium, r: 180, glow: "#ffb84f" },
};

function rows(g: G, list: readonly { name: string; value: string }[]) {
  list.slice(0, 5).forEach((r, k) => {
    const y = 124 + k * 73;
    rr(g, 54, y, W - 108, 63, 14);
    g.fillStyle = k === 0 ? "rgba(246,220,149,.26)" : "rgba(241,237,255,.1)";
    g.fill();
    if (k === 0) {
      g.lineWidth = 2;
      g.strokeStyle = "rgba(246,220,149,.7)";
      g.stroke();
    }
    g.textAlign = "left";
    g.fillStyle = k === 0 ? GOLD : "#d9cff5";
    g.font = uiFont(38, 700);
    g.fillText(String(k + 1), 82, y + 46);
    g.fillStyle = "#fff";
    fitFont(g, r.name, W - 460, 42, (p) => calloutFont(p));
    g.fillText(r.name, 142, y + 46);
    g.textAlign = "right";
    g.font = uiFont(36, 600);
    g.fillText(r.value, W - 82, y + 45);
  });
  g.textAlign = "left";
}

export function drawSlide(g: G, s: Slide, i: number, n: number) {
  const k = g.canvas.width / W;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.fillStyle = sweep(g, 0, 0, W, H, "#34138c", i % 2 ? "#5e1673" : "#1c0a50");
  g.fillRect(0, 0, W, H);
  const art = "title" in s && s.art ? ART[s.art] : null;
  // a soft beam across the corner, so a plain slide isn't flat
  pool(g, W * 0.88, H * 0.08, W * 0.62, "#ff8ee4", 0.34);
  if (art) {
    const [cx, cy] = [W - 60 - art.r, 296];
    pool(g, cx, cy, art.r * 1.75, art.glow, 0.42);
    g.save();
    g.translate(cx, cy);
    g.scale(art.r, art.r);
    art.draw(g);
    g.restore();
  }

  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  const chip = (x: number, text: string) => {
    g.font = uiFont(30, 700);
    const w = g.measureText(text).width + 30;
    rr(g, x, 50, w, 46, 10);
    g.fillStyle = "#f6c95c";
    g.fill();
    g.fillStyle = "#1d0b26";
    g.fillText(text, x + 15, 84);
    return x + w;
  };
  // paid lines wear the same gold tag as on the Derby's board, so nobody takes one for news
  let kx = 112;
  if ("ad" in s && s.ad) kx = chip(60, "Ad") + 18;
  else heart(g, 80, 74, 40, "#ff3fae");
  g.fillStyle = GOLD;
  fitFont(g, s.kicker, W - 90 - kx, 38, (p) => uiFont(p, 700));
  g.fillText(s.kicker, kx, 87);
  if ("tag" in s && s.tag) chip(kx + g.measureText(s.kicker).width + 22, s.tag);

  if ("rows" in s) rows(g, s.rows);
  else {
    const box = boxOf(s);
    const ruler = (t: string, px: number) => ((g.font = calloutFont(px)), g.measureText(t).width);
    const fit = fitText(ruler, s.title, box, MOST, LEAST);
    g.font = calloutFont(fit.px);
    g.fillStyle = "#fff";
    const lead = fit.px * box.lead;
    const top = box.y + (box.h - fit.lines.length * lead) / 2 + fit.px * 0.84;
    fit.lines.forEach((t, j) => g.fillText(t, box.x, top + j * lead));
  }

  if (s.note) {
    g.fillStyle = "#d6caf7";
    fitFont(g, s.note, W - 140 - n * 28, 32, (p) => uiFont(p, 600));
    g.fillText(s.note, 60, H - 38);
  }
  // the lap: a dot each, the one on show drawn long
  let x = W - 60;
  for (let j = n - 1; j >= 0; j--) {
    const w = j === i ? 34 : 14;
    x -= w;
    rr(g, x, H - 55, w, 14, 7);
    g.fillStyle = j === i ? "#ff8ee4" : "rgba(241,237,255,.34)";
    g.fill();
    x -= 10;
  }
}
