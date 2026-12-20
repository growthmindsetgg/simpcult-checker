/**
 * The croupiers' canvas art, drawn in code from the brand marks (lib/brand/marks.ts): the roulette
 * croupier's MONAD + SIMP CULT tee print, and the blackjack dealer's tattoos. One place to restyle
 * them; when the official Monad artwork lands in marks.ts, both follow.
 *
 * Every function draws into a canvas whose aspect matches the patch it is laid on (see build.ts):
 *   teeFront   0.24 × 0.17 m of chest   (TEE_PRINT)
 *   tattoos    one sheet, four cells: right forearm (heart + SIMP CULT scroll), left forearm (MONAD
 *              badge), right shoulder cap (heart + SIMP banner), left upper arm (MONAD wordmark)
 * Tattoo ink sits at ~0.9 opacity with a soft edge, so it reads as ink in skin, not a sticker.
 */
import { BRAND, HEART_PATH, drawMonadMark, drawSimpMark, drawTextPrint } from "@/lib/brand/marks";

type Ctx = CanvasRenderingContext2D;

function heart(g: Ctx, cx: number, cy: number, w: number, fill: string, stroke?: string, lw = 0) {
  g.save();
  g.translate(cx - w / 2, cy - w * 0.44);
  g.scale(w / 16, w / 16);
  const p = new Path2D(HEART_PATH);
  g.fillStyle = fill;
  g.fill(p);
  if (stroke) {
    g.lineWidth = lw / (w / 16);
    g.strokeStyle = stroke;
    g.stroke(p);
  }
  g.restore();
}

/** the tee front: the SIMP CULT mark over the MONAD badge, on an off-white tee (transparent ground) */
export function drawTeeFront(g: Ctx, w: number, h: number) {
  g.clearRect(0, 0, w, h);
  drawSimpMark(g, w * 0.12, h * 0.1, w * 0.76, h * 0.38, { color: BRAND.simpInk });
  drawMonadMark(g, w * 0.3, h * 0.58, w * 0.4, h * 0.28);
}

/** the tattoo sheet's cells, as fractions of the canvas (x, y, w, h) */
export const TATTOO_CELLS = {
  foreR: [0, 0, 0.5, 0.5],
  foreL: [0.5, 0, 0.5, 0.5],
  shoulderR: [0, 0.5, 0.5, 0.5],
  upperL: [0.5, 0.5, 0.5, 0.5],
} as const;
export type TattooCell = keyof typeof TATTOO_CELLS;

const INK = "#24102e";

/** all four tattoos, each centred in its cell (transparent ground) */
export function drawTattoos(g: Ctx, w: number, h: number) {
  g.clearRect(0, 0, w, h);
  g.save();
  g.globalAlpha = 0.9;
  g.shadowColor = "rgba(36,16,46,0.35)";
  g.shadowBlur = Math.max(1, w * 0.004);
  const cell = (c: TattooCell, draw: (x: number, y: number, cw: number, ch: number) => void) => {
    const [fx, fy, fw, fh] = TATTOO_CELLS[c];
    draw(fx * w, fy * h, fw * w, fh * h);
  };
  // right forearm: the Simp Cult heart with a scroll banner reading SIMP CULT
  cell("foreR", (x, y, cw, ch) => {
    heart(g, x + cw / 2, y + ch * 0.36, cw * 0.34, BRAND.simpPink, INK, cw * 0.014);
    const by = y + ch * 0.68;
    g.fillStyle = "#fbe9d0";
    g.strokeStyle = INK;
    g.lineWidth = cw * 0.012;
    g.beginPath();
    g.moveTo(x + cw * 0.12, by - ch * 0.07);
    g.quadraticCurveTo(x + cw * 0.5, by - ch * 0.13, x + cw * 0.88, by - ch * 0.07);
    g.lineTo(x + cw * 0.88, by + ch * 0.07);
    g.quadraticCurveTo(x + cw * 0.5, by + ch * 0.01, x + cw * 0.12, by + ch * 0.07);
    g.closePath();
    g.fill();
    g.stroke();
    drawTextPrint(g, "SIMP CULT", x + cw * 0.18, by - ch * 0.075, cw * 0.64, ch * 0.13, INK, 900);
  });
  // left forearm: the MONAD badge, outlined like flash
  cell("foreL", (x, y, cw, ch) => {
    g.lineWidth = cw * 0.018;
    g.strokeStyle = INK;
    g.beginPath();
    g.roundRect(x + cw * 0.12, y + ch * 0.3, cw * 0.76, ch * 0.4, cw * 0.08);
    g.stroke();
    drawMonadMark(g, x + cw * 0.15, y + ch * 0.33, cw * 0.7, ch * 0.34);
  });
  // right shoulder cap: a heart on a banner reading SIMP, with little sparkles
  cell("shoulderR", (x, y, cw, ch) => {
    heart(g, x + cw / 2, y + ch * 0.42, cw * 0.46, BRAND.simpPink, INK, cw * 0.016);
    drawSimpMark(g, x + cw * 0.08, y + ch * 0.66, cw * 0.84, ch * 0.2, { color: INK, heartColor: BRAND.simpPink });
    g.fillStyle = INK;
    for (const [sx, sy] of [
      [0.18, 0.2],
      [0.82, 0.24],
      [0.86, 0.54],
    ]) {
      g.beginPath();
      g.arc(x + cw * sx, y + ch * sy, cw * 0.02, 0, Math.PI * 2);
      g.fill();
    }
  });
  // left upper arm: the MONAD wordmark in purple ink, stacked over a small heart
  cell("upperL", (x, y, cw, ch) => {
    drawMonadMark(g, x + cw * 0.05, y + ch * 0.3, cw * 0.9, ch * 0.3, { badge: false });
    heart(g, x + cw / 2, y + ch * 0.72, cw * 0.16, BRAND.monadPurple);
  });
  g.restore();
}

/** a soft round blush (white, alpha falls off to the edge); tinted by the material */
export function drawBlush(g: Ctx, w: number, h: number) {
  g.clearRect(0, 0, w, h);
  const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  r.addColorStop(0, "rgba(255,255,255,0.9)");
  r.addColorStop(0.55, "rgba(255,255,255,0.35)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, w, h);
}
