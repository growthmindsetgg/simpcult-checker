/**
 * Proportions for the founder faces (see sculpt.ts for the space and units). Hand-typed caricature
 * numbers, not scans: broad and round for Keone, long and square-browed for James, a tapering oval
 * for Eunice.
 */
import type { Brush, Face, Ring } from "./sculpt";

const ring = (y: [number, number, number], a: number, f: number, b: number, n = 2.15): Ring => ({ y, a, f, b, n });

// the planes every face shares; each founder adds their own on top
const planes = (o: { socket: number; brow: number; cheek: number; cheekY: number; chin: number; chinY: number; chinW: number }): Brush[] => [
  { x: 0.56, y: 0.03, rx: 0.42, ry: 0.27, d: [0, 0, -o.socket] },
  { x: 0.2, y: 0.02, rx: 0.13, ry: 0.2, d: [0, 0, -o.socket * 0.5] },
  { x: 0.5, y: 0.4, rx: 0.52, ry: 0.14, d: [0, 0, o.brow], rot: 0.05 },
  { x: 0.8, y: o.cheekY, rx: 0.42, ry: 0.34, d: [0.02, 0, o.cheek] },
  { x: 0, y: o.chinY, rx: o.chinW, ry: 0.2, d: [0, 0, o.chin] },
  { x: 0, y: -1.02, rx: 0.62, ry: 0.42, d: [0, 0, 0.09] }, // the muzzle over the teeth
];

export const KEONE: Face = {
  id: "keone",
  rings: [
    ring([2.02, 2.02, 2.02], 0, 0, 0),
    ring([1.93, 1.93, 1.9], 0.62, 0.6, 0.8),
    ring([1.66, 1.66, 1.6], 1.0, 1.02, 1.25),
    ring([1.24, 1.24, 1.15], 1.22, 1.32, 1.55),
    ring([0.78, 0.78, 0.68], 1.31, 1.45, 1.7, 2.3),
    ring([0.34, 0.34, 0.24], 1.34, 1.5, 1.72, 2.4),
    ring([-0.04, -0.02, -0.08], 1.35, 1.48, 1.68, 2.35),
    ring([-0.46, -0.4, -0.38], 1.385, 1.48, 1.56, 2.3),
    ring([-0.88, -0.74, -0.64], 1.39, 1.49, 1.42, 2.25),
    ring([-1.26, -1.02, -0.86], 1.35, 1.49, 1.3, 2.2),
    ring([-1.6, -1.27, -1.05], 1.27, 1.46, 1.2, 2.15),
    ring([-1.88, -1.48, -1.22], 1.16, 1.36, 1.14, 2.1),
    ring([-2.04, -1.64, -1.38], 1.06, 1.1, 1.1, 2.1),
    ring([-2.07, -1.8, -1.56], 0.99, 0.84, 1.08, 2.05),
    ring([-2.3, -2.16, -1.95], 0.98, 0.76, 1.08, 2.05),
    ring([-3.1, -3.0, -2.8], 1.1, 0.86, 1.12, 2.05),
  ],
  brushes: [
    ...planes({ socket: 0.13, brow: 0.05, cheek: 0.1, cheekY: -0.52, chin: 0.09, chinY: -1.72, chinW: 0.36 }),
    { x: 0.92, y: -0.95, rx: 0.42, ry: 0.42, d: [0.05, 0, 0.07] }, // full lower cheeks
    { x: 0, y: -1.42, rx: 0.4, ry: 0.09, d: [0, 0, -0.06] }, // the dip under the lip
    { x: 0.42, y: -0.33, rx: 0.24, ry: 0.12, d: [0, 0, -0.03] },
  ],
  strokes: [
    { p: [[0.42, -0.62], [0.6, -0.86], [0.7, -1.14]], r: 0.07, d: -0.035 },
    { p: [[0.32, -0.16], [0.52, -0.27], [0.76, -0.22]], r: 0.05, d: -0.022 },
  ],
  nose: { root: 0.1, mid: 0.22, tip: 0.37, tipY: -0.56, baseY: -0.8, wRoot: 0.2, wMid: 0.23, wTip: 0.29, alaX: 0.29, alaY: -0.64, alaR: 0.155, ala: 0.25, nostrilX: 0.17, nostril: 0.1 },
  eye: { x: 0.6, y: 0, r: 0.245, z: 1.13, w: 0.245, up: 0.082, lo: 0.062, tilt: 0.022, peak: -0.05, crease: 0.05, hood: 0.03, iris: 0.118, irisHex: "#2b1710" },
  mouth: { y: -1.2, w: 0.49, up: 0.105, lo: 0.155, curve: 0.018, skew: 0.022, bow: 0.22, pu: 0.09, pl: 0.115, open: 0 },
};

