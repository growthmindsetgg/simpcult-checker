/**
 * The Derby's banners: long ones along the enclosure's fence (every other panel there is an LED
 * board, board.ts), the Quill End's front wall, the grandstand's front and its fascia, over the big
 * LED board, and tall ones hung down the grandstand's back wall. All Molandak, one small canvas, one
 * merged mesh (one draw call).
 */
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace } from "three";
import { DAK, drawDak, drawDakFace, printText, spinePattern, type Ctx2D } from "../crowd/dakArt";
import { repaintOnFaces } from "../crowd/faces";
import { TOTE, TOTE_BOARD } from "./layout";
import { ENCLOSURE, QUILL_END, STAND } from "./stands";

const W = 1024;
const H = 768;
/** the long banners: rows of the canvas, 8 : 1 */
const LONG = 3;
const LONG_H = 128;
/** the tall ones: four across the lower half, 2 : 3 */
const TALL = 4;
const TALL_Y = LONG * LONG_H;

/** the enclosure's fence, in panels read from the stand side; the finish line runs behind a painted one */
const PANELS = 9;
const FENCE = Array.from({ length: PANELS }, (_, i) => {
  const w = (2 * ENCLOSURE.halfLen) / PANELS;
  return { led: i % 2 === 1, at: [-ENCLOSURE.halfLen + i * w, 0.02, ENCLOSURE.z0 + 0.36] as const, w: w - 0.06, h: w / 8 };
});
/** the panels that are LED boards */
export const FENCE_LED = FENCE.filter((f) => f.led).map(({ at, w, h }) => ({ at, w, h }));

function teeth(ctx: Ctx2D, x: number, y: number, w: number, h: number, n: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    ctx.moveTo(x + (i * w) / n, y);
    ctx.lineTo(x + ((i + 1) * w) / n, y);
    ctx.lineTo(x + ((i + 0.5) * w) / n, y + h);
  }
  ctx.fill();
}

export function paintBanners(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const box = (x: number, y: number, w: number, h: number, bg: string, draw: () => void) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.translate(x, y);
    draw();
    ctx.restore();
  };
  /* long */
  box(0, 0, W, LONG_H, "#5a2a8c", () => {
    teeth(ctx, 0, 0, W, 16, 32, "#24122f");
    drawDakFace(ctx, 14, 18, 108, 104, { spine: "#24122f" });
    drawDakFace(ctx, W - 122, 18, 108, 104, { spine: "#24122f" });
    printText(ctx, "MOLANDAK DERBY", W / 2, 72, 730, { color: "#ffffff" });
  });
  box(0, LONG_H, W, LONG_H, DAK.gold, () => {
    teeth(ctx, 0, 0, W, 16, 32, "#4a2a63");
    printText(ctx, "QUILLS UP", W * 0.31, 74, 520, { color: "#3a1859" });
    drawDak(ctx, W * 0.6, 14, 150, 110);
    printText(ctx, "GO DAK", W * 0.87, 74, 220, { color: "#8a2fc0" });
  });
  box(0, 2 * LONG_H, W, LONG_H, "#2c1247", () => {
    spinePattern(ctx, 0, 0, W, LONG_H, 26, "#6d3fa0", 0.62, 0.2);
    for (let i = 0; i < 5; i++) drawDakFace(ctx, 40 + i * 212, 8, 112, 112, { spine: "#c9a6f2" });
  });
  /* tall */
  const tw = W / TALL;
  const th = H - TALL_Y;
  const tail = (color: string) => teeth(ctx, 0, th, tw, -30, 6, color);
  box(0, TALL_Y, tw, th, "#8a4fd1", () => {
    drawDak(ctx, 12, 46, tw - 24, 210, { outline: "#ffffff" });
    printText(ctx, "MOLANDAK", tw / 2, 300, tw * 0.86, { color: "#ffffff" });
    tail("#2c1247");
  });
  box(tw, TALL_Y, tw, th, "#efe2fb", () => {
    printText(ctx, "BIG", tw / 2, 58, tw * 0.6, { color: "#5a2a8c", maxH: 58 });
    drawDakFace(ctx, 18, 96, tw - 36, 190);
    printText(ctx, "QUILL", tw / 2, 322, tw * 0.74, { color: "#5a2a8c", maxH: 52 });
    tail("#5a2a8c");
  });
  box(2 * tw, TALL_Y, tw, th, "#2c1247", () => {
    spinePattern(ctx, 0, 0, tw, th, 34, "#7a48c9", 0.62, 0.2);
    drawDakFace(ctx, 8, 70, tw - 16, 232, { spine: DAK.gold });
    tail(DAK.gold);
  });
  box(3 * tw, TALL_Y, tw, th, DAK.gold, () => {
    printText(ctx, "SPIKE", tw / 2, 74, tw * 0.84, { color: "#3a1859" });
    printText(ctx, "SQUAD", tw / 2, 132, tw * 0.84, { color: "#3a1859" });
    drawDak(ctx, 16, 166, tw - 32, 176);
    tail("#4a2a63");
  });
  return c;
}

