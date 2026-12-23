/**
 * Molandak for the Derby crowd's prints (tees, flags, signs, stand banners and the cheer emotes),
 * drawn in code after the community art (public/games/slot/symbols/mascot-molandak.webp, whose
 * 512 × 512 space the profile keeps): the tall dome of short spines, the heavy brow over two big
 * half-lidded eyes and the wide flat orange lip. Vector, so it is crisp at every print size and
 * needs no image request.
 *
 * Client only (canvas); nothing here knows about three.js.
 */
import { uiFont } from "./faces";

export type Ctx2D = CanvasRenderingContext2D;

/** the art's own purples, its lip and its ink */
export const DAK = {
  purple: "#805895",
  deep: "#4a2a63",
  ink: "#24122f",
  lilac: "#b99ad6",
  lip: "#c9794f",
  white: "#fffaf2",
  gold: "#ffc94d",
} as const;

/** heavy print lettering: Saira at its blackest */
export const heavy = (px: number) => uiFont(px, 900);

export type TextOpts = { color?: string; stroke?: string; strokeW?: number; italic?: boolean; maxH?: number };
/** one line of heavy lettering centred on (cx, cy), as big as `maxW` (and `maxH`) takes */
export function printText(ctx: Ctx2D, text: string, cx: number, cy: number, maxW: number, o: TextOpts = {}) {
  ctx.save();
  const font = (px: number) => (o.italic ? "italic " : "") + heavy(px);
  ctx.font = font(100);
  const m = ctx.measureText(text);
  const cap = m.actualBoundingBoxAscent || 72;
  const px = Math.min((maxW / Math.max(1, m.width)) * 100, ((o.maxH ?? Infinity) / cap) * 100);
  ctx.font = font(px);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const y = cy + (cap * px) / 200;
  if (o.stroke) {
    ctx.strokeStyle = o.stroke;
    ctx.lineWidth = o.strokeW ?? px * 0.16;
    ctx.lineJoin = "round";
    ctx.strokeText(text, cx, y);
  }
  ctx.fillStyle = o.color ?? "#ffffff";
  ctx.fillText(text, cx, y);
  ctx.restore();
}

/** the spiny back in the art's space: from the brow over the dome to the hind foot */
const DOME: readonly (readonly [number, number])[] = [
  [452, 176], [440, 134], [404, 108], [352, 90], [296, 78], [240, 82], [186, 98], [138, 126], [98, 164], [70, 212], [54, 264], [52, 312], [66, 352],
];

/** the side-on Molandak, as big as the box (x, y, w, h) takes, centred */
export function drawDak(ctx: Ctx2D, x: number, y: number, w: number, h: number, o: { body?: string; ink?: string; spines?: boolean; outline?: string | null } = {}) {
  const box = [40, 62, 436, 378] as const;
  const s = Math.min(w / box[2], h / box[3]);
  const body = o.body ?? DAK.purple;
  const ink = o.ink ?? DAK.ink;
  ctx.save();
  ctx.translate(x + (w - box[2] * s) / 2, y + (h - box[3] * s) / 2);
  ctx.scale(s, s);
  ctx.translate(-box[0], -box[1]);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // the body: a row of teeth over the dome, then the feet, the belly and the face
  const p = new Path2D();
  p.moveTo(452, 176);
  for (let i = 0; i < DOME.length - 1; i++) {
    const [ax, ay] = DOME[i];
    const [bx, by] = DOME[i + 1];
    for (let k = 0; k < 2; k++) {
      const t0 = k / 2;
      const t1 = (k + 1) / 2;
      const mx = ax + (bx - ax) * (t0 + 0.3);
      const my = ay + (by - ay) * (t0 + 0.3);
      const L = Math.hypot(bx - ax, by - ay);
      // out from the body: the dome is walked from the brow over the top to the tail
      p.lineTo(mx - ((by - ay) / L) * 20, my + ((bx - ax) / L) * 20);
      p.lineTo(ax + (bx - ax) * t1, ay + (by - ay) * t1);
    }
  }
  p.quadraticCurveTo(74, 378, 86, 396);
  p.quadraticCurveTo(96, 418, 124, 414);
  p.quadraticCurveTo(142, 408, 130, 390);
  p.quadraticCurveTo(160, 386, 192, 392);
  p.quadraticCurveTo(190, 432, 232, 434);
  p.quadraticCurveTo(284, 436, 280, 418);
  p.quadraticCurveTo(262, 402, 260, 388);
  p.quadraticCurveTo(286, 378, 302, 392);
  p.quadraticCurveTo(300, 414, 344, 414);
  p.quadraticCurveTo(396, 414, 386, 404);
  p.quadraticCurveTo(366, 384, 380, 338);
  p.quadraticCurveTo(440, 318, 452, 290);
  p.quadraticCurveTo(474, 250, 462, 214);
  p.closePath();
  if (o.outline) {
    ctx.strokeStyle = o.outline;
    ctx.lineWidth = 26;
    ctx.stroke(p);
  }
  ctx.fillStyle = body;
  ctx.fill(p);
  if (o.spines !== false) {
    // the short dark ticks all over the back
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let r = 0; r < 6; r++)
      for (let k = 0; k < 9 - (r >> 1); k++) {
        const a = Math.PI * (1.08 + (0.8 * (k + (r % 2) * 0.5)) / 8);
        const R = 1 - r * 0.15;
        const px = 262 + Math.cos(a) * 196 * R;
        const py = 292 + Math.sin(a) * 196 * R;
        if (px > 296 && py > 186) continue;
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a) * 17, py + Math.sin(a) * 17);
      }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  face(ctx, ink);
  ctx.restore();
}

