/**
 * Chog Fight's ring walks, called: the lines for the last ENTRANCE.windowMs of betting, while the
 * fighters walk out (ui/three/chog/entrance.ts draws them). Times are on the entrance's own clock:
 * 0 is the house lights going down, ENTRANCE.windowMs is the bell (show time 0, where fightCalls
 * takes over with its intro).
 *
 * Only what is public while bets are open goes in: the names, the corners and the billing from the
 * lineup (never the outcome, which isn't known until the lock). Deterministic per lineup and slot,
 * so everyone in the room hears the same walk-out call.
 *
 * The two-person booth (booth.ts): the play-by-play (Dutch) opens, brings each fighter out and
 * calls the tale of the tape; the analyst (Kat) gives the billing, and now and then a word on a
 * fighter's specialty in its place (booth.specialtiesFor: public before the bet), and in a level
 * fight a word on the red corner as it walks.
 */
import type { Lineup } from "../engine";
import { ENTRANCE, WALK } from "../ui/three/chog/entrance";
import { COMMENTARY } from "./config";
import { fnv, heatOf, rng, schedule, type Call, type Slot } from "./core";
import { crewVars, specialtiesFor, specPool, stamp } from "./booth";
import { WALKOUT_LINES, WALKOUT_TIERS } from "./walkoutLines";

export { WALKOUT_LINES } from "./walkoutLines";

/** fighters this close in the betting (win chance, either way) are billed as level, by the call and the broadcast cards alike */
export const EVEN_WITHIN = 0.04;
/** the two win chances are close enough to bill the fight as level (null: unknown, so level) */
export const evenFight = (a: number | null | undefined, b: number | null | undefined): boolean =>
  a == null || b == null || Math.abs(a - b) <= EVEN_WITHIN;
/** the longest a billing line may run (ms): leaves each walk room for the intro, the billing and a pick line */
const BILLING_MAX_MS = 2800;
/** the analyst talks about a fighter's specialty in place of its billing this share of the time (when it has one) */
const SPEC_SHARE = 0.5;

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

  const vars = (s: 0 | 1) => ({ a: names[s], b: names[1 - s], red, blue, fav: names[fav], dog: names[1 - fav] });
  // the analyst's word on each fighter: the billing, or (now and then) its specialty
  const specs = specialtiesFor(lineup);
  const specRand = rng(fnv("walkspec", seed));
  const rolls = [specRand(), specRand()];
  const spec = (s: 0 | 1) => (specs[s] && rolls[s] < SPEC_SHARE ? specPool(specs[s], WALKOUT_LINES) : null);
  const billing = (s: 0 | 1) => (even ? "even" : (spec(s) ?? (s === fav ? "fav" : "dog")));
  const word = (s: 0 | 1) => (spec(s) ? { ...vars(s), spec: specs[s]?.word ?? "" } : vars(s));

  // as the house lights go down (the sting lands while it's said)
  add(ENTRANCE.darkMs[0], 7, 600, "open", vars(0));
  add(w0 + 400, 9, 900, "red", vars(0), "intro", 0);
  // level fighters: one "even" line, with the blue corner, rather than two (the analyst's word on
  // the red corner in its place); billing lines stay short so a backed fighter's line still fits
  // as it climbs in
  add(w0 + WALK.aisle[0] + 900, 5, 1500, even ? (spec(0) ?? "colour.walk") : billing(0), word(0), "intro", 0, BILLING_MAX_MS);
  add(w1 + WALK.posTop[0], 9, 900, "blue", vars(1), "intro", 1);
  add(w1 + WALK.aisle[0] + 900, even ? 4 : 5, 1500, even ? "even" : billing(1), even ? vars(1) : word(1), "intro", 1, BILLING_MAX_MS);
  add(ENTRANCE.lightsUp[0], 8, 900, even ? "tapeEven" : "tape", vars(0), "intro");
  for (const s of [0, 1] as const) {
    if (opts.picks?.includes(s)) add([w0, w1][s] + WALK.climb[0], 3, 1500, "pick", vars(s), "pick", s);
  }
  // every line is done by the bell, where the fight's own intro line starts
  const out = schedule(slots, WALKOUT_LINES, seed, ENTRANCE.windowMs - COMMENTARY.tailMs - 200, 1, WALKOUT_TIERS, crewVars("walkout"), opts.slot);
  return stamp(
    out.map((c) => (c.kind === "pick" ? { ...c, pick: true as const } : c)),
    "walkout",
  );
}
