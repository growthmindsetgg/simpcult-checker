/**
 * Molandak Derby textures, drawn in code (no image files): the dirt and the turf, the sky, the
 * saddle cloths and number tags, the tote board, the checkered line, the place medallions, the
 * neon lettering and a soft dot for dust and contact shadows. All small; every creator returns textures the caller owns
 * and disposes.
 */
import { CanvasTexture, LinearFilter, RepeatWrapping, SRGBColorSpace, NoColorSpace } from "three";
import { loadSignFont } from "@/casino/scene/textures";
import { rng } from "./layout";

const DISPLAY = `"Bodoni Moda Variable", "SimpSignBodoni", Didot, "Bodoni 72", Georgia, serif`;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext("2d")! };
}

function tex(c: HTMLCanvasElement, srgb = true, aniso = 8) {
  const t = new CanvasTexture(c);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** the font the casino's sign uses; textures drawn with the fallback are redrawn once it's in */
export function whenFont(redraw: () => void) {
  let live = true;
  void loadSignFont().then((ok) => {
    if (ok && live) redraw();
  });
  return () => {
    live = false;
  };
}

/* ── ground ────────────────────────────────────────────────────────────────────────────── */

/**
 * The racing surface: groomed sand-and-loam, one tile 4 m along × the track's width across, with
 * harrow lines running along the track and a fine grain. Plus a matching bump map.
 */
export function dirtTextures() {
  const W = 512;
  const H = 256;
  const { c, ctx } = canvas(W, H);
  const { c: bc, ctx: bctx } = canvas(W, H);
  const img = ctx.createImageData(W, H);
  const bimg = bctx.createImageData(W, H);
  const r = rng(11);
  const grain = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) grain[i] = r();
  const at = (x: number, y: number) => grain[((y + H) % H) * W + ((x + W) % W)];
  // harrow furrows: a fixed comb across the track, a touch irregular
  const furrow = new Float32Array(H);
  for (let y = 0; y < H; y++) furrow[y] = 0.5 + 0.5 * Math.sin((y / H) * Math.PI * 2 * 46 + Math.sin(y * 0.13) * 0.8);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const streak = (at(x, y) + at(x - 2, y) + at(x + 2, y) + at(x - 4, y) + at(x + 4, y)) / 5;
      const n = streak * 0.5 + at(x, y) * 0.5;
      const f = furrow[y];
      const k = 0.8 + 0.16 * f + (n - 0.5) * 0.22;
      const i = (y * W + x) * 4;
      img.data[i] = Math.min(255, 168 * k);
      img.data[i + 1] = Math.min(255, 118 * k);
      img.data[i + 2] = Math.min(255, 86 * k);
      img.data[i + 3] = 255;
      const b = 128 + (f - 0.5) * 120 + (n - 0.5) * 70;
      bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = b;
      bimg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bimg, 0, 0);
  const map = tex(c);
  const bump = tex(bc, false);
  for (const t of [map, bump]) t.wrapS = t.wrapT = RepeatWrapping;
  return { map, bump };
}

/** the infield and apron turf: mown stripes (two greens) with a fine blade noise; repeats */
export function turfTexture() {
  const W = 256;
  const { c, ctx } = canvas(W, W);
  const img = ctx.createImageData(W, W);
  const r = rng(5);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const stripe = x < W / 2 ? 1 : 0.84;
      const n = 0.86 + r() * 0.24;
      const i = (y * W + x) * 4;
      img.data[i] = 34 * stripe * n;
      img.data[i + 1] = 96 * stripe * n;
      img.data[i + 2] = 48 * stripe * n;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const t = tex(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/** the night sky for the dome: deep violet at the zenith to a warm plum glow at the horizon */
export function skyTexture() {
  const { c, ctx } = canvas(4, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#07030f");
  g.addColorStop(0.45, "#160a2c");
  g.addColorStop(0.78, "#3a1640");
  g.addColorStop(0.9, "#5a2148");
  g.addColorStop(1, "#1a0a1c");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  return tex(c, true, 1);
}

/* ── silks ─────────────────────────────────────────────────────────────────────────────── */

type Silks = { body: string; accent: string };

/** black or white ink for a fill, by luminance */
function inkFor(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const L = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return L > 150 ? "#1a0b24" : "#ffffff";
}

const NUM_FONT = `900 %px "Arial Black", "Helvetica Neue", Arial, sans-serif`;

/**
 * Saddle cloths, one cell (256 × 128) per lane, side by side: satin in the lane's accent colour,
 * a hem in its body colour under a gold piping, and the lane number on an ivory roundel on each
 * flank, upright when seen from that side (see clothGeometry for the UV layout).
 */
export function clothAtlas(silks: readonly Silks[]) {
  const CW = 256;
  const CH = 128;
  const n = silks.length;
  const { c, ctx } = canvas(CW * n, CH);
  const draw = () => {
    for (let k = 0; k < n; k++) {
      const x0 = k * CW;
      const { body, accent } = silks[k];
      ctx.fillStyle = accent;
      ctx.fillRect(x0, 0, CW, CH);
      // hems (u = 0 and u = 1) in the body colour, gold piping inside them and along the spine
      ctx.fillStyle = body;
      ctx.fillRect(x0, 0, 22, CH);
      ctx.fillRect(x0 + CW - 22, 0, 22, CH);
      ctx.fillStyle = "#e9bf5a";
      ctx.fillRect(x0 + 22, 0, 4, CH);
      ctx.fillRect(x0 + CW - 26, 0, 4, CH);
      ctx.fillRect(x0 + CW / 2 - 3, 0, 6, CH);
      // tail and shoulder edges
      ctx.fillRect(x0, 0, CW, 4);
      ctx.fillRect(x0, CH - 4, CW, 4);
      for (const side of [-1, 1]) {
        const cx = x0 + (side < 0 ? CW * 0.27 : CW * 0.73);
        const cy = CH / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 40, 0, Math.PI * 2);
        ctx.fillStyle = "#e9bf5a";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, 35, 0, Math.PI * 2);
        ctx.fillStyle = "#fbf6ec";
        ctx.fill();
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(side < 0 ? Math.PI / 2 : -Math.PI / 2);
        ctx.fillStyle = "#1a0b24";
        ctx.font = NUM_FONT.replace("%", "50");
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(k + 1), 0, 3);
        ctx.restore();
      }
    }
  };
  draw();
  const t = tex(c);
  return { map: t, stop: () => {} };
}

