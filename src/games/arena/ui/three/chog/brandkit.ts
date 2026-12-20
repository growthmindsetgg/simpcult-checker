/**
 * Chog Fight's branded fight gear (v0.6): every fighter's rash guard (SIMP CULT on the chest, MONAD
 * on both sleeves and across the upper back, its name and number under that), and its SIMPCULT
 * headband. One canvas per fighter carries all three (BRAND_TEX: the guard's body, the sleeves, the
 * band), painted from its kit (chog/outfit.ts: the corner's shade, the fighter's trim, its name and
 * number), so the red and blue corners still read at a glance. The shorts' SIMP CULT waistband and
 * MONAD side panels are painted on the kit canvas (chog/wardrobe.ts paintKit).
 *
 * Marks only from src/lib/brand/marks.ts (drawSimpMark / drawMonadMark / drawTextPrint): nothing
 * downloaded. Cost per fighter: 4 draw calls (guard, 2 sleeves, band), one 512×256 texture.
 *
 * Spaces as chog/rig.ts: chog space (feet at 0, facing +z) for the guard and the band, arm space
 * (shoulder at 0, the arm down -y) for the sleeves. Nothing here is mirrored, so the lettering
 * reads the right way round on both corners.
 *
 * Tuning: BRAND_TEX (the canvas's layout), GUARD (the guard's and the sleeves' shape), HEADBAND.
 */
import { BufferGeometry, CanvasTexture, CylinderGeometry, Float32BufferAttribute, LatheGeometry, SRGBColorSpace, Vector2 } from "three";
import { BRAND, drawMonadMark, drawSimpMark, drawTextPrint } from "../../../../../lib/brand/marks";
import type { ChogOutfit } from "./outfit";
import { HEAD } from "./palette";
import { bodyRadius } from "./wardrobe";

/** the brand canvas: the guard's body over v [body, 1], the sleeves over [sleeve, body), the band below */
export const BRAND_TEX = { w: 512, h: 256, body: 0.32, sleeve: 0.16 } as const;

/** the rash guard: from the waist (under the shorts' band) to the collar; short sleeves on the arms */
export const GUARD = {
  /** chog space: bottom and collar heights, how far it stands off the fur, the body's front-back squash (rig.ts bodyGeometry) */
  y0: 0.39,
  y1: 0.78,
  off: 0.007,
  zScale: 0.9,
  /** arm space: the sleeve from the shoulder down, its radius over the arm's (0.065) */
  sleeveTop: 0.035,
  sleeveBot: -0.12,
  sleeveR: 0.073,
} as const;

/** the headband: centre height over the head's centre, depth, how far it stands off the head, the forward tip */
export const HEADBAND = { dy: 0.15, h: 0.064, scale: 1.06, tip: 0.12 } as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** remap a part's v (0..1) into [v0, v1] of the brand canvas */
function fitV(g: BufferGeometry, v0: number, v1: number) {
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, lerp(v0, v1, uv.getY(i)));
  return g;
}

export type BrandKit = { guard: BufferGeometry; sleeve: BufferGeometry; band: BufferGeometry };

export function brandKitGeometry(): BrandKit {
  const G = GUARD;
  // the guard: a lathe round the body, the seam at the back (u 0 back, 0.5 front)
  const pts: Vector2[] = [];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const y = lerp(G.y0, G.y1, i / n);
    pts.push(new Vector2(bodyRadius(y) + G.off, y));
  }
  const guard = fitV(new LatheGeometry(pts, 48, Math.PI, Math.PI * 2).scale(1, 1, G.zScale), BRAND_TEX.body, 1);
  // a sleeve (both arms share it): u 0.25 is the arm's +x side, 0.75 its -x side (each arm's outer side is drawn)
  const sleeve = fitV(new CylinderGeometry(G.sleeveR, G.sleeveR - 0.002, G.sleeveTop - G.sleeveBot, 22, 1, true).translate(0, (G.sleeveTop + G.sleeveBot) / 2, 0), BRAND_TEX.sleeve, BRAND_TEX.body - 0.005);
  // the band: each edge round the head's cross-section at its own height (a frustum hugging the
  // head's curve), a touch proud of it, tipped down at the front
  const B = HEADBAND;
  const ring = (dy: number) => Math.sqrt(Math.max(0, 1 - ((B.dy + dy) / HEAD.ry) ** 2)) * B.scale;
  const seg = 56;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const phi = Math.PI + u * Math.PI * 2;
    for (const [j, dy] of [
      [0, -B.h / 2],
      [1, B.h / 2],
    ] as const) {
      const k = ring(dy);
      pos.push(HEAD.rx * k * Math.sin(phi), B.dy + dy, HEAD.rz * k * Math.cos(phi));
      uvs.push(u, lerp(0.005, BRAND_TEX.sleeve - 0.005, j));
    }
    if (i < seg) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const band = new BufferGeometry();
  band.setAttribute("position", new Float32BufferAttribute(pos, 3));
  band.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  band.setIndex(idx);
  band.rotateX(B.tip).translate(0, HEAD.cy, 0);
  band.computeVertexNormals();
  return { guard, sleeve, band };
}

export function brandCanvas(): { canvas: HTMLCanvasElement; tex: CanvasTexture } {
  const canvas = document.createElement("canvas");
  canvas.width = BRAND_TEX.w;
  canvas.height = BRAND_TEX.h;
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return { canvas, tex };
}

