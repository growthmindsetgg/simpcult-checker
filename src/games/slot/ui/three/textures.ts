"use client";

/**
 * Canvas-drawn signage for the cabinet: the topper's neon sign and the belly
 * glass. Local fonts only (Bodoni Moda from @fontsource, loaded before we
 * draw); nothing comes from a CDN.
 */

const DISPLAY = '"Bodoni Moda Variable", "Bodoni 72", Didot, Georgia, serif';

/**
 * Resolves once Bodoni is usable, or after 2.5 s with a system serif standing in; never rejects.
 * One family only, "Bodoni Moda Variable" (the @fontsource files Cabinet3D imports): its upright and
 * italic latin files are fetched once and the promise is shared by every later mount.
 */
let fontsP: Promise<void> | null = null;
export function fontsReady(): Promise<void> {
  fontsP ??= (async () => {
    try {
      await Promise.race([
        Promise.all([
          document.fonts.load(`italic 600 64px "Bodoni Moda Variable"`),
          document.fonts.load(`600 64px "Bodoni Moda Variable"`),
        ]),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch {
      /* fall back to a system serif */
    }
  })();
  return fontsP;
}

/**
 * The neon sign. The canvas holds a luminance mask (white core, soft glow);
 * the material tints it pink and pushes it past 1.0 so bloom picks it up.
 */
export function drawSign(c: HTMLCanvasElement) {
  c.width = 1024;
  c.height = 320;
  const g = c.getContext("2d");
  if (!g) return;
  g.clearRect(0, 0, c.width, c.height);
  g.textAlign = "center";
  g.textBaseline = "middle";
  const x = c.width / 2;
  const y = c.height / 2 + 6;
  g.font = `italic 600 150px ${DISPLAY}`;
  const fit = Math.min(1, (c.width * 0.9) / g.measureText("Simp Machine").width);
  g.font = `italic 600 ${Math.round(150 * fit)}px ${DISPLAY}`;
  g.lineJoin = "round";
  g.lineCap = "round";

  // outer glow (tube light spilling), then the tube, then the hot core
  g.shadowColor = "rgba(255,255,255,0.9)";
  g.shadowBlur = 28;
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 16;
  g.strokeText("Simp Machine", x, y);
  g.shadowBlur = 10;
  g.strokeStyle = "rgba(255,255,255,0.75)";
  g.lineWidth = 7;
  g.strokeText("Simp Machine", x, y);
  g.shadowBlur = 0;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 2.5;
  g.strokeText("Simp Machine", x, y);
}

/** The belly glass: printed art behind glass, softly backlit. */
export function drawBelly(c: HTMLCanvasElement) {
  c.width = 1024;
  c.height = 480;
  const g = c.getContext("2d");
  if (!g) return;
  const W = c.width;
  const H = c.height;

  const bg = g.createRadialGradient(W / 2, H * 0.55, 20, W / 2, H * 0.55, W * 0.62);
  bg.addColorStop(0, "#4a1236");
  bg.addColorStop(0.6, "#2a0b1f");
  bg.addColorStop(1, "#14050f");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // deco sunburst from the bottom centre
  g.save();
  g.translate(W / 2, H * 1.02);
  for (let i = 0; i < 25; i++) {
    const a = -Math.PI + (i / 24) * Math.PI;
    g.rotate(0);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.cos(a - 0.03) * W, Math.sin(a - 0.03) * W);
    g.lineTo(Math.cos(a + 0.03) * W, Math.sin(a + 0.03) * W);
    g.closePath();
    g.fillStyle = i % 2 ? "rgba(217,168,69,0.07)" : "rgba(217,168,69,0.035)";
    g.fill();
  }
  g.restore();

  // double gold border with stepped deco corners
  const gold = g.createLinearGradient(0, 0, W, H);
  gold.addColorStop(0, "#f6dc95");
  gold.addColorStop(0.5, "#d9a845");
  gold.addColorStop(1, "#7a5418");
  g.strokeStyle = gold;
  g.lineWidth = 6;
  g.strokeRect(18, 18, W - 36, H - 36);
  g.lineWidth = 2;
  g.strokeRect(34, 34, W - 68, H - 68);
  g.fillStyle = gold;
  for (const [cx, cy] of [
    [34, 34],
    [W - 34, 34],
    [34, H - 34],
    [W - 34, H - 34],
  ]) {
    g.save();
    g.translate(cx, cy);
    g.rotate(Math.PI / 4);
    g.fillRect(-9, -9, 18, 18);
    g.restore();
  }

  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.fillStyle = gold;
  g.font = `600 30px ${DISPLAY}`;
  spaced(g, "PAYS ON FIVE LINES", W / 2, 118, 9);

  g.font = `italic 600 92px ${DISPLAY}`;
  g.fillStyle = "#f1e4cc";
  g.fillText("devotion, returned", W / 2, 236);

  g.strokeStyle = "rgba(217,168,69,0.8)";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(W / 2 - 230, 278);
  g.lineTo(W / 2 - 18, 278);
  g.moveTo(W / 2 + 18, 278);
  g.lineTo(W / 2 + 230, 278);
  g.stroke();
  g.save();
  g.translate(W / 2, 278);
  g.rotate(Math.PI / 4);
  g.fillStyle = gold;
  g.fillRect(-6, -6, 12, 12);
  g.restore();

  g.fillStyle = gold;
  g.font = `600 34px ${DISPLAY}`;
  g.fillText("SIMP  250×     ·     MONAD  100×     ·     FACES  40×", W / 2, 352);
  g.font = `italic 500 28px ${DISPLAY}`;
  g.fillStyle = "rgba(241,228,204,0.7)";
  g.fillText("every spin settled on the server, every spin checkable", W / 2, 408);
}

function spaced(g: CanvasRenderingContext2D, text: string, x: number, y: number, track: number) {
  const chars = [...text];
  const widths = chars.map((ch) => g.measureText(ch).width + track);
  const total = widths.reduce((a, b) => a + b, 0) - track;
  let cx = x - total / 2;
  g.textAlign = "left";
  chars.forEach((ch, i) => {
    g.fillText(ch, cx, y);
    cx += widths[i];
  });
  g.textAlign = "center";
}

type Canvas2D = HTMLCanvasElement | OffscreenCanvas;
/** a 2D canvas off the DOM where the browser has OffscreenCanvas (CanvasTexture takes either) */
function canvas2d(w: number, h: number): Canvas2D {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * The metal's finish map, drawn once per page load and shared by every mount (256 px, ~6 ms).
 * Green, read by three as a multiplier on material.roughness at the texture's tiling: a mid-grey
 * ground and fine horizontal polishing streaks in two weights (the tiled micro-finish). Blue, read
 * by the cabinet's shader patch at a much coarser tiling (see `shine`): a tileable field of soft
 * smudges and a few fingerprint whorls (0 = clean). Uniform roughness is what makes metal look
 * rendered; the streaks break every highlight up a little, the smudges break it up across a part.
 */
let finish: Canvas2D | null = null;
export function metalFinishCanvas(): Canvas2D {
  if (finish) return finish;
  const S = 256;
  // deterministic noise, so every load looks the same
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const streaks = canvas2d(S, S);
  const g = streaks.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  const smudges = canvas2d(S, S);
  const h = smudges.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  const out = canvas2d(S, S);
  const o = out.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g || !h || !o) return (finish = out);

  g.fillStyle = "rgb(150,150,150)";
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) {
    const y = rnd() * S;
    const light = rnd() > 0.5;
    g.strokeStyle = light ? `rgba(196,196,196,${0.06 + rnd() * 0.14})` : `rgba(104,104,104,${0.05 + rnd() * 0.12})`;
    g.lineWidth = rnd() > 0.85 ? 1.4 : 0.55;
    const x = rnd() * S;
    const len = 30 + rnd() * 170;
    const dy = (rnd() - 0.5) * 1.2;
    for (const ox of [0, -S]) {
      // wrap so the tile repeats without a seam
      g.beginPath();
      g.moveTo(x + ox, y);
      g.lineTo(x + len + ox, y + dy);
      g.stroke();
    }
  }

  h.fillStyle = "#000";
  h.fillRect(0, 0, S, S);
  // every mark is drawn at its 3x3 wrapped copies, so the field tiles
  const wrapped = (x: number, y: number, r: number, draw: (x: number, y: number) => void) => {
    for (const ox of [-S, 0, S])
      for (const oy of [-S, 0, S]) if (x + ox + r > 0 && x + ox - r < S && y + oy + r > 0 && y + oy - r < S) draw(x + ox, y + oy);
  };
  for (let i = 0; i < 9; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 16 + rnd() * 38;
    const a = 0.35 + rnd() * 0.4;
    wrapped(x, y, r, (cx, cy) => {
      const rg = h.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, `rgba(255,255,255,${a})`);
      rg.addColorStop(1, "rgba(255,255,255,0)");
      h.fillStyle = rg;
      h.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    });
  }
  // fingerprints: tight elliptical ridges, faint
  for (let i = 0; i < 4; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rot = rnd() * Math.PI;
    wrapped(x, y, 22, (cx, cy) => {
      h.save();
      h.translate(cx, cy);
      h.rotate(rot);
      h.strokeStyle = "rgba(255,255,255,0.32)";
      h.lineWidth = 0.9;
      for (let k = 2; k < 20; k += 2.2) {
        h.beginPath();
        h.ellipse(0, 0, k * 0.72, k, 0, 0.3, Math.PI * 2 - 0.5);
        h.stroke();
      }
      h.restore();
    });
  }

  const gs = g.getImageData(0, 0, S, S).data;
  const hs = h.getImageData(0, 0, S, S).data;
  const img = o.createImageData(S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 255;
    img.data[i + 1] = gs[i];
    img.data[i + 2] = hs[i];
    img.data[i + 3] = 255;
  }
  o.putImageData(img, 0, 0);
  return (finish = out);
}

/**
 * The soft contact shadow under the cabinet: a rounded-rect falloff in alpha, darkest at the
 * plinth's footprint, gone ~15 cm out. Drawn once per page load, 128 px.
 */
let contact: Canvas2D | null = null;
export function contactShadowCanvas(): Canvas2D {
  if (contact) return contact;
  const S = 128;
  const c = canvas2d(S, S);
  const g = c.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) return (contact = c);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      // distance outside an inner rounded rect (the footprint), in texels
      const dx = Math.max(Math.abs(x + 0.5 - S / 2) - S * 0.3, 0);
      const dy = Math.max(Math.abs(y + 0.5 - S / 2) - S * 0.27, 0);
      const d = Math.hypot(dx, dy) / (S * 0.2);
      const a = Math.pow(Math.max(0, 1 - d), 2.2);
      img.data[(y * S + x) * 4 + 3] = Math.round(a * 255);
    }
  g.putImageData(img, 0, 0);
  return (contact = c);
}
