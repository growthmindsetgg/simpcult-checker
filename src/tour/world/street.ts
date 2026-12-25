/**
 * What the front window looks out on: the Monad and Category Labs offices over the road, a small
 * blossom garden between them, the neighbours, the pavement.
 *
 * Each building is made in its own frame: x to the right as one sees it, y up, z out toward the
 * casino, its front at z 0. The ground floors are real rooms with their own lamps, so they move
 * behind the glass as one walks past; the glass is a sheet of added light (textures.ts, "sheen"),
 * and the dark windows upstairs are tinted metal, which mirrors the light panels as brass does.
 */
import { Path, Shape } from "three";
import { STREET } from "../plan";
import { Builder, type Lamp, type V3 } from "./kit";
import { BRASS, G, dim, sign } from "./paint";
import type { SignId } from "./textures";

/** how tall the ground floor is, and how far in the room behind the glass goes */
const GROUND = 3.7;
const HEAD = 3.35;
const DEEP = 3.4;
/** the door's middle, off the building's own toward the garden; the doors, and the name over them */
const DOOR = 1.35;
const DOOR_W = 2;
const NAME_W = 5.1;

type Look = {
  id: SignId;
  /** the wall, its trim, the metal of the shopfront */
  wall: string;
  trim: string;
  metal: V3;
  /** the light that washes up the front, and the light in the lobby */
  wash: string;
  lobby: string;
  /** what the lamp behind the name throws on the wall */
  halo: string;
  /** which side the garden is on, as one sees it */
  inner: 1 | -1;
};
const MONAD: Look = { id: "streetMonad", wall: "#7f6bb6", trim: "#cdc1f6", metal: [0.62, 0.56, 0.86], wash: "#a896ff", lobby: "#ffe3bd", halo: "#8d78ff", inner: -1 };
const CATEGORY: Look = { id: "streetCategory", wall: "#94616c", trim: "#f0dccb", metal: BRASS, wash: "#ffc493", lobby: "#ffd59c", halo: "#ff9d5c", inner: 1 };

/** the lamps of one building, in the world's own metres */
function lampsOf(x: number, w: number, l: Look): Lamp[] {
  const z = STREET.z;
  const near = x - l.inner * DOOR;
  const r = w / 2 - 1.4;
  return [
    // inside: a strip along the ceiling, and one low at the back wall
    { a: [x - r, HEAD - 0.4, z + 1.3], b: [x + r, HEAD - 0.4, z + 1.3], color: l.lobby, power: 1.9, reach: 1.7 },
    { a: [x - r, 2.2, z + DEEP - 0.5], b: [x + r, 2.2, z + DEEP - 0.5], color: l.lobby, power: 0.7, reach: 1 },
    // under the canopy, and the wash up the front
    { a: [near - 1.2, 2.8, z - 0.8], b: [near + 1.2, 2.8, z - 0.8], color: "#ffd9a6", power: 1.1, reach: 1.1 },
    { a: [x - w / 2, GROUND + 0.1, z - 1.1], b: [x + w / 2, GROUND + 0.1, z - 1.1], color: l.wash, power: 1.35, reach: 2.6 },
  ];
}

export function buildStreet(): Builder {
  const { z, monad, category } = STREET;
  const lamps: Lamp[] = [
    ...lampsOf(monad.x, monad.w, MONAD),
    ...lampsOf(category.x, category.w, CATEGORY),
    { a: [-11.7, 4.1, 15.3], color: "#ffbe73", power: 2, reach: 1.7 },
    { a: [11.7, 4.1, 15.3], color: "#ffbe73", power: 2, reach: 1.7 },
    // the garden's, from under the tree and in front of it
    { a: [0, 0.8, z - 1.7], color: "#ffd3a0", power: 1.5, reach: 1.4 },
    { a: [0, 2.2, z + 1.6], color: "#ff9fd0", power: 0.9, reach: 1.8 },
    // our own neon, on the road
    { a: [-6, 2.4, 7.6], b: [6, 2.4, 7.6], color: "#ff9fe0", power: 0.9, reach: 2.4 },
  ];
  const b = new Builder({ lamps, up: "#6b72ff", under: "#3a2a80", ambient: 0.32 });
  ground(b, z);
  office(b, monad.x, z, monad.w, monad.h, MONAD);
  office(b, category.x, z, category.w, category.h, CATEGORY);
  garden(b, z);
  neighbour(b, -15.7, z + 0.6, 7.8, 9.4, "#3a3590", 3);
  neighbour(b, 15.7, z + 0.6, 7.8, 13.4, "#49307e", 11);
  neighbour(b, -23.8, z + 0.2, 8, 13.6, "#332b7c", 21);
  neighbour(b, 23.8, z + 0.2, 8, 10.4, "#332b7c", 32);
  for (const x of [-11.7, 11.7]) lamppost(b, x, 15.3);
  return b;
}