/** a colour `k` of the way to black (0..1) */
function shade(hex: string, k: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - k));
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}

/**
 * Paint a fighter's guard, sleeves and band (BRAND_TEX's layout; x = u × width, y = (1 − v) × height).
 * The guard's texels are about 1.25× wider on the body than tall, so its marks are drawn squeezed to read square.
 */
export function paintBrandKit(canvas: HTMLCanvasElement, o: ChogOutfit) {
  const c = canvas.getContext("2d")!;
  const W = canvas.width;
  const H = canvas.height;
  const X = (u: number) => u * W;
  const Y = (v: number) => (1 - v) * H;
  const T = BRAND_TEX;
  c.clearRect(0, 0, W, H);

  /* the guard: the corner's shade, darker, side panels and a collar in the trim, the marks */
  const yTop = Y(1);
  const yBot = Y(T.body);
  const bh = yBot - yTop;
  c.fillStyle = shade(o.main, 0.32);
  c.fillRect(0, yTop, W, bh);
  // side panels in the full shade, piped in the trim (the corner reads from the side)
  for (const su of [0.25, 0.75]) {
    c.fillStyle = o.main;
    c.fillRect(X(su) - 30, yTop, 60, bh);
    c.fillStyle = o.trim;
    c.fillRect(X(su) - 33, yTop, 4, bh);
    c.fillRect(X(su) + 29, yTop, 4, bh);
  }
  // the collar and the hem
  c.fillStyle = o.trim;
  c.fillRect(0, yTop, W, bh * 0.07);
  c.fillRect(0, yBot - bh * 0.06, W, bh * 0.06);
  // SIMP CULT across the chest (u 0.5), in white with the pink heart
  const sq = 0.8;
  const chestY = yTop + bh * 0.42;
  c.save();
  c.translate(X(0.5), chestY);
  c.scale(sq, 1);
  drawSimpMark(c, -X(0.17) / sq, -bh * 0.13, (2 * X(0.17)) / sq, bh * 0.26, { color: "#ffffff", heartColor: BRAND.simpPink });
  c.restore();
  // across the upper back (the seam, u 0 = 1: drawn at both edges so it wraps): MONAD, then the name and the number
  for (const x0 of [0, W]) {
    c.save();
    c.translate(x0, yTop + bh * 0.24);
    c.scale(sq, 1);
    drawMonadMark(c, -X(0.085) / sq, -bh * 0.085, (2 * X(0.085)) / sq, bh * 0.17);
    c.restore();
    c.save();
    c.translate(x0, yTop + bh * 0.5);
    c.scale(sq, 1);
    drawTextPrint(c, o.band, -X(0.14) / sq, -bh * 0.08, (2 * X(0.14)) / sq, bh * 0.16, "#ffffff", 900);
    c.restore();
    c.save();
    c.translate(x0, yTop + bh * 0.72);
    c.scale(sq, 1);
    drawTextPrint(c, String(o.number), -X(0.06) / sq, -bh * 0.13, (2 * X(0.06)) / sq, bh * 0.26, o.trim, 900);
    c.restore();
  }

  /* the sleeves: the corner's shade, a trim cuff, MONAD on each outer side (u 0.25 and 0.75) */
  const sTop = Y(T.body);
  const sBot = Y(T.sleeve);
  const sh = sBot - sTop;
  c.fillStyle = o.main;
  c.fillRect(0, sTop, W, sh);
  c.fillStyle = o.trim;
  c.fillRect(0, sBot - sh * 0.16, W, sh * 0.16);
  for (const su of [0.25, 0.75]) drawMonadMark(c, X(su) - X(0.12), sTop + sh * 0.12, X(0.24), sh * 0.62);

  /* the band: near-black, trim edges, SIMPCULT four times round (one always faces the camera), pink hearts between */
  const hTop = Y(T.sleeve);
  const hBot = H;
  const hh = hBot - hTop;
  c.fillStyle = "#150c1c";
  c.fillRect(0, hTop, W, hh);
  c.fillStyle = o.trim;
  c.fillRect(0, hTop, W, hh * 0.1);
  c.fillRect(0, hBot - hh * 0.1, W, hh * 0.1);
  for (let i = 0; i < 4; i++) {
    const cx = X((i + 0.5) / 4);
    drawTextPrint(c, "SIMPCULT", cx - X(0.1), hTop + hh * 0.17, X(0.2), hh * 0.66, "#ffffff", 900);
    // a heart on each seam between the words
    const hx = X(i / 4);
    c.fillStyle = BRAND.simpPink;
    const r = hh * 0.13;
    for (const x of i === 0 ? [hx + 1, W - 1] : [hx]) {
      c.beginPath();
      c.moveTo(x, hTop + hh * 0.5 + r * 1.1);
      c.bezierCurveTo(x - r * 2, hTop + hh * 0.5 - r * 0.2, x - r * 0.9, hTop + hh * 0.5 - r * 1.6, x, hTop + hh * 0.5 - r * 0.6);
      c.bezierCurveTo(x + r * 0.9, hTop + hh * 0.5 - r * 1.6, x + r * 2, hTop + hh * 0.5 - r * 0.2, x, hTop + hh * 0.5 + r * 1.1);
      c.fill();
    }
  }
}