export const JAMES: Face = {
  id: "james",
  rings: [
    ring([1.98, 1.98, 1.98], 0, 0, 0),
    ring([1.9, 1.9, 1.86], 0.6, 0.6, 0.8),
    ring([1.62, 1.62, 1.55], 0.95, 1.05, 1.28),
    ring([1.2, 1.2, 1.1], 1.12, 1.34, 1.6),
    ring([0.76, 0.76, 0.66], 1.18, 1.44, 1.74, 2.35),
    ring([0.34, 0.34, 0.24], 1.19, 1.48, 1.76, 2.45),
    ring([-0.04, -0.02, -0.08], 1.19, 1.45, 1.7, 2.4),
    ring([-0.46, -0.4, -0.38], 1.2, 1.44, 1.56, 2.3),
    ring([-0.88, -0.74, -0.64], 1.15, 1.45, 1.4, 2.2),
    ring([-1.26, -1.02, -0.86], 1.07, 1.46, 1.26, 2.15),
    ring([-1.6, -1.27, -1.05], 0.97, 1.44, 1.14, 2.1),
    ring([-1.88, -1.48, -1.22], 0.87, 1.35, 1.06, 2.1),
    ring([-2.02, -1.64, -1.38], 0.8, 1.1, 1.0, 2.1),
    ring([-2.04, -1.8, -1.56], 0.76, 0.74, 0.98, 2.05),
    ring([-2.3, -2.16, -1.95], 0.76, 0.62, 0.98, 2.05),
    ring([-3.1, -3.0, -2.8], 0.86, 0.7, 1.04, 2.05),
  ],
  brushes: [
    ...planes({ socket: 0.23, brow: 0.12, cheek: 0.085, cheekY: -0.42, chin: 0.13, chinY: -1.74, chinW: 0.33 }),
    { x: 0.82, y: -1.05, rx: 0.26, ry: 0.34, d: [-0.05, 0, -0.07] }, // hollow under the cheekbone
    { x: 0, y: -1.42, rx: 0.36, ry: 0.08, d: [0, 0, -0.08] },
    { x: 1.0, y: 0.5, rx: 0.2, ry: 0.4, d: [-0.05, 0, -0.04] }, // temples
    { x: 0.13, y: 0.36, rx: 0.1, ry: 0.13, d: [0, 0, 0.045] }, // the knit between the brows
  ],
  strokes: [
    { p: [[0.34, -0.64], [0.5, -0.86], [0.6, -1.2]], r: 0.055, d: -0.05 },
    { p: [[0.26, -0.14], [0.44, -0.25], [0.66, -0.24]], r: 0.045, d: -0.035 },
    { p: [[0.07, 0.46], [0.085, 0.24]], r: 0.03, d: -0.035 },
  ],
  nose: { root: 0.2, mid: 0.36, tip: 0.42, tipY: -0.58, baseY: -0.82, wRoot: 0.125, wMid: 0.15, wTip: 0.23, alaX: 0.215, alaY: -0.67, alaR: 0.12, ala: 0.2, nostrilX: 0.125, nostril: 0.09, hump: 0.025 },
  eye: { x: 0.52, y: 0, r: 0.235, z: 1.06, w: 0.2, up: 0.075, lo: 0.06, tilt: -0.014, peak: -0.1, crease: 0.032, hood: 0.055, iris: 0.108, irisHex: "#4a3b2c" },
  mouth: { y: -1.24, w: 0.46, up: 0.052, lo: 0.09, curve: -0.02, skew: 0.012, bow: 0.18, pu: 0.05, pl: 0.075, open: 0 },
};