/* ── the ground ──────────────────────────────────────────────────────────────────────── */

function ground(b: Builder, z: number) {
  b.wall([-28, -0.12, 14.6], [56, 0, 0], [0, 0, -5.2], 84, 10, "#38335f");
  b.wall([-28, 0, 9.4], [56, 0, 0], [0, 0, -1.3], 60, 3, "#8a80b8");
  // the far pavement, with a paler band of granite along the kerb and another at the foot of the walls
  b.wall([-28, 0, z], [56, 0, 0], [0, 0, 15 - z], 112, 8, "#8a80b8");
  b.wall([-28, 0, 15], [56, 0, 0], [0, 0, -0.4], 84, 1, "#c3b9e6");
  b.wall([28, 0, 14.6], [-56, 0, 0], [0, -0.12, 0], 84, 1, "#9d93c9");
  for (let i = 0; i < 9; i++) b.wall([-17.1 + i * 4, -0.1, 12.08], [2.2, 0, 0], [0, 0, -0.14], 3, 1, "#f2ecff");
}

function lamppost(b: Builder, x: number, z: number) {
  b.within({ at: [x, 0, z], rot: [0, Math.PI, 0] }, () => {
    b.lathe([[0.15, 0], [0.15, 0.1], [0.09, 0.16], [0.07, 0.5], [0.045, 0.62], [0.04, 3.7], [0.07, 3.74], [0.07, 3.8], [0.03, 3.86]], "#2a2154", {}, 14);
    b.ball(0.19, G.amber, { bucket: "glow", at: [0, 4.02, 0] }, 16);
    b.lathe([[0.21, 4.15], [0.12, 4.24], [0.02, 4.28], [0.02, 4.36], [0, 4.37]], "#2a2154", {}, 14);
    sign(b, "halo", 2.2, [0, 4.02, 0.25], { atlas: "halo", h: 2.2, tint: "#ff9f4a", bright: 0.4 });
  });
}

/* ── the two offices ─────────────────────────────────────────────────────────────────── */

/** a flat frame standing `d` off the wall round an opening */
function surround(b: Builder, x: number, y: number, z: number, w: number, h: number, t: number, d: number, color: string | V3, bucket: "matte" | "brass" = "matte") {
  const s = new Shape();
  const box = (p: Path, a: number, c: number) => p.moveTo(-a / 2, -c / 2).lineTo(a / 2, -c / 2).lineTo(a / 2, c / 2).lineTo(-a / 2, c / 2).lineTo(-a / 2, -c / 2);
  box(s, w + t * 2, h + t * 2);
  const hole = new Path();
  box(hole, w, h);
  s.holes.push(hole);
  b.extrude(s, d, color, { bucket, at: [x, y, z] }, 0, 1);
}
/** a window with nobody up: tinted glass that mirrors what light there is, more of the sky towards the top */
const darkGlass = (b: Builder, x: number, y: number, z: number, w: number, h: number, c: V3 = [0.13, 0.1, 0.27]) =>
  b.wall([x - w / 2, y - h / 2, z], [w, 0, 0], [0, h, 0], 1, 3, c, { bucket: "brass", tint: (p) => 0.35 + (1.1 * (p.y - y + h / 2)) / h });
