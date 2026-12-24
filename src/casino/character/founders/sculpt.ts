/**
 * One parametric head, sculpted in code: a stack of tilted rings (skull, jaw, neck) plus soft brushes
 * for the planes of a face (sockets, brow, cheeks, nose, lips, folds). No three.js, no assets, no
 * photos: every number is a proportion typed in by hand.
 *
 * Space: the eye line is y = 0 and the midline x = 0; +x is the viewer's right, +z faces the viewer.
 * One unit is roughly the distance between the pupils.
 */
export type V3 = [number, number, number];
/** a ring round the head: its height at the front / side / back, half width, depth front / back, squareness */
export type Ring = { y: V3; a: number; f: number; b: number; n: number };
/** a soft push on the face: centre, radii, displacement; mirrored unless `one` */
export type Brush = { x: number; y: number; rx: number; ry: number; d: V3; rot?: number; k?: number; one?: boolean };
/** a groove (or ridge) along a polyline; mirrored unless `one` */
export type Stroke = { p: [number, number][]; r: number; d: number; one?: boolean };

export type NoseSpec = {
  /** height off the face at the nasion, mid bridge and tip */
  root: number; mid: number; tip: number;
  tipY: number; baseY: number;
  /** half widths of the ridge at the nasion, mid bridge and tip */
  wRoot: number; wMid: number; wTip: number;
  /** wings: centre x, y, radius, push */
  alaX: number; alaY: number; alaR: number; ala: number;
  nostrilX: number; nostril: number;
  /** a little hump (+) or scoop (-) on the bridge */
  hump?: number;
};
export type EyeSpec = {
  x: number; y: number; r: number; z: number;
  /** half width of the opening, lid heights above / below the corner line, the outer corner's lift */
  w: number; up: number; lo: number; tilt: number;
  /** where the upper lid peaks, -1 inner .. 1 outer */
  peak: number;
  /** the crease's gap above the lash line (0 = a hooded or single lid) and the fold's overhang */
  crease: number; hood: number;
  iris: number; irisHex: string;
};
export type MouthSpec = {
  y: number; w: number; up: number; lo: number;
  /** corner lift, how much one corner is higher (viewer's right), cupid's bow */
  curve: number; skew: number; bow: number;
  /** fullness of each lip */
  pu: number; pl: number;
  /** half height of an open smile in the middle (0 = closed) */
  open: number;
};
export type Face = {
  id: string;
  rings: Ring[];
  brushes: Brush[];
  strokes: Stroke[];
  nose: NoseSpec;
  eye: EyeSpec;
  mouth: MouthSpec;
};

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const cr = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
/** smooth key interpolation; keys sorted by falling or rising x */
export function keys(k: [number, number][], x: number) {
  const up = k[k.length - 1][0] > k[0][0];
  const s = up ? 1 : -1;
  if ((x - k[0][0]) * s <= 0) return k[0][1];
  for (let i = 0; i < k.length - 1; i++) {
    if ((x - k[i + 1][0]) * s <= 0) {
      const t = (x - k[i][0]) / (k[i + 1][0] - k[i][0]);
      return lerp(k[i][1], k[i + 1][1], t * t * (3 - 2 * t));
    }
  }
  return k[k.length - 1][1];
}
const smax = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (a - b)) / k, 0, 1);
  return lerp(b, a, h) + k * h * (1 - h);
};

/** the undisplaced head: th = 0 faces the viewer, v runs 0 (crown) to 1 (neck base) */
export function base(F: Face, th: number, v: number): V3 {
  const R = F.rings;
  const m = R.length - 1;
  const q = clamp(v, 0, 1) * m;
  const i = Math.min(m - 1, Math.floor(q));
  const t = q - i;
  const r0 = R[Math.max(0, i - 1)], r1 = R[i], r2 = R[i + 1], r3 = R[Math.min(m, i + 2)];
  const g = (f: (r: Ring) => number) => cr(f(r0), f(r1), f(r2), f(r3), t);
  const c = Math.cos(th), s = Math.sin(th);
  const n = Math.max(1.6, g((r) => r.n));
  const e = 2 / n;
  const x = Math.max(0, g((r) => r.a)) * Math.sign(s) * Math.pow(Math.abs(s), e);
  const zf = Math.pow(Math.abs(c), e);
  const z = c > 0 ? Math.max(0, g((r) => r.f)) * zf : -Math.max(0, g((r) => r.b)) * zf;
  const yf = g((r) => r.y[0]), ys = g((r) => r.y[1]), yb = g((r) => r.y[2]);
  const y = c > 0 ? yf + (ys - yf) * (1 - c) : ys + (yb - ys) * -c;
  return [x, y, z];
}

