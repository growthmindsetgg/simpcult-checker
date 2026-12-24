/**
 * The rooms, poured into Builders (kit.ts): the hall, the office, the museum and the street outside.
 * Walls are built flat, in their own frame (x along the wall, y up, z out into the room), then stood
 * where the plan says. Metres throughout; places come from plan.ts so the walk and the picture agree.
 */
import { BufferAttribute, BufferGeometry, ExtrudeGeometry, OctahedronGeometry, Shape, type Vector3 } from "three";
import { AT, DANCE, DESKS, HALL, MUSEUM, MUSEUM_WAY, OFFICE, OFFICE_WAY, PLINTHS, STREET, STREET_DOOR, WINDOW, plinth } from "../plan";
import { GALLERY, GALLERY_COLS } from "../data";
import type { OfficeMode } from "../hours";
import { Builder, type Box6, type Lamp, type Light, type V3, roundedRect } from "./kit";
import { GALLERY_ASPECT, galleryUv, monitorUv, signUv, type SignId } from "./textures";

/* ── paint ───────────────────────────────────────────────────────────────────────────── */

const P = {
  velvet: "#7a1f86",
  velvetDeep: "#4b1577",
  wall: "#5a3aa8",
  wallDark: "#33186f",
  lacquer: "#2a0f52",
  lacquerHi: "#4a1f86",
  trim: "#e9dcf7",
  ceiling: "#3b2380",
  wood: "#6b3a26",
  woodHi: "#9a5b38",
  cream: "#efe2c8",
  leather: "#8c1d5c",
  felt: "#4a1fa8",
  leaf: "#3f8f5c",
  leafHi: "#6cb56f",
  brass: "#e3b75c",
  steel: "#b9b4d6",
  white: "#f7f3ff",
} as const;
/** brass as a conductor's own colour (src/casino/scene/brass.ts), linear */
const BRASS: V3 = [0.89, 0.66, 0.3];
const ROSE_BRASS: V3 = [0.9, 0.55, 0.38];
/** light, linear and above 1 */
const G = {
  lav: [1.7, 1.45, 3.2] as V3,
  pink: [3.6, 0.55, 2.1] as V3,
  amber: [3.4, 1.9, 0.75] as V3,
  warm: [3.3, 2.5, 1.55] as V3,
  cyan: [0.55, 2.4, 3.3] as V3,
  monad: [0.75, 0.5, 3.4] as V3,
};
const dim = (c: V3, k: number): V3 => [c[0] * k, c[1] * k, c[2] * k];

const boxOf = (r: { x0: number; x1: number; z0: number; z1: number; h: number }): Box6 => ({ x0: r.x0, x1: r.x1, y0: 0, y1: r.h, z0: r.z0, z1: r.z1 });

/* ── walls ───────────────────────────────────────────────────────────────────────────── */

type Hole = { s0: number; s1: number; t0: number; t1: number };
/** stand something against one of a room's four walls; `len` is how long that wall is */
type Side = "back" | "front" | "left" | "right";
function against(b: Builder, r: { x0: number; x1: number; z0: number; z1: number }, side: Side, fn: (len: number, s: (world: number) => number) => void) {
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  if (side === "back") b.within({ at: [r.x0, 0, r.z0] }, () => fn(w, (x) => x - r.x0));
  if (side === "front") b.within({ at: [r.x1, 0, r.z1], rot: [0, Math.PI, 0] }, () => fn(w, (x) => r.x1 - x));
  if (side === "left") b.within({ at: [r.x0, 0, r.z1], rot: [0, Math.PI / 2, 0] }, () => fn(d, (z) => r.z1 - z));
  if (side === "right") b.within({ at: [r.x1, 0, r.z0], rot: [0, -Math.PI / 2, 0] }, () => fn(d, (z) => z - r.z0));
}
/** the wall's face between heights t0 and t1, round its holes */
function face(b: Builder, len: number, t0: number, t1: number, holes: readonly Hole[], color: string, z = 0, tint?: (p: Vector3, n: Vector3) => number) {
  const piece = (s0: number, s1: number, a: number, c: number) => {
    if (s1 - s0 < 0.01 || c - a < 0.01) return;
    b.wall([s0, a, z], [s1 - s0, 0, 0], [0, c - a, 0], Math.max(1, Math.ceil((s1 - s0) / 0.32)), Math.max(1, Math.ceil((c - a) / 0.32)), color, { tint });
  };
  let s = 0;
  for (const h of [...holes].sort((x, y) => x.s0 - y.s0)) {
    piece(s, h.s0, t0, t1);
    piece(h.s0, h.s1, t0, Math.min(t1, h.t0));
    piece(h.s0, h.s1, Math.max(t0, h.t1), t1);
    s = h.s1;
  }
  piece(s, len, t0, t1);
}
/** a moulding along the wall at height t, broken by the holes it would cross */
function rail(b: Builder, len: number, t: number, h: number, d: number, holes: readonly Hole[], color: string | V3, bucket: "matte" | "brass" | "glow" = "matte") {
  let s = 0;
  const run = (s0: number, s1: number) => {
    if (s1 - s0 > 0.02) b.box(s1 - s0, h, d, color, { bucket, at: [(s0 + s1) / 2, t, d / 2] }, [bucket === "matte" ? Math.ceil((s1 - s0) / 0.5) : 1, 1, 1]);
  };
  for (const o of [...holes].sort((x, y) => x.s0 - y.s0)) {
    if (o.t0 > t || o.t1 < t) continue;
    run(s, o.s0);
    s = o.s1;
  }
  run(s, len);
}
function pilaster(b: Builder, s: number, h: number, w = 0.42) {
  b.box(w, h - 0.62, 0.12, P.lacquerHi, { at: [s, (h - 0.62) / 2 + 0.2, 0.06] }, [2, 12, 1]);
  b.box(w * 0.62, h - 1.5, 0.03, P.velvet, { at: [s, h / 2 + 0.2, 0.135] }, [1, 10, 1]);
  for (const x of [-1, 1]) b.box(0.014, h - 1.46, 0.012, BRASS, { bucket: "brass", at: [s + x * w * 0.33, h / 2 + 0.2, 0.145] });
  b.box(w + 0.1, 0.2, 0.2, P.lacquer, { at: [s, 0.1, 0.1] });
  b.box(w + 0.05, 0.035, 0.17, BRASS, { bucket: "brass", at: [s, 0.215, 0.085] });
  b.box(w + 0.12, 0.09, 0.2, BRASS, { bucket: "brass", at: [s, h - 0.5, 0.1] });
  b.box(w + 0.04, 0.05, 0.16, BRASS, { bucket: "brass", at: [s, h - 0.6, 0.08] });
}
/** the hall's wall: lacquer wainscot, a brass rail, velvet damask above, a cornice with the cove light on it */
function hallWall(b: Builder, len: number, h: number, holes: readonly Hole[]) {
  const stripe = (p: Vector3) => {
    const k = Math.abs(p.x) > HALL.x1 - 0.2 ? p.z : p.x;
    return 0.92 + 0.1 * Math.cos(k * 6.2);
  };
  face(b, len, 0, 1, holes, P.lacquer, 0.03);
  face(b, len, 1, h, holes, P.wall, 0, stripe);
  rail(b, len, 0.09, 0.18, 0.07, holes, P.lacquerHi);
  rail(b, len, 0.99, 0.05, 0.075, holes, BRASS, "brass");
  rail(b, len, 0.2, 0.018, 0.08, holes, BRASS, "brass");
  // the wainscot's raised panels
  const n = Math.round(len / 0.9);
  for (let i = 0; i < n; i++) {
    const s = ((i + 0.5) * len) / n;
    if (holes.some((o) => o.t0 < 1 && s > o.s0 - 0.42 && s < o.s1 + 0.42)) continue;
    b.box(len / n - 0.18, 0.56, 0.03, P.lacquerHi, { at: [s, 0.59, 0.04] });
  }
  b.box(len, 0.16, 0.26, P.lacquerHi, { at: [len / 2, h - 0.42, 0.13] }, [Math.ceil(len / 0.6), 1, 1]);
  b.box(len, 0.03, 0.29, BRASS, { bucket: "brass", at: [len / 2, h - 0.52, 0.145] });
  b.box(len, 0.03, 0.05, G.lav, { bucket: "glow", at: [len / 2, h - 0.33, 0.2] });
}
/** the frame round a way through a wall */
function architrave(b: Builder, s0: number, s1: number, h: number, w = 0.2) {
  for (const s of [s0 - w / 2, s1 + w / 2]) b.box(w, h, 0.12, P.lacquerHi, { at: [s, h / 2, 0.06] }, [1, 8, 1]);
  b.box(s1 - s0 + w * 2 + 0.12, 0.28, 0.16, P.lacquerHi, { at: [(s0 + s1) / 2, h + 0.14, 0.08] }, [8, 1, 1]);
  for (const s of [s0 - 0.02, s1 + 0.02]) b.box(0.03, h, 0.15, BRASS, { bucket: "brass", at: [s, h / 2, 0.075] });
  b.box(s1 - s0 + 0.07, 0.03, 0.15, BRASS, { bucket: "brass", at: [(s0 + s1) / 2, h + 0.01, 0.075] });
  b.box(s1 - s0 + w * 2 + 0.2, 0.035, 0.2, BRASS, { bucket: "brass", at: [(s0 + s1) / 2, h + 0.29, 0.1] });
}
/** the thickness of a wall one walks through */
function reveal(b: Builder, x0: number, x1: number, z0: number, z1: number, h: number, color: string) {
  const d = x1 - x0;
  b.wall([x0, 0, z0], [d, 0, 0], [0, h, 0], 2, 8, color);
  b.wall([x1, 0, z1], [-d, 0, 0], [0, h, 0], 2, 8, color);
  b.wall([x0, h, z0], [d, 0, 0], [0, 0, z1 - z0], 2, 8, color);
}
const sign = (b: Builder, id: SignId, w: number, at: V3, o: { rot?: V3; bright?: number; h?: number; atlas?: "neon" | "signs" } = {}) => {
  const uv = signUv(id);
  const h = o.h ?? (w * (uv[3] - uv[1])) / (uv[2] - uv[0]);
  b.quad(o.atlas ?? "neon", uv, w, h, { at, rot: o.rot, bright: o.bright ?? 1 });
};