const PANES: readonly SignId[] = ["paneBlind", "paneCurtain", "paneStudio", "paneLamp"];

/** which windows are lit, and what is behind each: the same every visit */
function lots(seed: number) {
  let r = seed * 0.6180339;
  return () => (r = (r * 9.301 + 0.49297) % 1);
}

function office(b: Builder, x: number, z: number, w: number, h: number, l: Look) {
  const k = l.inner;
  const iw = w - 1;
  const door = k * DOOR;
  b.within({ at: [x, 0, z], rot: [0, Math.PI, 0] }, () => {
    // the front over the glass, the two piers, the sides one sees down the garden
    b.wall([-w / 2, GROUND, 0], [w, 0, 0], [0, h - GROUND, 0], 26, 22, l.wall);
    for (const j of [-1, 1]) {
      b.box(0.5, GROUND, 0.34, l.wall, { at: [j * (w / 2 - 0.25), GROUND / 2, -0.02] }, [2, 9, 1]);
      b.box(0.62, 0.32, 0.46, l.trim, { at: [j * (w / 2 - 0.25), 0.16, 0] }, [2, 1, 1]);
    }
    b.wall([-w / 2, 0, -6], [0, 0, 6], [0, h, 0], 8, 18, l.wall);
    b.wall([w / 2, 0, 0], [0, 0, -6], [0, h, 0], 8, 18, l.wall);
    b.box(iw, GROUND - HEAD, 0.24, l.wall, { at: [0, (GROUND + HEAD) / 2, -0.06] }, [20, 1, 1]);
    // a belt over the ground floor and a parapet, both throwing a little shadow
    b.box(w + 0.2, 0.16, 0.34, l.trim, { at: [0, GROUND + 0.02, 0.08] }, [24, 1, 1]);
    b.box(w + 0.3, 0.34, 0.6, l.trim, { at: [0, h - 0.1, 0.1] }, [14, 1, 1]);

    lobby(b, iw, l);
    shopfront(b, iw, door, l);
    entrance(b, door, l);
    if (l === MONAD) glassFloors(b, w, h, l);
    else tallWindows(b, w, h, l);
    // the name: a lit box a hand off the wall, with its own light behind it
    const nh = NAME_W * 0.215;
    const y = GROUND + 0.98;
    sign(b, "halo", NAME_W * 1.5, [door, y, 0.03], { atlas: "halo", h: nh * 3, tint: l.halo, bright: 0.55 });
    b.slab(NAME_W + 0.14, nh + 0.14, 0.14, 0.05, "#1c1540", { at: [door, y, 0.16] });
    surround(b, door, y, 0.12, NAME_W, nh, 0.045, 0.14, l.metal, "brass");
    sign(b, l.id, NAME_W, [door, y, 0.242], { atlas: "signs", h: nh, bright: 1.22 });
  });
}

