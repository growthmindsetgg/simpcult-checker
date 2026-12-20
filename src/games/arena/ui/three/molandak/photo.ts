/**
 * The photo finish (a v4 script's `photo: true`: decided by a nose or a short head), staged inside
 * the show's fixed length: the winner crosses before the last runner, and the outro after the last
 * one is at least RACE.outroMs, so there are always ≥ 2.4 s after the winner's nose hits the line.
 *
 *   0          the winner's nose on the line: a white flash, the picture freezes, PHOTO lights up
 *   stripAt    the photo-finish print slides in and develops (the noses at the line, true margins)
 *   holdMs     the picture creeps on in slow motion
 *   resolveMs  the judge's call: the print stamps 1st, the medallions, the board's places, the
 *              tote's, the winner's card and its celebration come out (held back until now: see
 *              photoHeld / boardOrder / feteAt below)
 *   endMs      the cut to the winner (never later than the show's end less `minWinnerMs`)
 *   … the print stays up until resolve + stripHoldMs
 *
 * Pure in (script, winner, show ms), like the rest of the race: what the HUD, the camera and the
 * racers show at any moment never depends on the frame rate. Tunables in PHOTO.
 */
import type { RaceScript } from "../../../engine";
import { LENGTH_M, S_END, distancesAt, fieldOf, planOf } from "./layout";

export const PHOTO = {
  /** the picture holds on the line this long (ms after the winner's nose hits it) … */
  holdMs: 950,
  /** … then creeps on at this speed until the cut */
  slowmo: 0.22,
  /** the print slides in, and develops (a wipe) over developMs */
  stripAt: 280,
  developMs: 650,
  /** the judge's call */
  resolveMs: 1350,
  /** the finish camera holds until here (ms after the line) … */
  endMs: 1900,
  /** … leaving the winner's shot at least this long before the show ends */
  minWinnerMs: 650,
  /** the print stays up this long after the call */
  stripHoldMs: 2600,
  /** runners on the print: the first two home, and the third only if it's within nearL lengths */
  onPrint: 3,
  nearL: 2,
} as const;

export type PhotoPlan = {
  /** show ms: the winner's nose on the line, the call, the cut to the winner, the print gone */
  from: number;
  resolve: number;
  end: number;
  stripEnd: number;
  /** the first few home, in finishing order, and each one's lengths behind the winner at the line */
  lanes: number[];
  behind: number[];
};

const plans = new WeakMap<RaceScript, PhotoPlan | null>();

/** the photo moment of a race, or null when it isn't a photo (cached per script) */
export function photoPlanOf(s: RaceScript, winner = s.order[0]): PhotoPlan | null {
  if (plans.has(s)) return plans.get(s)!;
  let out: PhotoPlan | null = null;
  const n = fieldOf(s);
  if (s.photo && n >= 2 && winner >= 0 && winner < n) {
    const plan = planOf(s);
    const from = plan.cross[winner];
    const end = Math.max(from + PHOTO.resolveMs + 200, Math.min(from + PHOTO.endMs, plan.total - PHOTO.minWinnerMs));
    const resolve = Math.min(from + PHOTO.resolveMs, end - 200);
    const dist: number[] = [];
    distancesAt(s, from, dist);
    const behindOf = (l: number) => (l === winner ? 0 : Math.max(0, (S_END - dist[l]) / LENGTH_M));
    const lanes = [winner, ...s.order.filter((l) => l !== winner)].slice(0, Math.min(PHOTO.onPrint, n)).filter((l, k) => k < 2 || behindOf(l) <= PHOTO.nearL);
    const behind = lanes.map(behindOf);
    out = { from, resolve, end, stripEnd: Math.min(plan.total, resolve + PHOTO.stripHoldMs), lanes, behind };
  }
  plans.set(s, out);
  return out;
}

export type PhotoState = {
  /** ms since the winner's nose hit the line (show clock) */
  x: number;
  /** the finish camera is live (from the line to the cut) */
  live: boolean;
  /** the picture is frozen on the line */
  frozen: boolean;
  /** the clock the pictures show (frozen, then slow motion; the show clock again from the cut) */
  vms: number;
  /** 0..1 the print has slid in and developed; it's up at all */
  develop: number;
  strip: boolean;
  /** the judge has called it */
  resolved: boolean;
};

/** where the photo moment is at show `ms` (`slow`: freeze and slow motion; off with reduced motion) */
export function photoAt(p: PhotoPlan, ms: number, slow = true): PhotoState {
  const x = ms - p.from;
  const live = x >= 0 && ms < p.end;
  const frozen = slow && live && x < PHOTO.holdMs;
  const vms = slow && live ? p.from + (x < PHOTO.holdMs ? 0 : (x - PHOTO.holdMs) * PHOTO.slowmo) : ms;
  const develop = Math.max(0, Math.min(1, (x - PHOTO.stripAt) / PHOTO.developMs));
  return { x, live, frozen, vms, develop, strip: x >= PHOTO.stripAt && ms < p.stripEnd, resolved: ms >= p.resolve };
}

/* ── holding the result until the call ─────────────────────────────────────────────────────
 * From the winner's nose on the line to the judge's call, nothing on screen may single the winner
 * out: the board and the tote list the runners on the print in lane order (no places), the print
 * stays in lane order, and the winner's celebration (quills, glitter, confetti) waits for the call.
 */

/** the photo is being judged at show `ms` (from the line to the call) */
export const photoHeld = (p: PhotoPlan | null, ms: number) => !!p && ms >= p.from && ms < p.resolve;

/** the result is out at show `ms`: always, bar a photo finish before the judge's call */
export const resultOut = (p: PhotoPlan | null, ms: number) => !p || ms >= p.resolve;

/** seconds since the result came out (the winner on the line; a photo: the judge's call), -1 before: what the celebrations run on */
export function feteAt(p: PhotoPlan | null, winnerCross: number, ms: number): number {
  const from = p ? p.resolve : winnerCross;
  return Number.isFinite(from) && ms >= from ? (ms - from) / 1000 : -1;
}

/**
 * The running order as the board and the tote show it, written into `out` (the first `n`): the
 * true order, except that while a photo is judged the runners on the print lead, in lane order.
 * Returns how many lead undecided (0: none), so their places can be left blank.
 */
export function boardOrder(order: readonly number[], n: number, p: PhotoPlan | null, ms: number, out: number[]): number {
  out.length = 0;
  if (!p || !photoHeld(p, ms)) {
    for (let k = 0; k < n; k++) out.push(order[k]);
    return 0;
  }
  const lanes = p.lanes.filter((l) => l < n).sort((a, b) => a - b);
  for (const l of lanes) out.push(l);
  for (let k = 0; k < n; k++) if (!lanes.includes(order[k])) out.push(order[k]);
  return lanes.length;
}

/** the print's bands: the runners on it in lane order (their track positions, as a slit camera sees them), each with its place */
export function printBands(p: PhotoPlan): { lane: number; place: number; behind: number }[] {
  return p.lanes.map((lane, place) => ({ lane, place, behind: p.behind[place] })).sort((a, b) => a.lane - b.lane);
}
