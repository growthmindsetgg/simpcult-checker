/**
 * Chog Fight's ring walks, called: the lines for the last ENTRANCE.windowMs of betting, while the
 * fighters walk out (ui/three/chog/entrance.ts draws them). Times are on the entrance's own clock:
 * 0 is the house lights going down, ENTRANCE.windowMs is the bell (show time 0, where fightCalls
 * takes over with its intro).
 *
 * Only what is public while bets are open goes in: the names, the corners and the billing from the
 * lineup (never the outcome, which isn't known until the lock). Deterministic per lineup and slot,
 * so everyone in the room hears the same walk-out call.
 */
import type { Lineup } from "../engine";
import { ENTRANCE, WALK } from "../ui/three/chog/entrance";
import { COMMENTARY } from "./config";
import { fnv, heatOf, schedule, type Call, type Slot } from "./core";
import { WALKOUT_LINES, WALKOUT_TIERS } from "./walkoutLines";

export { WALKOUT_LINES } from "./walkoutLines";

/** fighters this close in the betting (win chance, either way) are billed as level, by the call and the broadcast cards alike */
export const EVEN_WITHIN = 0.04;
/** the two win chances are close enough to bill the fight as level (null: unknown, so level) */
export const evenFight = (a: number | null | undefined, b: number | null | undefined): boolean =>
  a == null || b == null || Math.abs(a - b) <= EVEN_WITHIN;
/** the longest a billing line may run (ms): leaves each walk room for the intro, the billing and a pick line */
const BILLING_MAX_MS = 2800;

export type WalkoutOpts = {
  /** every entrant the viewer backs: a backed fighter gets a line on the climb into the ring */
  picks?: readonly number[];
  /** the round (makes the deal vary from round to round) */
  slot?: number;
};

/** the walk-out call for this lineup, on the entrance clock (0 … ENTRANCE.windowMs) */
export function walkoutCalls(lineup: Lineup, opts: WalkoutOpts = {}): Call[] {
  const [red, blue] = [lineup.entrants[0]?.name ?? "Red", lineup.entrants[1]?.name ?? "Blue"];
  const total = lineup.entrants.reduce((a, e) => a + e.weight, 0) || 1;
  const chance = lineup.entrants.map((e) => e.weight / total);
  const even = evenFight(chance[0] ?? 0.5, chance[1] ?? 0.5);
  const fav = (chance[0] ?? 0) >= (chance[1] ?? 0) ? 0 : 1;
  const names = [red, blue];
  // the weights change every round, so the same pair meeting again is called differently
  const seed = fnv(`walkout:${red}:${blue}:${lineup.entrants.map((e) => e.weight).join(",")}:${opts.slot ?? 0}`);
  const [w0, w1] = ENTRANCE.walkAt;
  const slots: Slot[] = [];
  // each line's heat: COMMENTARY.intensity.walkout (hype, not climax: the ring walks never reach 3)
  const add = (at: number, priority: number, defer: number, pool: string, vars: Record<string, string>, kind: Call["kind"] = "intro", lane?: number, maxMs?: number) =>
    slots.push({ at, kind, priority, defer, maxMs, intensity: heatOf(COMMENTARY.intensity.walkout, pool), write: () => ({ pool, vars, lane }) });

  const billing = (s: 0 | 1) => (even ? "even" : s === fav ? "fav" : "dog");
  const vars = (s: 0 | 1) => ({ a: names[s], b: names[1 - s], red, blue, fav: names[fav], dog: names[1 - fav] });

  // as the house lights go down (the sting lands while it's said)
  add(ENTRANCE.darkMs[0], 7, 600, "open", vars(0));
  add(w0 + 400, 9, 900, "red", vars(0), "intro", 0);
  // level fighters: one "even" line, with the blue corner, rather than two
  // billing lines stay short so a backed fighter's line still fits as he climbs in
  if (!even) add(w0 + WALK.aisle[0] + 900, 5, 1500, billing(0), vars(0), "intro", 0, BILLING_MAX_MS);
  add(w1 + WALK.posTop[0], 9, 900, "blue", vars(1), "intro", 1);
  add(w1 + WALK.aisle[0] + 900, even ? 4 : 5, 1500, billing(1), vars(1), "intro", 1, BILLING_MAX_MS);
  add(ENTRANCE.lightsUp[0], 8, 900, even ? "tapeEven" : "tape", vars(0), "intro");
  for (const s of [0, 1] as const) {
    if (opts.picks?.includes(s)) add([w0, w1][s] + WALK.climb[0], 3, 1500, "pick", vars(s), "pick", s);
  }
  // every line is done by the bell, where the fight's own intro line starts
  const out = schedule(slots, WALKOUT_LINES, seed, ENTRANCE.windowMs - COMMENTARY.tailMs - 200, 1, WALKOUT_TIERS);
  return out.map((c) => (c.kind === "pick" ? { ...c, pick: true as const } : c));
}