/** the room behind the glass: warm, tidy, everyone gone home */
function lobby(b: Builder, iw: number, l: Look) {
  const e = iw / 2;
  const k = l.inner;
  b.wall([-e, 0.03, 0.1], [iw, 0, 0], [0, 0, -DEEP - 0.1], 18, 8, "#c79a72");
  b.wall([-e, HEAD, -DEEP], [iw, 0, 0], [0, 0, DEEP], 12, 6, "#e6d3bd");
  b.wall([-e, 0, -DEEP], [iw, 0, 0], [0, HEAD, 0], 26, 10, l === MONAD ? "#d8c0ae" : "#c9a184");
  b.wall([-e, 0, 0], [0, 0, -DEEP], [0, HEAD, 0], 6, 8, "#dcc1a6");
  b.wall([e, 0, -DEEP], [0, 0, DEEP], [0, HEAD, 0], 6, 8, "#dcc1a6");
  // light set into the ceiling
  for (const z of [-0.9, -2.2]) for (let i = 0; i < 3; i++) b.box(iw * 0.25, 0.03, 0.09, dim(G.warm, 0.7), { bucket: "glow", at: [(i - 1) * iw * 0.32, HEAD - 0.02, z] });
  const back = -DEEP;
  if (l === MONAD) {
    // walnut slats with light behind them, over a long white desk
    const mid = k * DOOR;
    b.box(3.5, 2.5, 0.06, "#3a2358", { at: [mid, 1.62, back + 0.04] }, [6, 6, 1]);
    for (let i = 0; i < 17; i++) b.box(0.09, 2.5, 0.09, "#b57a4e", { at: [mid - 1.6 + i * 0.2, 1.62, back + 0.12] }, [1, 6, 1]);
    b.box(3.6, 0.04, 0.05, G.lav, { bucket: "glow", at: [mid, 2.92, back + 0.13] });
    b.slab(2.5, 1.02, 0.62, 0.14, "#efe8fb", { at: [mid, 0.54, back + 1.15] });
    b.slab(2.62, 0.06, 0.74, 0.16, "#7a4a34", { at: [mid, 1.08, back + 1.15] });
    b.box(2.2, 0.03, 0.02, dim(G.lav, 0.8), { bucket: "glow", at: [mid, 0.2, back + 1.47] });
    for (const x of [-0.7, 0, 0.7]) pendant(b, mid + x, 2.35, back + 1.2);
    // somewhere to wait, and a tall plant either side of it
    const far = -k * 2.35;
    for (const j of [-1, 1]) chair(b, far + j * 0.78, back + 1.5, -j * 0.7, "#7d63e0");
    table(b, far, back + 1.75);
    shelf(b, far, back + 0.2, 2.2, 3, 5);
  } else {
    // a library: books to the ceiling, a long table under two lamps
    shelf(b, k * 1.35, back + 0.2, 3.4, 5, 13);
    shelf(b, -k * 2.35, back + 0.2, 3, 5, 29);
    const mid = k * DOOR;
    b.slab(2.7, 0.07, 0.95, 0.06, "#8b5134", { at: [mid, 0.78, back + 1.5] });
    for (const j of [-1, 1]) {
      b.box(0.08, 0.76, 0.75, "#5a3040", { at: [mid + j * 1.1, 0.38, back + 1.5] });
      b.cyl(0.015, 0.015, 0.34, l.metal, { bucket: "brass", at: [mid + j * 0.55, 0.98, back + 1.5] }, 8);
      b.cyl(0.05, 0.13, 0.12, dim(G.warm, 0.8), { bucket: "glow", at: [mid + j * 0.55, 1.18, back + 1.5] }, 16);
    }
    const far = -k * 2.35;
    for (const j of [-1, 1]) chair(b, far + j * 0.78, back + 1.55, -j * 0.7, "#2f8f7a");
    table(b, far, back + 1.8);
  }
  tuft(b, -k * 3.75, -1.1, 1.5);
}
function pendant(b: Builder, x: number, y: number, z: number) {
  b.box(0.012, HEAD - y, 0.012, "#5a3a50", { at: [x, (HEAD + y) / 2, z], flat: true });
  b.ball(0.12, dim(G.warm, 0.85), { bucket: "glow", at: [x, y, z] }, 14);
}
function chair(b: Builder, x: number, z: number, turn: number, color: string) {
  b.within({ at: [x, 0, z], rot: [0, turn, 0] }, () => {
    b.slab(0.72, 0.22, 0.68, 0.12, color, { at: [0, 0.36, 0] });
    b.slab(0.72, 0.52, 0.18, 0.08, color, { at: [0, 0.66, -0.3], rot: [-0.14, 0, 0] });
    for (const j of [-1, 1]) {
      b.slab(0.14, 0.26, 0.62, 0.06, color, { at: [j * 0.34, 0.52, 0] });
      b.box(0.04, 0.26, 0.5, "#5a3040", { at: [j * 0.28, 0.13, 0] });
    }
  });
}
function table(b: Builder, x: number, z: number) {
  b.lathe([[0.2, 0], [0.2, 0.02], [0.03, 0.05], [0.03, 0.4], [0.34, 0.42], [0.34, 0.45], [0, 0.45]], "#f1e4d3", { at: [x, 0.03, z] }, 20);
}
/** a bookcase against the back wall: `rows` boards, with books in runs */
function shelf(b: Builder, x: number, z: number, w: number, rows: number, seed: number) {
  const next = lots(seed);
  const step = 0.46;
  const y0 = 0.55;
  for (let r = 0; r <= rows; r++) b.box(w, 0.045, 0.3, "#7c4a35", { at: [x, y0 + r * step, z] }, [6, 1, 1]);
  for (const j of [-1, 0, 1]) b.box(0.045, rows * step, 0.3, "#7c4a35", { at: [x + (j * (w - 0.045)) / 2, y0 + (rows * step) / 2, z] }, [1, 5, 1]);
  const inks = ["#7f66f0", "#d8658f", "#f4e6cc", "#4f3a86", "#e8b85c", "#3f9a8a"];
  for (let r = 0; r < rows; r++)
    for (const half of [-1, 1]) {
      let s = 0.08 + next() * 0.3;
      while (s < w / 2 - 0.2) {
        const t = 0.05 + next() * 0.055;
        const h = 0.22 + next() * 0.14;
        if (next() > 0.2) b.box(t, h, 0.2, inks[Math.floor(next() * inks.length)], { at: [x + (half < 0 ? -w / 2 : 0) + s, y0 + r * step + 0.022 + h / 2, z + 0.03] });
        s += t + 0.006;
      }
    }
}
/** a tall indoor plant in a pale pot */
function tuft(b: Builder, x: number, z: number, h: number) {
  b.lathe([[0.17, 0], [0.24, 0.44], [0.21, 0.44], [0, 0.4]], "#f3e9dd", { at: [x, 0.03, z] }, 18);
  leaves(b, x, 0.42 + h * 0.5, z, h * 0.3, h * 0.56, 11, 0.62, ["leafA", "leafB"], 1.05, x);
}
/**
 * A crown of leaves: cut-out sprays set over the near half of a ball (one only ever sees that half),
 * brighter toward the top.
 */