/** the lips' edges at x: outer top, inner top, inner bottom, outer bottom (equal past the corners) */
export function lips(F: Face, x: number): [number, number, number, number] {
  const M = F.mouth;
  const u = clamp(x / M.w, -1, 1);
  const a = Math.abs(u);
  const yc = M.y + M.curve * u * u + M.skew * u;
  const arch = Math.pow(Math.max(0, 1 - a * a), 0.62);
  const bow = 1 - M.bow * Math.exp(-((u / 0.1) ** 2)) + M.bow * 0.35 * Math.exp(-(((a - 0.24) / 0.14) ** 2));
  const o = M.open * Math.pow(Math.max(0, 1 - a ** 2.6), 0.75);
  const top = yc + o * 0.55 + M.up * arch * bow * (1 - 0.25 * a);
  const bot = yc - o - M.lo * Math.pow(Math.max(0, 1 - a ** 2.2), 0.8);
  return [top, yc + o * 0.55, yc - o, bot];
}
/** the eye opening at x (viewer-side sign s = ±1): upper and lower lid margins, equal past the corners */
export function lids(F: Face, s: number, x: number): [number, number] {
  const E = F.eye;
  const u = clamp(((x - s * E.x) * s) / E.w, -1, 1); // -1 inner corner .. 1 outer
  const line = E.y + E.tilt * u;
  const p = E.peak;
  const w = u < p ? (u + 1) / (p + 1) : (1 - u) / (1 - p);
  const up = E.up * Math.pow(Math.sin((clamp(w, 0, 1) * Math.PI) / 2), 0.85);
  const lo = E.lo * Math.pow(Math.max(0, 1 - Math.abs((u - 0.15) / (u > 0.15 ? 0.85 : 1.15)) ** 2.2), 0.8);
  return [line + up, line - lo];
}

const gauss = (d2: number, k = 1) => Math.exp(-(k === 1 ? d2 : Math.pow(d2, k)));
function segDist(px: number, py: number, p: [number, number][]) {
  let best = 1e9, along = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const ax = p[i][0], ay = p[i][1], bx = p[i + 1][0] - ax, by = p[i + 1][1] - ay;
    const t = clamp(((px - ax) * bx + (py - ay) * by) / (bx * bx + by * by || 1), 0, 1);
    const d = Math.hypot(px - ax - bx * t, py - ay - by * t);
    if (d < best) {
      best = d;
      along = (i + t) / (p.length - 1);
    }
  }
  return [best, along] as const;
}

