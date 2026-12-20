/**
 * Procedural textures for the pit, all painted on small canvases at mount (no downloads):
 * a tileable feather-scale normal map, the body's belly and chest-hair detail, the eye, the
 * wattle's stripes, sand with straw, tufted velvet and the carpet outside the pit; and (v0.6) the
 * brand prints: the fighters' SIMPCULT headband and the pit's MONAD x SIMPCULT lockup (rail
 * sleeves, wall banners) and corner pads, drawn with src/lib/brand/marks.ts.
 * Colour maps are sRGB; normal and bump maps stay linear.
 */
import { CanvasTexture, ClampToEdgeWrapping, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { BRAND, HEART_PATH, drawMonadMark, drawTextPrint } from "@/lib/brand/marks";
import { rng } from "./util";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("moncock: no 2d canvas");
  return { c, ctx };
}

function tex(c: HTMLCanvasElement, color: boolean, repeat = true): Texture {
  const t = new CanvasTexture(c);
  t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}

/** tileable height field → tangent-space normal map */
function heightToNormal(h: Float32Array, w: number, hh: number, strength: number): Texture {
  const { c, ctx } = canvas(w, hh);
  const img = ctx.createImageData(w, hh);
  const at = (x: number, y: number) => h[((y + hh) % hh) * w + ((x + w) % w)];
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * strength;
      // canvas y runs down, uv v runs up (flipY): the upward gradient is row y-1 minus row y+1
      const dv = (at(x, y - 1) - at(x, y + 1)) * 0.5 * strength;
      let nx = -dx;
      let ny = -dv;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const i = (y * w + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return tex(c, false);
}

/**
 * Overlapping feather scales, tips pointing down the body (canvas top = the top of the bird),
 * each with a raised shaft and fine barbs. The upper row overlaps the lower one, like shingles.
 */
export function featherNormal(size = 256): Texture {
  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      const r0 = Math.floor(y / ch);
      // upper rows win (they overlap the row below)
      search: for (let k = r0 - 1; k <= r0 + 1; k++) {
        const off = (((k % 2) + 2) % 2) * 0.5 * cw;
        const top = k * ch - 0.35 * ch;
        const tip = (k + 1) * ch + 0.3 * ch;
        const mid = k * ch + 0.45 * ch;
        if (y < top || y > tip) continue;
        const c0 = Math.floor((x - off) / cw);
        for (let cc = c0 - 1; cc <= c0 + 1; cc++) {
          const cx = off + (cc + 0.5) * cw;
          const dx = x - cx;
          const half = cw * 0.56;
          let lim = half;
          if (y > mid) {
            const q = (y - mid) / (tip - mid);
            lim = half * Math.sqrt(Math.max(0, 1 - q * q));
          }
          if (Math.abs(dx) <= lim) {
            const along = (y - top) / (tip - top);
            const across = dx / half;
            const dome = 1 - across * across * 0.55;
            const shaft = Math.exp(-((dx / (cw * 0.05)) ** 2)) * 0.12 * (1 - along);
            const barbs = 0.035 * Math.sin((Math.abs(dx) * 1.1 + (y - top) * 0.9) * 0.9);
            const edge = lim > 0 ? Math.min(1, (lim - Math.abs(dx)) / (cw * 0.08)) : 0;
            v = (0.25 + 0.75 * along) * dome * (0.55 + 0.45 * edge) + shaft + barbs;
            break search;
          }
        }
      }
      h[y * size + x] = v;
    }
  }
  return heightToNormal(h, size, size, 3.2);
}

/**
 * The body's detail map (multiplied by the fighter's colour): a lighter breast and belly, a
 * darker back, and a tuft of dark chest hair. Lathe UVs: u = 0.5 is the front, v runs bottom→top.
 */
