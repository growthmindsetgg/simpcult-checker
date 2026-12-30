/**
 * What the front window looks out on, from high up in our tower: the Monad and Category Labs offices
 * in the towers across the way, their floors running on above and below, rooftops and the city's
 * lights a long way down, and between the two a tower of glass with our own tower reflected in it.
 *
 * Each building is made in its own frame: x to the right as one sees it, y up (0 is the casino's own
 * floor), z out toward the casino, its front at z 0. The glass is a sheet of added light
 * (textures.ts, "sheen"), and the dark windows are tinted metal, which mirrors the light panels as
 * brass does. All of it is in the street's few buckets, so the height costs no extra draw call.
 */
import { Path, Shape } from "three";
import { STREET } from "../plan";
import { heartGeometry } from "./build";
import { Builder, type Lamp, type V3 } from "./kit";
import { BRASS, G, dim, sign } from "./paint";
import { signUv, type SignId } from "./textures";

/** how far down the towers go: further than the window ever lets one see */
const BASE = -16;
/** the name over the way, and the band of wall it hangs on */
const NAME_W = 5.6;
const NAME_Y = 2.25;
const BAND = [0.95, 3.6] as const;
/** the name is off the building's own middle, toward the gap */
const OFF = 0.9;

type Look = {
  id: SignId;
  /** the wall, its trim, the metal of the frames */
  wall: string;
  trim: string;
  metal: V3;
  /** the light that washes up the front */
  wash: string;
  /** what the lamp behind the name throws on the wall */
  halo: string;
  /** which side the gap is on, as one sees it */
  inner: 1 | -1;
};
const MONAD: Look = { id: "streetMonad", wall: "#7f6bb6", trim: "#cdc1f6", metal: [0.62, 0.56, 0.86], wash: "#a896ff", halo: "#8d78ff", inner: -1 };
const CATEGORY: Look = { id: "streetCategory", wall: "#94616c", trim: "#f0dccb", metal: BRASS, wash: "#ffc493", halo: "#ff9d5c", inner: 1 };

/** the lamps of one building, in the world's own metres */
function lampsOf(x: number, w: number, l: Look): Lamp[] {
  const z = STREET.z;
  return [
    // a wash along the name's band, and a softer one up from below
    { a: [x - w / 2, BAND[0], z - 1.1], b: [x + w / 2, BAND[0], z - 1.1], color: l.wash, power: 1.5, reach: 2.6 },
    { a: [x - w / 2, -4, z - 2], b: [x + w / 2, -4, z - 2], color: l.wash, power: 0.9, reach: 3 },
  ];
}

export function buildStreet(): Builder {
  const { z, monad, category } = STREET;
  const lamps: Lamp[] = [
    ...lampsOf(monad.x, monad.w, MONAD),
    ...lampsOf(category.x, category.w, CATEGORY),
    // our own neon, spilling out over the ledge
    { a: [-6, 0.6, 7.6], b: [6, 0.6, 7.6], color: "#ff9fe0", power: 0.9, reach: 2.4 },
  ];
  const b = new Builder({ lamps, up: "#6b72ff", under: "#3a2a80", ambient: 0.32 });
  ledge(b);
  office(b, monad.x, z, monad.w, monad.h, MONAD);
  office(b, category.x, z, category.w, category.h, CATEGORY);
  reflection(b, z + 6.5);
  // the houses either side: two of them are so far under us that one looks down on their roofs
  neighbour(b, -15.7, z + 0.6, 7.8, -0.6, "#3a3590", 3);
  neighbour(b, 15.7, z + 0.6, 7.8, 13.4, "#49307e", 11);
  neighbour(b, -23.8, z + 0.2, 8, 9.6, "#332b7c", 21);
  neighbour(b, 23.8, z + 0.2, 8, -1.4, "#332b7c", 32);
  city(b);
  return b;
}

/** the edge of our own floor outside the glass, with a lit lip: beyond it, nothing but the drop */
function ledge(b: Builder) {
  b.box(17, 0.08, 0.9, "#38335f", { at: [0, -0.06, 8.7] }, [34, 1, 2]);
  b.box(17, 0.025, 0.03, dim(G.pink, 0.7), { bucket: "glow", at: [0, -0.03, 9.16] });
}