function leaves(b: Builder, x: number, y: number, z: number, rx: number, ry: number, n: number, size: number, ids: readonly SignId[], bright: number, seed: number) {
  const next = lots(Math.abs(seed) + 3.3);
  const at: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt((i + 0.5) / n);
    const a = i * 2.39996 + seed;
    at.push([Math.cos(a) * d, Math.sin(a) * d, Math.sqrt(1 - d * d)]);
  }
  // the furthest first, so the near ones lie on top where two cross
  at.sort((p, q) => p[2] - q[2]);
  at.forEach(([u, v, o], i) => {
    const s = size * (0.85 + next() * 0.3);
    sign(b, ids[i % ids.length], s, [x + u * (rx - size * 0.28), y + v * (ry - size * 0.28), z + o * rx * 0.7], { atlas: "signs", h: s, rot: [v * -0.5, u * 0.6, next() * 6.28], bright: bright * (0.62 + 0.3 * (v + 1) * 0.5 + 0.28 * o) });
  });
}

/** the glass and its bars, with the doors in them */
function shopfront(b: Builder, iw: number, door: number, l: Look) {
  const e = iw / 2;
  const post = (x: number, y0: number, y1: number, t = 0.055) => b.box(t, y1 - y0, 0.1, l.metal, { bucket: "brass", at: [x, (y0 + y1) / 2, 0.02] });
  const bays = (x0: number, x1: number) => {
    const n = Math.max(1, Math.round((x1 - x0) / 1.5));
    for (let i = 1; i < n; i++) post(x0 + ((x1 - x0) * i) / n, 0.1, HEAD);
    b.box(x1 - x0, 0.1, 0.12, l.metal, { bucket: "brass", at: [(x0 + x1) / 2, 0.08, 0.02] });
  };
  bays(-e, door - DOOR_W / 2);
  bays(door + DOOR_W / 2, e);
  for (const j of [-1, 1]) {
    post(door + (j * DOOR_W) / 2, 0, HEAD, 0.08);
    post(j * (e - 0.03), 0, HEAD, 0.06);
  }
  b.box(iw, 0.06, 0.1, l.metal, { bucket: "brass", at: [0, HEAD - 0.03, 0.02] });
  // two leaves, a rail across each, long handles
  b.box(DOOR_W, 0.06, 0.1, l.metal, { bucket: "brass", at: [door, 2.5, 0.02] });
  post(door, 0.03, 2.5, 0.05);
  for (const j of [-1, 1]) {
    b.box(DOOR_W / 2 - 0.05, 0.14, 0.06, l.metal, { bucket: "brass", at: [door + (j * DOOR_W) / 4, 0.12, 0.02] });
    b.cyl(0.022, 0.022, 1.2, BRASS, { bucket: "brass", at: [door + j * 0.13, 1.2, 0.11] }, 10);
  }
  sign(b, "sheen", iw, [0, HEAD / 2, 0.012], { atlas: "halo", h: HEAD, tint: "#c4b2ff", bright: 0.8 });
}

