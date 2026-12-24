/**
 * The ATM: a lacquer cabinet cut from one side view, with a brass edge, a lit screen leaning back,
 * a sloping console with a keypad and a card slot, and a mouth for the notes. Built round its own
 * middle, its back to the wall, facing +z.
 */
import { Shape } from "three";
import { AT } from "../plan";
import type { Builder, V3 } from "./kit";
import { BRASS, G, dim, frame, sign } from "./paint";

/** the cabinet from the side, front only, from the floor up: [out from the wall side, up] */
const FRONT: readonly (readonly [number, number])[] = [[0.2, 0.1], [0.2, 0.76], [0.36, 0.9], [0.36, 0.97], [0.1, 1.09], [0.02, 1.87], [0.17, 1.95], [0.17, 2.29]];
const BACK = -0.5;
const W = 1.16;
/** the console's slope, and how far the screen leans back */
const SLOPE = Math.atan2(0.12, 0.26);
const LEAN = Math.atan2(0.08, 0.78);

/** the side view, `grow` larger all round */
function side(grow: number): Shape {
  const s = new Shape();
  s.moveTo(BACK, 0.1 - grow);
  for (const [z, y] of FRONT) s.lineTo(z + grow, y + (y < 0.2 ? -grow : y > 2 ? grow : 0));
  s.lineTo(BACK, 2.29 + grow);
  s.closePath();
  return s;
}
/** a slice of the cabinet, `t` thick, its middle at x */
function slice(b: Builder, x: number, t: number, grow: number, color: string | V3, bucket: "gloss" | "brass", bevel: number) {
  // the shape's own x runs out from the wall, and it is pulled out along -x
  b.extrude(side(grow), t - bevel * 2, color, { bucket, at: [x + t / 2 - bevel, 0, 0], rot: [0, -Math.PI / 2, 0] }, bevel, 1);
}

export function buildAtm(b: Builder) {
  b.within({ at: [AT.atm.x, 0, AT.atm.z] }, () => {
    // light on the wall behind it and on the floor in front: this is the thing to walk up to
    sign(b, "halo", 3.7, [0, 1.35, -0.43], { atlas: "halo", h: 4.2, tint: "#4fb8ff", bright: 0.4 });
    sign(b, "halo", 3, [0, 0.03, 0.95], { atlas: "halo", h: 2.4, rot: [-Math.PI / 2, 0, 0], tint: "#5fc8ff", bright: 0.55 });

    b.slab(W + 0.26, 0.1, 0.84, 0.08, BRASS, { bucket: "brass", at: [0, 0.05, -0.1] });
    slice(b, 0, W, 0, "#4a2cc4", "gloss", 0.012);
    for (const k of [-1, 1]) {
      slice(b, k * (W / 2 + 0.012), 0.024, 0.034, BRASS, "brass", 0.005);
      slice(b, k * (W / 2 + 0.05), 0.052, 0.022, "#2a1670", "gloss", 0.01);
      // a cyan line down the front edge of each cheek, in straight pieces lying on it
      for (let i = 1; i < FRONT.length; i++) {
        const [z0, y0] = FRONT[i - 1]!;
        const [z1, y1] = FRONT[i]!;
        const l = Math.hypot(z1 - z0, y1 - y0);
        const out = 0.013;
        b.box(0.02, l + 0.008, 0.014, dim(G.cyan, 0.85), { bucket: "glow", at: [k * (W / 2 + 0.05), (y0 + y1) / 2 - ((z1 - z0) / l) * out, (z0 + z1) / 2 + 0.022 + ((y1 - y0) / l) * out], rot: [Math.atan2(z1 - z0, y1 - y0), 0, 0] });
      }
      // and a breath of light on the side, so it is not one flat board
      sign(b, "halo", 1.5, [k * (W / 2 + 0.09), 1.5, -0.2], { atlas: "halo", h: 2.6, rot: [0, (k * Math.PI) / 2, 0], tint: "#8f6bff", bright: 0.22 });
    }
    b.box(W + 0.08, 0.018, 0.04, dim(G.cyan, 0.85), { bucket: "glow", at: [0, 2.335, 0.12] });

    head(b);
    screen(b);
    console_(b);
    front(b);
  });
}