export function bodyDetail(): Texture {
  const W = 1024;
  const H = 512;
  const { c, ctx } = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, "#9a8aa6");
  g.addColorStop(0.3, "#c9bed2");
  g.addColorStop(0.5, "#ffffff");
  g.addColorStop(0.7, "#c9bed2");
  g.addColorStop(1, "#9a8aa6");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // a soft, warmer breast plate
  const b = ctx.createRadialGradient(W * 0.5, H * 0.55, 4, W * 0.5, H * 0.55, H * 0.5);
  b.addColorStop(0, "rgba(255,236,250,0.55)");
  b.addColorStop(1, "rgba(255,236,250,0)");
  ctx.fillStyle = b;
  ctx.fillRect(0, 0, W, H);
  // chest hair: a tidy tuft of bold dark curls on the upper breast
  const r = rng(77);
  ctx.lineCap = "round";
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    const x = W * 0.5 + Math.cos(a) * d * W * 0.05;
    const y = H * 0.36 + Math.sin(a) * d * H * 0.085 * (1 - 0.35 * Math.cos(a) ** 2);
    const s = 3.2 + r() * 2.4;
    const flip = r() < 0.5 ? -1 : 1;
    ctx.strokeStyle = `rgba(${16 + r() * 14},${6 + r() * 8},${22 + r() * 14},0.95)`;
    ctx.lineWidth = 1.6 + r() * 0.9;
    ctx.beginPath();
    // a little "c" curl
    ctx.arc(x, y, s, (flip > 0 ? 0.3 : 3.4) + r() * 0.5, (flip > 0 ? 4.4 : 7.6) + r() * 0.5);
    ctx.stroke();
  }
  return tex(c, true, false);
}

/**
 * The eye on a sphere's equirect UVs (+z, u = 0.25, looks forward): the community Moncock's eye,
 * a big white with a small black pupil (the flat, unimpressed stare under a heavy lid), ringed by
 * a thin amber iris as a real rooster's is, and a crisp catchlight.
 */
export function eyeTexture(): Texture {
  const W = 256;
  const H = 128;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = "#fbf7f2";
  ctx.fillRect(0, 0, W, H);
  const cx = W * 0.25;
  const cy = H * 0.5;
  // a faint warm shade toward the back of the eyeball
  const sh = ctx.createRadialGradient(cx, cy, 10, cx, cy, W * 0.5);
  sh.addColorStop(0, "rgba(255,255,255,0)");
  sh.addColorStop(1, "rgba(200,170,200,0.6)");
  ctx.fillStyle = sh;
  ctx.fillRect(0, 0, W, H);
  const ir = 15;
  const ig = ctx.createRadialGradient(cx, cy, 4, cx, cy, ir);
  ig.addColorStop(0, "#ffd76a");
  ig.addColorStop(0.55, "#f39a1e");
  ig.addColorStop(0.9, "#b4520c");
  ig.addColorStop(1, "#4a1d06");
  ctx.fillStyle = ig;
  ctx.beginPath();
  ctx.arc(cx, cy, ir, 0, Math.PI * 2);
  ctx.fill();
  // iris fibres
  ctx.strokeStyle = "rgba(120,50,8,0.35)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 9, cy + Math.sin(a) * 9);
    ctx.lineTo(cx + Math.cos(a) * (ir - 2), cy + Math.sin(a) * (ir - 2));
    ctx.stroke();
  }
  ctx.fillStyle = "#0b0610";
  ctx.beginPath();
  ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(cx - 4, cy - 4, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + 4, cy + 4, 1.3, 0, Math.PI * 2);
  ctx.fill();
  const t = tex(c, true, false);
  return t;
}

/** two-tone stripes across the wattle (multiplied by the comb colour) */
export function stripeTexture(): Texture {
  const { c, ctx } = canvas(8, 64);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? "#ffffff" : "#b9a2c4";
    ctx.fillRect(0, i * 8, 8, 8);
  }
  // soft edges between bands
  const t = tex(c, true);
  return t;
}

/** tileable value noise */
function noise2(period: number, seed: number) {
  const r = rng(seed);
  const g = new Float32Array(period * period).map(() => r());
  const at = (x: number, y: number) => g[(((y % period) + period) % period) * period + (((x % period) + period) % period)];
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx;
    const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
}