export const EUNICE: Face = {
  id: "eunice",
  rings: [
    ring([1.86, 1.86, 1.86], 0, 0, 0),
    ring([1.78, 1.78, 1.74], 0.58, 0.58, 0.78),
    ring([1.52, 1.52, 1.45], 0.94, 1.0, 1.22),
    ring([1.14, 1.14, 1.05], 1.13, 1.3, 1.52),
    ring([0.74, 0.74, 0.64], 1.2, 1.42, 1.66, 2.25),
    ring([0.34, 0.34, 0.24], 1.215, 1.47, 1.68, 2.3),
    ring([-0.04, -0.02, -0.08], 1.21, 1.45, 1.62, 2.25),
    ring([-0.46, -0.4, -0.38], 1.215, 1.45, 1.5, 2.2),
    ring([-0.88, -0.74, -0.64], 1.15, 1.45, 1.32, 2.1),
    ring([-1.24, -1.0, -0.86], 1.05, 1.44, 1.14, 2.05),
    ring([-1.55, -1.23, -1.03], 0.93, 1.4, 1.0, 2.0),
    ring([-1.8, -1.42, -1.2], 0.81, 1.29, 0.9, 2.0),
    ring([-1.93, -1.57, -1.34], 0.71, 1.02, 0.84, 2.0),
    ring([-1.95, -1.72, -1.5], 0.65, 0.64, 0.82, 2.0),
    ring([-2.2, -2.08, -1.9], 0.63, 0.52, 0.82, 2.0),
    ring([-3.1, -3.0, -2.8], 0.72, 0.6, 0.86, 2.0),
  ],
  brushes: [
    ...planes({ socket: 0.11, brow: 0.035, cheek: 0.13, cheekY: -0.52, chin: 0.1, chinY: -1.68, chinW: 0.27 }),
    { x: 0.66, y: -0.66, rx: 0.3, ry: 0.24, d: [0.03, 0.02, 0.08] }, // the smile lifts the cheeks
    { x: 0, y: -1.44, rx: 0.32, ry: 0.07, d: [0, 0, -0.05] },
  ],
  strokes: [
    { p: [[0.38, -0.66], [0.58, -0.88], [0.7, -1.16]], r: 0.06, d: -0.05 },
    { p: [[0.3, -0.17], [0.52, -0.25], [0.74, -0.2]], r: 0.04, d: -0.02 },
  ],
  nose: { root: 0.09, mid: 0.2, tip: 0.33, tipY: -0.57, baseY: -0.77, wRoot: 0.16, wMid: 0.17, wTip: 0.22, alaX: 0.24, alaY: -0.64, alaR: 0.125, ala: 0.19, nostrilX: 0.14, nostril: 0.075 },
  eye: { x: 0.55, y: 0, r: 0.24, z: 1.1, w: 0.255, up: 0.115, lo: 0.062, tilt: 0.03, peak: -0.02, crease: 0.055, hood: 0.02, iris: 0.128, irisHex: "#24130d" },
  mouth: { y: -1.17, w: 0.53, up: 0.085, lo: 0.125, curve: 0.13, skew: 0, bow: 0.18, pu: 0.07, pl: 0.095, open: 0.085 },
};

/** the front hairline's height at x, and what the hair does (used by wigs and portraits alike) */
export const HAIRLINE: Record<string, (x: number) => number> = {
  // low, straight, softly squared at the temples
  keone: (x) => 1.2 - 0.1 * (x / 1.0) ** 4,
  // an M: a silver peak a touch to the viewer's left, receding well up either side
  james: (x) => 1.2 + 0.36 * (1 - Math.exp(-(((x + 0.12) / 0.34) ** 2))) - 0.42 * Math.max(0, Math.abs(x + 0.02) - 0.72) ** 1.2 * 2.2,
  // parted a little to the viewer's right, swept away to both sides
  eunice: (x) => 1.24 - (x > 0.28 ? 1.15 * (x - 0.28) ** 1.35 : 0.72 * (0.28 - x) ** 1.5),
  // high and plain: the fringe hangs over it
  emo: (x) => 1.22 - 0.16 * (x / 1.0) ** 2,
};

