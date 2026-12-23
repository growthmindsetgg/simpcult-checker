/**
 * Brand marks drawn in code, for 3D textures (shirts, headbands, ropes, tattoos, crowd tees) and
 * 2D canvases. The path data lives here once; the React components (src/components/brand) draw the
 * same paths.
 *  - MONAD: Monad's logomark, traced from public/games/slot/symbols/logo-monad-logomark.png (the
 *    hole is a real hole), with the word MONAD after it. Never on a badge or a box: pass `color` for
 *    the word so it reads on the ground it sits on (white on dark, ink on light).
 *  - SIMP CULT: the house heart and the SIMP CULT wordmark (as in src/components/Logo.tsx), and the
 *    "his & hers eyes" logo (drawSimpEyes; the React one is components/brand/SimpEyes.tsx).
 *  - Partner prints (Chog, Crashmarket, Nad.fun, R3tard, Skrumpeys, ...): text prints, no logos.
 */
export const BRAND = {
  /** Monad purple, as on the logomark */
  monadPurple: "#6E54FF",
  /** Monad purple lifted for dark, dimly lit grounds (ropes, rails, black vinyl), where the pure one sinks */
  monadLift: "#8B76FF",
  monadInk: "#200052",
  simpPink: "#ff4fa3",
  simpInk: "#2a0a3a",
} as const;

/** Monad's logomark in the PNG's own 512 × 512 space: fill it with the "evenodd" rule (the middle is a hole) */
export const MONAD_GLYPH_PATH =
  "M456.8 255.5C456.7 314.3 312.8 460.5 254.6 460.0C196.3 459.4 53.2 314.3 53.2 255.5C53.1 196.9 196.3 51.5 254.6 51.0C313.2 50.5 456.9 197.0 456.8 255.5Z" +
  "M370.8 282.7C371.3 309.6 257.6 372.1 228.4 372.9C201.4 373.6 139.3 257.0 139.1 228.1C139.0 201.2 252.7 138.6 281.5 138.1C308.8 137.6 370.3 253.5 370.8 282.7Z";
/** the logomark's box in that space: x, y, width, height */
export const MONAD_GLYPH_BOX = [53.2, 51, 403.6, 409] as const;

/**
 * The "his & hers eyes" logo (the brand's V5 mark, 512 × 512 space), back to front: her lashes, her
 * eye (white, pupil, pink lid), his eye (white, pupil), his brow. `box` is the artwork with room for
 * the light outline it wears on dark grounds.
 */
export const SIMP_EYES = {
  box: [32, 112, 450, 300],
  her: "M415.2 288.5C415.2 335.9 375.4 391.5 325.7 391.4C270.7 391.3 231.4 339.8 231.5 286.4C231.5 231.2 271.5 198.6 324.4 198.6C374.3 198.6 415.1 238.1 415.2 288.5Z",
  his: "M254.6 291.1C254.5 348.1 207.9 393.6 148.7 393.5C90.9 393.3 52.6 346.1 52.6 290.2C52.6 236.7 98.2 194.6 148.7 194.5C201.0 194.3 254.7 236.5 254.6 291.1Z",
  lashes:
    "M410.0 281.7C432.5 275.7 455.7 264.2 467.1 243.0C450.2 256.6 428.5 262.6 407.0 263.8Z" +
    "M398.0 241.7C417.8 225.2 436.3 205.8 446.7 181.9C429.8 200.1 409.9 215.4 388.2 227.6Z" +
    "M371.8 212.3C382.1 190.1 392.4 167.6 399.6 144.1C385.3 163.9 372.1 184.4 357.9 204.3Z" +
    "M338.8 198.1C339.0 178.6 341.0 159.1 344.1 139.8C334.0 157.3 328.6 177.0 324.4 196.5Z",
  brow: "M65.8 173.2Q147.6 143.4 233.5 147.3",
  browW: 38.25,
  line: 8.8,
  herPupil: [400.4, 303.5, 22.95],
  hisPupil: [239.1, 307.8, 23.87],
  lid: [317.9, 132.6, 122.4],
  lidLine: 5.45,
  ink: "#1c110b",
  pupil: "#0a0604",
  white: "#fffff8",
  pink: "#ff3fae",
  /** the outline on dark grounds: its colour (the brand's lockup lavender) and how far it stands out */
  halo: "#f1e4ff",
  haloW: 13,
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

/** the largest box of `aspect` (width / height) inside (x, y, w, h), centred */
function contain(x: number, y: number, w: number, h: number, aspect: number) {
  const bh = Math.min(h, w / aspect);
  const bw = bh * aspect;
  return { x: x + (w - bw) / 2, y: y + (h - bh) / 2, w: bw, h: bh };
}

/** Monad's logomark on its own, as big as the box (x, y, w, h) takes, centred; the middle stays see-through */
export function drawMonadGlyph(ctx: Ctx, x: number, y: number, w: number, h: number, color: string = BRAND.monadPurple) {
  const [gx, gy, gw, gh] = MONAD_GLYPH_BOX;
  const b = contain(x, y, w, h, gw / gh);
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.scale(b.w / gw, b.h / gh);
  ctx.translate(-gx, -gy);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(MONAD_GLYPH_PATH), "evenodd");
  ctx.restore();
}

