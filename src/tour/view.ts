/**
 * From a place in the room to a picture of it: where to stand, which way to look and how wide the
 * lens has to be for the thing to fit. Plain numbers, shared by the tour's visitor (world/Player.ts)
 * and the home page's gliding camera (world/Glider.ts). Tested in glide.test.ts.
 */
import { type P, free } from "./walk";

export const EYE = 1.62;
export const RAD = Math.PI / 180;
export const MAX_FOV = 82;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** the camera: where it stands and how it looks (radians, and the lens in degrees) */
export type View = P & { yaw: number; pitch: number; fov: number };
/** a place to look at something from (the tour's stops are these too) */
export type Stand = P & {
  look: readonly [number, number, number];
  /** metres across that must stay in the picture at the thing looked at */
  fit: number;
};

/** the picture in css pixels, and how much of each edge something else covers */
export type Frame = { w: number; h: number; top: number; bottom: number; left?: number; right?: number };
/** the shape of what is left open */
export const openAspect = (f: Frame) => (f.w - (f.left ?? 0) - (f.right ?? 0)) / (f.h - f.top - f.bottom);

/** where to stand: back a little in a narrow picture, until the thing fits across it */
export function viewOf(s: Stand, aspect: number): View {
  const dx = s.look[0] - s.x;
  const dz = s.look[2] - s.z;
  const flat = Math.hypot(dx, dz);
  const half = Math.tan((MAX_FOV / 2) * RAD) * aspect;
  let back = 0;
  const need = s.fit / 2 / half;
  while (back < 5 && flat + back < need && free(s.x - (dx / flat) * (back + 0.2), s.z - (dz / flat) * (back + 0.2))) back += 0.2;
  const x = s.x - (dx / flat) * back;
  const z = s.z - (dz / flat) * back;
  const d = Math.hypot(flat + back, s.look[1] - EYE);
  const fov = clamp((2 * Math.atan(s.fit / 2 / d / aspect)) / RAD, 40, MAX_FOV);
  return { x, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(s.look[1] - EYE, flat + back), fov };
}

/** a lens for the whole picture (degrees), and how far it is slid (css pixels, as three's setViewOffset wants it) */
export type Lens = { fov: number; aspect: number; x: number; y: number };

/**
 * The lens for a view whose edges are covered: the picture is centred in what is left open.
 */
export function lensOf(f: Frame, fov: number): Lens {
  const open = f.h - f.top - f.bottom;
  return {
    fov: (2 * Math.atan(Math.tan((fov / 2) * RAD) * (f.h / open))) / RAD,
    aspect: f.w / f.h,
    x: ((f.right ?? 0) - (f.left ?? 0)) / 2,
    y: (f.bottom - f.top) / 2,
  };
}
