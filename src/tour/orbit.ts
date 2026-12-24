/**
 * A drag round the casino, as numbers. The places stand on a ring, one step apart: `u` is where the
 * view is on it (0 is Keone's machine, 1 the next place to the right, and it runs on past the end
 * and below nothing). Dragging the picture to the left brings the next place, as turning a globe
 * does. No three.js and no DOM; the page has this before it has the rooms. Tested in orbit.test.ts.
 */

/** as many as there are in glide.ts (the test counts them) */
export const PLACES = 13;

/** let go before this share of a step and the view goes back to where it was */
export const STICKS = 0.22;
/** a hand that rested this long (ms) before it let go did not throw anything */
const RESTED = 90;
/** how long a throw carries on (seconds of its speed), and how far at most (steps) */
const CARRY = 0.28;
const THROW = 0.6;

/** css pixels to drag for one place, in a picture `w` wide */
export const span = (w: number) => Math.min(420, Math.max(190, w * 0.3));

/** where on the ring something is, 0 up to PLACES */
export const slot = (u: number) => ((u % PLACES) + PLACES) % PLACES;
/** the nearest spot on the endless ring where place `i` is, seen from `u` */
export function nearest(i: number, u: number) {
  const by = slot(i - u);
  return u + (by > PLACES / 2 ? by - PLACES : by);
}
/** steps from the start, the short way round */
export const away = (u: number) => Math.abs(nearest(0, u) - u);

/** a drag being made: the pointer's last spot and time, where the view should be, and how fast it goes (steps a second) */
export type Drag = { x: number; t: number; u: number; v: number };

export const grab = (u: number, x: number, t: number): Drag => ({ x, t, u, v: 0 });

/** the pointer came to `x` at `t` (ms), `step` css pixels for one place */
export function pull(d: Drag, x: number, t: number, step: number): Drag {
  const by = -(x - d.x) / step;
  const dt = (t - d.t) / 1000;
  // moves come in bursts: one that took no time belongs to the one before
  if (dt < 0.004) return { x, t: d.t, u: d.u + by, v: d.v };
  const k = Math.min(1, dt / 0.05);
  return { x, t, u: d.u + by, v: d.v + (by / dt - d.v) * k };
}

/**
 * Let go at `t`: the place it comes to rest at. `from` is the one the drag began at. A small tug
 * goes back; anything more is at least the next place that way.
 */
export function rest(d: Drag, t: number, from: number): number {
  const v = t - d.t > RESTED ? 0 : d.v;
  const far = d.u - from + Math.max(-THROW, Math.min(THROW, v * CARRY));
  if (Math.abs(far) < STICKS) return from;
  return from + Math.sign(far) * Math.max(1, Math.round(Math.abs(far)));
}

/** a finger that went (dx, dy): true it turns the room, false it scrolls the page, null it is too early to say */
export function sideways(dx: number, dy: number): boolean | null {
  if (Math.abs(dx) > 8 && Math.abs(dx) > 1.2 * Math.abs(dy)) return true;
  return Math.hypot(dx, dy) > 8 ? false : null;
}