/** the canopy, the lights under it, the mat, and a clipped tree on either side */
function entrance(b: Builder, door: number, l: Look) {
  const w = DOOR_W + 1.5;
  b.box(w, 0.13, 1.35, l.trim, { at: [door, 2.86, 0.72] }, [10, 1, 5]);
  b.box(w + 0.03, 0.05, 1.37, l.metal, { bucket: "brass", at: [door, 2.93, 0.72] });
  b.box(w - 0.1, 0.022, 0.02, dim(G.warm, 0.75), { bucket: "glow", at: [door, 2.815, 1.4] });
  for (let i = 0; i < 4; i++) b.cyl(0.07, 0.07, 0.012, G.warm, { bucket: "glow", at: [door + (i - 1.5) * 0.82, 2.79, 0.7] }, 14);
  b.box(DOOR_W + 0.3, 0.02, 1.3, "#3b2350", { at: [door, 0.012, 0.8] }, [6, 1, 4]);
  // what the doorway throws on the pavement
  sign(b, "halo", 4.6, [door, 0.03, 1.6], { atlas: "halo", h: 3.4, rot: [-Math.PI / 2, 0, 0], tint: "#ffb469", bright: 0.42 });
  for (const j of [-1, 1]) planter(b, door + j * (DOOR_W / 2 + 0.62), 0.72);
}
function planter(b: Builder, x: number, z: number) {
  b.slab(0.62, 0.56, 0.62, 0.06, "#f0e6ff", { at: [x, 0.3, z] });
  b.slab(0.68, 0.05, 0.68, 0.06, BRASS, { bucket: "brass", at: [x, 0.58, z] });
  b.box(0.54, 0.02, 0.54, "#4a2c3a", { at: [x, 0.605, z] });
  b.cyl(0.03, 0.035, 0.6, "#6a4336", { at: [x, 0.85, z] }, 8);
  leaves(b, x, 1.4, z, 0.46, 0.46, 15, 0.5, ["leafA", "leafB"], 1.15, x * 3.1);
}

