/**
 * Tapping the crowd: which fan a tap lands on, and the few cheers in progress. Pure (no DOM, no
 * three.js), local to this viewer and cosmetic: nothing here reaches the show, the mood or anyone
 * else's screen.
 */

/** cheers that can be going at once (the oldest gives way) */
export const TAPS = 4;
/** the least time between two taps that count (s): a drumming finger cheers, it doesn't strobe */
export const TAP_GAP = 0.18;
/** how long a cheer runs, start to seated (s), and so when its slot is free */
export const TAP_LIFE = 2.6;
/** the least time between two cheers you can hear (s) */
export const TAP_SOUND_GAP = 1.6;

export type TapSlot = { x: number; y: number; z: number; /** how far round it people join in (m) */ r: number; /** when (s) */ at: number };

export class Taps {
  readonly slots: TapSlot[] = Array.from({ length: TAPS }, () => ({ x: 0, y: 0, z: 0, r: 1, at: -Infinity }));
  private next = 0;
  private last = -Infinity;
  private heard = -Infinity;

  /** a tap at `t` (s) on the fan at (x, y, z): false if it came too soon after the last one */
  add(x: number, y: number, z: number, r: number, t: number): boolean {
    if (t - this.last < TAP_GAP) return false;
    this.last = t;
    Object.assign(this.slots[this.next], { x, y, z, r, at: t });
    this.next = (this.next + 1) % TAPS;
    return true;
  }

  /** seconds since slot `i`'s tap, −1 when it is spent or empty */
  age(i: number, t: number): number {
    const a = t - this.slots[i].at;
    return a >= 0 && a < TAP_LIFE ? a : -1;
  }

  live(t: number): boolean {
    return this.slots.some((_, i) => this.age(i, t) >= 0);
  }

  /** may this tap be heard? (true at most once every TAP_SOUND_GAP) */
  sound(t: number): boolean {
    if (t - this.heard < TAP_SOUND_GAP) return false;
    this.heard = t;
    return true;
  }
}

export type Fan = { x: number; y: number; z: number; scale: number };
export type Hit = { index: number; /** along the camera's heading (m) */ depth: number };

/**
 * The fan under a tap. `m` is the camera's projection × view matrix (column-major, 16 numbers),
 * (nx, ny) the tap in clip space (−1..1), `w` × `h` the stage and `slop` the finger's reach, in CSS
 * px. Each fan is tested as an upright line from its waist to its head: the nearest line to the
 * finger wins, a nearer fan over one behind it; null if nobody is within reach.
 */
export function fanAt(fans: readonly Fan[], m: ArrayLike<number>, nx: number, ny: number, w: number, h: number, slop: number): Hit | null {
  let best: Hit | null = null;
  let score = Infinity;
  const px = nx * w * 0.5;
  const py = ny * h * 0.5;
  for (let i = 0; i < fans.length; i++) {
    const f = fans[i];
    const at = (y: number) => {
      const cw = m[3] * f.x + m[7] * y + m[11] * f.z + m[15];
      return { cw, x: ((m[0] * f.x + m[4] * y + m[8] * f.z + m[12]) / cw) * w * 0.5, y: ((m[1] * f.x + m[5] * y + m[9] * f.z + m[13]) / cw) * h * 0.5 };
    };
    const lo = at(f.y + 0.28 * f.scale);
    if (lo.cw < 0.2) continue;
    const hi = at(f.y + 0.84 * f.scale);
    if (hi.cw < 0.2) continue;
    const dx = hi.x - lo.x;
    const dy = hi.y - lo.y;
    const L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - lo.x) * dx + (py - lo.y) * dy) / L2)) : 0;
    const d = Math.hypot(px - lo.x - dx * t, py - lo.y - dy * t);
    // the body is about a third as wide as this line is long
    const miss = Math.max(0, d - Math.sqrt(L2) * 0.3);
    if (miss > slop) continue;
    const s = miss + lo.cw * 0.15;
    if (s < score) {
      score = s;
      best = { index: i, depth: lo.cw };
    }
  }
  return best;
}

/** how far round a tapped fan people join in (m): a handful up close, a whole block across the course */
export const tapReach = (depth: number) => Math.max(1.5, Math.min(5.5, 0.5 + depth * 0.13));