/**
 * Floating number tags, one cell (128 × 128) per lane: the lane number on a disc of its accent
 * colour, ringed in ivory and gold, so you can find your racer from any shot.
 */
export function tagAtlas(silks: readonly Silks[]) {
  const C = 128;
  const n = silks.length;
  const { c, ctx } = canvas(C * n, C);
  for (let k = 0; k < n; k++) {
    const cx = k * C + C / 2;
    const cy = C / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fillStyle = "#e9bf5a";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 50, 0, Math.PI * 2);
    ctx.fillStyle = "#fbf6ec";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 44, 0, Math.PI * 2);
    ctx.fillStyle = silks[k].accent;
    ctx.fill();
    ctx.fillStyle = inkFor(silks[k].accent);
    ctx.font = NUM_FONT.replace("%", "62");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(k + 1), cx, cy + 4);
  }
  return tex(c);
}

/* ── the tote board ────────────────────────────────────────────────────────────────────── */

/**
 * The infield tote board (1024 × 512): the title, the lap and the running order with each lane's
 * colours. `draw` repaints it (call only when something on it changes).
 */
export function toteBoard() {
  const W = 1024;
  const H = 512;
  const { c, ctx } = canvas(W, H);
  const t = tex(c);
  const draw = (title: string, lap: string, rows: { lane: number; name: string; accent: string; body: string }[]) => {
    ctx.fillStyle = "#0b0614";
    ctx.fillRect(0, 0, W, H);
    // LED dot field
    ctx.fillStyle = "rgba(120, 80, 200, 0.08)";
    for (let y = 6; y < H; y += 12) for (let x = 6; x < W; x += 12) ctx.fillRect(x, y, 4, 4);
    ctx.fillStyle = "#ffcf6b";
    ctx.font = `italic 600 64px ${DISPLAY}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, 36, 56);
    ctx.textAlign = "right";
    ctx.fillStyle = "#7df3ff";
    ctx.font = NUM_FONT.replace("%", "54");
    ctx.fillText(lap, W - 36, 58);
    ctx.fillStyle = "#e9bf5a";
    ctx.fillRect(36, 104, W - 72, 4);
    const rowH = 93;
    rows.slice(0, 6).forEach((r, k) => {
      const col = k < 3 ? 0 : 1;
      const x = 48 + col * 490;
      const yy = 140 + (k % 3) * rowH;
      ctx.textAlign = "left";
      ctx.fillStyle = k === 0 ? "#ffe08a" : "#d9c9f5";
      ctx.font = NUM_FONT.replace("%", "44");
      ctx.fillText(`${k + 1}`, x, yy + 22);
      ctx.beginPath();
      ctx.arc(x + 88, yy + 22, 30, 0, Math.PI * 2);
      ctx.fillStyle = r.accent;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = r.body;
      ctx.stroke();
      ctx.fillStyle = inkFor(r.accent);
      ctx.textAlign = "center";
      ctx.font = NUM_FONT.replace("%", "34");
      ctx.fillText(`${r.lane + 1}`, x + 88, yy + 24);
      ctx.textAlign = "left";
      ctx.fillStyle = "#fbf6ec";
      ctx.font = `600 46px "Helvetica Neue", Arial, sans-serif`;
      ctx.fillText(r.name.toUpperCase(), x + 136, yy + 24);
    });
    t.needsUpdate = true;
  };
  return { map: t, draw };
}

/* ── line, numbers, medallions ─────────────────────────────────────────────────────────── */

/** the finish line: two columns of ivory and black checks */
export function checkerTexture(rows: number) {
  const S = 32;
  const { c, ctx } = canvas(S * 2, S * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < 2; x++) {
      ctx.fillStyle = (x + y) % 2 ? "#0d0712" : "#f3eadb";
      ctx.fillRect(x * S, y * S, S, S);
    }
  const t = tex(c, true, 8);
  t.magFilter = LinearFilter;
  return t;
}

/** checks for the hanging banner (both sides read the same) */
export function bannerTexture(cols: number, rows: number) {
  const S = 32;
  const { c, ctx } = canvas(S * cols, S * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = (x + y) % 2 ? "#0d0712" : "#f3eadb";
      ctx.fillRect(x * S, y * S, S, S);
    }
  return tex(c, true, 8);
}

/** the place medallions in one strip: gold, silver, bronze, then plum with gold numerals */
export function placeAtlas(n: number) {
  const C = 192;
  const { c, ctx } = canvas(C * n, C);
  const faces = [
    ["#fff1b8", "#e2b04a", "#8a5a16", "#2a1405"],
    ["#ffffff", "#c9cbd6", "#6d7088", "#1b1c28"],
    ["#ffd6b0", "#c47a3c", "#6b3414", "#240f05"],
  ];
  const plum = ["#6b3d8f", "#3d1a5c", "#1c0a2c", "#f0cc75"];
  const suffix = (k: number) => (k === 1 ? "st" : k === 2 ? "nd" : k === 3 ? "rd" : "th");
  const draw = () => {
    ctx.clearRect(0, 0, C * n, C);
    for (let i = 0; i < n; i++) {
      const [hi, mid, lo, ink] = faces[i] ?? plum;
      const cx = C * i + C / 2;
      const cy = C / 2;
      const g = ctx.createRadialGradient(cx - 26, cy - 30, 8, cx, cy, C * 0.47);
      g.addColorStop(0, hi);
      g.addColorStop(0.55, mid);
      g.addColorStop(1, lo);
      ctx.beginPath();
      ctx.arc(cx, cy, C * 0.46, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = i < 3 ? "rgba(255,255,255,0.55)" : "#d9a845";
      ctx.beginPath();
      ctx.arc(cx, cy, C * 0.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `700 92px ${DISPLAY}`;
      ctx.fillText(String(i + 1), cx - 12, cy + 6);
      ctx.font = `600 34px ${DISPLAY}`;
      ctx.fillText(suffix(i + 1), cx + 34, cy - 18);
    }
  };
  draw();
  const t = tex(c);
  const stop = whenFont(() => {
    draw();
    t.needsUpdate = true;
  });
  return { map: t, stop };
}

/** a soft round dot (alpha in all channels): dust, sparkles and contact shadows */
export function softDot() {
  const S = 64;
  const { c, ctx } = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.7)");
  g.addColorStop(0.55, "rgba(255,255,255,0.25)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return tex(c, false, 1);
}

/* ── neon lettering ────────────────────────────────────────────────────────────────────── */

/**
 * Neon words as two layers (as the casino sign does): `core`, the tube, drawn at high gain so
 * it blooms; `halo`, the light on the air, added under the bloom threshold.
 */
export function neonText(text: string, color: string, italic = true) {
  const W = 1024;
  const H = 192;
  const core = canvas(W, H);
  const halo = canvas(W, H);
  const draw = () => {
    for (const [layer, { ctx }] of [
      ["core", core],
      ["halo", halo],
    ] as const) {
      ctx.clearRect(0, 0, W, H);
      ctx.font = `${italic ? "italic " : ""}600 118px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (layer === "halo") {
        ctx.shadowColor = color;
        ctx.shadowBlur = 38;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.85;
        ctx.fillText(text, W / 2, H / 2 + 6);
        ctx.shadowBlur = 14;
        ctx.fillText(text, W / 2, H / 2 + 6);
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      } else {
        ctx.lineJoin = "round";
        ctx.lineWidth = 7;
        ctx.strokeStyle = color;
        ctx.strokeText(text, W / 2, H / 2 + 6);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#fff4fb";
        ctx.strokeText(text, W / 2, H / 2 + 6);
      }
    }
  };
  draw();
  const tc = tex(core.c);
  const th = tex(halo.c);
  const stop = whenFont(() => {
    draw();
    tc.needsUpdate = true;
    th.needsUpdate = true;
  });
  return { core: tc, halo: th, aspect: W / H, stop };
}