/** the floors of a tower, as the height of each one's sill: all the way down, with the name's band left out */
function floorsOf(h: number, hh: number): number[] {
  const out: number[] = [];
  for (let y = BAND[1] + 0.15; y + hh < h - 0.3; y += 2.35) out.push(y);
  for (let y = BAND[0] - hh - 0.15; y > -7; y -= 2.35) out.push(y);
  return out;
}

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
  const door = l.inner * OFF;
  b.within({ at: [x, 0, z], rot: [0, Math.PI, 0] }, () => {
    // the front and the two sides, from far below to the top
    b.wall([-w / 2, BASE, 0], [w, 0, 0], [0, h - BASE, 0], 22, 40, l.wall);
    b.wall([-w / 2, BASE, -6], [0, 0, 6], [0, h - BASE, 0], 5, 30, l.wall);
    b.wall([w / 2, BASE, 0], [0, 0, -6], [0, h - BASE, 0], 5, 30, l.wall);
    for (const j of [-1, 1]) b.box(0.34, h - BASE, 0.3, l.trim, { at: [j * (w / 2 - 0.17), (h + BASE) / 2, 0.05] }, [1, 40, 1]);
    // a belt above and below the name, and a parapet
    for (const y of BAND) b.box(w + 0.2, 0.16, 0.34, l.trim, { at: [0, y, 0.1] }, [24, 1, 1]);
    b.box(w + 0.3, 0.34, 0.6, l.trim, { at: [0, h - 0.1, 0.1] }, [14, 1, 1]);
    if (l === MONAD) glassFloors(b, w, h, l);
    else tallWindows(b, w, h, l);
    // the name: a lit box a hand off the wall, with its own light behind it
    const nh = NAME_W * 0.215;
    sign(b, "halo", NAME_W * 1.5, [door, NAME_Y, 0.03], { atlas: "halo", h: nh * 3, tint: l.halo, bright: 0.55 });
    b.slab(NAME_W + 0.14, nh + 0.14, 0.14, 0.05, "#1c1540", { at: [door, NAME_Y, 0.16] });
    surround(b, door, NAME_Y, 0.12, NAME_W, nh, 0.045, 0.14, l.metal, "brass");
    sign(b, l.id, NAME_W, [door, NAME_Y, 0.242], { atlas: "signs", h: nh, bright: 1.22 });
  });
}