/* ── furniture used more than once ───────────────────────────────────────────────────── */

function plant(b: Builder, x: number, z: number, size = 1, seed = 1) {
  b.within({ at: [x, 0, z], scale: size }, () => {
    b.lathe([[0.2, 0], [0.25, 0.02], [0.3, 0.36], [0.33, 0.4], [0.31, 0.43], [0.27, 0.4], [0, 0.39]], BRASS, { bucket: "brass" }, 24);
    let r = seed * 97.13;
    const rnd = () => (r = (r * 16.807 + 0.317) % 1);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 * 2.6;
      const up = 0.5 + rnd() * 0.9;
      const out = 0.34 + rnd() * 0.42;
      const w = 0.075 + rnd() * 0.05;
      const n = 6;
      // one leaf: a bent, pointed blade
      b.within({ at: [0, 0.38, 0], rot: [0, a, 0] }, () => {
        const c = (t: number): [number, number] => [out * t * t * 1.15 + t * 0.05, up * (t * 1.35 - t * t * 0.55)];
        for (let k = 0; k < n; k++) {
          const [x0, y0] = c(k / n);
          const [x1, y1] = c((k + 1) / n);
          const wa = w * Math.sin(Math.PI * (0.12 + 0.86 * (k / n)));
          const wm = (wa + w * Math.sin(Math.PI * (0.12 + 0.86 * ((k + 1) / n)))) / 2;
          b.wall([x0, y0, wm], [0, 0, -wm * 2], [x1 - x0, y1 - y0, 0], 1, 1, i % 3 ? P.leaf : P.leafHi);
          b.wall([x0, y0, -wm], [0, 0, wm * 2], [x1 - x0, y1 - y0, 0], 1, 1, P.leaf);
        }
      });
    }
  });
}
function stool(b: Builder, x: number, z: number, h = 0.68) {
  b.within({ at: [x, 0, z] }, () => {
    b.lathe([[0.19, 0], [0.19, 0.015], [0.05, 0.05], [0.028, 0.08], [0.028, h - 0.12], [0.07, h - 0.08], [0.17, h - 0.06]], BRASS, { bucket: "brass" }, 16);
    b.ring(0.13, 0.01, BRASS, { bucket: "brass", at: [0, h * 0.38, 0], rot: [Math.PI / 2, 0, 0] }, 20, 5);
    b.lathe([[0.16, h - 0.07], [0.195, h - 0.05], [0.2, h], [0.16, h + 0.035], [0, h + 0.045]], P.leather, { bucket: "gloss" }, 20);
    b.ring(0.196, 0.008, BRASS, { bucket: "brass", at: [0, h - 0.045, 0], rot: [Math.PI / 2, 0, 0] }, 24, 5);
  });
}
/** a shaded lamp on a rod, over a table */
function pendant(b: Builder, x: number, z: number, y: number, top: number, w = 0.42) {
  b.within({ at: [x, 0, z] }, () => {
    b.cyl(0.012, 0.012, top - y - 0.2, BRASS, { bucket: "brass", at: [0, (top + y + 0.2) / 2, 0] }, 6);
    b.lathe([[w, y], [w * 0.92, y + 0.06], [w * 0.42, y + 0.2], [0.06, y + 0.24]], P.leather, { bucket: "gloss" }, 28);
    b.lathe([[w + 0.008, y - 0.012], [w + 0.012, y + 0.008], [w - 0.002, y + 0.016]], BRASS, { bucket: "brass" }, 28);
    // the lit inside, dimmer toward the rim: one flat bright disc looked like a hole in the floor's reflection
    b.lathe([[0, y + 0.2], [w * 0.4, y + 0.17]], "#ffd9a0", { bucket: "glow" }, 20);
    b.lathe([[w * 0.4, y + 0.17], [w * 0.7, y + 0.105]], "#d8925c", { bucket: "glow" }, 24);
    b.lathe([[w * 0.7, y + 0.105], [w * 0.97, y + 0.012]], "#a0523e", { bucket: "glow" }, 24);
  });
}
function chips(b: Builder, x: number, y: number, z: number, n: number, color: string) {
  for (let i = 0; i < n; i++) b.cyl(0.028, 0.028, 0.0085, i % 2 ? color : P.cream, { bucket: "gloss", at: [x + ((i * 7) % 3) * 0.002, y + 0.005 + i * 0.009, z] }, 12);
}

/* ── the hall ────────────────────────────────────────────────────────────────────────── */

export const hallLight = (): Light => ({ lamps: hallLamps, up: "#b9a8ff", under: "#8a4fc0", ambient: 0.34, room: boxOf(HALL) });
const hallLamps: Lamp[] = [
  // cove light along the cornice
  { a: [-10.7, 4.95, -7.7], b: [10.7, 4.95, -7.7], color: "#b9a4ff", power: 0.75, reach: 1.5 },
  { a: [-10.7, 4.95, 7.7], b: [10.7, 4.95, 7.7], color: "#b9a4ff", power: 0.65, reach: 1.5 },
  { a: [-10.7, 4.95, -7.7], b: [-10.7, 4.95, 7.7], color: "#b9a4ff", power: 0.75, reach: 1.5 },
  { a: [10.7, 4.95, -7.7], b: [10.7, 4.95, 7.7], color: "#b9a4ff", power: 0.75, reach: 1.5 },
  // the ring chandelier
  { a: [-1.2, 3.9, 0.6], b: [1.2, 3.9, 0.6], color: "#ffd9a0", power: 1.15, reach: 3.4 },
  // tables and props
  { a: [4.1, 2.2, -2.6], color: "#ffcf8f", power: 2.3, reach: 1.25 },
  { a: [3.5, 2.2, 2.7], color: "#ffcf8f", power: 2.3, reach: 1.25 },
  { a: [-4.1, 3, -2.7], color: "#ff8ee4", power: 1.5, reach: 1.5 },
  { a: [-3.6, 4.6, 2.9], color: "#ffd0f0", power: 3.2, reach: 2, down: 0.74 },
  { a: [5.8, 2.6, -6.6], b: [10, 2.6, -6.6], color: "#ff62c4", power: 0.9, reach: 1.1 },
  { a: [-8.4, 2.7, -6.7], color: "#7fd9ff", power: 1.15, reach: 1.15 },
  // the big screen's own light on the floor before it
  { a: [-2.6, 2.7, -7.2], b: [2.6, 2.7, -7.2], color: "#a78bff", power: 0.95, reach: 1.9 },
  // washes over the board and the NFT wall
  { a: [-10.2, 4.4, 0.9], b: [-10.2, 4.4, 6.8], color: "#fff0d6", power: 0.9, reach: 1.3 },
  { a: [10.2, 4.3, -0.6], b: [10.2, 4.3, 7], color: "#ffe6c4", power: 1.2, reach: 1.3 },
  // the street's blue through the window
  { a: [-6, 2.4, 8.3], b: [6, 2.4, 8.3], color: "#7f8cff", power: 0.6, reach: 2.2 },
  // spill from the two rooms beside
  { a: [-11.4, 2, -5.4], b: [-11.4, 2, -2.4], color: "#ffc27a", power: 0.6, reach: 1.3 },
  { a: [11.4, 2.4, -4.6], b: [11.4, 2.4, -2.8], color: "#8b76ff", power: 0.8, reach: 1.3 },
];