export function bannerMap(): CanvasTexture {
  const t = new CanvasTexture(paintBanners());
  repaintOnFaces(t, () => {
    t.image = paintBanners();
  });
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** every banner in the venue, merged: positions, UVs, and a vertex colour for how lit each one is */
export function bannerGeometry(): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  /** a strip from p(0) to p(1), left to right as read, y0..y1, `n` pieces; the cell in canvas px */
  const strip = (p: (t: number) => readonly [number, number], y0: number, y1: number, n: number, cell: readonly [number, number, number, number], lit: number) => {
    const o = pos.length / 3;
    const [cx, cy, cw, ch] = cell;
    for (let i = 0; i <= n; i++) {
      const [x, z] = p(i / n);
      const u = (cx + 2 + ((cw - 4) * i) / n) / W;
      pos.push(x, y0, z, x, y1, z);
      uv.push(u, 1 - (cy + ch - 1) / H, u, 1 - (cy + 1) / H);
      for (let k = 0; k < 6; k++) col.push(lit);
      if (i < n) idx.push(o + i * 2, o + i * 2 + 2, o + i * 2 + 1, o + i * 2 + 1, o + i * 2 + 2, o + i * 2 + 3);
    }
  };
  const long = (k: number) => [0, (k % LONG) * LONG_H, W, LONG_H] as const;
  const tall = (k: number) => [((k % TALL) * W) / TALL, TALL_Y, W / TALL, H - TALL_Y] as const;
  const line = (x0: number, x1: number, z: number) => (t: number) => [x0 + (x1 - x0) * t, z] as const;

  // the enclosure's fence (behind the runners, so only the dark ones)
  for (const { led, at, w, h } of FENCE) if (!led) strip(line(at[0], at[0] + w, at[2]), at[1], at[1] + h, 1, long(0), 0.5);
  // the Quill End's front wall, read from the track
  {
    const n = 8;
    const r = QUILL_END.r0 - 0.46;
    const da = (QUILL_END.to - QUILL_END.from) / n;
    for (let i = 0; i < n; i++) {
      const a0 = QUILL_END.from + i * da;
      strip(
        (t) => {
          const a = a0 + da * t * 0.985;
          return [QUILL_END.cx - Math.sin(a) * r, Math.cos(a) * r];
        },
        0.03,
        0.03 + (da * r) / 8,
        8,
        long(i % 2 ? 2 : 0),
        0.62,
      );
    }
  }
  // and its near end, facing back up the home straight
  {
    const r0 = QUILL_END.r0 - 0.4;
    const L = QUILL_END.rows * QUILL_END.step - 0.05;
    const a = QUILL_END.from - 0.002;
    const wall = (t: number) => [QUILL_END.cx - Math.sin(a) * (r0 + L * (1 - t)), Math.cos(a) * (r0 + L * (1 - t))] as const;
    strip(wall, 0.03, 0.03 + L / 8, 1, long(0), 0.62);
    strip(wall, 0.03 + L / 8, 0.03 + L / 4, 1, long(2), 0.5);
  }
  // over the big LED board, on the tote's back (the tote itself is Track.tsx's)
  {
    const w = TOTE.w * 0.884;
    const y = TOTE_BOARD.y + TOTE_BOARD.h + 1.2;
    strip(line(TOTE.x + w / 2, TOTE.x - w / 2, TOTE.z - 0.24), y, y + w / 8, 1, long(0), 0.8);
  }
  // the grandstand (read from across the course: left to right is +x to −x)
  {
    const L = 2 * STAND.halfLen;
    const n = Math.round(L / 5.1);
    for (let i = 0; i < n; i++) strip(line(STAND.halfLen - (i * L) / n - 0.05, STAND.halfLen - ((i + 1) * L) / n + 0.05, STAND.z0 - 0.215), 0.06, 0.7, 1, long(i), 0.75);
    // the fascia, either side of the neon
    for (const [x, k] of [
      [STAND.halfLen - 0.6, 1],
      [STAND.halfLen - 7.6, 0],
      [14.2 - STAND.halfLen, 0],
      [7.2 - STAND.halfLen, 1],
    ] as const)
      strip(line(x, x - 6.6, STAND.z0 - 1.43), 6.46, 7.24, 1, long(k), 0.8);
    // the back wall
    const back = STAND.z0 + STAND.rows * STAND.step - 0.03;
    const m = Math.round(L / 3);
    for (let i = 0; i < m; i++) {
      const x = STAND.halfLen - 1.5 - (i * (L - 3)) / (m - 1);
      strip(line(x + 0.66, x - 0.66, back), 4.95, 6.93, 1, tall(i), 0.95);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
