/**
 * Brand marks drawn in code, for 3D textures (shirts, headbands, ropes, tattoos, crowd tees) and
 * 2D canvases. One place to swap in official artwork later:
 *  - MONAD: a PLACEHOLDER (a purple badge with the MONAD wordmark), not Monad's official logo. When
 *    the official SVG is added to the repo, draw it here and every shirt, rope and tattoo follows.
 *  - SIMP CULT: the house heart and the SIMP CULT wordmark (as in src/components/Logo.tsx).
 *  - Partner prints (Chog, Crashmarket, Nad.fun, R3tard, Skrumpeys, ...): text prints, no logos.
 */
export const BRAND = {
  /** Monad purple, used by the placeholder badge */
  monadPurple: "#836EF9",
  monadInk: "#200052",
  simpPink: "#ff4fa3",
  simpInk: "#2a0a3a",
} as const;

/** the house heart (16 × 14 units), the same path as Logo.tsx's Heart */
export const HEART_PATH = "M8 13.2S1 9 1 4.6C1 2.4 2.7.8 4.7.8c1.4 0 2.6.8 3.3 2 .7-1.2 1.9-2 3.3-2 2 0 3.7 1.6 3.7 3.8C15 9 8 13.2 8 13.2Z";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function heart(ctx: Ctx, x: number, y: number, w: number, fill: string) {
  const s = w / 16;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(HEART_PATH));
  ctx.restore();
}

/** the Monad placeholder badge, filling the box (x, y, w, h); `onDark` picks the text colour */
export function drawMonadMark(ctx: Ctx, x: number, y: number, w: number, h: number, opts: { badge?: boolean } = {}) {
  ctx.save();
  if (opts.badge !== false) {
    const r = Math.min(w, h) * 0.22;
    ctx.fillStyle = BRAND.monadPurple;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
  ctx.fillStyle = opts.badge === false ? BRAND.monadPurple : "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const size = Math.min(h * 0.56, (w * 0.9) / 3.6);
  ctx.font = `800 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillText("MONAD", x + w / 2, y + h / 2 + size * 0.04);
  ctx.restore();
}

/** the Simp Cult mark: heart + SIMP CULT, filling the box (x, y, w, h) */
export function drawSimpMark(ctx: Ctx, x: number, y: number, w: number, h: number, opts: { color?: string; heartColor?: string } = {}) {
  ctx.save();
  const color = opts.color ?? "#ffffff";
  const size = Math.min(h * 0.62, w / 6.2);
  ctx.font = `italic 800 ${size}px Georgia, "Times New Roman", serif`;
  ctx.textBaseline = "middle";
  const text = "SIMP CULT";
  const tw = ctx.measureText(text).width;
  const hw = size * 0.9;
  const total = hw + size * 0.25 + tw;
  const x0 = x + (w - total) / 2;
  heart(ctx, x0, y + h / 2 - hw * 0.45, hw, opts.heartColor ?? BRAND.simpPink);
  ctx.fillStyle = color;
  ctx.fillText(text, x0 + hw + size * 0.25, y + h / 2 + size * 0.04);
  ctx.restore();
}

/** a text print for a partner or community tee (Chog, Crashmarket, Nad.fun, R3tard, Skrumpeys ...) */
export function drawTextPrint(ctx: Ctx, text: string, x: number, y: number, w: number, h: number, color = "#ffffff", weight = 800) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const size = Math.min(h * 0.6, (w * 0.92) / Math.max(3, text.length * 0.62));
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillText(text, x + w / 2, y + h / 2);
  ctx.restore();
}
