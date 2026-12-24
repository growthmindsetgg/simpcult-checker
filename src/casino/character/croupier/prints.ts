/**
 * The croupiers' canvas art, drawn in code from the brand marks (lib/brand/marks.ts): the Simp Cult
 * tee both of them wear (front, small back print, one mark on each sleeve) and the blackjack
 * dealer's forearm tattoos. One place to restyle them.
 *
 * Every function draws into a canvas whose cells match the patches they are laid on (see build.ts).
 * Tattoo ink sits at ~0.9 opacity with a soft edge, so it reads as ink in skin, not a sticker.
 */
import { BRAND, HEART_PATH, drawMonadGlyph, drawMonadMark, drawSimpEyes, drawSimpMark, drawTextPrint } from "@/lib/brand/marks";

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

/**
 * The tee's print sheet: one canvas, three patches (fractions of it: x, y, w, h). Each cell has the
 * proportions of the cloth it lands on (build.ts), so nothing stretches:
 *   front   0.26 x 0.18 m of chest: the eyes over SIMP CULT, with a small Monad mark
 *   back    0.15 x 0.075 m between the shoulders: heart and SIMP CULT
 *   sleeveL the house heart, sleeveR Monad's logomark (one each, on the outer front of the arm)
 */
export const TEE_CELLS = {
  front: [0, 0, 1, 0.7],
  back: [0, 0.71, 0.56, 0.28],
  sleeveL: [0.58, 0.72, 0.2, 0.26],
  sleeveR: [0.79, 0.72, 0.2, 0.26],
} as const;
export type TeeCell = keyof typeof TEE_CELLS;

/** the whole sheet in one tee's inks (transparent ground); `dark` is the cloth, not the ink */
export function drawTeePrints(g: Ctx, w: number, h: number, dark: boolean) {
  g.clearRect(0, 0, w, h);
  const ink = dark ? "#f6ecff" : BRAND.simpInk;
  const cell = (c: TeeCell, draw: (x: number, y: number, cw: number, ch: number) => void) => {
    const [fx, fy, fw, fh] = TEE_CELLS[c];
    draw(fx * w, fy * h, fw * w, fh * h);
  };
  cell("front", (x, y, cw, ch) => {
    drawSimpEyes(g, x + cw * 0.14, y + ch * 0.02, cw * 0.72, ch * 0.55, { outline: dark ? undefined : null });
    drawSimpMark(g, x + cw * 0.05, y + ch * 0.57, cw * 0.9, ch * 0.24, { color: ink });
    drawMonadMark(g, x + cw * 0.35, y + ch * 0.83, cw * 0.3, ch * 0.085, { color: ink, glyph: dark ? BRAND.monadLift : undefined });
  });
  cell("back", (x, y, cw, ch) => {
    heart(g, x + cw / 2, y + ch * 0.3, cw * 0.22, BRAND.simpPink);
    g.save();
    g.font = `italic 800 ${ch * 0.3}px Georgia, "Times New Roman", serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = ink;
    g.fillText("SIMP CULT", x + cw / 2, y + ch * 0.78, cw * 0.92);
    g.restore();
  });
  cell("sleeveL", (x, y, cw, ch) => heart(g, x + cw / 2, y + ch / 2, cw * 0.72, BRAND.simpPink));
  cell("sleeveR", (x, y, cw, ch) => drawMonadGlyph(g, x + cw * 0.12, y + ch * 0.16, cw * 0.76, ch * 0.68, dark ? BRAND.monadLift : BRAND.monadPurple));
}

/** the tattoo sheet's cells, as fractions of the canvas (x, y, w, h) */
export const TATTOO_CELLS = {
  foreR: [0, 0, 0.5, 1],
  foreL: [0.5, 0, 0.5, 1],
} as const;
export type TattooCell = keyof typeof TATTOO_CELLS;

const INK = "#24102e";

/** both forearm tattoos, each centred in its cell (transparent ground) */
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
    drawTextPrint(g, "SIMP CULT", x + cw * 0.16, by - ch * 0.12, cw * 0.68, ch * 0.2, INK);
  });
  // left forearm: Monad's logomark over the word
  cell("foreL", (x, y, cw, ch) => drawMonadMark(g, x + cw * 0.14, y + ch * 0.2, cw * 0.72, ch * 0.6, { layout: "stack", color: INK }));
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
