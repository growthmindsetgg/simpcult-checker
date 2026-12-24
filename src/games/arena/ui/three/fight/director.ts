/**
 * The fight's staging, shared by both fight scenes: where the fighters stand (corners in the
 * breaks, the neutral corner during a count, tied up in a clinch), how far down a knocked-down
 * fighter is, how tired each looks, which camera shot is live and how hard the screen shakes.
 * Pure functions of the plan and the show clock (no three.js), so every scene cuts, staggers and
 * shakes on exactly the same beats, and a skipped frame never drops a cut or a hit.
 */
import { FIGHT_RESTS } from "../../../config";
import { DOWN_COUNT, FIGHT, eventIndexAt, type FightFrame, type FightPlan, type TimedEvent } from "../../timeline";

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export type Staging = {
  /** the event running now (fight phase only), and 0..1 through it */
  ev: TimedEvent | null;
  u: number;
  /** 0..1: at their corners (walk-out in the intro, the breaks, eased) */
  corner: number;
  /** 0..1: tied up in a clinch */
  close: number;
  /** 0..1 per fighter: backed off to a neutral corner (while the other is down) */
  neutral: [number, number];
  /** 0..1 per fighter: on the canvas from a knockdown (falls after the contact, lies, rises) */
  down: [number, number];
  /** 0..1 within the knockdown: the rise (0 while lying) */
  rise: [number, number];
  /** 0..1 per fighter: worn down (from HP lost), for a heavier bounce and a lower guard */
  tired: [number, number];
};

/** the staging at show ms (pass the frame for the same ms) */
export function stagingAt(p: FightPlan, f: FightFrame, ms: number): Staging {
  const s: Staging = { ev: null, u: 0, corner: 0, close: 0, neutral: [0, 0], down: [0, 0], rise: [0, 0], tired: [0, 0] };
  for (const i of [0, 1] as const) s.tired[i] = clamp01((100 - f.hp[i]) / 85);
  if (f.phase === "intro") {
    // walk out of the corners to the centre, then touch gloves
    s.corner = 1 - smoothstep(300, 1900, ms);
    return s;
  }
  if (f.phase === "break") {
    s.corner = smoothstep(0, 0.22, f.breakT) * (1 - smoothstep(0.8, 1, f.breakT));
    return s;
  }
  if (f.phase === "ko") return s;
  const i = eventIndexAt(p, ms);
  if (i < 0) return s;
  const e = p.events[i];
  s.ev = e;
  s.u = clamp01((ms - e.start) / Math.max(1, e.d));
  if (e.k === "clinch") s.close = smoothstep(0, 0.22, s.u) * (1 - smoothstep(0.78, 1, s.u));
  // a knockdown: the blow that drops them, then the count
  if (e.k === "strike" && e.down && ms >= e.hit) {
    s.down[1 - e.by] = smoothstep(e.hit, e.end, ms);
  } else if (e.k === "down") {
    const riseFrom = e.end - DOWN_COUNT.riseMs;
    s.down[e.by] = 1 - smoothstep(riseFrom, e.end, ms);
    s.rise[e.by] = smoothstep(riseFrom, e.end, ms);
    s.neutral[1 - e.by] = smoothstep(e.start, e.start + 600, ms) * (1 - smoothstep(e.end - 900, e.end - 100, ms));
  }
  return s;
}

/* ── the camera's shot list ─────────────────────────────────────────────────────────────── */

export type ShotKind =
  /** the broadcast angle, drifting; `side` flips the azimuth between cuts */
  | "wide"
  /** intro push-in */
  | "open"
  /** a big blow: low and close on the one getting hit, cut just before the contact */
  | "punch"
  /** a tight two-shot (clinch) */
  | "two"
  /** a knockdown: on the fighter on the canvas */
  | "down"
  /** a break: on one fighter in the corner */
  | "corner"
  /** after the KO: the count, the slow-motion replay, the winner's celebration */
  | "ko"
  | "replay"
  | "hero";

export type Shot = { kind: ShotKind; focus: number; since: number; /** varies the angle per cut: -1 or 1 */ side: number; key: number };

type Cut = { kind: ShotKind; focus: number; start: number; end: number };
const cutsCache = new WeakMap<FightPlan, Cut[]>();

/** a big moment worth a close-up */
const featured = (e: TimedEvent) => e.k === "strike" && e.out === "hit" && !e.ko && (e.down || e.dmg >= 11);

