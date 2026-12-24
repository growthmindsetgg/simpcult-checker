/** Small drawing helpers that every canvas in the tour shares. */
import { HEART_PATH } from "@/lib/brand/marks";

export type G = CanvasRenderingContext2D;

/** the largest size (at most px) at which the text fits in w */
export function fitFont(g: G, text: string, w: number, px: number, font: (px: number) => string): number {
  g.font = font(px);
  const m = g.measureText(text).width;
  const size = m > w ? (px * w) / m : px;
  g.font = font(size);
  return size;
}
export function rr(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
export function heart(g: G, cx: number, cy: number, w: number, color: string | CanvasGradient) {
  g.save();
  g.translate(cx, cy);
  g.scale(w / 16, w / 16);
  g.translate(-8, -7);
  g.fillStyle = color;
  g.fill(new Path2D(HEART_PATH));
  g.restore();
}