/** pushes a point of the undisplaced head into the sculpted face */
export function deform(F: Face, p: V3): V3 {
  const wz = sstep(-0.1, 0.45, p[2]);
  if (wz <= 0) return p;
  const px = p[0], py = p[1];
  const ax = Math.abs(px), sx = px < 0 ? -1 : 1;
  let dx = 0, dy = 0, dz = 0;
  for (const b of F.brushes) {
    for (const s of b.one || b.x === 0 ? [1] : [1, -1]) {
      let u = px - s * b.x, w = py - b.y;
      if (b.rot) {
        const c = Math.cos(b.rot), q = Math.sin(b.rot) * s;
        [u, w] = [u * c + w * q, -u * q + w * c];
      }
      const d2 = (u / b.rx) ** 2 + (w / b.ry) ** 2;
      if (d2 > 9) continue;
      const g = gauss(d2, b.k);
      dx += g * b.d[0] * s; dy += g * b.d[1]; dz += g * b.d[2];
    }
  }
  for (const k of F.strokes) {
    const [d, al] = segDist(k.one ? px : ax, py, k.p);
    if (d < k.r * 3) dz += k.d * gauss((d / k.r) ** 2) * Math.pow(Math.sin(Math.PI * clamp(al * 0.86 + 0.07, 0, 1)), 0.6);
  }
  // nose: a ridge whose height and width run down the bridge, a tip, two wings, two nostrils
  const N = F.nose;
  if (ax < 0.95 && py < 0.5 && py > N.baseY - 0.4) {
    // the bridge runs down to just short of the tip; a ball of its own rounds the tip off above and below
    const ridge = keys([[0.42, 0], [0.06, N.root], [lerp(0.06, N.tipY, 0.52), N.mid + (N.hump ?? 0)], [N.tipY, N.tip * 0.84], [N.baseY - 0.02, 0.04], [N.baseY - 0.16, 0]], py);
    const br = N.tipY - N.baseY + 0.05, q = (py - N.tipY) / br;
    const h = smax(ridge, Math.abs(q) < 1 ? N.tip * (0.25 + 0.75 * Math.sqrt(1 - q * q)) : 0, 0.05);
    const w = keys([[0.42, N.wRoot * 1.7], [0.06, N.wRoot], [lerp(0.06, N.tipY, 0.52), N.wMid], [N.tipY, N.wTip], [N.baseY - 0.2, N.wTip * 1.15]], py);
    // a round ball at the tip, a narrower ridge above it
    const across = Math.exp(-Math.pow(ax / w, lerp(2.1, 2.6, sstep(N.tipY + 0.4, N.tipY + 0.05, py))));
    dz += h * across;
    const ad = ((ax - N.alaX) / N.alaR) ** 2 + ((py - N.alaY) / (N.alaR * 0.86)) ** 2;
    const ag = gauss(ad, 1.5);
    dz += N.ala * ag * (1 - 0.85 * across); // the wings sit behind the tip, not on top of it
    dx += sx * 0.035 * ag;
    // the crease that seats the wing on the cheek
    const cd = Math.hypot((ax - N.alaX) / 1.0, (py - N.alaY - 0.01) / 0.92) - N.alaR * 1.22;
    if (ax > N.alaX - 0.02) dz -= 0.045 * gauss((cd / 0.05) ** 2) * sstep(N.baseY - 0.1, N.baseY + 0.08, py);
    dz -= N.nostril * gauss(((ax - N.nostrilX) / 0.088) ** 2 + ((py - N.baseY - 0.035) / 0.05) ** 2, 1.3);
  }
  // lips: each one a soft roll between its edge and the line where they meet
  const M = F.mouth;
  if (ax < M.w * 1.5 && Math.abs(py - M.y) < 0.8) {
    const [t, it, ib, b] = lips(F, px);
    const ed = sstep(1.12, 0.72, ax / M.w);
    if (py > it) {
      const q = (py - it) / Math.max(0.02, t - it);
      if (q < 1) dz += M.pu * ed * Math.pow(Math.sin(Math.PI * clamp(0.16 + q * 0.62, 0, 1)), 0.9);
      else dz += M.pu * ed * 0.66 * gauss(((py - t) / 0.055) ** 2);
    } else if (py < ib) {
      const q = (ib - py) / Math.max(0.02, ib - b);
      if (q < 1) dz += M.pl * ed * Math.pow(Math.sin(Math.PI * clamp(0.12 + q * 0.7, 0, 1)), 0.8);
      else dz += M.pl * ed * 0.52 * gauss(((py - b) / 0.075) ** 2);
    }
    if (!M.open) dz -= 0.05 * gauss(((py - it) / 0.022) ** 2) * sstep(1.1, 0.95, ax / M.w);
    // corners tuck in
    const cy = M.y + M.curve + M.skew * sx;
    dz -= 0.06 * gauss(((ax - M.w * 1.03) / 0.09) ** 2 + ((py - cy) / 0.09) ** 2);
    // philtrum
    dz -= 0.024 * gauss((px / 0.055) ** 2) * sstep(t + 0.02, t + 0.08, py) * sstep(N.baseY + 0.02, N.baseY - 0.1, py);
  }
  const x = px + dx * wz, y = py + dy * wz;
  let z = p[2] + dz * wz;
  // the lids ride on the eyeball
  const E = F.eye;
  const ex = ax - E.x, ey = py - E.y;
  const rl = E.r + 0.035;
  const d2 = ex * ex + ey * ey;
  if (d2 < rl * rl * 1.2) {
    const zb = E.z + Math.sqrt(Math.max(0, rl * rl - d2));
    const [ul, ll] = lids(F, sx, px);
    // the fold of skin above the crease overhangs the lash line on a hooded lid
    let fold = 0;
    if (py > ul) {
      const q = py - ul;
      fold = E.crease > 0
        ? -0.03 * gauss(((q - E.crease) / 0.022) ** 2) + E.hood * sstep(E.crease, E.crease + 0.05, q) * sstep(0.34, 0.12, q)
        : E.hood * sstep(0, 0.05, q) * sstep(0.34, 0.1, q);
    } else if (py < ll) {
      const q = ll - py;
      fold = 0.018 * gauss(((q - 0.035) / 0.03) ** 2) - 0.012 * gauss(((q - 0.1) / 0.03) ** 2);
    }
    const inn = sstep(E.w * 1.45, E.w * 0.9, Math.abs(ex));
    z = smax(z, zb, 0.06) + fold * inn;
  }
  return [x, y, z];
}

export const point = (F: Face, th: number, v: number): V3 => deform(F, base(F, th, v));

/** the sculpted point whose undisplaced position is (x, y) on the front of the head */
export function front(F: Face, x: number, y: number, hint?: [number, number]): V3 {
  let th = hint ? hint[0] : clamp(x / 1.3, -1.2, 1.2), v = hint ? hint[1] : 0.45;
  if (!hint) {
    let bd = 1e9;
    for (let i = 4; i <= 40; i++) {
      const q = base(F, th, i / 50);
      const d = Math.abs(q[1] - y);
      if (d < bd) {
        bd = d;
        v = i / 50;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const q = base(F, th, v);
    const ex = x - q[0], ey = y - q[1];
    if (Math.abs(ex) + Math.abs(ey) < 1e-5) break;
    const h = 1e-3;
    const a = base(F, th + h, v), b = base(F, th, v + h);
    const j11 = (a[0] - q[0]) / h, j21 = (a[1] - q[1]) / h, j12 = (b[0] - q[0]) / h, j22 = (b[1] - q[1]) / h;
    const det = j11 * j22 - j12 * j21 || 1e-6;
    th += clamp((ex * j22 - ey * j12) / det, -0.3, 0.3);
    v += clamp((ey * j11 - ex * j21) / det, -0.08, 0.08);
    th = clamp(th, -1.55, 1.55);
    v = clamp(v, 0.02, 0.98);
  }
  if (hint) {
    hint[0] = th;
    hint[1] = v;
  }
  return deform(F, base(F, th, v));
}
