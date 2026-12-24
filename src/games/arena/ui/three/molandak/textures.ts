/**
 * Molandak Derby textures, drawn in code (no image files): the dirt and the turf, the sky, the
 * saddle cloths and number tags, the "YOUR PICK" chevron, the tote board, the checkered line, the
 * place medallions, the neon lettering, the photo-finish print and a soft dot for dust and contact
 * shadows. All small; every creator returns textures the caller owns and disposes.
 */
import { CanvasTexture, LinearFilter, RepeatWrapping, SRGBColorSpace, NoColorSpace } from "three";
import { loadSignFont } from "@/casino/scene/textures";
import { BRAND, HEART_PATH, drawTextPrint } from "@/lib/brand/marks";
import { calloutFont, repaintOnFaces, uiFont } from "../crowd/faces";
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

/**
 * Saddle cloths, one cell (256 × 128) per lane, side by side: satin in the lane's accent colour,
 * a hem in its body colour under a gold piping (printed SIMPCULT since v0.6), and the lane number
 * on an ivory roundel on each flank, upright when seen from that side (see clothGeometry for the UV
 * layout).
 */
export function clothAtlas(silks: readonly Silks[]) {
  const CW = 256;
  const CH = 128;
  /** the hem strip's width (px; v0.6: 26, was 22, to carry SIMPCULT) */
  const HEM = 26;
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
      ctx.fillRect(x0, 0, HEM, CH);
      ctx.fillRect(x0 + CW - HEM, 0, HEM, CH);
      ctx.fillStyle = "#e9bf5a";
      ctx.fillRect(x0 + HEM, 0, 4, CH);
      ctx.fillRect(x0 + CW - HEM - 4, 0, 4, CH);
      // v0.6: SIMPCULT along each hem (the cloth's lower edge on the flank), turned like the number so
      // it reads head → tail on the near side (left panel) and tail → head on the far side, always
      // left to right; ivory with a dark edge so it reads on any silks
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(x0 + (side < 0 ? HEM / 2 : CW - HEM / 2), CH / 2);
        ctx.rotate(side < 0 ? Math.PI / 2 : -Math.PI / 2);
        ctx.shadowColor = "rgba(14,4,22,0.85)";
        ctx.shadowBlur = 2.5;
        drawTextPrint(ctx, "SIMPCULT", -CH / 2 + 4, -HEM / 2, CH - 8, HEM, "#fbf6ec", 900);
        ctx.restore();
      }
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
        ctx.font = calloutFont(50);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(k + 1), 0, 3);
        ctx.restore();
      }
    }
  };
  draw();
  const t = tex(c);
  repaintOnFaces(t, draw);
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
  const draw = () => {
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
      ctx.font = calloutFont(62);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(k + 1), cx, cy + 4);
    }
  };
  draw();
  const t = tex(c);
  repaintOnFaces(t, draw);
  return t;
}

/* ── your pick ─────────────────────────────────────────────────────────────────────────── */

/**
 * The "YOUR PICK" chevron that floats over each runner you back (640 × 200: a pill and a pointer
 * under it, its tip at the bottom centre). The lead pick is solid gold with plum letters; the
 * others plum with gold letters and a gold edge.
 */
