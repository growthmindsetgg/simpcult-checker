/** What every view of the rooms does each frame besides moving: the projector's slides, and the pace check. */
import type { Slide } from "../slides";
import type { Textures } from "./textures";

/** seconds a slide stays up */
const SLIDE = 5;

export const newReel = () => ({ i: 0, t: 0, on: null as Slide | null });
/** the projector: the next slide every five seconds, drawn only when somebody can see it */
export function turnReel(r: ReturnType<typeof newReel>, tex: Textures, list: readonly Slide[], x: number, d: number) {
  r.t += d;
  if (list.length && Math.abs(x) < 11.4 && (r.t > SLIDE || list[r.i % list.length] !== r.on)) {
    if (r.t > SLIDE) r.i++;
    r.i %= list.length;
    r.t = 0;
    r.on = list[r.i];
    tex.show(r.on, r.i, list.length);
  }
}

export const newPace = () => ({ t: 0, n: 0, slow: 0 });
/** true when the device can't keep up: it gets fewer pixels, never fewer things */
export function tooSlow(p: ReturnType<typeof newPace>, dt: number): boolean {
  if (dt < 0.25) {
    p.t += dt;
    p.n++;
  }
  if (p.t <= 2) return false;
  p.slow = p.t / p.n > 0.028 ? p.slow + 1 : 0;
  p.t = p.n = 0;
  if (p.slow <= 1) return false;
  p.slow = 0;
  return true;
}
