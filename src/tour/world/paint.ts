/** The house colours, and the lettering's way onto a wall: shared by the rooms (build.ts), the ATM and the street. */
import type { Builder, V3 } from "./kit";
import { signUv, type SignId } from "./textures";

export const P = {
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
export const BRASS: V3 = [0.89, 0.66, 0.3];
export const ROSE_BRASS: V3 = [0.9, 0.55, 0.38];
/** light, linear and above 1 */
export const G = {
  lav: [1.7, 1.45, 3.2] as V3,
  pink: [3.6, 0.55, 2.1] as V3,
  amber: [3.4, 1.9, 0.75] as V3,
  warm: [3.3, 2.5, 1.55] as V3,
  cyan: [0.55, 2.4, 3.3] as V3,
  monad: [0.75, 0.5, 3.4] as V3,
};
export const dim = (c: V3, k: number): V3 => [c[0] * k, c[1] * k, c[2] * k];

/** a square brass frame round a panel w by h, its back at z = 0 */
export function frame(b: Builder, w: number, h: number, t: number, d: number, metal: V3 = BRASS) {
  for (const k of [-1, 1]) {
    b.box(w + t * 2, t, d, metal, { bucket: "brass", at: [0, (k * (h + t)) / 2, d / 2] });
    b.box(t, h, d, metal, { bucket: "brass", at: [(k * (w + t)) / 2, 0, d / 2] });
  }
}

/** a sign from the atlas, `w` wide and as tall as it was drawn unless `h` says otherwise */
export const sign = (b: Builder, id: SignId, w: number, at: V3, o: { rot?: V3; bright?: number; h?: number; atlas?: "neon" | "signs" | "halo"; tint?: string } = {}) => {
  const uv = signUv(id);
  const h = o.h ?? (w * (uv[3] - uv[1])) / (uv[2] - uv[0]);
  b.quad(o.atlas ?? "neon", uv, w, h, { at, rot: o.rot, bright: o.bright ?? 1, tint: o.tint });
};