export function buildHall(): Builder {
  const b = new Builder(hallLight());
  const h = HALL.h;

  // back wall: curtains either side of the screen
  against(b, HALL, "back", (len, s) => {
    hallWall(b, len, h, []);
    const drape = (x0: number, x1: number, folds: number) => {
      b.drape([s(x0), 0.02, 0.16], [x1 - x0, 0, 0], h - 0.7, P.velvet, folds, 0.1);
      b.cyl(0.028, 0.028, x1 - x0 + 0.1, BRASS, { bucket: "brass", at: [s((x0 + x1) / 2), h - 0.64, 0.24], rot: [0, 0, Math.PI / 2] }, 10);
    };
    drape(-5.35, -3.45, 8);
    drape(3.45, 5.35, 8);
    for (const x of [-10.7, -6.4, -5.65, 5.65, 10.7]) pilaster(b, s(x), h);
  });
  // left wall: the board, and the way to the office
  against(b, HALL, "left", (len, s) => {
    hallWall(b, len, h, [{ s0: s(OFFICE_WAY.z1), s1: s(OFFICE_WAY.z0), t0: 0, t1: OFFICE_WAY.h }]);
    architrave(b, s(OFFICE_WAY.z1), s(OFFICE_WAY.z0), OFFICE_WAY.h);
    for (const z of [7.6, 0.1, -7.2]) pilaster(b, s(z), h);
    sign(b, "office", 2.5, [s((OFFICE_WAY.z0 + OFFICE_WAY.z1) / 2), 3.92, 0.12], { bright: 2.1 });
    // the board's brass frame
    const { y, w, h: bh, z } = AT.board;
    for (const k of [-1, 1]) {
      b.box(w + 0.2, 0.09, 0.12, BRASS, { bucket: "brass", at: [s(z), y + (k * (bh + 0.1)) / 2, 0.06] });
      b.box(0.09, bh + 0.2, 0.12, BRASS, { bucket: "brass", at: [s(z) + (k * (w + 0.1)) / 2, y, 0.06] });
    }
    // three picture lamps over it
    for (const k of [-2.2, 0, 2.2]) pictureLamp(b, s(z) + k, y + bh / 2 + 0.08);
  });
  // right wall: the NFT frames, and the museum's doorway
  against(b, HALL, "right", (len, s) => {
    hallWall(b, len, h, [{ s0: s(MUSEUM_WAY.z0), s1: s(MUSEUM_WAY.z1), t0: 0, t1: MUSEUM_WAY.h }]);
    architrave(b, s(MUSEUM_WAY.z0), s(MUSEUM_WAY.z1), MUSEUM_WAY.h);
    for (const z of [-7.2, -1.05, 7.65]) pilaster(b, s(z), h);
    sign(b, "museum", 3.5, [s((MUSEUM_WAY.z0 + MUSEUM_WAY.z1) / 2), 3.96, 0.12], { bright: 2.1 });
    GALLERY.forEach((_, i) => {
      const c = frameAt(i);
      const pw = FRAME;
      const ph = FRAME * GALLERY_ASPECT;
      b.box(pw + 0.13, ph + 0.13, 0.05, BRASS, { bucket: "brass", at: [s(c.z), c.y, 0.025] });
      b.box(pw + 0.07, ph + 0.07, 0.02, "#1a0a30", { at: [s(c.z), c.y, 0.052], flat: true });
      b.quad("gallery", galleryUv(i), pw, ph, { at: [s(c.z), c.y, 0.068], bright: 1.05 });
      if (i < GALLERY_COLS) pictureLamp(b, s(c.z), c.y + ph / 2 + 0.06);
    });
  });
  // front wall: the window on the street, and the door
  against(b, HALL, "front", (len, s) => {
    const win: Hole = { s0: s(WINDOW.x1), s1: s(WINDOW.x0), t0: WINDOW.y0, t1: WINDOW.y1 };
    const door: Hole = { s0: s(STREET_DOOR.x1), s1: s(STREET_DOOR.x0), t0: 0, t1: STREET_DOOR.h };
    hallWall(b, len, h, [win, door]);
    windowFrame(b, win);
    for (const x of [-10.7, 7.45, 10.75]) pilaster(b, s(x), h);
    streetDoor(b, door);
    const drape = (x0: number, x1: number, folds: number) => b.drape([s(x1), 0.02, 0.2], [x1 - x0, 0, 0], h - 0.72, P.velvet, folds, 0.1);
    drape(-7.9, -6.75, 6);
    drape(6.55, 7.15, 3);
    b.cyl(0.03, 0.03, 15.3, BRASS, { bucket: "brass", at: [s(-0.35), h - 0.66, 0.26], rot: [0, 0, Math.PI / 2] }, 10);
  });
  // the window's own depth
  reveal(b, OFFICE.x1, HALL.x0, OFFICE_WAY.z0, OFFICE_WAY.z1, OFFICE_WAY.h, P.lacquerHi);
  reveal(b, HALL.x1, MUSEUM.x0, MUSEUM_WAY.z0, MUSEUM_WAY.z1, MUSEUM_WAY.h, P.lacquer);

  ceiling(b);
  chandelier(b);
  arena(b);
  roulette(b);
  table21(b);
  slots(b);
  atm(b);
  screen(b);

  // rug and medallion lie on the floor: baked onto it by their own light
  plant(b, -10.35, 7.35, 1.15, 3);
  plant(b, 7.35, 7.4, 1.05, 5);
  plant(b, 10.4, -1.5, 0.95, 7);
  plant(b, -10.4, -0.55, 0.95, 2);
  return b;
}

/** the NFT frames' width, and where each hangs on the right-hand wall */
export const FRAME = 1.12;
export function frameAt(i: number): { y: number; z: number } {
  const c = i % GALLERY_COLS;
  const r = Math.floor(i / GALLERY_COLS);
  const gap = AT.gallery.w / GALLERY_COLS;
  return { y: AT.gallery.y + (r ? -0.8 : 0.8) + 0.08, z: AT.gallery.z + (c - (GALLERY_COLS - 1) / 2) * gap };
}
function pictureLamp(b: Builder, s: number, y: number) {
  b.box(0.03, 0.03, 0.2, BRASS, { bucket: "brass", at: [s, y + 0.06, 0.1] });
  b.cyl(0.026, 0.026, 0.42, BRASS, { bucket: "brass", at: [s, y + 0.06, 0.2], rot: [0, 0, Math.PI / 2] }, 10);
  b.box(0.36, 0.012, 0.03, G.warm, { bucket: "glow", at: [s, y + 0.033, 0.2] });
}

function windowFrame(b: Builder, w: Hole) {
  const W = w.s1 - w.s0;
  const H = w.t1 - w.t0;
  const cx = (w.s0 + w.s1) / 2;
  const cy = (w.t0 + w.t1) / 2;
  for (const k of [-1, 1]) {
    b.box(W + 0.3, 0.13, 0.24, BRASS, { bucket: "brass", at: [cx, cy + (k * (H + 0.1)) / 2, 0] });
    b.box(0.13, H + 0.2, 0.24, BRASS, { bucket: "brass", at: [cx + (k * (W + 0.1)) / 2, cy, 0] });
  }
  for (let i = 1; i < 4; i++) b.box(0.05, H, 0.1, BRASS, { bucket: "brass", at: [w.s0 + (W * i) / 4, cy, 0] });
  b.box(W, 0.045, 0.09, BRASS, { bucket: "brass", at: [cx, w.t1 - 0.82, 0] });
  // a deep sill, with a cushion to sit on
  b.box(W + 0.2, 0.07, 0.42, P.lacquerHi, { at: [cx, w.t0 - 0.06, 0.2] }, [24, 1, 1]);
  b.slab(W - 0.3, 0.09, 0.34, 0.06, P.leather, { bucket: "gloss", at: [cx, w.t0 + 0.02, 0.24] });
}
function streetDoor(b: Builder, d: Hole) {
  const w = d.s1 - d.s0;
  const cx = (d.s0 + d.s1) / 2;
  architrave(b, d.s0, d.s1, d.t1, 0.16);
  for (const k of [-1, 1]) {
    const x = cx + (k * w) / 4;
    b.box(w / 2 - 0.02, d.t1, 0.06, P.leather, { at: [x, d.t1 / 2, -0.04] }, [2, 8, 1]);
    b.box(w / 2 - 0.3, 1.1, 0.02, "#1d1250", { at: [x, 2.02, -0.005], flat: true });
    for (const [y, hh] of [[2.02, 1.16], [0.75, 0.86]]) {
      for (const j of [-1, 1]) {
        b.box(w / 2 - 0.24, 0.02, 0.02, BRASS, { bucket: "brass", at: [x, y + (j * hh) / 2, 0] });
        b.box(0.02, hh, 0.02, BRASS, { bucket: "brass", at: [x + (j * (w / 2 - 0.25)) / 2, y, 0] });
      }
    }
    b.cyl(0.018, 0.018, 0.62, BRASS, { bucket: "brass", at: [cx + k * 0.09, 1.12, 0.05] }, 8);
  }
}

function ceiling(b: Builder) {
  const { x0, x1, z0, z1, h } = HALL;
  b.wall([x0, h, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], 56, 42, P.ceiling);
  // coffers: beams both ways, a brass bead under each
  const bx = [-7.4, -3.7, 3.7, 7.4];
  const bz = [-5.2, -2.2, 3.4, 6.2];
  for (const x of bx) {
    b.box(0.26, 0.2, z1 - z0, P.lacquerHi, { at: [x, h - 0.1, 0] }, [1, 1, 30]);
    b.box(0.03, 0.02, z1 - z0, BRASS, { bucket: "brass", at: [x, h - 0.21, 0] });
  }
  for (const z of bz) {
    b.box(x1 - x0, 0.2, 0.26, P.lacquerHi, { at: [0, h - 0.1, z] }, [40, 1, 1]);
    b.box(x1 - x0, 0.02, 0.03, BRASS, { bucket: "brass", at: [0, h - 0.21, z] });
  }
  // downlights in the coffers
  for (const x of [-9.2, -5.55, 5.55, 9.2])
    for (const z of [-6.6, -3.7, 0.6, 4.8, 7.1]) {
      b.cyl(0.075, 0.075, 0.012, G.warm, { bucket: "glow", at: [x, h - 0.008, z] }, 14);
      b.ring(0.09, 0.012, BRASS, { bucket: "brass", at: [x, h - 0.008, z], rot: [Math.PI / 2, 0, 0] }, 18, 5);
    }
  // the rose the chandelier hangs from
  b.lathe([[1.5, h], [1.5, h - 0.05], [1.34, h - 0.09], [0.4, h - 0.1], [0, h - 0.16]], P.lacquerHi, { at: [0, 0, 0.6] }, 48);
  b.ring(1.5, 0.025, BRASS, { bucket: "brass", at: [0, h - 0.05, 0.6], rot: [Math.PI / 2, 0, 0] }, 56, 6);
  b.ring(1.36, 0.018, dim(G.warm, 0.7), { bucket: "glow", at: [0, h - 0.085, 0.6], rot: [Math.PI / 2, 0, 0] }, 56, 5);
}

