/**
 * What a line looks like on the LED boards, drawn into a 2D canvas: the Derby's boards and the
 * preview on /billboard both come from here, so the preview is the real thing.
 */
import { calloutFont, uiFont } from "@/games/arena/ui/three/crowd/faces";
import type { NewsItem } from "@/lib/news/types";

/** the two shapes, in canvas pixels: the big board (4 : 1), and the strip on the gate and the fence (8 : 1) */
export const FACES = { board: { w: 1024, h: 256 }, strip: { w: 1024, h: 128 } } as const;
export type Face = keyof typeof FACES;

const LAYOUT = {
  board: { pad: 30, label: 30, labelY: 34, top: 64, bottom: 246, max: 104, min: 40 },
  strip: { pad: 20, label: 23, labelY: 17, top: 31, bottom: 125, max: 86, min: 26 },
} as const;

export const LED = { off: "#0c0617", text: "#fff0cf", source: "#b9a8ff", house: "#ff8fcf", gold: "#f6c95c", ink: "#1d0b26" } as const;

/** break `text` into lines no wider than `maxW`; a word too long for a line is broken where it must be */
export function wrap(text: string, maxW: number, width: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && width(`${line} ${word}`) <= maxW) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (width(word) > maxW) {
      const chars = [...word];
      let n = chars.length - 1;
      while (n > 1 && width(chars.slice(0, n).join("")) > maxW) n--;
      if (n < 1) break;
      lines.push(chars.slice(0, n).join(""));
      word = chars.slice(n).join("");
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/** the same number of lines, but as even as they go: no single word left alone on the last one */
export function balance(text: string, maxW: number, width: (s: string) => number): string[] {
  const lines = wrap(text, maxW, width);
  if (lines.length < 2) return lines;
  let best = lines;
  for (let w = maxW * 0.97; w > maxW / 2; w *= 0.97) {
    const next = wrap(text, w, width);
    if (next.length > lines.length) break;
    best = next;
  }
  return best;
}

/** the biggest size at which the text fits the box, and its lines there; at the smallest, whatever is over is cut with "…" */
export function fit(text: string, maxW: number, maxH: number, max: number, min: number, width: (s: string, size: number) => number): { size: number; lines: string[] } {
  const LEAD = 1.02;
  for (let size = max; size >= min; size -= 2) {
    const lines = wrap(text, maxW, (s) => width(s, size));
    if (lines.length * size * LEAD <= maxH) return { size, lines: balance(text, maxW, (s) => width(s, size)) };
  }
  const n = Math.max(1, Math.floor(maxH / (min * LEAD)));
  const lines = wrap(text, maxW, (s) => width(s, min)).slice(0, n);
  let last = [...lines[n - 1]];
  while (last.length > 1 && width(`${last.join("")}…`, min) > maxW) last = last.slice(0, -1);
  lines[n - 1] = `${last.join("").trimEnd()}…`;
  return { size: min, lines };
}

/** paint one line at (x, y), in the shape's own pixels */
export function paintFace(ctx: CanvasRenderingContext2D, face: Face, item: Pick<NewsItem, "kind" | "title" | "source">, x = 0, y = 0) {
  const { w, h } = FACES[face];
  const L = LAYOUT[face];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.translate(x, y);
  ctx.fillStyle = LED.off;
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  // who says it: small, along the top, with "Ad" in front of a paid line
  let sx = L.pad;
  ctx.font = uiFont(L.label, 700);
  if (item.kind === "ad") {
    const aw = ctx.measureText("Ad").width + L.label * 0.8;
    const ah = L.label * 1.12;
    ctx.fillStyle = LED.gold;
    ctx.fillRect(sx, L.labelY - ah / 2, aw, ah);
    ctx.fillStyle = LED.ink;
    ctx.fillText("Ad", sx + L.label * 0.4, L.labelY + 1);
    sx += aw + L.label * 0.5;
  }
  ctx.fillStyle = item.kind === "ad" ? LED.gold : item.kind === "house" ? LED.house : LED.source;
  const room = w - L.pad - sx;
  let source = item.source;
  // an advert's source is its site, and the end of a site's name says whose it is
  while (source.length > 4 && ctx.measureText(source).width > room) source = item.kind === "ad" ? `…${source.slice(2)}` : `${source.slice(0, -2).trimEnd()}…`;
  ctx.fillText(source, sx, L.labelY + 1);
  // the line itself, as big as it goes
  const at = (size: number) => calloutFont(size);
  const { size, lines } = fit(item.title, w - 2 * L.pad, L.bottom - L.top, L.max, L.min, (s, px) => {
    ctx.font = at(px);
    return ctx.measureText(s).width;
  });
  ctx.font = at(size);
  ctx.fillStyle = item.kind === "ad" ? LED.gold : LED.text;
  const step = size * 1.02;
  const mid = (L.top + L.bottom) / 2 - ((lines.length - 1) * step) / 2;
  lines.forEach((l, k) => ctx.fillText(l, L.pad, mid + k * step + size * 0.04));
  ctx.restore();
}