export function pickLabel(lead: boolean) {
  const W = 640;
  const H = 200;
  const { c, ctx } = canvas(W, H);
  const draw = () => {
    ctx.clearRect(0, 0, W, H);
    const x0 = 18;
    const x1 = W - 18;
    const y0 = 12;
    const y1 = 138;
    const r = (y1 - y0) / 2;
    const shape = () => {
      ctx.beginPath();
      ctx.moveTo(x0 + r, y0);
      ctx.lineTo(x1 - r, y0);
      ctx.arc(x1 - r, y0 + r, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(W / 2 + 40, y1);
      ctx.lineTo(W / 2, H - 6);
      ctx.lineTo(W / 2 - 40, y1);
      ctx.lineTo(x0 + r, y1);
      ctx.arc(x0 + r, y0 + r, r, Math.PI / 2, (Math.PI * 3) / 2);
      ctx.closePath();
    };
    // a dark halo so it reads over the floodlit dirt and the sky alike
    ctx.save();
    ctx.shadowColor = "rgba(10, 4, 18, 0.85)";
    ctx.shadowBlur = 14;
    shape();
    ctx.fillStyle = "rgba(10, 4, 18, 0.6)";
    ctx.fill();
    ctx.restore();
    shape();
    if (lead) {
      const g = ctx.createLinearGradient(0, y0, 0, H);
      g.addColorStop(0, "#fff0b0");
      g.addColorStop(0.5, "#ffcf5a");
      g.addColorStop(1, "#e9a62e");
      ctx.fillStyle = g;
    } else ctx.fillStyle = "#2a0f3a";
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = lead ? "#fff6dc" : "#ffcf6e";
    ctx.lineJoin = "round";
    ctx.stroke();
    const text = "YOUR PICK";
    let size = 84;
    ctx.font = calloutFont(size);
    while (size > 40 && ctx.measureText(text).width > x1 - x0 - 2 * r * 0.55) {
      size -= 2;
      ctx.font = calloutFont(size);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = lead ? "#2a0f3a" : "#ffd36e";
    ctx.fillText(text, W / 2, (y0 + y1) / 2 + 4);
  };
  draw();
  return { canvas: c, aspect: W / H, draw };
}

/* ── the tote board ────────────────────────────────────────────────────────────────────── */

/**
 * The infield tote board (1024 × 512): the title, the lap (or PHOTO, lit amber) and the running
 * order with each lane's colours, in two columns: up to six runners in rows of three, a bigger
 * field in rows of five. `draw` repaints it (call only when something on it changes).
 */
export function toteBoard() {
  const W = 1024;
  const H = 512;
  const { c, ctx } = canvas(W, H);
  const t = tex(c);
  /** `undecided`: the first rows are the runners in a photo still being judged (no place, nobody lit) */
  const draw = (title: string, lap: string, rows: { lane: number; name: string; accent: string; body: string }[], photo = false, undecided = 0) => {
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
    if (photo) {
      // the PHOTO lamp: amber, boxed
      ctx.font = calloutFont(56);
      const w = ctx.measureText(lap).width + 36;
      ctx.fillStyle = "#ffb43a";
      ctx.fillRect(W - 36 - w, 20, w, 76);
      ctx.fillStyle = "#1a0b24";
      ctx.fillText(lap, W - 54, 60);
    } else {
      ctx.fillStyle = "#7df3ff";
      ctx.font = calloutFont(54);
      ctx.fillText(lap, W - 36, 58);
    }
    ctx.fillStyle = "#e9bf5a";
    ctx.fillRect(36, 104, W - 72, 4);
    const per = rows.length > 6 ? 5 : 3;
    const rowH = per === 5 ? 74 : 93;
    const k0 = per === 5 ? 0.8 : 1;
    rows.slice(0, per * 2).forEach((r, k) => {
      const col = k < per ? 0 : 1;
      const x = 48 + col * 490;
      const yy = (per === 5 ? 128 : 140) + (k % per) * rowH;
      ctx.textAlign = "left";
      ctx.fillStyle = k === 0 && !undecided ? "#ffe08a" : "#d9c9f5";
      ctx.font = calloutFont(Math.round(44 * k0));
      ctx.fillText(k < undecided ? "–" : `${k + 1}`, x, yy + 22);
      ctx.beginPath();
      ctx.arc(x + 88 * k0 + (per === 5 ? 6 : 0), yy + 22, 30 * k0, 0, Math.PI * 2);
      ctx.fillStyle = r.accent;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = r.body;
      ctx.stroke();
      ctx.fillStyle = inkFor(r.accent);
      ctx.textAlign = "center";
      ctx.font = calloutFont(Math.round(34 * k0));
      ctx.fillText(`${r.lane + 1}`, x + 88 * k0 + (per === 5 ? 6 : 0), yy + 24);
      ctx.textAlign = "left";
      ctx.fillStyle = "#fbf6ec";
      ctx.font = uiFont(Math.round(46 * k0));
      ctx.fillText(r.name.toUpperCase(), x + 136 * k0 + (per === 5 ? 10 : 0), yy + 24);
    });
    t.needsUpdate = true;
  };
  return { map: t, draw };
}

/* ── the photo-finish print ────────────────────────────────────────────────────────────── */

export type PrintRunner = {
  lane: number;
  name: string;
  body: string;
  accent: string;
  /** lengths behind the winner at the line */
  behind: number;
  /** its finishing place (0: the winner), stamped only with the call; absent: its band's index */
  place?: number;
};

/**
 * The photo-finish print (a slit-scan photo of the line, as the judge sees it), drawn into a 2D
 * canvas `w` × `h` CSS px at `dpr`: one band per runner, top to bottom in the order given (the
 * HUD gives lane order, so the bands don't say who won), each a side-on Molandak in its silks
 * heading right, its nose `behind` lengths short of the line (a length is about a body), on a
 * sepia print with the scan's fine streaks and the red finish line. `develop` 0..1 wipes the
 * picture in from the line outward; `call` stamps each band's place and the margin once the judge
 * has called it.
 */
export function drawPhotoPrint(c: HTMLCanvasElement, w: number, h: number, dpr: number, runners: readonly PrintRunner[], develop: number, call: string | null) {
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // the print
  ctx.fillStyle = "#e9dcc0";
  ctx.fillRect(0, 0, w, h);
  const r = rng(Math.round(runners.reduce((a, x) => a + x.lane * 7 + x.behind * 1000, 3)));
  ctx.globalAlpha = 0.16;
  for (let x = 0; x < w; x += 2) {
    ctx.fillStyle = r() < 0.5 ? "#8a7550" : "#fff8e6";
    ctx.fillRect(x, 0, 1, h);
  }
  ctx.globalAlpha = 1;
  const lineX = w * 0.7;
  // a length on the print: about a quarter of it, so a short head is a few px and a neck plain
  const L = Math.min(w * 0.27, 150);
  const n = runners.length;
  const top = 6;
  const band = (h - top - 6) / Math.max(2, n);
  runners.forEach((ru, k) => {
    const cy = top + band * (k + 0.55);
    const nose = lineX - ru.behind * L;
    const bl = L * 0.82;
    const bh = Math.min(band * 0.62, bl * 0.42);
    const bx = nose - bl * 0.6;
    // legs (a stride, frozen by the scan)
    ctx.strokeStyle = "#3a2a1c";
    ctx.lineWidth = Math.max(1.5, bh * 0.12);
    ctx.lineCap = "round";
    for (const [dx, a] of [
      [0.18, 0.5],
      [0.3, -0.35],
      [-0.28, 0.4],
      [-0.4, -0.45],
    ] as const) {
      const x = bx + dx * bl;
      ctx.beginPath();
      ctx.moveTo(x, cy + bh * 0.2);
      ctx.lineTo(x + Math.sin(a) * bh * 0.55, cy + bh * 0.2 + Math.cos(a) * bh * 0.55);
      ctx.stroke();
    }
    // quills along the back
    ctx.fillStyle = "#3b2a33";
    for (let q = 0; q < 9; q++) {
      const u = -0.42 + q * 0.085;
      const x = bx + u * bl;
      const yb = cy - bh * 0.42 * Math.sqrt(Math.max(0, 1 - (u / 0.5) ** 2));
      ctx.beginPath();
      ctx.moveTo(x - bh * 0.1, yb + 2);
      ctx.lineTo(x - bh * 0.42, yb - bh * 0.34);
      ctx.lineTo(x + bh * 0.08, yb + 1);
      ctx.fill();
    }
    // the body in its colour, the saddle cloth in the accent with the number
    ctx.fillStyle = ru.body;
    ctx.beginPath();
    ctx.ellipse(bx, cy, bl * 0.5, bh * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // head and snout: the nose is the point on the line
    ctx.beginPath();
    ctx.ellipse(nose - bl * 0.17, cy - bh * 0.12, bl * 0.16, bh * 0.36, -0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(nose - bl * 0.12, cy - bh * 0.3);
    ctx.lineTo(nose, cy - bh * 0.02);
    ctx.lineTo(nose - bl * 0.12, cy + bh * 0.12);
    ctx.fill();
    ctx.fillStyle = "#1a0b24";
    ctx.beginPath();
    ctx.arc(nose - bl * 0.01, cy - bh * 0.03, Math.max(1.2, bh * 0.07), 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(nose - bl * 0.2, cy - bh * 0.22, Math.max(1, bh * 0.06), 0, Math.PI * 2);
    ctx.fill();
    // ear
    ctx.fillStyle = ru.body;
    ctx.beginPath();
    ctx.ellipse(nose - bl * 0.26, cy - bh * 0.48, bh * 0.1, bh * 0.2, -0.4, 0, Math.PI * 2);
    ctx.fill();
    const cw = bl * 0.34;
    const ch = bh * 0.62;
    ctx.fillStyle = ru.accent;
    ctx.fillRect(bx - cw * 0.6, cy - ch * 0.5, cw, ch);
    ctx.fillStyle = "#e9bf5a";
    ctx.fillRect(bx - cw * 0.6, cy - ch * 0.5, cw, Math.max(1, ch * 0.1));
    ctx.fillStyle = inkFor(ru.accent);
    ctx.font = calloutFont(Math.max(8, Math.round(ch * 0.66)));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(ru.lane + 1), bx - cw * 0.1, cy + 1);
  });
  // the sepia wash over everything (it's a print), then the line
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = "rgba(220, 196, 150, 0.55)";
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#d8203f";
  ctx.fillRect(lineX - 1, 0, 2, h);
  // labels: place and name at the left of each band (the places once it's called)
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const fs = Math.max(9, Math.min(13, band * 0.36));
  runners.forEach((ru, k) => {
    const cy = top + band * (k + 0.55);
    const pl = ru.place ?? k;
    ctx.font = uiFont(fs, 700);
    const label = `${call ? `${pl + 1}${pl === 0 ? "st" : pl === 1 ? "nd" : pl === 2 ? "rd" : "th"} · ` : ""}${ru.lane + 1} ${ru.name.toUpperCase()}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = call && pl === 0 ? "rgba(255, 207, 110, 0.95)" : "rgba(26, 11, 36, 0.78)";
    ctx.fillRect(4, cy - fs * 0.75, tw + 10, fs * 1.5);
    ctx.fillStyle = call && pl === 0 ? "#2a0f3a" : "#fbf6ec";
    ctx.fillText(label, 9, cy + 0.5);
  });
  // the judge's call, stamped on the right
  if (call) {
    ctx.font = uiFont(Math.max(10, Math.min(15, h * 0.16)), 800);
    ctx.textAlign = "right";
    const tw = ctx.measureText(call).width;
    ctx.fillStyle = "rgba(216, 32, 63, 0.92)";
    ctx.fillRect(w - tw - 16, h - Math.max(10, h * 0.16) * 1.7 - 4, tw + 12, Math.max(10, h * 0.16) * 1.7);
    ctx.fillStyle = "#fff";
    ctx.fillText(call, w - 10, h - Math.max(10, h * 0.16) * 0.85 - 4);
  }
  // still developing: the picture comes in from the line outward
  if (develop < 1) {
    const reach = develop * Math.max(lineX, w - lineX);
    ctx.fillStyle = "#1a0b24";
    ctx.fillRect(0, 0, Math.max(0, lineX - reach), h);
    ctx.fillRect(lineX + reach, 0, Math.max(0, w - lineX - reach), h);
    ctx.fillStyle = "rgba(255, 240, 200, 0.9)";
    ctx.fillRect(lineX - reach - 1, 0, 2, h);
    ctx.fillRect(lineX + reach - 1, 0, 2, h);
  }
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

/* ── v0.6: the SIMPCULT cap band ────────────────────────────────────────────────────────── */

/** where the cap band's SIMPCULT copies sit (u: 0.25 the right side, 0.5 the peak, 0.75 the left; character.ts capBandGeometry) */
export const CAP_BAND_COPIES = [0.25, 0.5, 0.75] as const;

/**
 * The band round every runner's jockey cap (one texture for the whole field): white with
 * Simp-pink edges, SIMPCULT in deep ink on both sides and over the peak, the heart at the back.
 */
export function capBandTexture() {
  const W = 1024;
  const H = 64;
  const { c, ctx } = canvas(W, H);
  const draw = () => {
    ctx.fillStyle = "#f7f3f8";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = BRAND.simpPink;
    ctx.fillRect(0, 0, W, 6);
    ctx.fillRect(0, H - 6, W, 6);
    const size = 36;
    const bw = (size * 8 * 0.62) / 0.92 + 1;
    const bh = size / 0.6;
    for (const u of CAP_BAND_COPIES) drawTextPrint(ctx, "SIMPCULT", u * W - bw / 2, H / 2 + 1 - bh / 2, bw, bh, BRAND.simpInk, 900);
    // the heart at the back of the cap, split across the seam (u = 0 / 1)
    const hw = 26;
    const s = hw / 16;
    for (const cx of [0, W]) {
      ctx.save();
      ctx.translate(cx - hw / 2, H / 2 - (14 * s) / 2);
      ctx.scale(s, s);
      ctx.fillStyle = BRAND.simpPink;
      ctx.fill(new Path2D(HEART_PATH));
      ctx.restore();
    }
  };
  draw();
  const t = tex(c);
  repaintOnFaces(t, draw);
  return t;
}
