/**
 * Which line the boards show, as a function of the clock: everyone with the same list sees the same
 * line at the same moment. A board has two sides painted at once, the one showing and the one that
 * comes next, so a change only wipes from one to the other and nothing is painted while it moves.
 */
export const SHOW_MS = 5500;
export const WIPE_MS = 480;

export type Side = 0 | 1;
export type Turn<T> = {
  front: Side;
  /** 0..1: how far the front side has come in over the other */
  wipe: number;
  /** the sides to paint before showing this */
  paint: { side: Side; item: T }[];
};

export class Rotation<T extends { id: string; title: string }> {
  private front: Side = 0;
  private turn = NaN;
  private since = -Infinity;
  private on: [string | null, string | null] = [null, null];
  private shown: T | null = null;

  /** paint both sides again (the fonts came in) */
  repaint() {
    this.on = [null, null];
  }

  /** `hold`: stay on this line for now; `cut`: change without the wipe (reduced motion) */
  step(now: number, items: readonly T[], hold = false, cut = false): Turn<T> {
    const paint: Turn<T>["paint"] = [];
    if (!items.length) return { front: this.front, wipe: 1, paint };
    const turn = Math.floor(now / SHOW_MS);
    const at = (n: number) => items[((n % items.length) + items.length) % items.length];
    const key = (i: T) => `${i.id} ${i.title}`;
    const put = (side: Side, item: T) => {
      if (this.on[side] === key(item)) return;
      this.on[side] = key(item);
      paint.push({ side, item });
    };
    if (!this.shown) {
      this.shown = at(turn);
      this.turn = turn;
    }
    // (only bites after repaint(): otherwise the front is what was painted there)
    put(this.front, this.shown);
    const gone = now - this.since;
    // a clock set back would leave the wipe standing: gone < 0 counts as over
    if (gone >= 0 && gone < WIPE_MS) return { front: this.front, wipe: gone / WIPE_MS, paint };
    const other: Side = this.front ? 0 : 1;
    if (turn !== this.turn && !hold) {
      this.turn = turn;
      const next = at(turn);
      if (key(next) !== key(this.shown)) {
        put(other, next);
        this.front = other;
        this.shown = next;
        this.since = cut ? -Infinity : now;
        return { front: other, wipe: cut ? 1 : 0, paint };
      }
    }
    put(other, at(this.turn + 1));
    return { front: this.front, wipe: 1, paint };
  }
}