/** a made-up cartoon rich kid: plain round face, button nose, smug grin. Not modelled on anyone. */
export const RICHKID: Face = {
  id: "wrichkid",
  rings: [
    ring([1.96, 1.96, 1.96], 0, 0, 0),
    ring([1.88, 1.88, 1.84], 0.6, 0.6, 0.8),
    ring([1.6, 1.6, 1.54], 0.98, 1.02, 1.24),
    ring([1.2, 1.2, 1.1], 1.18, 1.32, 1.52),
    ring([0.76, 0.76, 0.66], 1.25, 1.44, 1.66, 2.2),
    ring([0.34, 0.34, 0.24], 1.27, 1.48, 1.68, 2.2),
    ring([-0.04, -0.02, -0.08], 1.28, 1.47, 1.64, 2.2),
    ring([-0.46, -0.4, -0.38], 1.3, 1.47, 1.52, 2.15),
    ring([-0.88, -0.74, -0.64], 1.28, 1.47, 1.36, 2.1),
    ring([-1.24, -1.0, -0.86], 1.2, 1.46, 1.2, 2.05),
    ring([-1.55, -1.24, -1.03], 1.06, 1.42, 1.08, 2.0),
    ring([-1.8, -1.44, -1.2], 0.9, 1.31, 1.0, 2.0),
    ring([-1.94, -1.6, -1.36], 0.8, 1.06, 0.95, 2.0),
    ring([-1.97, -1.76, -1.54], 0.74, 0.7, 0.92, 2.0),
    ring([-2.3, -2.16, -1.95], 0.74, 0.58, 0.92, 2.0),
    ring([-3.1, -3.0, -2.8], 0.84, 0.66, 0.96, 2.0),
  ],
  brushes: [
    ...planes({ socket: 0.09, brow: 0.03, cheek: 0.16, cheekY: -0.55, chin: 0.12, chinY: -1.68, chinW: 0.26 }),
    { x: 0, y: -1.44, rx: 0.3, ry: 0.07, d: [0, 0, -0.04] },
  ],
  strokes: [{ p: [[0.42, -0.7], [0.62, -0.9], [0.7, -1.12]], r: 0.05, d: -0.03 }],
  nose: { root: 0.06, mid: 0.14, tip: 0.31, tipY: -0.44, baseY: -0.62, wRoot: 0.13, wMid: 0.15, wTip: 0.19, alaX: 0.18, alaY: -0.5, alaR: 0.1, ala: 0.12, nostrilX: 0.11, nostril: 0.05, },
  eye: { x: 0.55, y: 0, r: 0.27, z: 1.08, w: 0.27, up: 0.12, lo: 0.09, tilt: 0.0, peak: 0, crease: 0.05, hood: 0.03, iris: 0.13, irisHex: "#3f78c9" },
  mouth: { y: -1.08, w: 0.52, up: 0.05, lo: 0.09, curve: 0.13, skew: 0.07, bow: 0.1, pu: 0.05, pl: 0.07, open: 0.07 },
};

/** the Emo mask: a made-up porcelain doll, not a portrait of anyone. Fine jaw, big heavy eyes, a small sulk. */
export const EMO: Face = {
  id: "emo",
  rings: [
    ring([1.88, 1.88, 1.88], 0, 0, 0),
    ring([1.8, 1.8, 1.76], 0.58, 0.58, 0.78),
    ring([1.54, 1.54, 1.47], 0.95, 1.0, 1.22),
    ring([1.15, 1.15, 1.06], 1.14, 1.3, 1.52),
    ring([0.74, 0.74, 0.64], 1.21, 1.42, 1.66, 2.25),
    ring([0.34, 0.34, 0.24], 1.225, 1.47, 1.68, 2.3),
    ring([-0.04, -0.02, -0.08], 1.22, 1.45, 1.62, 2.25),
    ring([-0.46, -0.4, -0.38], 1.22, 1.45, 1.5, 2.2),
    ring([-0.88, -0.74, -0.64], 1.15, 1.45, 1.32, 2.1),
    ring([-1.24, -1.0, -0.86], 1.03, 1.44, 1.14, 2.05),
    ring([-1.55, -1.23, -1.03], 0.89, 1.4, 1.0, 2.0),
    ring([-1.79, -1.42, -1.2], 0.76, 1.29, 0.9, 2.0),
    ring([-1.92, -1.57, -1.34], 0.67, 1.02, 0.84, 2.0),
    ring([-1.94, -1.72, -1.5], 0.62, 0.64, 0.82, 2.0),
    ring([-2.2, -2.08, -1.9], 0.61, 0.52, 0.82, 2.0),
    ring([-3.1, -3.0, -2.8], 0.72, 0.6, 0.86, 2.0),
  ],
  brushes: [
    ...planes({ socket: 0.13, brow: 0.03, cheek: 0.09, cheekY: -0.5, chin: 0.1, chinY: -1.68, chinW: 0.25 }),
    { x: 0, y: -1.42, rx: 0.28, ry: 0.07, d: [0, 0, -0.05] },
  ],
  strokes: [{ p: [[0.3, -0.19], [0.54, -0.28], [0.78, -0.22]], r: 0.04, d: -0.025 }],
  nose: { root: 0.08, mid: 0.17, tip: 0.29, tipY: -0.54, baseY: -0.72, wRoot: 0.12, wMid: 0.125, wTip: 0.15, alaX: 0.15, alaY: -0.61, alaR: 0.085, ala: 0.1, nostrilX: 0.09, nostril: 0.05 },
  // heavy lids, the outer corners a little low
  eye: { x: 0.56, y: 0, r: 0.265, z: 1.09, w: 0.275, up: 0.118, lo: 0.088, tilt: -0.02, peak: 0.02, crease: 0.05, hood: 0.03, iris: 0.142, irisHex: "#5d6f94" },
  mouth: { y: -1.17, w: 0.36, up: 0.075, lo: 0.115, curve: -0.055, skew: 0, bow: 0.22, pu: 0.07, pl: 0.1, open: 0 },
};