/** packed sand with scattered straw: colour + a matching bump */
export function sandTextures(size = 512): { map: Texture; bump: Texture } {
  const { c, ctx } = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const n1 = noise2(16, 3);
  const n2 = noise2(64, 5);
  const n3 = noise2(128, 9);
  const r = rng(11);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 16;
      const v = (y / size) * 16;
      const lo = n1(u, v);
      const mid = n2(u * 4, v * 4);
      const grain = n3(u * 8, v * 8) * 0.6 + r() * 0.4;
      const k = 0.62 + lo * 0.22 + mid * 0.12 + (grain - 0.5) * 0.22;
      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, 196 * k + 18);
      img.data[i + 1] = Math.min(255, 150 * k + 10);
      img.data[i + 2] = Math.min(255, 98 * k + 6);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // straw: thin golden strokes, wrapped so the tile stays seamless
  ctx.lineCap = "round";
  for (let i = 0; i < 420; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = r() * Math.PI;
    const l = 10 + r() * 34;
    const shade = 0.7 + r() * 0.45;
    ctx.strokeStyle = `rgba(${Math.min(255, 236 * shade)},${Math.min(255, 196 * shade)},${Math.min(255, 104 * shade)},${0.55 + r() * 0.4})`;
    ctx.lineWidth = 0.8 + r() * 1.6;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
        ctx.stroke();
      }
    }
  }
  const map = tex(c, true);
  const bump = tex(c, false);
  return { map, bump };
}

/** diamond-tufted velvet: buttons sink, the cushions between them rise */
export function tuftNormal(size = 256): Texture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // buttons on a diamond lattice: the cell corners and the cell centre
      let d = 9;
      for (const [bx, by] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [0.5, 0.5],
      ]) {
        d = Math.min(d, Math.hypot(u - bx, (v - by) * 1.0));
      }
      // creases along the diagonals between buttons
      const du = (u + v) % 1;
      const dv = (u - v + 1) % 1;
      const crease = Math.min(Math.abs(du - 0.5), Math.abs(dv - 0.5)) ;
      const pillow = Math.min(1, d / 0.36);
      h[y * size + x] = Math.sqrt(pillow) * 0.9 - Math.exp(-((Math.min(crease, 0.5 - crease) / 0.03) ** 2)) * 0.12 * pillow;
    }
  }
  return heightToNormal(h, size, size, 9);
}

/** the back room's carpet: deep plum with a faint gold lattice */
export function carpetTexture(): Texture {
  const S = 256;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = "#24102e";
  ctx.fillRect(0, 0, S, S);
  const r = rng(21);
  const img = ctx.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const k = 0.85 + r() * 0.3;
    img.data[i] *= k;
    img.data[i + 1] *= k;
    img.data[i + 2] *= k;
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = "rgba(196,150,70,0.32)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(S / 2, 0);
  ctx.lineTo(S, S / 2);
  ctx.lineTo(S / 2, S);
  ctx.lineTo(0, S / 2);
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = "rgba(196,150,70,0.4)";
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  return tex(c, true);
}

/* ── v0.6 brand prints ──────────────────────────────────────────────────────────────────── */

/** the font drawTextPrint uses (marks.ts), for measuring a lockup before drawing it */
const PRINT_FONT = (size: number, weight = 900) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;

function heart(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, fill: string) {
  const s = w / 16;
  ctx.save();
  ctx.translate(cx - w / 2, cy - (14 * s) / 2);
  ctx.scale(s, s);
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(HEART_PATH));
  ctx.restore();
}

/** text centred at (cx, cy), `size` px high: drawTextPrint with a box that yields exactly that size */
function printAt(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, color: string) {
  const h = size / 0.6;
  const w = (size * Math.max(3, text.length * 0.62)) / 0.92 + 1;
  drawTextPrint(ctx, text, cx - w / 2, cy - h / 2, w, h, color, 900);
}

/**
 * The headband's print (shared by both fighters): a white terry band with Simp-pink edges and
 * SIMPCULT in deep ink. u runs once round the head (u = 0.5 the forehead, u = 0 / 1 the back),
 * v up the band. SIMPCULT is printed three times, centred on each temple (u = 0.5 ± HEADBAND_TEMPLE,
 * where the main cameras see a fighter: they stand side-on, turned ~25° to the camera) and on the
 * back of the head; the forehead between the brows carries the house heart.
 */