/** Monad's floors: bands of glass between pale fins, a line of light under each */
function glassFloors(b: Builder, w: number, h: number, l: Look) {
  const next = lots(3);
  const n = 8;
  const iw = w - 0.7;
  const pane = iw / n;
  const hh = 1.72;
  for (const y0 of floorsOf(h, hh)) {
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
  const hh = 1.6;
  for (const y0 of floorsOf(h, hh)) {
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

/* ── the tower in the glass, and the city under it ───────────────────────────────────── */

/** our own tower, as the glass one across the way reflects it: crown and heart, the casino's lit floor, the drop */
function reflection(b: Builder, z: number) {
  b.within({ at: [0, 0, z], rot: [0, Math.PI, 0] }, () => {
    const W = 3.7;
    const top = 11.4;
    b.box(W, top - BASE, 0.3, "#1a1448", { at: [0, (top + BASE) / 2, -0.2], flat: true, tint: (p) => 0.7 + 0.5 * Math.min(1, Math.max(0, (p.y + 6) / 16)) });
    const flat = (w: number, h: number, x: number, y: number, c: V3, d = 0) => b.box(w, h, 0.02, c, { bucket: "glow", at: [x, y, d] });
    // the shaft, drawn by its two edges and its floors
    for (const j of [-1, 1]) flat(0.05, 14, j * 0.85, -1.2, dim(G.lav, 0.55));
    const next = lots(17);
    for (let y = -7.6; y < 5.6; y += 0.52) {
      if (y > 0.5 && y < 3.1) continue;
      for (let i = 0; i < 5; i++) if (next() < 0.7) flat(0.22, 0.2, -0.6 + i * 0.3, y, dim(next() < 0.7 ? G.warm : G.lav, 0.16 + next() * 0.3));
    }
    // the casino's own floor, wider than the shaft and pink with our neon
    flat(2.7, 0.07, 0, 0.62, dim(G.pink, 0.75));
    flat(2.7, 0.07, 0, 3.0, dim(G.pink, 0.75));
    for (let i = 0; i < 6; i++) flat(0.36, 1.05, -1.1 + i * 0.44, 1.37, dim(G.pink, 0.2 + (i % 2) * 0.08));
    // mirrored lettering says "reflection" at once: the same "simp", read the wrong way round
    const [u0, v0, u1, v1] = signUv("simp");
    b.quad("neon", [u1, v0, u0, v1], 2.1, (2.1 * (v1 - v0)) / (u1 - u0), { at: [0, 2.45, 0.05], bright: 1.7 });
    // the crown
    flat(2.0, 0.09, 0, 5.85, dim(G.warm, 0.6));
    flat(1.35, 0.55, 0, 6.2, dim(G.lav, 0.22), -0.01);
    flat(1.45, 0.07, 0, 6.52, dim(G.warm, 0.6));
    flat(0.06, 1.1, 0, 7.1, dim(G.warm, 0.6));
    b.add(heartGeometry(), G.pink, { bucket: "glow", at: [0, 7.95, 0.02], scale: 0.85 });
    // the glass in front of it: thin frames and the evening's shine
    for (let y = BASE + 1; y < top; y += 1.6) b.box(W, 0.03, 0.04, "#5a4ea8", { at: [0, y, 0.09], flat: true });
    for (const x of [-W / 2, -W / 6, W / 6, W / 2]) b.box(0.04, top - BASE, 0.06, "#8b7fd6", { at: [x, (top + BASE) / 2, 0.09], flat: true });
    b.box(W + 0.2, 0.24, 0.4, "#cdc1f6", { at: [0, top, -0.1], flat: true });
    for (const y of [6.6, 1.4, -3.8]) sign(b, "sheen", W, [0, y, 0.12], { atlas: "halo", h: 5.2, tint: "#a894ff", bright: 0.35 });
  });
}

/** the city a long way down: roofs, their windows, and the lights of roads in the haze */
function city(b: Builder) {
  const next = lots(41);
  // rows of roofs going away, each row's tops a little higher to the eye than the one before
  for (const [z, top, n] of [[31, -5.6, 9], [39, -5.2, 11], [48, -4.6, 13]] as const)
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 4.3 + (next() - 0.5) * 1.6;
      const y = top + next() * 2.4;
      const w = 2.2 + next() * 1.6;
      b.box(w, 6, 2, "#2c2268", { at: [x, y - 3, z], flat: true });
      b.box(w, 0.08, 0.05, dim(next() < 0.5 ? G.pink : G.lav, 0.3), { bucket: "glow", at: [x, y, z - 1.02] });
      for (let k = 0; k < 14; k++) if (next() < 0.55) b.wall([x + w / 2 - 0.3 - (k % 4) * (w / 4.4), y - 0.5 - Math.floor(k / 4) * 0.55, z - 1.01], [-0.22, 0, 0], [0, 0.24, 0], 1, 1, dim(next() < 0.75 ? G.warm : G.cyan, 0.26), { bucket: "glow" });
    }
  // street lamps and the roads far under them
  for (let i = 0; i < 170; i++) {
    const x = (next() - 0.5) * 60;
    const z = 20 + next() * 34;
    b.box(0.14, 0.08, 0.14, dim(next() < 0.7 ? G.amber : G.cyan, 0.45), { bucket: "glow", at: [x, -9.5 + next() * 1.4, z] });
  }
  for (const [z, c] of [[25, G.amber], [25.7, G.pink], [35, G.lav]] as const) b.box(64, 0.05, 0.12, dim(c, 0.3), { bucket: "glow", at: [0, -9.6, z] });
}

/** the houses either side: quieter, in the same order; one that ends below us shows its roof */
function neighbour(b: Builder, x: number, z: number, w: number, h: number, color: string, seed: number) {
  const next = lots(seed);
  b.within({ at: [x, 0, z], rot: [0, Math.PI, 0] }, () => {
    b.wall([-w / 2, BASE, 0], [w, 0, 0], [0, h - BASE, 0], 14, 24, color);
    b.wall([-w / 2, BASE, -5], [0, 0, 5], [0, h - BASE, 0], 3, 14, color);
    b.wall([w / 2, BASE, 0], [0, 0, -5], [0, h - BASE, 0], 3, 14, color);
    b.box(w + 0.2, 0.28, 0.4, "#7468bd", { at: [0, h, 0.06] }, [8, 1, 1]);
    if (h < 1.5) {
      // the roof: its slab, a plant room, a water tank and a red light on a mast
      b.wall([-w / 2, h + 0.1, 0], [w, 0, 0], [0, 0, -5], 8, 5, "#6a5cb4");
      b.box(2.2, 0.8, 1.6, "#4a3f8f", { at: [-w / 4, h + 0.5, -2.6] }, [3, 2, 2]);
      b.cyl(0.55, 0.55, 0.9, "#8a5a58", { at: [w / 4, h + 0.55, -2] }, 14);
      b.box(0.04, 1.6, 0.04, "#cdc1f6", { at: [w / 4 + 1, h + 0.9, -3.4], flat: true });
      b.ball(0.08, G.pink, { bucket: "glow", at: [w / 4 + 1, h + 1.75, -3.4] }, 8);
    }
    const n = 4;
    const gap = (w - 0.8) / n;
    for (let y0 = h - 2; y0 > -7; y0 -= 2.3)
      for (let i = 0; i < n; i++) {
        const px = (i - (n - 1) / 2) * gap;
        const y = y0 + 0.75;
        if (next() < 0.42) sign(b, PANES[Math.floor(next() * 4)], 0.94, [px, y, 0.02], { atlas: "signs", h: 1.5, bright: 0.34 + next() * 0.24 });
        else darkGlass(b, px, y, 0.015, 0.94, 1.5, [0.12, 0.11, 0.32]);
        surround(b, px, y, 0, 0.94, 1.5, 0.08, 0.08, "#7468bd");
        b.box(1.24, 0.07, 0.2, "#7468bd", { at: [px, y0 - 0.1, 0.09] }, [2, 1, 1]);
      }
  });
}
