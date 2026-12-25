/**
 * Paints a founder mask's face into a canvas laid over the sculpt (sculpt.ts), feature for feature:
 * the same lid and lip curves that shape the relief draw the eyes and mouth, so paint and form line up.
 */
import { lids, lips, type Face } from "./sculpt";

export type Ctx = CanvasRenderingContext2D;
/** canvas layout: PX per sculpt unit, the face on top, a strip for the strap's nameplate below */
export const PX = 256;
export const TEX = { w: 768, h: 1152, x0: -1.5, y1: 1.8, strip: 1056 } as const;
export const cx = (x: number) => (x - TEX.x0) * PX;
export const cy = (y: number) => (TEX.y1 - y) * PX;

export type FacePaint = {
  base: string; pale: string; warm: string; shade: string; lip: string; lash: string;
  /** strengths 0..1 */
  blush: number; nose: number; under: number; liner: number; lipK: number;
  brow: { path: [number, number][]; t: number; hex: string; hex2: string; n: number; lift?: number };
  spots?: [number, number, number][];
  stubble?: string;
  freckles?: string;
  lashes?: boolean;
  /** gold on one tooth, for the rich kid */
  goldTooth?: boolean;
  /** smudged liner all round both eyes */
  kohl?: string;
  /** a teardrop drawn on the cheek: the viewer's side, its top, ink and fill */
  tear?: { x: number; y: number; ink: string; fill: string };
};

const rand = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};
function blob(g: Ctx, x: number, y: number, rx: number, ry: number, hex: string, a: number, rot = 0) {
  g.save();
  g.translate(cx(x), cy(y));
  g.rotate(-rot);
  g.scale(rx * PX, ry * PX);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  r.addColorStop(0, rgba(hex, a));
  r.addColorStop(0.5, rgba(hex, a * 0.55));
  r.addColorStop(1, rgba(hex, 0));
  g.fillStyle = r;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.restore();
}
function curve(g: Ctx, f: (t: number) => [number, number], n = 32, move = true) {
  for (let i = 0; i <= n; i++) {
    const [x, y] = f(i / n);
    if (i === 0 && move) g.moveTo(cx(x), cy(y));
    else g.lineTo(cx(x), cy(y));
  }
}