export const HEADBAND_TEMPLE = 80 / 360;
export function headbandTexture(): Texture {
  const W = 1024;
  const H = 64;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = "#f7f3f8";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = BRAND.simpPink;
  ctx.fillRect(0, 0, W, 6);
  ctx.fillRect(0, H - 6, W, 6);
  // as big as the band takes (the pink edges leave 52 px): each copy spans ~77° of the head
  const size = 40;
  for (const u of [0.5 - HEADBAND_TEMPLE, 0.5 + HEADBAND_TEMPLE, 0, 1]) printAt(ctx, "SIMPCULT", u * W, H / 2 + 1, size, BRAND.simpInk);
  heart(ctx, W / 2, H / 2, 26, BRAND.simpPink);
  const t = tex(c, true, false);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * One MONAD x SIMPCULT lockup row (W × H): ink ground, Simp-pink pinstripes top and bottom, the
 * Monad mark (the placeholder badge until the official logo lands in marks.ts), a bold white "x"
 * near the name's size (it must read as "x", not get lost by the heart), then the house heart
 * tucked against SIMPCULT in white. Drawn upright with its top at y0.
 */
function lockupRow(ctx: CanvasRenderingContext2D, y0: number, W: number, H: number) {
  ctx.fillStyle = "#130a1b";
  ctx.fillRect(0, y0, W, H);
  ctx.fillStyle = BRAND.simpPink;
  ctx.fillRect(0, y0 + H * 0.05, W, H * 0.025);
  ctx.fillRect(0, y0 + H * 0.925, W, H * 0.025);
  const k = H / 128;
  const badgeW = 220 * k;
  const badgeH = 74 * k;
  const xSize = 52 * k;
  const heartW = 44 * k;
  const nameSize = 58 * k;
  ctx.font = PRINT_FONT(nameSize);
  const nameW = ctx.measureText("SIMPCULT").width;
  ctx.font = PRINT_FONT(xSize);
  const xW = ctx.measureText("x").width;
  const gap = 28 * k;
  const total = badgeW + gap + xW + gap + heartW + gap * 0.3 + nameW;
  let x = (W - total) / 2;
  const cy = y0 + H / 2;
  drawMonadMark(ctx, x, cy - badgeH / 2, badgeW, badgeH);
  x += badgeW + gap;
  printAt(ctx, "x", x + xW / 2, cy - 3 * k, xSize, "#ffffff");
  x += xW + gap;
  heart(ctx, x + heartW / 2, cy, heartW, BRAND.simpPink);
  x += heartW + gap * 0.3;
  printAt(ctx, "SIMPCULT", x + nameW / 2, cy + 1, nameSize, "#ffffff");
}

/**
 * The pit's MONAD x SIMPCULT print (1024 × 256): the top half is the lockup upright, the bottom
 * half the same lockup turned 180°. A rail sleeve wraps the whole height round its tube (v = 1 −
 * angle / 2π from the top), so the upright row faces out of the pit and the turned row faces in,
 * and both read the right way up from their side. A wall banner uses the top half only.
 */
export function lockupTexture(): Texture {
  const W = 1024;
  const H = 128;
  const { c, ctx } = canvas(W, H * 2);
  lockupRow(ctx, 0, W, H);
  ctx.save();
  ctx.translate(W, H * 2);
  ctx.rotate(Math.PI);
  lockupRow(ctx, 0, W, H);
  ctx.restore();
  const t = tex(c, true, false);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * The corner pads (512 × 128): two cells, each one full turn round a pad (u = 0.5 the side that
 * faces the pit, u = 0 / 1 the outside): the Monad mark, and the house heart over SIMPCULT. The
 * posts alternate them.
 */
export function padTexture(): Texture {
  const C = 256;
  const H = 128;
  const { c, ctx } = canvas(C * 2, H);
  for (let cell = 0; cell < 2; cell++) {
    const x0 = cell * C;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, C, H);
    ctx.clip();
    ctx.fillStyle = "#130a1b";
    ctx.fillRect(x0, 0, C, H);
    ctx.fillStyle = BRAND.simpPink;
    ctx.fillRect(x0, 5, C, 4);
    ctx.fillRect(x0, H - 9, C, 4);
    for (const u of [0, 0.5, 1]) {
      const cx = x0 + u * C;
      if (cell === 0) drawMonadMark(ctx, cx - 58, H / 2 - 30, 116, 60);
      else {
        heart(ctx, cx, H / 2 - 16, 46, BRAND.simpPink);
        printAt(ctx, "SIMPCULT", cx, H / 2 + 28, 19, "#ffffff");
      }
    }
    ctx.restore();
  }
  const t = tex(c, true, false);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}
