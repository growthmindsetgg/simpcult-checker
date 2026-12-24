/**
 * Where the home page's own picture of Keone (casino/scene/Director.tsx, `mode="hero"`) was taken
 * from, worked out again for the casino's rooms: the same lens, the same distance and the same
 * place in the picture, so the old scene can turn into the room without a step. Plain numbers, no
 * three.js; opening.test.ts reads the Director's file and checks that the two still agree.
 */
import { AT, HALL } from "./plan";
import { RAD, type View, clamp } from "./view";
import { BODY_R } from "./walk";

/** the hero's frame, as the Director has it */
export const FRAME = {
  target: [0.1, 1.25, 0.3],
  az: 0.62,
  el: 0.1,
  mmWide: 40,
  mmTall: 30,
  /** the shares of the picture the machine fills (-1 to 1: left, right, bottom, top), wide and upright */
  wide: [0.06, 0.9, -0.86, 0.78],
  tall: [-0.9, 0.9, -0.12, 0.8],
  points: [[-0.5, 0.02, 0.4], [0.5, 0.02, 0.4], [0.62, 1.5, 0.42], [-0.5, 2.12, 0.1], [0.5, 2.12, 0.1], [0.25, 0.02, 1.2], [0, 1.78, 0.92], [-1, 3.57, -1.12], [1, 3.57, -1.12]],
  /** the old room's walls, as far as the camera may go */
  room: { x: 5.8, z: 13.2, y: 4.4, air: 0.45, far: 12 },
} as const;

/** he sits a little nearer to his machine and lower than in the old scene: the stools here are smaller */
export const SEAT = { nearer: 0.23, lower: 0.12 };

type Box = { x0: number; x1: number; y0: number; y1: number };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** the points through a lens at `d` metres, -1 to 1 */
function seen(d: number, fov: number, aspect: number): Box {
  const { az, el, target, points } = FRAME;
  const [sa, ca, se, ce] = [Math.sin(az), Math.cos(az), Math.sin(el), Math.cos(el)];
  const t = Math.tan((fov / 2) * RAD);
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const p of points) {
    const [x, y, z] = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
    const deep = d - (x * sa * ce + y * se + z * ca * ce);
    const px = (x * ca - z * sa) / (deep * t * aspect);
    const py = (-x * se * sa + y * ce - z * se * ca) / (deep * t);
    b.x0 = Math.min(b.x0, px);
    b.x1 = Math.max(b.x1, px);
    b.y0 = Math.min(b.y0, py);
    b.y1 = Math.max(b.y1, py);
  }
  return b;
}

/** how the old scene is framed in a picture of this shape: metres, degrees, and the slide (-1 to 1) */
export function oldFrame(aspect: number) {
  const { az, el, target, room } = FRAME;
  const k0 = clamp((Math.log(1.5) - Math.log(aspect)) / (Math.log(1.5) - Math.log(0.6)), 0, 1);
  const k = k0 * k0 * (3 - 2 * k0);
  const r = FRAME.wide.map((v, i) => mix(v, FRAME.tall[i], k));
  const lens = (2 * Math.atan(20.25 / (2 * mix(FRAME.mmWide, FRAME.mmTall, k)))) / RAD;
  const far = Math.min(
    room.far,
    (room.x - room.air - target[0]) / (Math.sin(az) * Math.cos(el)),
    (room.z - room.air - target[2]) / (Math.cos(az) * Math.cos(el)),
    (room.y - room.air - target[1]) / Math.sin(el),
  );
  const fits = (d: number, fov: number) => {
    const b = seen(d, fov, aspect);
    return b.x1 - b.x0 <= r[1] - r[0] && b.y1 - b.y0 <= r[3] - r[2];
  };
  let d = far;
  let fov = lens;
  if (fits(far, lens)) {
    let lo = 1.2;
    for (let i = 0; i < 18; i++) {
      const m = (lo + d) / 2;
      if (fits(m, lens)) d = m;
      else lo = m;
    }
  } else {
    let lo = lens;
    fov = 80;
    for (let i = 0; i < 16; i++) {
      const m = (lo + fov) / 2;
      if (fits(far, m)) fov = m;
      else lo = m;
    }
  }
  const b = seen(d, fov, aspect);
  return { d, fov, sx: (r[0] + r[1] - b.x0 - b.x1) / 2, sy: (r[2] + r[3] - b.y0 - b.y1) / 2 };
}

/**
 * The same picture taken in the hall, of the machine whose middle is at `x`: the camera a little
 * further round to the front where the hall's wall is in the way. `slide` is how far the picture is
 * moved over (shares of its half width and half height).
 */
export function openingOf(aspect: number, x: number): View & { y: number; slide: [number, number] } {
  const { el, target } = FRAME;
  const { d, fov, sx, sy } = oldFrame(aspect);
  const flat = d * Math.cos(el);
  const [tx, tz] = [x + target[0], AT.slots.z - SEAT.nearer + target[2]];
  const az = Math.min(FRAME.az, Math.asin(clamp((HALL.x1 - BODY_R - 0.1 - tx) / flat, 0, 1)));
  return {
    x: tx + flat * Math.sin(az),
    y: target[1] - SEAT.lower + d * Math.sin(el),
    z: tz + flat * Math.cos(az),
    yaw: az,
    pitch: -el,
    fov,
    slide: [sx, sy],
  };
}
