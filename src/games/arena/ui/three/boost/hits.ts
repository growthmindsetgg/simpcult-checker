/**
 * The moments a boosted fighter's bigger hit sparks go off: every blow of theirs that lands, on the
 * show clock (ui/timeline.ts fightPlan: a strike's or flying move's contact, a takedown's slam,
 * ground-and-pound's damage). Read straight off the round's script: the sparks only decorate what
 * the fight already does, at the moment it does it. Pure (no three.js), cached per script.
 */
import type { AnyScript } from "../../../engine";
import { fightOf, fightPlan, type TimedEvent } from "../../timeline";

export type BoostHit = {
  /** show ms of the contact */
  hit: number;
  /** who lands it (0 red, 1 blue): the spark goes off on the other one */
  by: number;
  /** a big one (heavy damage, a knockdown, a KO, a slam or a flying move): a bigger burst */
  big: boolean;
};

const landed = (e: TimedEvent): boolean => {
  switch (e.k) {
    case "strike":
    case "flying":
    case "takedown":
      return e.out === "hit";
    case "ground":
      return true;
    default:
      return false;
  }
};

const cache = new WeakMap<object, BoostHit[]>();

/** every landed blow in the fight, in show order (a race or no script: none) */
export function landedHits(script: AnyScript | null | undefined): BoostHit[] {
  if (!script || script.kind !== "fight") return [];
  const had = cache.get(script);
  if (had) return had;
  let out: BoostHit[] = [];
  try {
    const f = fightOf(script);
    if (f)
      out = fightPlan(f)
        .events.filter(landed)
        .map((e) => {
          const x = e as TimedEvent & { by?: number; dmg?: number; down?: true; ko?: true };
          return { hit: e.hit, by: x.by ?? 0, big: (x.dmg ?? 0) >= 10 || !!x.down || !!x.ko || e.k !== "strike" };
        })
        .sort((a, b) => a.hit - b.hit);
  } catch {
    out = [];
  }
  cache.set(script, out);
  return out;
}

/** the landed blows by `by` with their contact in (from, to] show ms */
export function hitsBetween(hits: readonly BoostHit[], by: number, from: number, to: number): BoostHit[] {
  if (!(to > from)) return [];
  // the list is sorted: skip to the first contact after `from`
  let lo = 0;
  let hi = hits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (hits[mid].hit <= from) lo = mid + 1;
    else hi = mid;
  }
  const out: BoostHit[] = [];
  for (let i = lo; i < hits.length && hits[i].hit <= to; i++) if (hits[i].by === by) out.push(hits[i]);
  return out;
}