/** Monad's upper floors: bands of glass between pale fins, a line of light under each */
function glassFloors(b: Builder, w: number, h: number, l: Look) {
  const next = lots(3);
  const n = 8;
  const iw = w - 0.7;
  const pane = iw / n;
  for (let y0 = GROUND + 2.05; y0 + 1.7 < h - 0.3; y0 += 2.35) {
    const hh = 1.72;
    const y = y0 + hh / 2;
    for (let i = 0; i < n; i++) {
      const x = -iw / 2 + pane * (i + 0.5);
      darkGlass(b, x, y, 0.012, pane, hh);
      if (next() < 0.62) sign(b, PANES[Math.floor(next() * 4)], pane - 0.06, [x, y, 0.03], { atlas: "signs", h: hh, bright: 0.62 + next() * 0.3 });
    }
    for (let i = 0; i <= n; i++) b.box(0.07, hh + 0.24, 0.2, l.trim, { at: [-iw / 2 + pane * i, y, 0.1] }, [1, 3, 1]);
    for (const j of [-1, 1]) b.box(iw + 0.16, 0.1, 0.26, l.trim, { at: [0, y + (j * (hh + 0.1)) / 2, 0.12] }, [18, 1, 1]);
    b.box(iw, 0.022, 0.02, dim(G.lav, 0.7), { bucket: "glow", at: [0, y0 - 0.115, 0.22] });
    sign(b, "sheen", iw, [0, y, 0.04], { atlas: "halo", h: hh, tint: "#a894ff", bright: 0.42 });
  }
}
/** Category's: brick, with tall windows in pale stone */
function tallWindows(b: Builder, w: number, h: number, l: Look) {
  const next = lots(9);
  const n = 5;
  const gap = (w - 0.7) / n;
  for (let y0 = GROUND + 2.15; y0 + 1.7 < h - 0.4; y0 += 2.4) {
    const hh = 1.6;
    const y = y0 + hh / 2;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * gap;
      darkGlass(b, x, y, 0.012, 1.02, hh);
      if (next() < 0.55) sign(b, PANES[Math.floor(next() * 4)], 1.02, [x, y, 0.02], { atlas: "signs", h: hh, bright: 0.66 + next() * 0.3 });
      sign(b, "sheen", 1.02, [x, y, 0.03], { atlas: "halo", h: hh, tint: "#c0a4f0", bright: 0.45 });
      b.box(0.035, hh, 0.05, l.trim, { at: [x, y, 0.045] });
      b.box(1.02, 0.035, 0.05, l.trim, { at: [x, y + hh * 0.16, 0.045] });
      surround(b, x, y, 0, 1.02, hh, 0.11, 0.1, l.trim);
      b.box(1.4, 0.09, 0.24, l.trim, { at: [x, y0 - 0.12, 0.1] }, [3, 1, 1]);
      b.box(1.34, 0.12, 0.2, l.trim, { at: [x, y0 + hh + 0.15, 0.08] }, [3, 1, 1]);
    }
  }
}

/* ── the garden between them, and the neighbours ─────────────────────────────────────── */

function garden(b: Builder, z: number) {
  const back = 4.2;
  b.wall([-1.95, 0.002, z + back], [3.9, 0, 0], [0, 0, -back], 10, 8, "#8a80b8");
  b.within({ at: [0, 0, z], rot: [0, Math.PI, 0] }, () => {
    // a wall with a hedge along it, and the town a long way behind
    b.box(3.9, 2.1, 0.3, "#6f62b4", { at: [0, 1.05, -back] }, [10, 6, 1]);
    b.box(3.9, 0.1, 0.42, "#c3b9e6", { at: [0, 2.14, -back] }, [8, 1, 1]);
    for (let i = 0; i < 12; i++) sign(b, i % 2 ? "leafA" : "leafB", 0.74, [-1.75 + i * 0.32, 0.4 + (i % 3) * 0.1, -back + 0.42 + (i % 2) * 0.1], { atlas: "signs", h: 0.74, rot: [0, 0, i * 1.7], bright: 0.72 });
    const next = lots(5);
    for (const [x, w, h] of [[-6.4, 4, 13], [-2.6, 2.6, 8.4], [0.2, 2.2, 11.4], [3.1, 3, 9.2], [6.8, 4, 15]] as const) {
      b.box(w, h, 2, "#3d2a74", { at: [x, h / 2, -22], flat: true, tint: (p) => 1.25 - p.y * 0.06 });
      for (let y = 2.6; y < h - 0.6; y += 0.62)
        for (let i = 0; i < w / 0.52 - 1; i++) if (next() < 0.3) b.wall([x - w / 2 + 0.3 + i * 0.52, y, -20.98], [0.2, 0, 0], [0, 0.28, 0], 1, 1, [0.95, 0.62, 0.34], { flat: true });
    }
    // the tree, in a round bed with a brass lip
    const f = 1.3;
    b.lathe([[0.82, 0], [0.82, 0.4], [0.72, 0.42], [0.7, 0.34], [0, 0.34]], "#f0e6ff", { at: [0, 0, f] }, 36);
    b.ring(0.79, 0.022, BRASS, { bucket: "brass", at: [0, 0.42, f], rot: [Math.PI / 2, 0, 0] }, 44, 6);
    for (let i = 0; i < 9; i++) sign(b, i % 2 ? "leafA" : "leafB", 0.52, [Math.cos(i * 0.72 - 0.3) * -0.6, 0.5, f + Math.sin(i * 0.4) * 0.45], { atlas: "signs", h: 0.52, rot: [0, 0, i * 1.9], bright: 0.95 });
    const bark = "#8a5a58";
    b.tube([[0, 0.3, f], [0.05, 0.9, f], [-0.05, 1.5, f], [0.02, 2.1, f], [-0.02, 2.8, f]], 0.075, bark, {}, 16, false, 9);
    for (const [x, y] of [[-0.95, 2.75], [0.95, 2.9], [-0.45, 3.4], [0.5, 3.55]] as const) b.tube([[0, 1.55 + Math.abs(x) * 0.1, f], [x * 0.45, 2.2, f], [x, y, f]], 0.036, bark, {}, 10, false, 7);
    const pink: readonly SignId[] = ["bloomA", "bloomB"];
    leaves(b, 0, 3.3, f - 0.35, 1.35, 1.1, 20, 0.95, pink, 0.66, 1);
    for (const [x, y, r] of [[-0.98, 2.92, 0.72], [0.98, 3.02, 0.72], [-0.5, 3.75, 0.74], [0.52, 3.86, 0.72], [0, 3.2, 0.78]] as const) leaves(b, x, y, f + 0.1, r, r * 0.86, 15, 0.66, pink, 0.98, x * 7 + y);
    sign(b, "halo", 4.2, [0, 0.03, f + 0.2], { atlas: "halo", h: 4.2, rot: [-Math.PI / 2, 0, 0], tint: "#ff8ac2", bright: 0.3 });
  });
}

