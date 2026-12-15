/**
 * Molandak Derby textures, drawn in code (no image files): the felt, the pool-ball rides, the
 * checkered line, the painted lane numbers, the place medallions, the neon plaque and a soft
 * dot for dust and contact shadows. All small; every creator returns textures the caller owns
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

/* ── felt ──────────────────────────────────────────────────────────────────────────────── */

/**
 * The track felt, one tile covering all six lanes across and 2 m along: alternate lanes a shade
 * apart (like mown turf), with a fine fibre grain. Plus a matching bump map of the grain.
 */
export function feltTextures(lanes: number) {
  const W = 256;
  const H = 64 * lanes;
  const { c, ctx } = canvas(W, H);
  const { c: bc, ctx: bctx } = canvas(W, H);
  const img = ctx.createImageData(W, H);
  const bimg = bctx.createImageData(W, H);
  const r = rng(7);
  // fibre: a few octaves of streaky value noise, stretched along the lane
  const grain = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) grain[i] = r();
  const at = (x: number, y: number) => grain[((y + H) % H) * W + ((x + W) % W)];
  for (let y = 0; y < H; y++) {
    const lane = Math.floor(y / 64);
    const edge = Math.min(y % 64, 63 - (y % 64)) / 64; // 0 at the lane line
    for (let x = 0; x < W; x++) {
      const streak = (at(x, y) + at(x - 1, y) + at(x + 1, y) + at(x - 2, y) + at(x + 2, y)) / 5;
      const n = streak * 0.6 + at(x, y) * 0.4;
      const i = (y * W + x) * 4;
      const shade = (lane % 2 ? 1.0 : 0.88) * (0.9 + 0.1 * Math.min(1, edge * 8));
      const k = shade * (0.86 + n * 0.22);
      img.data[i] = 38 * k;
      img.data[i + 1] = 12 * k;
      img.data[i + 2] = 66 * k;
      img.data[i + 3] = 255;
      const b = 128 + (n - 0.5) * 160;
      bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = b;
      bimg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bimg, 0, 0);
  const map = tex(c);
  const bump = tex(bc, false);
  for (const t of [map, bump]) {
    t.wrapS = t.wrapT = RepeatWrapping;
  }
  return { map, bump };
}

/* ── the rides ─────────────────────────────────────────────────────────────────────────── */

/**
 * A solid pool ball in the racer's accent colour (equirect, sphere UVs): ivory roundels with the
 * lane number on both sides (facing ±z, so it spins in place toward the camera as it rolls), a
 * thin gold ring around each, and a band of the racer's body colour round the equator.
 */
export function ballTexture(accent: string, body: string, num: number) {
  const W = 512;
  const H = 256;
  const { c, ctx } = canvas(W, H);
  const draw = () => {
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, W, H);
    // a soft darker band of body colour around the rolling equator (u: 0 → 1 circles the y axis)
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = body;
    ctx.fillRect(0, H * 0.5 - 9, W, 18);
    ctx.globalAlpha = 1;
    for (const u of [0.25, 0.75]) {
      const cx = u * W;
      const cy = H * 0.5;
      // ring scales with the equirect stretch (×1 near the equator)
      ctx.beginPath();
      ctx.ellipse(cx, cy, 50, 50, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#d9a845";
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx, cy, 44, 44, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#f6efe1";
      ctx.fill();
      ctx.fillStyle = "#1a0b24";
      // a heavy face (pool-ball style) so it reads small; 6 and 9 are underlined as on real balls
      ctx.font = `900 60px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(num), cx, cy + 2);
      if (num === 6 || num === 9) ctx.fillRect(cx - 15, cy + 26, 30, 5);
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

/**
 * The lane numbers painted in gold on the felt before the gate: one strip, one number per lane,
 * top of each glyph toward the gate (they read from the front).
 */
export function laneNumberTexture(lanes: number) {
  const C = 128;
  const { c, ctx } = canvas(C, C * lanes);
  const draw = () => {
    ctx.clearRect(0, 0, C, C * lanes);
    for (let i = 0; i < lanes; i++) {
      ctx.save();
      ctx.translate(C / 2, C * i + C / 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = "#e7bf5c";
      ctx.font = `600 92px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), 0, 6);
      ctx.restore();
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