/** the fight-phase cut list: close-ups on the big moments, spaced so the edit breathes */
function cutsOf(p: FightPlan): Cut[] {
  let c = cutsCache.get(p);
  if (c) return c;
  c = [];
  let free = 0;
  for (const e of p.events) {
    if (e.start < free) continue;
    if (e.k === "strike" && featured(e)) {
      const start = e.hit - 260;
      if (e.down) {
        // a knockdown: the contact close, then straight to the canvas to follow the fall into its count
        c.push({ kind: "punch", focus: 1 - e.by, start, end: e.hit + 420 });
        c.push({ kind: "down", focus: 1 - e.by, start: e.hit + 420, end: e.end });
        free = e.end;
      } else {
        c.push({ kind: "punch", focus: 1 - e.by, start, end: e.hit + 1250 });
        free = e.hit + 1250 + 2600;
      }
    } else if (e.k === "down") {
      const last = c[c.length - 1];
      // the fall's shot carries on through the count (one shot, no cut)
      // it ends before the get-up: the rise (and the other fighter walking back from the neutral
      // corner) plays in the wide shot, so nobody is out of frame when the fighter is back up
      const cutAt = e.end - DOWN_COUNT.riseMs - 250;
      if (last && last.kind === "down" && last.focus === e.by && last.end >= e.start) last.end = Math.max(last.start + 400, cutAt);
      else c.push({ kind: "down", focus: e.by, start: e.start, end: Math.max(e.start + 400, cutAt) });
      free = e.end + 1800;
    } else if (e.k === "clinch" && e.d >= 1900) {
      c.push({ kind: "two", focus: -1, start: e.start + 200, end: e.end - 100 });
      free = e.end + 2600;
    }
  }
  cutsCache.set(p, c);
  return c;
}

/**
 * A corner rest: into one corner, and the next round's card over a wide shot. The longer rests
 * (config.FIGHT_RESTS) also show the round's best moment again, then the other corner. The
 * replay is framed for whoever landed that moment (`focus` took it, as in the KO's replay), never
 * for the winner: the fight is still on.
 */
export function breakShot(f: FightFrame): Shot {
  // this break's own length (Chog v3 breaks run 5-8 s, the longer ones 10-15; every v2 break is FIGHT.breakMs)
  const len = f.breakMs || FIGHT.breakMs;
  const into = f.breakT * len;
  if (f.cardT > 0) return { kind: "wide", focus: -1, since: into - (len - FIGHT.cardMs), side: f.round % 2 ? 1 : -1, key: 100 + f.round * 2 + 1 };
  const first = f.round % 2 ? 0 : 1;
  if (f.replay && f.rest) return { kind: "replay", focus: 1 - f.rest.by, since: f.replay.t * (f.rest.to - f.rest.from), side: 1, key: 700 + f.round };
  // when the other corner's turn comes: after the replay, or half way through a long rest without one
  const swap = f.rest ? FIGHT_RESTS.replayAt + FIGHT_RESTS.replayMs : len >= FIGHT_RESTS.chogMs[0] ? (len - FIGHT.cardMs) / 2 : Infinity;
  if (into >= swap) return { kind: "corner", focus: 1 - first, since: into - swap, side: 1, key: 720 + f.round };
  return { kind: "corner", focus: first, since: into, side: 1, key: 100 + f.round * 2 };
}

export function shotAt(p: FightPlan, f: FightFrame, ms: number, winner: number): Shot {
  if (f.phase === "intro") return { kind: "open", focus: -1, since: ms, side: 1, key: 0 };
  if (f.phase === "break") return breakShot(f);
  if (f.phase === "ko") {
    if (f.koPart === "count") return { kind: "ko", focus: 1 - winner, since: f.koMs, side: 1, key: 900 };
    if (f.koPart === "replay") return { kind: "replay", focus: 1 - winner, since: f.koMs - FIGHT.countMs, side: 1, key: 901 };
    return { kind: "hero", focus: winner, since: f.koMs - FIGHT.countMs - FIGHT.replayMs, side: 1, key: 902 };
  }
  const cuts = cutsOf(p);
  // the last cut that has started
  let lo = 0;
  let hi = cuts.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid].start <= ms) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  // the final flurry and the KO: always the wide angle, pushed in a little by the scene
  if (k >= 0 && ms < cuts[k].end) {
    const c = cuts[k];
    return { kind: c.kind, focus: c.focus, since: ms - c.start, side: k % 2 ? -1 : 1, key: 1 + k * 2 };
  }
  const from = k >= 0 ? cuts[k].end : p.roundStart[f.round - 1];
  // each wide stretch after a cut takes the other side of the ring
  return { kind: "wide", focus: -1, since: ms - Math.max(from, p.roundStart[f.round - 1]), side: (k + f.round) % 2 ? -1 : 1, key: 2 + k * 2 + f.round * 1000 };
}

/* ── screen shake ───────────────────────────────────────────────────────────────────────── */

/** trauma 0..1 from the latest contacts (and the KO thud), decaying in ~200 ms */
export function traumaAt(p: FightPlan, ms: number): number {
  let tr = 0;
  const i = eventIndexAt(p, ms);
  for (let j = i; j >= 0 && j >= i - 3; j--) {
    const e = p.events[j];
    if (e.k !== "strike") continue;
    const age = ms - e.hit;
    if (age < 0 || age > 900) continue;
    const amp = e.out === "hit" ? 0.18 + Math.min(0.75, e.dmg / 22) + (e.down || e.ko ? 0.35 : 0) : e.out === "block" ? 0.12 : 0;
    tr += amp * Math.exp(-age / (e.down || e.ko ? 260 : 170));
  }
  return Math.min(1, tr);
}