const MARK_FONT = (px: number, weight: number) => `${weight} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
/** the Monad lockup, in logomark heights: the word's font size and the gap before it (side by side), and the same stacked */
const MONAD_ROW = { size: 0.94, gap: 0.2 } as const;
const MONAD_STACK = { size: 0.62, gap: 0.16 } as const;

export type MonadMarkOpts = {
  /** the word's colour: white on a dark ground, ink on a light one (default Monad purple, which reads on both) */
  color?: string;
  /** the logomark's colour (default Monad purple; BRAND.monadLift on dim dark grounds) */
  glyph?: string;
  /** "row" (default): the logomark, then the word. "stack": the logomark over the word, for squarish boxes */
  layout?: "row" | "stack";
  weight?: number;
  /** no longer drawn: the mark never sits on a badge (kept so older calls still type-check) */
  badge?: boolean;
};

/** the word's metrics at 100 px: its width and its capitals' height */
function monadWord(ctx: Ctx, weight: number) {
  ctx.save();
  ctx.font = MARK_FONT(100, weight);
  const w = ctx.measureText("MONAD").width;
  const cap = ctx.measureText("M").actualBoundingBoxAscent || 70;
  ctx.restore();
  return { w: w / 100, cap: cap / 100 };
}

/** the Monad mark's width / height as drawMonadMark draws it (the word is measured in the device's own font) */
export function monadMarkAspect(ctx: Ctx, opts: MonadMarkOpts = {}): number {
  const word = monadWord(ctx, opts.weight ?? 800);
  const g = MONAD_GLYPH_BOX[2] / MONAD_GLYPH_BOX[3];
  if (opts.layout === "stack") return Math.max(g, word.w * MONAD_STACK.size) / (1 + MONAD_STACK.gap + word.cap * MONAD_STACK.size);
  return g + MONAD_ROW.gap + word.w * MONAD_ROW.size;
}

/**
 * The Monad mark: the logomark, then the word MONAD, straight on the ground (no badge), as big as
 * the box (x, y, w, h) takes and centred in it. The lockup is about 5:1 (stacked about 1.6:1): ask
 * monadMarkAspect to fit a box to it.
 */
export function drawMonadMark(ctx: Ctx, x: number, y: number, w: number, h: number, opts: MonadMarkOpts = {}) {
  const weight = opts.weight ?? 800;
  const word = monadWord(ctx, weight);
  const b = contain(x, y, w, h, monadMarkAspect(ctx, opts));
  const ga = MONAD_GLYPH_BOX[2] / MONAD_GLYPH_BOX[3];
  ctx.save();
  ctx.fillStyle = opts.color ?? BRAND.monadPurple;
  ctx.textBaseline = "alphabetic";
  if (opts.layout === "stack") {
    const g = b.h / (1 + MONAD_STACK.gap + word.cap * MONAD_STACK.size);
    drawMonadGlyph(ctx, b.x, b.y, b.w, g, opts.glyph);
    ctx.textAlign = "center";
    ctx.font = MARK_FONT(g * MONAD_STACK.size, weight);
    ctx.fillText("MONAD", b.x + b.w / 2, b.y + b.h);
  } else {
    const g = b.h;
    drawMonadGlyph(ctx, b.x, b.y, g * ga, g, opts.glyph);
    ctx.textAlign = "left";
    ctx.font = MARK_FONT(g * MONAD_ROW.size, weight);
    ctx.fillText("MONAD", b.x + g * (ga + MONAD_ROW.gap), b.y + g / 2 + (word.cap * g * MONAD_ROW.size) / 2);
  }
  ctx.restore();
}

/** the MONAD × SIMPCULT lockup, in logomark heights: the space either side of the ×, and the ×'s size */
const LOCKUP = { gap: 0.36, cross: 0.34, weight: 900 } as const;

export type LockupOpts = {
  /** both names (default white, for the ropes' dark vinyl) */
  color?: string;
  /** Monad's logomark (default BRAND.monadLift) */
  glyph?: string;
  /** the × (default Simp pink) */
  cross?: string;
};

/** the MONAD × SIMPCULT lockup's width / height as drawBrandLockup draws it */
export function brandLockupAspect(ctx: Ctx): number {
  ctx.save();
  ctx.font = MARK_FONT(100, LOCKUP.weight);
  const simp = (ctx.measureText("SIMPCULT").width / 100) * MONAD_ROW.size;
  ctx.restore();
  return monadMarkAspect(ctx, { weight: LOCKUP.weight }) + 2 * LOCKUP.gap + LOCKUP.cross + simp;
}

/**
 * "MONAD × SIMPCULT", centred on (cx, cy) with Monad's logomark `h` tall in front of the word MONAD:
 * the ring ropes, the pit's rails and banners and the ring canvas all carry this one lockup.
 */
export function drawBrandLockup(ctx: Ctx, cx: number, cy: number, h: number, opts: LockupOpts = {}) {
  const color = opts.color ?? "#ffffff";
  const mark = { weight: LOCKUP.weight, color, glyph: opts.glyph ?? BRAND.monadLift };
  const mw = monadMarkAspect(ctx, mark) * h;
  const x = cx - (brandLockupAspect(ctx) * h) / 2;
  drawMonadMark(ctx, x, cy - h / 2, mw, h, mark);
  const cap = monadWord(ctx, LOCKUP.weight).cap * MONAD_ROW.size * h;
  const c = LOCKUP.cross * h;
  const cx0 = x + mw + LOCKUP.gap * h;
  ctx.save();
  ctx.strokeStyle = opts.cross ?? BRAND.simpPink;
  ctx.lineWidth = h * 0.13;
  ctx.lineCap = "round";
  const k = ctx.lineWidth / 2;
  ctx.beginPath();
  ctx.moveTo(cx0 + k, cy - c / 2 + k);
  ctx.lineTo(cx0 + c - k, cy + c / 2 - k);
  ctx.moveTo(cx0 + c - k, cy - c / 2 + k);
  ctx.lineTo(cx0 + k, cy + c / 2 - k);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = MARK_FONT(h * MONAD_ROW.size, LOCKUP.weight);
  ctx.fillText("SIMPCULT", cx0 + c + LOCKUP.gap * h, cy + cap / 2);
  ctx.restore();
}

/**
 * The "his & hers eyes" logo, as big as the box (x, y, w, h) takes, centred. Its brow and lashes are
 * near-black ink, so on a dark ground it wears a light outline (`outline`, on by default; null on a
 * light ground).
 */
export function drawSimpEyes(ctx: Ctx, x: number, y: number, w: number, h: number, opts: { outline?: string | null } = {}) {
  const E = SIMP_EYES;
  const [bx, by, bw, bh] = E.box;
  const b = contain(x, y, w, h, bw / bh);
  const outline = opts.outline === undefined ? E.halo : opts.outline;
  const her = new Path2D(E.her);
  const his = new Path2D(E.his);
  const lashes = new Path2D(E.lashes);
  const brow = new Path2D(E.brow);
  const disc = ([cx, cy, r]: readonly [number, number, number]) => {
    const p = new Path2D();
    p.arc(cx, cy, r, 0, Math.PI * 2);
    return p;
  };
  const stroke = (p: Path2D, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(p);
  };
  const fill = (p: Path2D, color: string) => {
    ctx.fillStyle = color;
    ctx.fill(p);
  };
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.scale(b.w / bw, b.h / bh);
  ctx.translate(-bx, -by);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (outline) {
    stroke(lashes, outline, 2 * E.haloW);
    stroke(her, outline, E.line + 2 * E.haloW);
    stroke(his, outline, E.line + 2 * E.haloW);
    stroke(brow, outline, E.browW + 2 * E.haloW);
  }
  fill(lashes, E.ink);
  for (const [eye, pupil, lid] of [
    [her, E.herPupil, true],
    [his, E.hisPupil, false],
  ] as const) {
    fill(eye, E.white);
    ctx.save();
    ctx.clip(eye);
    fill(disc(pupil), E.pupil);
    if (lid) {
      fill(disc(E.lid), E.pink);
      stroke(disc(E.lid), E.ink, E.lidLine);
    }
    ctx.restore();
    stroke(eye, E.ink, E.line);
  }
  stroke(brow, E.ink, E.browW);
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

/* ── the site's callout face (Saira Condensed 800, app/layout.tsx --font-callout) on a canvas ── */

const CALLOUT_FALLBACK = 'system-ui, -apple-system, "Segoe UI", sans-serif';
let calloutFace = "";
/** a canvas font string in the callout face (the system's own until it has loaded, or without a page) */
export function calloutFont(px: number, weight = 800): string {
  if (!calloutFace && typeof document !== "undefined") calloutFace = getComputedStyle(document.documentElement).getPropertyValue("--font-callout").trim();
  return `${weight} ${px}px ${calloutFace ? `${calloutFace}, ` : ""}${CALLOUT_FALLBACK}`;
}
/**
 * A canvas never waits for a web font: whatever is lettered in the callout face hands its repaint
 * here, run once when the face arrives (never, if it is already in or can't be had).
 * Only the face itself is asked for: next/font lists a local("Arial") stand-in after it, and a device
 * without Arial (an Android phone) refuses to load the whole list, ours included.
 */
export function onCalloutFont(repaint: () => void) {
  if (typeof document === "undefined" || !document.fonts) return;
  calloutFont(40); // reads the face's name
  if (!calloutFace) return;
  const f = `800 40px ${calloutFace.split(",")[0]}`;
  if (document.fonts.check(f)) return;
  document.fonts.load(f).then(repaint, () => {});
}

/** a text print in the callout face, as big as the box takes, for a partner or community tee (Chog, Crashmarket, Nad.fun, R3tard, Skrumpeys ...) */
export function drawTextPrint(ctx: Ctx, text: string, x: number, y: number, w: number, h: number, color = "#ffffff", weight = 800) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = calloutFont(100, weight);
  const size = Math.min(h * 0.6, (w * 92) / Math.max(1, ctx.measureText(text).width));
  ctx.font = calloutFont(size, weight);
  ctx.fillText(text, x + w / 2, y + h / 2);
  ctx.restore();
}