/** two brass rings of bulbs on fine rods */
function chandelier(b: Builder) {
  b.within({ at: [0, 0, 0.6] }, () => {
    b.cyl(0.02, 0.02, 1, BRASS, { bucket: "brass", at: [0, HALL.h - 0.5, 0] }, 8);
    b.ball(0.09, BRASS, { bucket: "brass", at: [0, 4.2, 0] }, 14);
    for (const [r, y, n] of [[1.55, 3.72, 28], [0.95, 3.42, 18]] as const) {
      b.ring(r, 0.03, BRASS, { bucket: "brass", at: [0, y, 0], rot: [Math.PI / 2, 0, 0] }, 72, 8);
      b.ring(r, 0.012, BRASS, { bucket: "brass", at: [0, y - 0.09, 0], rot: [Math.PI / 2, 0, 0] }, 72, 5);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        b.cyl(0.022, 0.014, 0.05, BRASS, { bucket: "brass", at: [x, y + 0.05, z] }, 8);
        b.ball(0.036, G.warm, { bucket: "glow", at: [x, y + 0.1, z], scale: [1, 1.35, 1] }, 9);
        // a glass drop under each
        b.add(dropGeometry(), [0.95, 0.85, 1], { bucket: "gloss", at: [x, y - 0.15, z] });
      }
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + (r > 1 ? 0.4 : 0);
        b.tube([[Math.cos(a) * r, y, Math.sin(a) * r], [Math.cos(a) * r * 0.45, y + (4.2 - y) * 0.62, Math.sin(a) * r * 0.45], [0, 4.2, 0]], 0.008, BRASS, { bucket: "brass" }, 8, false, 5);
      }
    }
  });
}
function dropGeometry() {
  const g = new OctahedronGeometry(0.026);
  g.scale(1, 1.9, 1);
  return g;
}

/** the live arena: a small ring with neon ropes, a cube of screens over it */
function arena(b: Builder) {
  const { x, z } = AT.arena;
  b.within({ at: [x, 0, z] }, () => {
    b.lathe([[1.68, 0], [1.68, 0.1], [1.6, 0.13], [1.5, 0.13], [1.5, 0.3], [1.44, 0.34], [0, 0.34]], P.lacquerHi, {}, 64);
    b.ring(1.68, 0.02, BRASS, { bucket: "brass", at: [0, 0.11, 0], rot: [Math.PI / 2, 0, 0] }, 72, 6);
    b.ring(1.475, 0.028, BRASS, { bucket: "brass", at: [0, 0.33, 0], rot: [Math.PI / 2, 0, 0] }, 72, 6);
    b.ring(1.54, 0.018, G.pink, { bucket: "glow", at: [0, 0.15, 0], rot: [Math.PI / 2, 0, 0] }, 72, 5);
    b.quad("signs", signUv("mat"), 2.82, 2.82, { at: [0, 0.347, 0], rot: [-Math.PI / 2, 0, 0], bright: 0.62, tint: "#e8d4ff" });
    const n = 8;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2;
      b.within({ at: [Math.cos(a) * 1.4, 0.34, Math.sin(a) * 1.4] }, () => {
        b.cyl(0.03, 0.036, 0.78, BRASS, { bucket: "brass", at: [0, 0.39, 0] }, 12);
        b.ball(0.052, BRASS, { bucket: "brass", at: [0, 0.82, 0] }, 12);
      });
    }
    const rope = (y: number, c: V3) => {
      const pts: V3[] = [];
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * Math.PI * 2;
        const m = ((i + 1) / n) * Math.PI * 2;
        pts.push([Math.cos(a) * 1.4, y, Math.sin(a) * 1.4], [Math.cos(m) * 1.33, y - 0.035, Math.sin(m) * 1.33]);
      }
      b.tube(pts, 0.013, c, { bucket: "glow" }, 96, true, 5);
    };
    rope(0.66, G.pink);
    rope(0.86, G.lav);
    rope(1.05, G.pink);
    // a champion's cup in the middle
    b.within({ at: [0, 0.34, 0] }, () => {
      b.cyl(0.26, 0.3, 0.34, P.lacquer, { bucket: "gloss", at: [0, 0.17, 0] }, 28);
      b.ring(0.27, 0.014, BRASS, { bucket: "brass", at: [0, 0.34, 0], rot: [Math.PI / 2, 0, 0] }, 32, 6);
      b.lathe([[0.13, 0.35], [0.13, 0.38], [0.04, 0.43], [0.035, 0.52], [0.06, 0.55], [0.17, 0.68], [0.2, 0.86], [0.21, 0.88], [0.18, 0.86], [0, 0.72]], BRASS, { bucket: "brass" }, 32);
      for (const k of [-1, 1]) b.ring(0.085, 0.014, BRASS, { bucket: "brass", at: [k * 0.21, 0.76, 0] }, 20, 6);
    });
    // the cube
    b.within({ at: [0, 3.05, 0] }, () => {
      for (const k of [-1, 1]) b.cyl(0.012, 0.012, 1.8, BRASS, { bucket: "brass", at: [k * 0.5, 1.25, 0] }, 6);
      b.box(1.62, 0.78, 1.62, "#140828", { flat: true });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        b.within({ rot: [0, a - Math.PI / 4, 0] }, () => sign(b, "arena", 1.52, [0, 0, 0.815], { atlas: "signs", bright: 1.35, h: 0.66 }));
        b.box(0.05, 0.86, 0.05, BRASS, { bucket: "brass", at: [Math.cos(a) * 0.815 * Math.SQRT2, 0, Math.sin(a) * 0.815 * Math.SQRT2] });
      }
      for (const y of [-0.41, 0.41]) b.box(1.7, 0.05, 1.7, BRASS, { bucket: "brass", at: [0, y, 0] });
    });
  });
}

/** roulette: the wheel at one end, the layout along the rest; it stands a little turned to the door */
export const WHEEL = { x: -0.78, y: 0.985, r: 0.36 } as const;
export const ROULETTE_TURN = -0.35;
function roulette(b: Builder) {
  const { x, z } = AT.roulette;
  b.within({ at: [x, 0, z], rot: [0, ROULETTE_TURN, 0] }, () => {
    // legs, body, padded rail
    for (const k of [-0.78, 0.72]) b.lathe([[0.3, 0], [0.3, 0.05], [0.16, 0.12], [0.11, 0.3], [0.13, 0.6], [0.24, 0.74]], P.lacquer, { bucket: "gloss", at: [k, 0, 0] }, 24);
    for (const k of [-0.78, 0.72]) b.ring(0.3, 0.012, BRASS, { bucket: "brass", at: [k, 0.055, 0], rot: [Math.PI / 2, 0, 0] }, 28, 5);
    b.slab(2.7, 0.16, 1.36, 0.42, P.lacquer, { bucket: "gloss", at: [0, 0.8, 0] });
    b.slab(2.58, 0.02, 1.24, 0.38, P.felt, { at: [0, 0.885, 0] });
    railLoop(b, 2.62, 1.28, 0.4, 0.9, 0.055);
    b.slab(2.74, 0.022, 1.4, 0.44, BRASS, { bucket: "brass", at: [0, 0.745, 0] });
    sign(b, "layout", 1.52, [0.4, 0.8975, 0.02], { atlas: "signs", rot: [-Math.PI / 2, 0, 0], bright: 0.95, h: 1.06 });
    // the bowl; the wheel itself turns (Scene)
    b.lathe([[0.52, 0.89], [0.53, 0.96], [0.49, 1.0], [0.45, 0.985], [0.38, 0.945], [0, 0.94]], P.wood, { bucket: "gloss", at: [WHEEL.x, 0, 0] }, 48);
    b.ring(0.505, 0.014, BRASS, { bucket: "brass", at: [WHEEL.x, 0.995, 0], rot: [Math.PI / 2, 0, 0] }, 56, 6);
    b.lathe([[0.07, 0.98], [0.05, 1.03], [0.018, 1.06], [0.018, 1.12], [0.035, 1.14], [0, 1.17]], BRASS, { bucket: "brass", at: [WHEEL.x, 0, 0] }, 20);
    for (const [cx, cz, n, c] of [[0.02, -0.44, 7, "#ff3fae"], [0.1, -0.44, 5, "#6e54ff"], [0.18, -0.44, 9, "#1f8f5f"], [0.62, 0.12, 4, "#ff3fae"], [1.0, -0.14, 3, "#6e54ff"], [0.3, 0.32, 5, "#d9a845"]] as const) chips(b, cx, 0.898, cz, n, c);
    stool(b, 0.1, 1.02);
    stool(b, 0.78, 1.02);
  });
  pendant(b, x + 0.3, z - 0.1, 2.35, HALL.h, 0.5);
}
/** a padded leather rail round a rounded-rectangle table */
function railLoop(b: Builder, w: number, d: number, r: number, y: number, t: number) {
  const pts = roundedRect(w, d, r).getPoints(8);
  const loop: V3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    if (Math.hypot(p.x - q.x, p.y - q.y) < 1e-3) continue;
    loop.push([p.x, y, p.y]);
    if (Math.hypot(p.x - q.x, p.y - q.y) > 0.6) for (const k of [0.33, 0.66]) loop.push([p.x + (q.x - p.x) * k, y, p.y + (q.y - p.y) * k]);
  }
  b.tube(loop, t, P.leather, { bucket: "gloss" }, 110, true, 9);
}