/** the name, in neon behind a brass frame */
function head(b: Builder) {
  b.within({ at: [0, 2.12, 0.182] }, () => {
    b.box(1.08, 0.27, 0.02, "#0c0830", { flat: true, tint: (p) => 1.6 - (2.27 - p.y) * 3 });
    frame(b, 1.08, 0.27, 0.022, 0.03);
    sign(b, "atmHead", 1.04, [0, 0, 0.026], { bright: 2.1, h: 0.26 });
  });
}

function screen(b: Builder) {
  b.within({ at: [0, 1.492, 0.072], rot: [-LEAN, 0, 0] }, () => {
    // black glass to the edge, then brass
    b.box(1.02, 0.72, 0.03, "#0a0626", { at: [0, 0, 0.004], flat: true });
    frame(b, 1.02, 0.72, 0.026, 0.045);
    sign(b, "atmScreen", 0.92, [0, 0, 0.021], { atlas: "signs", bright: 1.4, h: 0.69 });
    sign(b, "sheen", 1.02, [0, 0, 0.024], { atlas: "halo", h: 0.72, tint: "#9fd8ff", bright: 0.22 });
  });
}

/** the sloping part under the hands */
function console_(b: Builder) {
  b.within({ at: [0, 1.028, 0.242], rot: [SLOPE - Math.PI / 2, 0, 0] }, () => {
    // here x is across, y up the slope, z out of it. The keypad, on a dark plate
    b.box(0.36, 0.23, 0.012, "#120a3c", { bucket: "gloss", at: [-0.3, 0, 0.018] });
    frameAt(b, -0.3, 0, 0.36, 0.23);
    for (let i = 0; i < 16; i++) {
      const x = -0.3 + ((i % 4) - 1.5) * 0.083;
      const y = 0.0755 - Math.floor(i / 4) * 0.0503;
      const color = i === 3 ? "#ff6f9a" : i === 7 ? "#ffc65c" : i === 11 ? "#4fdba8" : "#ded8f7";
      b.box(0.07, 0.041, 0.016, color, { bucket: "gloss", at: [x, y, 0.032] });
    }
    sign(b, "keypad", 0.332, [-0.3, 0, 0.0415], { atlas: "signs", h: 0.201 });
    // the card slot, lit, with a card in it
    b.box(0.34, 0.12, 0.03, "#120a3c", { bucket: "gloss", at: [0.3, 0.035, 0.02] });
    frameAt(b, 0.3, 0.035, 0.34, 0.12);
    b.box(0.25, 0.016, 0.006, G.cyan, { bucket: "glow", at: [0.3, 0.05, 0.037] });
    b.within({ at: [0.3, 0.02, 0.055], rot: [0.5, 0, 0] }, () => {
      b.box(0.17, 0.09, 0.005, "#ff5cb8", { bucket: "gloss" });
      b.box(0.034, 0.026, 0.002, BRASS, { bucket: "brass", at: [-0.05, -0.006, 0.004] });
    });
  });
}
function frameAt(b: Builder, x: number, y: number, w: number, h: number) {
  b.within({ at: [x, y, 0.012] }, () => frame(b, w, h, 0.012, 0.02));
}

/** the notes' way out, and the door of the safe */
function front(b: Builder) {
  b.within({ at: [0, 0.655, 0.212] }, () => {
    b.box(0.72, 0.12, 0.02, "#080418", { at: [0, 0, 0.002], flat: true });
    frame(b, 0.72, 0.12, 0.022, 0.05);
    b.box(0.68, 0.012, 0.014, G.cyan, { bucket: "glow", at: [0, 0.05, 0.02] });
    // three notes, fanned
    for (const [x, turn, y] of [[-0.05, 0.05, -0.022], [0.02, -0.02, -0.012], [0.07, -0.09, -0.002]] as const) sign(b, "note", 0.42, [x, y, 0.075], { atlas: "signs", h: 0.2, rot: [-Math.PI / 2 + 0.35, turn, 0], bright: 0.95 });
  });
  b.within({ at: [0, 0.325, 0.212] }, () => {
    b.slab(0.94, 0.36, 0.03, 0.02, "#2f1a86", { bucket: "gloss" });
    frame(b, 0.94, 0.36, 0.014, 0.022);
    for (const k of [-1, 1]) for (const j of [-1, 1]) b.cyl(0.013, 0.013, 0.012, BRASS, { bucket: "brass", at: [k * 0.42, j * 0.13, 0.02], rot: [Math.PI / 2, 0, 0] }, 10);
    sign(b, "atmFoot", 0.66, [0, 0, 0.018], { h: 0.165, bright: 1.7 });
  });
}