function eye(g: Ctx, F: Face, P: FacePaint, s: number) {
  const E = F.eye;
  const X = (t: number) => s * (E.x + (t * 2 - 1) * E.w);
  const upper = (t: number): [number, number] => [X(t), lids(F, s, X(t))[0]];
  const lower = (t: number): [number, number] => [X(t), lids(F, s, X(t))[1]];
  if (P.kohl) {
    // rubbed on with a thumb: a dark ring, heavier under the eye, dragged out at the corner
    for (const k of [1, 0.72]) blob(g, s * E.x, E.y + 0.01, E.w * 1.85 * k, E.w * 1.2 * k, P.kohl, 0.85);
    blob(g, s * (E.x + E.w * 0.95), E.y + 0.02, E.w * 0.75, E.w * 0.42, P.kohl, 0.7, s * 0.35);
    for (let i = 0; i < 5; i++) blob(g, s * (E.x - 0.16 + i * 0.09), E.y - E.lo - 0.07 - 0.02 * (i % 2), 0.075, 0.12, P.kohl, 0.4);
  }
  g.save();
  g.beginPath();
  curve(g, upper);
  curve(g, (t) => lower(1 - t), 32, false);
  g.closePath();
  g.fillStyle = "#f4ece7";
  g.fill();
  g.clip();
  // the iris: dark ring, colour, pupil
  const ix = cx(s * E.x), iy = cy(E.y + 0.012), r = E.iris * PX * 1.06;
  const ig = g.createRadialGradient(ix, iy + r * 0.3, r * 0.1, ix, iy, r);
  ig.addColorStop(0, rgba("#9a6a48", 0.9));
  ig.addColorStop(0.55, E.irisHex);
  ig.addColorStop(1, "#0b0606");
  g.fillStyle = E.irisHex;
  g.beginPath();
  g.arc(ix, iy, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = ig;
  g.fill();
  g.fillStyle = "#050304";
  g.beginPath();
  g.arc(ix, iy, r * 0.48, 0, Math.PI * 2);
  g.fill();
  // the lid's shadow on the ball
  g.strokeStyle = "rgba(40,16,14,0.45)";
  g.lineWidth = 0.075 * PX;
  g.beginPath();
  curve(g, upper);
  g.stroke();
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.arc(ix - r * 0.32, iy - r * 0.34, r * 0.25, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // lash line, crease, lower lid
  g.lineCap = "round";
  g.strokeStyle = rgba(P.lash, 0.95);
  g.lineWidth = P.liner * 0.05 * PX;
  g.beginPath();
  curve(g, upper);
  g.stroke();
  if (P.lashes) {
    g.lineWidth = 0.014 * PX;
    for (let i = 0; i < 11; i++) {
      const t = 0.42 + (i / 10) * 0.58;
      const [x, y] = upper(t);
      g.beginPath();
      g.moveTo(cx(x), cy(y));
      g.quadraticCurveTo(cx(x + s * 0.03 * t), cy(y + 0.03), cx(x + s * 0.075 * t), cy(y + 0.055 + 0.03 * t));
      g.stroke();
    }
  }
  g.strokeStyle = rgba(P.shade, 0.75);
  g.lineWidth = 0.02 * PX;
  g.beginPath();
  curve(g, (t) => [X(t), upper(t)[1] + E.crease + 0.022 * Math.sin(Math.PI * t)]);
  g.stroke();
  g.strokeStyle = P.kohl ? rgba(P.kohl, 0.92) : rgba(P.warm, 0.5);
  g.lineWidth = (P.kohl ? 0.042 : 0.018) * PX;
  g.beginPath();
  curve(g, lower);
  g.stroke();
}

function brow(g: Ctx, P: FacePaint, s: number) {
  const B = P.brow, r = rand(17);
  const at = (t: number): [number, number] => {
    const q = t * (B.path.length - 1), i = Math.min(B.path.length - 2, Math.floor(q)), f = q - i;
    const a = B.path[i], b = B.path[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f * f * (3 - 2 * f) + (s > 0 ? (B.lift ?? 0) : 0)];
  };
  const thick = (t: number) => B.t * (t < 0.2 ? 0.75 + 1.25 * t : 1 - 0.8 * ((t - 0.2) / 0.8) ** 1.6);
  // a soft body under the hairs
  g.fillStyle = rgba(B.hex, 0.62);
  g.beginPath();
  curve(g, (t) => [s * at(t)[0], at(t)[1] + thick(t) * 0.8]);
  curve(g, (t) => [s * at(1 - t)[0], at(1 - t)[1] - thick(1 - t) * 0.8], 32, false);
  g.closePath();
  g.fill();
  g.lineCap = "round";
  for (let i = 0; i < B.n; i++) {
    const t = r(), j = r() * 2 - 1, [x, y] = at(t), k = thick(t);
    const rise = (1 - Math.min(1, t * 1.6)) * 0.09;
    g.strokeStyle = rgba(r() < 0.5 ? B.hex : B.hex2, 0.85);
    g.lineWidth = (0.007 + r() * 0.007) * PX;
    g.beginPath();
    g.moveTo(cx(s * x), cy(y + j * k * 0.85));
    g.lineTo(cx(s * (x + 0.075)), cy(y + j * k * 0.7 + rise - 0.03 * t));
    g.stroke();
  }
}

function mouth(g: Ctx, F: Face, P: FacePaint) {
  const M = F.mouth;
  const X = (t: number) => (t * 2 - 1) * M.w;
  const e = (k: number) => (t: number): [number, number] => [X(t), lips(F, X(t))[k]];
  const back = (f: (t: number) => [number, number]) => (t: number) => f(1 - t);
  g.fillStyle = rgba(P.lip, P.lipK);
  g.beginPath();
  curve(g, e(0));
  curve(g, back(e(1)), 32, false);
  g.closePath();
  g.fill();
  g.fillStyle = rgba(P.lip, P.lipK * 0.9);
  g.beginPath();
  curve(g, e(2));
  curve(g, back(e(3)), 32, false);
  g.closePath();
  g.fill();
  if (M.open) {
    g.save();
    g.beginPath();
    curve(g, e(1));
    curve(g, back(e(2)), 32, false);
    g.closePath();
    g.fillStyle = "#4a1416";
    g.fill();
    g.clip();
    // the upper row, following the smile
    const row = (t: number): [number, number] => [X(t), e(2)(t)[1] + 0.02 + 0.03 * Math.abs(t * 2 - 1)];
    g.fillStyle = "#fffaf2";
    g.beginPath();
    curve(g, (t) => [X(t), e(1)(t)[1] + 0.05]);
    curve(g, back(row), 32, false);
    g.closePath();
    g.fill();
    g.strokeStyle = "rgba(150,110,100,0.5)";
    g.lineWidth = 0.01 * PX;
    for (const x of [0, 0.13, 0.25, 0.355, 0.44]) for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(cx(s * x), cy(M.y + 0.3));
      g.lineTo(cx(s * x), cy(M.y - 0.3));
      g.stroke();
    }
    if (P.goldTooth) {
      g.fillStyle = "#e9b23c";
      g.fillRect(cx(0.13), cy(M.y + 0.3), 0.12 * PX, 0.6 * PX);
    }
    g.restore();
  } else {
    g.strokeStyle = "rgba(80,28,24,0.85)";
    g.lineWidth = 0.02 * PX;
    g.lineCap = "round";
    g.beginPath();
    curve(g, (t) => [X(t) * 1.02, e(1)(t)[1]]);
    g.stroke();
  }
  // a soft light along the lower lip
  blob(g, 0, lips(F, 0)[3] + M.lo * 0.55, M.w * 0.42, M.lo * 0.42, "#ffffff", 0.22);
}

/** one drawn tear: a run of liner from the lid, then a drop with an inked edge */
function tear(g: Ctx, F: Face, T: NonNullable<FacePaint["tear"]>) {
  const w = 0.085, h = 0.25, x = T.x;
  g.lineCap = "round";
  g.strokeStyle = rgba(T.ink, 0.75);
  g.lineWidth = 0.022 * PX;
  g.beginPath();
  g.moveTo(cx(x), cy(F.eye.y - F.eye.lo));
  g.lineTo(cx(x), cy(T.y - 0.03));
  g.stroke();
  g.beginPath();
  g.moveTo(cx(x), cy(T.y));
  g.bezierCurveTo(cx(x + w * 0.35), cy(T.y - h * 0.4), cx(x + w), cy(T.y - h * 0.55), cx(x + w), cy(T.y - h * 0.72));
  g.bezierCurveTo(cx(x + w), cy(T.y - h * 1.08), cx(x - w), cy(T.y - h * 1.08), cx(x - w), cy(T.y - h * 0.72));
  g.bezierCurveTo(cx(x - w), cy(T.y - h * 0.55), cx(x - w * 0.35), cy(T.y - h * 0.4), cx(x), cy(T.y));
  g.closePath();
  g.fillStyle = T.fill;
  g.fill();
  g.strokeStyle = T.ink;
  g.lineWidth = 0.026 * PX;
  g.lineJoin = "round";
  g.stroke();
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.ellipse(cx(x - w * 0.36), cy(T.y - h * 0.66), 0.017 * PX, 0.034 * PX, 0.3, 0, Math.PI * 2);
  g.fill();
}

export function paintFace(g: Ctx, F: Face, P: FacePaint) {
  const N = F.nose, E = F.eye, M = F.mouth;
  g.fillStyle = P.base;
  g.fillRect(0, 0, TEX.w, TEX.strip);
  blob(g, 0, 0.8, 1.1, 0.6, P.pale, 0.7);
  blob(g, 0, -0.35, 0.16, 0.55, P.pale, 0.6);
  for (const s of [-1, 1]) {
    blob(g, s * 1.4, -0.6, 0.5, 1.9, P.shade, 0.5);
    blob(g, s * 0.82, -0.5, 0.52, 0.42, P.warm, P.blush);
    blob(g, s * (E.x - 0.06), 0.08, 0.5, 0.3, P.shade, 0.42);
    blob(g, s * (E.x - 0.04), -0.2, 0.32, 0.12, P.shade, P.under, s * -0.15);
    blob(g, s * (N.alaX + N.alaR * 1.1), N.alaY - 0.02, 0.13, 0.24, P.shade, 0.5);
    blob(g, s * N.wMid * 1.5, -0.22, 0.12, 0.34, P.shade, 0.3);
    // smile folds
    for (const k of F.strokes) {
      if (k.d >= 0 || (k.one && s < 0)) continue;
      const n = 14, q = k.p.length - 1;
      for (let i = 0; i <= n; i++) {
        const f = (i / n) * q, j = Math.min(q - 1, Math.floor(f)), t = f - j;
        const x = k.p[j][0] + (k.p[j + 1][0] - k.p[j][0]) * t, y = k.p[j][1] + (k.p[j + 1][1] - k.p[j][1]) * t;
        blob(g, s * x, y, k.r * 1.5, k.r * 1.7, P.shade, 0.2 * Math.sin((Math.PI * (i + 1)) / (n + 2)));
      }
    }
  }
  blob(g, 0, N.tipY, N.alaX + 0.16, 0.26, P.warm, P.nose);
  blob(g, 0, N.baseY - 0.05, N.alaX + 0.06, 0.12, P.shade, 0.75);
  blob(g, 0, M.y - M.lo - M.open - 0.1, 0.34, 0.09, P.shade, 0.55);
  blob(g, 0, -2.05, 1.1, 0.3, P.shade, 0.6);
  if (P.stubble) {
    const r = rand(29);
    for (let i = 0; i < 900; i++) {
      const a = r() * 6.283, q = Math.sqrt(r()), x = Math.cos(a) * q * 0.95, y = -1.62 + Math.sin(a) * q * 0.42;
      if (Math.abs(x) < M.w * 1.08 && y > M.y - M.lo - 0.06) continue;
      g.fillStyle = rgba(P.stubble, 0.22);
      g.fillRect(cx(x), cy(y), 2, 2);
    }
  }
  if (P.freckles) {
    const r = rand(41);
    for (let i = 0; i < 46; i++) {
      const s = r() < 0.5 ? -1 : 1;
      blob(g, s * (0.25 + r() * 0.75), -0.28 - r() * 0.34, 0.022 + r() * 0.012, 0.022, P.freckles, 0.6);
    }
  }
  for (const s of [-1, 1]) {
    g.fillStyle = P.kohl ? "rgba(58,36,52,0.85)" : "rgba(60,22,18,0.85)";
    g.beginPath();
    g.ellipse(cx(s * N.nostrilX), cy(N.baseY + 0.02), 0.072 * PX, 0.032 * PX, s * 0.3, 0, Math.PI * 2);
    g.fill();
    eye(g, F, P, s);
    brow(g, P, s);
  }
  mouth(g, F, P);
  if (P.tear) tear(g, F, P.tear);
  for (const [x, y, d] of P.spots ?? []) {
    g.fillStyle = "rgba(62,32,24,0.9)";
    g.beginPath();
    g.arc(cx(x), cy(y), d * PX, 0, Math.PI * 2);
    g.fill();
  }
}

/** the strap's nameplate, drawn into the strip under the face */
export function paintPlate(g: Ctx, text: string, bg = "#2a0a3a", ink = "#ffe9b8") {
  const y = TEX.strip, h = TEX.h - TEX.strip;
  g.fillStyle = "#d9a441";
  g.fillRect(0, y, TEX.w, h);
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(10, y + 9, TEX.w - 20, h - 18, 20);
  g.fill();
  g.fillStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const size = Math.min(h * 0.66, (TEX.w * 0.88) / (text.length * 0.66));
  g.font = `900 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.fillText(text, TEX.w / 2, y + h / 2 + 3);
}