/** the houses either side: quieter, in the same order */
function neighbour(b: Builder, x: number, z: number, w: number, h: number, color: string, seed: number) {
  const next = lots(seed);
  b.within({ at: [x, 0, z], rot: [0, Math.PI, 0] }, () => {
    b.wall([-w / 2, 0, 0], [w, 0, 0], [0, h, 0], 14, 18, color);
    b.wall([-w / 2, 0, -5], [0, 0, 5], [0, h, 0], 3, 10, color);
    b.wall([w / 2, 0, 0], [0, 0, -5], [0, h, 0], 3, 10, color);
    b.box(w + 0.1, 0.14, 0.24, "#7468bd", { at: [0, 3.4, 0.06] }, [12, 1, 1]);
    b.box(w + 0.2, 0.28, 0.4, "#7468bd", { at: [0, h, 0.06] }, [8, 1, 1]);
    const n = 4;
    const gap = (w - 0.8) / n;
    for (let y0 = 1; y0 + 1.5 < h - 0.3; y0 += y0 < 2 ? 3 : 2.3)
      for (let i = 0; i < n; i++) {
        const px = (i - (n - 1) / 2) * gap;
        const y = y0 + 0.75;
        if (y0 < 2 && i === 1) {
          // the street door, with a light over it
          b.box(1.1, 2.3, 0.05, "#5a2a78", { at: [px, 1.15, 0.02] }, [2, 5, 1]);
          surround(b, px, 1.15, 0, 1.1, 2.3, 0.1, 0.1, "#7468bd");
          b.ball(0.09, dim(G.amber, 0.7), { bucket: "glow", at: [px, 2.68, 0.16] }, 12);
          continue;
        }
        if (next() < 0.42) sign(b, PANES[Math.floor(next() * 4)], 0.94, [px, y, 0.02], { atlas: "signs", h: 1.5, bright: 0.34 + next() * 0.24 });
        else darkGlass(b, px, y, 0.015, 0.94, 1.5, [0.12, 0.11, 0.32]);
        surround(b, px, y, 0, 0.94, 1.5, 0.08, 0.08, "#7468bd");
        b.box(1.24, 0.07, 0.2, "#7468bd", { at: [px, y0 - 0.1, 0.09] }, [2, 1, 1]);
      }
  });
}