/** the profile's eyes, brow and lip, in the art's space */
function face(ctx: Ctx2D, ink: string) {
  for (const [cx, cy, rx, ry, px] of [
    [340, 256, 50, 27, 346],
    [424, 262, 42, 26, 434],
  ] as const) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0.06, 0, Math.PI * 2);
    ctx.fillStyle = DAK.white;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = "#0b0610";
    ctx.beginPath();
    ctx.arc(px, cy + 2, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(px - 6, cy - 5, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // the heavy lid
    ctx.strokeStyle = ink;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(cx - rx - 4, cy - 14);
    ctx.quadraticCurveTo(cx, cy - ry - 9, cx + rx, cy - 12);
    ctx.stroke();
  }
  const lip = new Path2D("M310 312Q318 296 352 298Q398 290 446 292Q440 306 400 310Q352 316 322 322Q308 322 310 312Z");
  ctx.fillStyle = DAK.lip;
  ctx.fill(lip);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 6;
  ctx.stroke(lip);
}

/**
 * Molandak head on, as big as the box takes (about square): a ring of spines round the head, two
 * wide half-lidded eyes and the flat lip. The shape that still reads when a chest is 20 px wide.
 */
export function drawDakFace(ctx: Ctx2D, x: number, y: number, w: number, h: number, o: { body?: string; spine?: string; ink?: string; spines?: boolean } = {}) {
  const s = Math.min(w, h) / 200;
  const ink = o.ink ?? DAK.ink;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(s, s);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (o.spines !== false) {
    const p = new Path2D();
    const N = 17;
    for (let i = 0; i <= N; i++) {
      const a = Math.PI * (0.86 + (1.28 * i) / N);
      const r = i % 2 ? 98 : 96;
      if (i === 0) p.moveTo(Math.cos(a) * 72, Math.sin(a) * 66 + 10);
      const b = Math.PI * (0.86 + (1.28 * (i + 0.5)) / N);
      p.lineTo(Math.cos(a) * r, Math.sin(a) * r + 8);
      if (i < N) p.lineTo(Math.cos(b) * 74, Math.sin(b) * 70 + 10);
    }
    p.lineTo(60, 62);
    p.lineTo(-60, 62);
    p.closePath();
    ctx.fillStyle = o.spine ?? DAK.deep;
    ctx.fill(p);
  }
  ctx.fillStyle = o.body ?? DAK.purple;
  ctx.beginPath();
  ctx.ellipse(0, 20, 76, 64, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const sx of [-1, 1]) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(sx * 33, 8, 29, 22, 0, 0, Math.PI * 2);
    ctx.fillStyle = DAK.white;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = "#0b0610";
    ctx.beginPath();
    ctx.arc(sx * 29, 11, 13, 0, Math.PI * 2);
    ctx.fill();
    // the lid comes a third of the way down
    ctx.fillStyle = o.spine ?? DAK.deep;
    ctx.fillRect(sx * 33 - 32, -18, 64, 15);
    ctx.restore();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(sx * 33 - 31, -3);
    ctx.lineTo(sx * 33 + 31, -3);
    ctx.stroke();
  }
  ctx.fillStyle = DAK.lip;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(-46, 42, 92, 17, 8);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-38, 51);
  ctx.quadraticCurveTo(0, 45, 38, 51);
  ctx.stroke();
  ctx.restore();
}

/** a field of short spines over the box, like the art's back (an all-over print) */
export function spinePattern(ctx: Ctx2D, x: number, y: number, w: number, h: number, step: number, color: string, len = 0.62, width = 0.2) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = step * width;
  ctx.lineCap = "round";
  ctx.beginPath();
  const rows = Math.ceil(h / (step * 0.8)) + 1;
  const cols = Math.ceil(w / step) + 2;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const px = x + (c + (r % 2) * 0.5 - 0.5) * step;
      const py = y + r * step * 0.8;
      // fanned out from the middle, up and away
      const a = -Math.PI / 2 + ((px - x) / w - 0.5) * 1.5 + ((r * 7 + c * 3) % 5) * 0.07 - 0.14;
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(a) * step * len, py + Math.sin(a) * step * len);
    }
  ctx.stroke();
  ctx.restore();
}