/** 21: a half-moon, the players on the visitor's side (-x), the dealer behind */
function table21(b: Builder) {
  const { x, z } = AT.table21;
  // built with the straight edge along local x, the curve toward +z, then turned to face -x
  b.within({ at: [x + 0.42, 0, z], rot: [0, -Math.PI / 2, 0] }, () => {
    const R = 1.12;
    b.lathe([[0.36, 0], [0.36, 0.05], [0.2, 0.12], [0.13, 0.3], [0.15, 0.6], [0.36, 0.76]], P.lacquer, { bucket: "gloss", at: [0, 0, 0.42] }, 28);
    b.ring(0.36, 0.013, BRASS, { bucket: "brass", at: [0, 0.055, 0.42], rot: [Math.PI / 2, 0, 0] }, 32, 5);
    // half-discs, from a turned profile over half a circle
    const half = (profile: [number, number][], color: string | V3, bucket: "gloss" | "brass" | "matte") => {
      for (let i = 0; i < 24; i++) {
        const a0 = (i / 24) * Math.PI;
        const a1 = ((i + 1) / 24) * Math.PI;
        for (let k = 0; k < profile.length - 1; k++) {
          const [r0, y0] = profile[k];
          const [r1, y1] = profile[k + 1];
          const p = (r: number, a: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r];
          const [A, B, C, D] = [p(r0, a0, y0), p(r0, a1, y0), p(r1, a1, y1), p(r1, a0, y1)];
          quadTo(b, B, A, D, C, color, bucket);
        }
      }
    };
    half([[0, 0.74], [R - 0.02, 0.74], [R + 0.02, 0.76], [R + 0.02, 0.87], [R - 0.06, 0.885], [0, 0.885]], P.lacquer, "gloss");
    b.box((R + 0.02) * 2, 0.145, 0.03, P.lacquer, { bucket: "gloss", at: [0, 0.812, -0.012] });
    const uv = signUv("felt21");
    b.quad("signs", uv, 2.14, 1.07, { at: [0, 0.8925, 0.535], rot: [-Math.PI / 2, 0, 0], bright: 0.95 });
    const arc: V3[] = [];
    for (let i = 0; i <= 20; i++) arc.push([Math.cos((i / 20) * Math.PI) * (R - 0.02), 0.9, Math.sin((i / 20) * Math.PI) * (R - 0.02)]);
    b.tube(arc, 0.058, P.leather, { bucket: "gloss" }, 60, false, 9);
    b.tube(arc.map(([a, , c]) => [a * 1.045, 0.765, c * 1.045] as V3), 0.014, BRASS, { bucket: "brass" }, 60, false, 6);
    // the shoe, the tray, two hands of cards
    b.box(0.17, 0.1, 0.24, P.lacquerHi, { bucket: "gloss", at: [0.78, 0.94, 0.16], rot: [0, 0.35, 0] });
    b.box(0.5, 0.03, 0.13, BRASS, { bucket: "brass", at: [0, 0.905, 0.1] });
    for (let i = 0; i < 6; i++) chips(b, -0.2 + i * 0.08, 0.915, 0.1, 5, ["#ff3fae", "#6e54ff", "#1f8f5f", "#d9a845", "#ff3fae", "#6e54ff"][i]);
    const card = (cx: number, cz: number, r: number, back = false) => {
      b.box(0.07, 0.003, 0.1, P.white, { at: [cx, 0.896, cz], rot: [0, r, 0], flat: true, tint: () => 0.9 });
      b.box(0.052, 0.001, 0.08, back ? "#c4167f" : "#fff", { at: [cx, 0.8985, cz], rot: [0, r, 0], flat: true });
      if (!back) b.box(0.016, 0.001, 0.02, "#c4167f", { at: [cx, 0.8995, cz], rot: [0, r + 0.78, 0], flat: true });
    };
    card(-0.05, 0.3, 0.03);
    card(0.05, 0.3, -0.04, true);
    card(-0.4, 0.72, 0.4);
    card(-0.33, 0.74, 0.34);
    card(0.36, 0.73, -0.36);
    card(0.42, 0.7, -0.42);
    chips(b, -0.2, 0.893, 0.82, 4, "#ff3fae");
    chips(b, 0.2, 0.893, 0.82, 6, "#6e54ff");
    for (const a of [0.55, 1.18, 1.96, 2.59]) stool(b, Math.cos(a) * 1.42, Math.sin(a) * 1.42);
  });
  pendant(b, x, z, 2.35, HALL.h, 0.5);
}
/** one flat four-cornered face, corners anticlockwise from the front */
function quadTo(b: Builder, a: V3, c: V3, d: V3, e: V3, color: string | V3, bucket: "gloss" | "brass" | "matte") {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([...a, ...c, ...d, ...e]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  b.add(g, color, { bucket });
}

export const slotX = (i: number) => AT.slots.x + (i - (AT.slots.n - 1) / 2) * AT.slots.gap;
function slots(b: Builder) {
  for (let i = 0; i < AT.slots.n; i++) {
    b.within({ at: [slotX(i), 0, AT.slots.z] }, () => {
      const c = i % 2 ? G.lav : G.pink;
      b.slab(0.9, 0.72, 0.66, 0.08, P.lacquerHi, { bucket: "gloss", at: [0, 0.36, 0] });
      b.slab(0.9, 1.32, 0.5, 0.08, P.lacquerHi, { bucket: "gloss", at: [0, 1.36, -0.08] });
      // the belly's lit panel, the button deck, the reels
      b.box(0.62, 0.4, 0.02, i % 2 ? "#6e54ff" : "#d9459c", { at: [0, 0.37, 0.335], flat: true, tint: (p) => 0.35 + p.y * 1.2 });
      b.box(0.9, 0.05, 0.4, BRASS, { bucket: "brass", at: [0, 0.76, 0.2], rot: [0.22, 0, 0] });
      for (let k = 0; k < 4; k++) b.cyl(0.036, 0.036, 0.03, k === 3 ? G.pink : dim(G.warm, 0.55), { bucket: "glow", at: [-0.24 + k * 0.16, 0.8, 0.22], rot: [0.22, 0, 0] }, 14);
      b.box(0.8, 0.62, 0.05, BRASS, { bucket: "brass", at: [0, 1.24, 0.165] });
      sign(b, "slotReel", 0.7, [0, 1.24, 0.195], { atlas: "signs", bright: 1.25, h: 0.52 });
      for (const k of [-1, 1]) {
        b.box(0.024, 1.18, 0.024, c, { bucket: "glow", at: [k * 0.425, 1.36, 0.175] });
        b.box(0.02, 0.6, 0.02, c, { bucket: "glow", at: [k * 0.4, 0.38, 0.335] });
      }
      // the topper
      b.lathe([[0.3, 0], [0.3, 0.06]], BRASS, { bucket: "brass", at: [0, 1.99, -0.08] }, 24);
      b.box(0.86, 0.3, 0.1, "#1a0733", { at: [0, 1.79, 0.17], flat: true });
      sign(b, "slotTop", 0.86, [0, 1.79, 0.224], { bright: 1.9, h: 0.2 });
      b.add(heartGeometry(), G.pink, { bucket: "glow", at: [0, 2.21, -0.08], scale: 0.2 });
      // the arm
      b.cyl(0.018, 0.018, 0.42, BRASS, { bucket: "brass", at: [0.5, 1.2, 0.02], rot: [0.25, 0, 0] }, 8);
      b.ball(0.05, "#ff3fae", { bucket: "gloss", at: [0.5, 1.42, 0.075] }, 14);
      b.cyl(0.05, 0.05, 0.06, BRASS, { bucket: "brass", at: [0.475, 1.0, -0.03], rot: [0, 0, Math.PI / 2] }, 14);
      stool(b, 0, 0.72, 0.56);
    });
  }
}
/** the house heart, a unit wide, thick enough to catch the light */
export function heartGeometry(depth = 0.22) {
  const s = new Shape();
  s.moveTo(0, -0.42);
  s.bezierCurveTo(-0.12, -0.3, -0.5, -0.08, -0.5, 0.18);
  s.bezierCurveTo(-0.5, 0.46, -0.12, 0.52, 0, 0.24);
  s.bezierCurveTo(0.12, 0.52, 0.5, 0.46, 0.5, 0.18);
  s.bezierCurveTo(0.5, -0.08, 0.12, -0.3, 0, -0.42);
  const g = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 3, curveSegments: 14 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function atm(b: Builder) {
  b.within({ at: [AT.atm.x, 0, AT.atm.z] }, () => {
    b.slab(1.36, 2.36, 0.6, 0.12, "#2a1a78", { bucket: "gloss", at: [0, 1.18, -0.16] });
    b.slab(1.44, 0.1, 0.72, 0.12, BRASS, { bucket: "brass", at: [0, 0.05, -0.12] });
    b.box(1.18, 0.34, 0.06, "#0e0a30", { at: [0, 2.1, 0.13], flat: true });
    sign(b, "atmHead", 1.12, [0, 2.1, 0.165], { bright: 2.2, h: 0.28 });
    b.box(1.02, 0.78, 0.05, BRASS, { bucket: "brass", at: [0, 1.5, 0.14] });
    sign(b, "atmScreen", 0.94, [0, 1.5, 0.17], { atlas: "signs", bright: 1.35, h: 0.7 });
    // the shelf: keypad, card slot, the tray the money comes from
    b.slab(1.2, 0.1, 0.5, 0.06, "#3a2a98", { bucket: "gloss", at: [0, 0.98, 0.16] });
    for (let i = 0; i < 12; i++) b.box(0.05, 0.02, 0.045, P.white, { bucket: "gloss", at: [-0.34 + (i % 3) * 0.066, 1.04, 0.08 + Math.floor(i / 3) * 0.062] });
    b.box(0.34, 0.03, 0.06, "#0e0a30", { at: [0.26, 1.04, 0.2], flat: true });
    b.box(0.34, 0.012, 0.012, G.cyan, { bucket: "glow", at: [0.26, 1.06, 0.235] });
    b.box(0.72, 0.16, 0.03, "#0e0a30", { at: [0, 0.68, 0.15], flat: true });
    b.box(0.74, 0.016, 0.02, G.cyan, { bucket: "glow", at: [0, 0.775, 0.16] });
    sign(b, "bank", 0.9, [0, 0.36, 0.146], { atlas: "signs", bright: 0.9, h: 0.225 });
    for (const k of [-1, 1]) b.box(0.022, 2.12, 0.022, G.cyan, { bucket: "glow", at: [k * 0.62, 1.2, 0.14] });
    b.box(1.3, 0.022, 0.022, G.cyan, { bucket: "glow", at: [0, 2.345, 0.13] });
  });
}

/** the big screen's frame and stage, and the projector that throws the picture */
function screen(b: Builder) {
  const { x, y, z, w, h } = AT.screen;
  b.within({ at: [x, y, z] }, () => {
    b.box(w + 0.34, h + 0.34, 0.06, "#140828", { at: [0, 0, 0.02], flat: true });
    for (const k of [-1, 1]) {
      b.box(w + 0.42, 0.11, 0.18, BRASS, { bucket: "brass", at: [0, (k * (h + 0.32)) / 2, 0.08] });
      b.box(0.11, h + 0.42, 0.18, BRASS, { bucket: "brass", at: [(k * (w + 0.32)) / 2, 0, 0.08] });
      b.box(w + 0.1, 0.02, 0.03, G.pink, { bucket: "glow", at: [0, (k * (h + 0.12)) / 2, 0.075] });
      b.box(0.02, h + 0.1, 0.03, G.pink, { bucket: "glow", at: [(k * (w + 0.12)) / 2, 0, 0.075] });
    }
    // the crest
    b.add(heartGeometry(), ROSE_BRASS, { bucket: "brass", at: [0, h / 2 + 0.3, 0.12], scale: 0.42 });
  });
  // a low stage
  b.slab(7.2, 0.2, 0.9, 0.12, P.lacquerHi, { bucket: "gloss", at: [0, 0.1, -7.55] });
  b.box(7.1, 0.02, 0.02, G.pink, { bucket: "glow", at: [0, 0.035, -7.09] });
  b.box(7.16, 0.022, 0.03, BRASS, { bucket: "brass", at: [0, 0.19, -7.1] });
  // the projector, hung from the coffers
  b.within({ at: [0, 4.32, -2.2] }, () => {
    b.cyl(0.03, 0.03, 0.8, BRASS, { bucket: "brass", at: [0, 0.45, 0] }, 8);
    b.slab(0.52, 0.2, 0.44, 0.05, P.white, { bucket: "gloss" });
    b.cyl(0.075, 0.085, 0.14, BRASS, { bucket: "brass", at: [0, 0, -0.27], rot: [Math.PI / 2, 0, 0] }, 20);
    b.cyl(0.058, 0.058, 0.01, G.lav, { bucket: "glow", at: [0, 0, -0.345], rot: [Math.PI / 2, 0, 0] }, 18);
  });
}

/* ── the office ──────────────────────────────────────────────────────────────────────── */

export function buildOffice(mode: OfficeMode): Builder {
  const day = mode === "day" ? 1 : mode === "evening" ? 0.62 : 0.24;
  const room = boxOf(OFFICE);
  const lamps: Lamp[] = [
    { a: [-19.8, 3.5, -5], b: [-12.4, 3.5, -5], color: "#fff0d8", power: 1.5 * day, reach: 1.9 },
    { a: [-19.8, 3.5, -1.8], b: [-12.4, 3.5, -1.8], color: "#fff0d8", power: 1.5 * day, reach: 1.9 },
    // desk lamps and screens stay on
    ...DESKS.flatMap((d): Lamp[] => [
      { a: [d.x - 0.1, 1.5, d.z + 0.5], color: "#ffb35c", power: mode === "day" ? 0.5 : 1.5, reach: 0.7 },
      { a: [d.x + 0.2, 1.2, d.z], color: "#a99bff", power: 0.55, reach: 0.6 },
    ]),
    { a: [-11, 2.4, -5.4], b: [-11, 2.4, -2.4], color: "#c9a4ff", power: 0.6, reach: 1.6 },
    ...(mode === "evening" ? [{ a: [DANCE.x, 3.2, DANCE.z] as V3, color: "#ff62c4", power: 2, reach: 1.7 }] : []),
    { a: [-20.6, 3, -3.8], color: "#ff62c4", power: 0.8, reach: 1.1 },
  ];
  const b = new Builder({ lamps, up: "#c7b8ff", under: "#a4684a", ambient: 0.22 + 0.24 * day, room });
  const { h } = OFFICE;
  const wallFace = (len: number, holes: readonly Hole[]) => {
    face(b, len, 0, 0.9, holes, P.wood, 0.02);
    face(b, len, 0.9, h, holes, "#8f7fd6");
    rail(b, len, 0.9, 0.05, 0.05, holes, P.woodHi);
    rail(b, len, 0.08, 0.16, 0.05, holes, "#4a2618");
    rail(b, len, h - 0.06, 0.12, 0.08, holes, P.trim);
  };
  // plank floor
  const n = 26;
  for (let i = 0; i < n; i++) {
    const d = (OFFICE.z1 - OFFICE.z0) / n;
    const tone = 0.86 + 0.24 * (((i * 7) % 5) / 5);
    b.wall([OFFICE.x0, 0, OFFICE.z0 + d * (i + 1) - 0.006], [OFFICE.x1 - OFFICE.x0, 0, 0], [0, 0, -d + 0.012], 32, 1, "#8a5236", { tint: (p) => tone * (0.94 + 0.08 * Math.sin(p.x * 2.1 + i * 1.7)) });
  }
  b.wall([OFFICE.x0, -0.004, OFFICE.z1], [OFFICE.x1 - OFFICE.x0, 0, 0], [0, 0, OFFICE.z0 - OFFICE.z1], 1, 1, "#2a130c");
  b.wall([OFFICE.x1, 0, OFFICE_WAY.z1], [0.31, 0, 0], [0, 0, OFFICE_WAY.z0 - OFFICE_WAY.z1], 2, 12, "#6b3a26");
  b.wall([OFFICE.x0, h, OFFICE.z0], [OFFICE.x1 - OFFICE.x0, 0, 0], [0, 0, OFFICE.z1 - OFFICE.z0], 24, 22, "#cfc4f2");

  against(b, OFFICE, "back", (len, s) => {
    wallFace(len, []);
    // a window on the night, or the day, behind the desks: a framed gradient
    shelf(b, s(-13), 1.65);
    shelf(b, s(-13), 2.2);
    sign(b, "poster", 0.78, [s(-16.6), 2.05, 0.03], { atlas: "signs", bright: 0.35 + 0.5 * day });
    frameRound(b, s(-16.6), 2.05, 0.78, 1.036);
  });
  against(b, OFFICE, "front", (len, s) => {
    wallFace(len, []);
    sign(b, "whiteboard", 2, [s(-16.7), 2, 0.04], { atlas: "signs", bright: 0.35 + 0.55 * day });
    frameRound(b, s(-16.7), 2, 2, 1);
  });
  against(b, OFFICE, "left", (len, s) => {
    wallFace(len, []);
    // the house sign over the sofa
    sign(b, "simp", 1.9, [s(-3.8), 2.35, 0.06], { bright: 2.1 });
  });
  against(b, OFFICE, "right", (len, s) => {
    wallFace(len, [{ s0: s(OFFICE_WAY.z0), s1: s(OFFICE_WAY.z1), t0: 0, t1: OFFICE_WAY.h }]);
  });
  // ceiling lights
  for (const z of [-5, -1.8]) {
    b.box(7.6, 0.05, 0.16, P.white, { at: [-16.1, h - 0.18, z] });
    b.box(7.5, 0.012, 0.1, dim(G.warm, 0.12 + 0.75 * day), { bucket: "glow", at: [-16.1, h - 0.21, z] });
  }
  DESKS.forEach((d, i) => desk(b, d.x, d.z, i, mode));
  // the sofa under the sign
  b.within({ at: [-20.5, 0, -3.8] }, () => {
    b.slab(0.86, 0.34, 2.5, 0.1, P.leather, { bucket: "gloss", at: [0, 0.27, 0] });
    b.slab(0.26, 0.5, 2.5, 0.1, P.leather, { bucket: "gloss", at: [-0.32, 0.62, 0] });
    for (const k of [-1, 1]) {
      b.slab(0.86, 0.3, 0.24, 0.09, P.leather, { bucket: "gloss", at: [0, 0.5, k * 1.2] });
      b.slab(0.4, 0.14, 0.4, 0.06, k > 0 ? "#6e54ff" : "#f6dc95", { bucket: "gloss", at: [0, 0.56, k * 0.72], rot: [0, 0.3 * k, 0.9] });
      for (const j of [-1, 1]) b.cyl(0.025, 0.018, 0.1, BRASS, { bucket: "brass", at: [j * 0.34, 0.05, k * 1.1] }, 8);
    }
  });
  plant(b, -20.5, -7.4, 1, 4);
  plant(b, -20.5, 0.45, 1.05, 6);
  return b;
}
function frameRound(b: Builder, s: number, y: number, w: number, h: number) {
  for (const k of [-1, 1]) {
    b.box(w + 0.07, 0.035, 0.05, BRASS, { bucket: "brass", at: [s, y + (k * (h + 0.035)) / 2, 0.03] });
    b.box(0.035, h + 0.07, 0.05, BRASS, { bucket: "brass", at: [s + (k * (w + 0.035)) / 2, y, 0.03] });
  }
}
function shelf(b: Builder, s: number, y: number) {
  b.box(1.9, 0.04, 0.26, P.woodHi, { at: [s, y, 0.13] });
  const cols = ["#6e54ff", "#ff3fae", "#f6dc95", "#4fc8f0", "#f7f3ff", "#7a1f86"];
  let x = s - 0.88;
  for (let i = 0; x < s + 0.35; i++) {
    const w = 0.035 + ((i * 13) % 5) * 0.008;
    const hh = 0.24 + ((i * 7) % 6) * 0.02;
    b.box(w, hh, 0.18, cols[(i * 5 + Math.round(y * 3)) % cols.length], { at: [x + w / 2, y + 0.02 + hh / 2, 0.12] });
    x += w + 0.004;
  }
  b.add(heartGeometry(), BRASS, { bucket: "brass", at: [s + 0.68, y + 0.17, 0.13], scale: 0.28 });
}
/** a desk of one's own: a screen turned to the doorway, a lamp, a mug, a chair */
function desk(b: Builder, x: number, z: number, i: number, mode: OfficeMode) {
  b.within({ at: [x, 0, z] }, () => {
    b.slab(0.78, 0.045, 1.52, 0.05, P.woodHi, { bucket: "gloss", at: [0, 0.74, 0] });
    for (const k of [-1, 1]) {
      b.box(0.05, 0.72, 0.05, BRASS, { bucket: "brass", at: [0.3, 0.36, k * 0.68] });
      b.box(0.05, 0.72, 0.05, BRASS, { bucket: "brass", at: [-0.3, 0.36, k * 0.68] });
    }
    b.box(0.03, 0.4, 1.36, P.velvetDeep, { at: [-0.32, 0.5, 0] });
    b.box(0.5, 0.5, 0.4, P.lacquerHi, { at: [0.02, 0.46, 0.5] });
    for (const y of [0.34, 0.56]) b.box(0.012, 0.02, 0.16, BRASS, { bucket: "brass", at: [0.278, y, 0.5] });
    // the screen, its back to the wall
    b.within({ at: [-0.2, 0, 0] }, () => {
      b.slab(0.2, 0.014, 0.28, 0.03, P.steel, { bucket: "gloss", at: [0, 0.768, 0] });
      b.box(0.02, 0.2, 0.05, P.steel, { bucket: "gloss", at: [-0.03, 0.86, 0] });
      b.box(0.035, 0.46, 0.76, "#1a1030", { bucket: "gloss", at: [0, 1.12, 0] });
      const s = seatScreen(i, mode);
      b.quad("monitors", monitorUv(s), 0.72, 0.42, { at: [0.0185, 1.125, 0], rot: [0, Math.PI / 2, 0], bright: s === 3 ? 0.7 : 1.3 });
    });
    b.box(0.13, 0.014, 0.42, P.white, { bucket: "gloss", at: [0.14, 0.77, 0] });
    b.slab(0.09, 0.02, 0.055, 0.02, P.white, { bucket: "gloss", at: [0.16, 0.773, -0.32] });
    // mug, papers
    b.cyl(0.036, 0.032, 0.09, i % 2 ? "#ff3fae" : "#6e54ff", { bucket: "gloss", at: [0.12, 0.808, 0.36] }, 14);
    b.box(0.2, 0.012, 0.28, P.cream, { at: [0.06, 0.769, -0.54], rot: [0, 0.12, 0] });
    // the lamp
    b.within({ at: [-0.2, 0.762, 0.56] }, () => {
      b.cyl(0.07, 0.08, 0.02, BRASS, { bucket: "brass", at: [0, 0.01, 0] }, 18);
      b.tube([[0, 0.02, 0], [-0.03, 0.22, 0], [0.02, 0.38, 0], [0.1, 0.42, 0]], 0.008, BRASS, { bucket: "brass" }, 12, false, 6);
      b.lathe([[0.075, 0], [0.03, 0.075], [0, 0.08]], "#c4167f", { bucket: "gloss", at: [0.11, 0.36, 0] }, 18);
      b.ball(0.03, G.amber, { bucket: "glow", at: [0.11, 0.365, 0] }, 10);
    });
    // the chair: its back to the visitor's side
    b.within({ at: [0.72, 0, 0] }, () => {
      b.cyl(0.02, 0.02, 0.36, P.steel, { bucket: "gloss", at: [0, 0.26, 0] }, 8);
      for (let k = 0; k < 5; k++) b.box(0.24, 0.022, 0.035, P.steel, { bucket: "gloss", at: [Math.cos((k / 5) * 6.283) * 0.13, 0.07, Math.sin((k / 5) * 6.283) * 0.13], rot: [0, (-k / 5) * 6.283, 0] });
      b.slab(0.44, 0.07, 0.46, 0.08, P.velvet, { bucket: "gloss", at: [0, 0.46, 0] });
      b.slab(0.06, 0.36, 0.4, 0.028, P.velvet, { bucket: "gloss", at: [0.23, 0.78, 0], rot: [0, 0, -0.1] });
      b.box(0.02, 0.24, 0.05, P.steel, { bucket: "gloss", at: [0.24, 0.56, 0] });
    });
  });
}
/** which picture a desk's screen shows: at night only the night shift's is awake */
const seatScreen = (i: number, mode: OfficeMode) => (mode === "night" && i !== 2 ? 3 : [0, 1, 2, 1, 0, 2][i % 6]);

/* ── the museum ──────────────────────────────────────────────────────────────────────── */

export function buildMuseum(): Builder {
  const spots = Array.from({ length: PLINTHS }, (_, i) => plinth(i, PLINTHS));
  const lamps: Lamp[] = [
    ...spots.map((p): Lamp => ({ a: [p.x, 3.9, p.z], color: "#d6ccff", power: 5, reach: 1.7, down: 0.88 })),
    ...spots.map((p): Lamp => ({ a: [p.x, 1.25, p.z], color: "#b08cff", power: 0.5, reach: 0.7 })),
    { a: [11.6, 4, -7.7], b: [18.9, 4, -7.7], color: "#9a5cff", power: 0.85, reach: 1.4 },
    { a: [11.6, 4, 0.3], b: [18.9, 4, 0.3], color: "#9a5cff", power: 0.85, reach: 1.4 },
    { a: [18.9, 4, -7.7], b: [18.9, 4, 0.3], color: "#a877ff", power: 1.1, reach: 1.5 },
    { a: [18.8, 0.15, -7.7], b: [18.8, 0.15, 0.3], color: "#ff62c4", power: 0.6, reach: 0.9 },
    { a: [11, 2.3, -4.6], b: [11, 2.3, -2.8], color: "#ffc9a0", power: 0.7, reach: 1.3 },
  ];
  const b = new Builder({ lamps, up: "#a57cff", under: "#5a1f8a", ambient: 0.2, room: boxOf(MUSEUM) });
  const { h } = MUSEUM;
  const wallFace = (len: number, holes: readonly Hole[]) => {
    // tall ribs of plaster, so the light has something to run down
    face(b, len, 0, h, holes, "#5e3a9c");
    const n = Math.round(len / 0.5);
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * len;
      if (holes.some((o) => s > o.s0 - 0.12 && s < o.s1 + 0.12)) continue;
      b.box(0.07, h - 0.3, 0.07, "#7450b4", { at: [s, h / 2, 0.035] }, [1, 14, 1]);
    }
    rail(b, len, 0.1, 0.2, 0.09, holes, "#351a62");
    rail(b, len, h - 0.1, 0.2, 0.14, holes, "#351a62");
    rail(b, len, h - 0.22, 0.02, 0.12, holes, dim(G.monad, 0.8), "glow");
  };
  b.wall([MUSEUM.x0, 0, MUSEUM.z1], [MUSEUM.x1 - MUSEUM.x0, 0, 0], [0, 0, MUSEUM.z0 - MUSEUM.z1], 40, 42, "#4c2c80");
  b.wall([HALL.x1, 0, MUSEUM_WAY.z1], [0.31, 0, 0], [0, 0, MUSEUM_WAY.z0 - MUSEUM_WAY.z1], 2, 10, "#4c2c80");
  b.wall([MUSEUM.x0, h, MUSEUM.z0], [MUSEUM.x1 - MUSEUM.x0, 0, 0], [0, 0, MUSEUM.z1 - MUSEUM.z0], 20, 20, "#24103f");
  against(b, MUSEUM, "back", (len) => wallFace(len, []));
  against(b, MUSEUM, "front", (len) => wallFace(len, []));
  against(b, MUSEUM, "left", (len, s) => wallFace(len, [{ s0: s(MUSEUM_WAY.z1), s1: s(MUSEUM_WAY.z0), t0: 0, t1: MUSEUM_WAY.h }]));
  against(b, MUSEUM, "right", (len, s) => {
    wallFace(len, []);
    sign(b, "museum", 4.4, [s(-3.7), 3.35, 0.12], { bright: 2.2 });
  });
  spots.forEach((p) => {
    b.within({ at: [p.x, 0, p.z] }, () => {
      b.lathe([[0.42, 0], [0.42, 0.06], [0.34, 0.1], [0.3, 0.16], [0.28, 0.82], [0.34, 0.88], [0.36, 0.94], [0.36, 0.97], [0, 0.97]], "#b7a0ea", {}, 32);
      b.ring(0.365, 0.012, BRASS, { bucket: "brass", at: [0, 0.955, 0], rot: [Math.PI / 2, 0, 0] }, 40, 6);
      b.ring(0.3, 0.013, G.monad, { bucket: "glow", at: [0, 0.982, 0], rot: [Math.PI / 2, 0, 0] }, 40, 5);
      b.ring(0.425, 0.012, dim(G.monad, 0.8), { bucket: "glow", at: [0, 0.012, 0], rot: [Math.PI / 2, 0, 0] }, 44, 5);
      // the downlight over it
      b.cyl(0.09, 0.09, 0.1, "#120a3c", { at: [0, h - 0.05, 0] }, 16);
      b.cyl(0.066, 0.066, 0.01, G.lav, { bucket: "glow", at: [0, h - 0.105, 0] }, 14);
    });
  });
  // a round bench in the middle
  b.lathe([[0.5, 0.06], [0.5, 0.34], [0, 0.34]], "#351a62", { at: [14.4, 0, -6.6] }, 32);
  b.lathe([[0.52, 0.34], [0.56, 0.37], [0.56, 0.43], [0.5, 0.46], [0, 0.46]], P.velvet, { bucket: "gloss", at: [14.4, 0, -6.6] }, 32);
  return b;
}

/* ── the street ──────────────────────────────────────────────────────────────────────── */

export function buildStreet(): Builder {
  const { z, monad, category } = STREET;
  const lamps: Lamp[] = [
    { a: [monad.x - 3.6, 3.1, z - 1.4], b: [monad.x + 3.6, 3.1, z - 1.4], color: "#e6dcff", power: 1.5, reach: 2 },
    { a: [category.x - 3.6, 3.1, z - 1.4], b: [category.x + 3.6, 3.1, z - 1.4], color: "#ffdcae", power: 1.5, reach: 2 },
    { a: [-11.6, 4.2, 15.2], color: "#ffbe73", power: 2.2, reach: 1.7 },
    { a: [0, 4.2, 15.2], color: "#ffbe73", power: 2.2, reach: 1.7 },
    { a: [11.6, 4.2, 15.2], color: "#ffbe73", power: 2.2, reach: 1.7 },
    { a: [-6, 2.4, 7.6], b: [6, 2.4, 7.6], color: "#ff9fe0", power: 0.9, reach: 2.4 },
  ];
  const b = new Builder({ lamps, up: "#5b6cff", under: "#2a2470", ambient: 0.3 });
  // road, kerbs, pavements
  b.wall([-26, -0.12, 14.6], [52, 0, 0], [0, 0, -5.2], 80, 12, "#3a3560");
  b.wall([-26, 0, 9.4], [52, 0, 0], [0, 0, -1.3], 80, 4, "#7d74a8");
  b.wall([-26, 0, z], [52, 0, 0], [0, 0, -3.9], 80, 9, "#7d74a8");
  b.box(52, 0.13, 0.16, "#a79fd0", { at: [0, -0.06, 14.6] }, [60, 1, 1]);
  for (let i = 0; i < 13; i++) b.box(1.5, 0.004, 0.12, "#e8e2ff", { at: [-24 + i * 4, -0.115, 12] });

  building(b, monad.x, z, monad.w, monad.h, "#6a5fae", "streetMonad", "#efeaff", 3);
  building(b, category.x, z, category.w, category.h, "#8a4f52", "streetCategory", "#ffe9c9", 8);
  // the neighbours, further back and darker
  for (const [x, w, h, d, c] of [[-15.6, 7.6, 9, 0.6, "#2c2a66"], [15.8, 8, 15, 0.4, "#2f2560"], [0, 3.4, 8, 3, "#252055"], [-23.6, 8, 14, 1, "#241f52"], [24, 8, 10, 1, "#241f52"]] as const) {
    b.box(w, h, 5, c, { at: [x, h / 2, z + d + 2.5] }, [6, 10, 1]);
    windows(b, x, z + d, w, h, 1.2, 0.34, Math.round(x + 40));
  }
  // street lamps
  for (const x of [-11.6, 0, 11.6]) {
    b.within({ at: [x, 0, 15.2] }, () => {
      b.lathe([[0.13, 0], [0.13, 0.12], [0.06, 0.3], [0.04, 0.5], [0.035, 3.9], [0.06, 3.95]], "#1c1640", {}, 12);
      b.ball(0.2, G.amber, { bucket: "glow", at: [0, 4.14, 0] }, 14);
      b.lathe([[0.22, 4.28], [0.1, 4.4], [0, 4.46]], "#1c1640", {}, 14);
      b.quad("halo", signUv("halo"), 2.6, 2.6, { at: [0, 4.14, -0.25], rot: [0, Math.PI, 0], tint: "#ff9f4a", bright: 0.5 });
    });
  }
  return b;
}
/** one of the two offices: brick or stone above, a lit glass front below, its name over the door */
function building(b: Builder, x: number, z: number, w: number, h: number, color: string, id: SignId, light: string, seed: number) {
  const g = 3.7; // the ground floor's height
  b.within({ at: [x, 0, z] }, () => {
    b.box(w, h - g, 5, color, { at: [0, g + (h - g) / 2, 2.5] }, [16, 16, 1]);
    b.box(w + 0.24, 0.24, 0.5, color, { at: [0, g + 0.02, 0.05] }, [16, 1, 1]);
    b.box(w + 0.3, 0.34, 0.6, color, { at: [0, h - 0.1, 0.1] }, [12, 1, 1]);
    for (const k of [-1, 1]) b.box(0.42, g, 0.5, color, { at: [k * (w / 2 - 0.21), g / 2, 0.2] }, [2, 8, 1]);
    // the lobby, a real recess so it moves as one walks past the window
    const iw = w - 0.84;
    b.box(iw, 0.02, 2.6, "#d9b48a", { at: [0, 0.02, 1.4], flat: true, tint: (p) => 0.9 - (p.z - z) * 0.12 });
    b.box(iw, 0.02, 2.6, light, { at: [0, g - 0.1, 1.4], flat: true });
    for (const k of [-1, 1]) b.box(0.02, g, 2.6, "#e8caa6", { at: [(k * iw) / 2, g / 2, 1.4], flat: true });
    b.quad("signs", signUv("lobby"), iw, g - 0.1, { at: [0, g / 2, 2.6], rot: [0, Math.PI, 0], bright: 0.95, tint: light });
    for (let i = 0; i < 3; i++) b.box(iw * 0.26, 0.04, 0.1, G.warm, { bucket: "glow", at: [(i - 1) * iw * 0.33, g - 0.14, 1.2] });
    // a front desk and two plants
    b.box(1.9, 1, 0.5, "#4a2f58", { at: [iw * 0.24, 0.5, 1.7], flat: true });
    b.box(2, 0.05, 0.6, "#e8c77c", { at: [iw * 0.24, 1.02, 1.7], flat: true });
    for (const k of [-0.44, -0.12]) {
      b.cyl(0.2, 0.15, 0.4, "#c9925c", { at: [iw * k, 0.2, 1], flat: true }, 12);
      b.ball(0.42, "#3d7d5a", { at: [iw * k, 0.78, 1], flat: true, scale: [1, 1.25, 1], tint: (p) => 0.6 + (p.y - 0.4) * 0.6 }, 10);
    }
    // glazing bars and the door
    for (let i = 0; i <= 6; i++) b.box(0.06, g - 0.2, 0.08, "#241a3c", { at: [-iw / 2 + (iw * i) / 6, g / 2, 0.02], flat: true });
    b.box(iw, 0.06, 0.08, "#241a3c", { at: [0, 2.55, 0.02], flat: true });
    // the name, on a lit box over the glass
    b.box(w * 0.74, w * 0.74 * 0.215 + 0.12, 0.3, "#1a1436", { at: [0, g + 0.86, -0.12], flat: true });
    b.quad("signs", signUv(id), w * 0.72, w * 0.72 * 0.215, { at: [0, g + 0.86, -0.28], rot: [0, Math.PI, 0], bright: 1.35 });
    windows(b, 0, 0, w, h, 1.75, 0.62, seed, g + 1.9);
  });
}
/** rows of windows, some lit */
function windows(b: Builder, x: number, z: number, w: number, h: number, gap: number, lit: number, seed: number, from = 1.4) {
  let r = seed * 0.6180339;
  const rnd = () => (r = (r * 9.301 + 0.49297) % 1);
  const n = Math.floor((w - 0.6) / gap);
  for (let y = from; y < h - 1; y += gap * 1.05)
    for (let i = 0; i < n; i++) {
      const cx = x + (i - (n - 1) / 2) * gap;
      const on = rnd() < lit;
      const warm = rnd() > 0.4;
      const k = on ? 0.5 + rnd() * 0.7 : 0.05;
      const c: V3 = warm ? [1.25 * k, 0.78 * k, 0.4 * k] : [0.6 * k, 0.62 * k, 1.35 * k];
      b.box(gap * 0.52, gap * 0.62, 0.03, c, { at: [cx, y, z - 0.02], flat: true, tint: (p) => 0.75 + (p.y - y) * 0.45 });
      b.box(gap * 0.6, 0.06, 0.14, "#8d84bd", { at: [cx, y - gap * 0.34, z - 0.06] });
    }
}
