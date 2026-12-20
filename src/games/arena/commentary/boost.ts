/**
 * The power-boost call (v0.6). A backer powers a fighter up ON SCREEN (live/boost.ts: the aura,
 * the bigger sparks, the crowd surge, the banner) and the booth's analyst says so: Kat Reyes at
 * Chog's fight night, Leon Okafor in Moncock's pit (COMMENTARY.booth.crew).
 *
 * One line per boost, the same for everyone watching: a pure function of the game, the fighter's
 * name and the boost's own seed (its id, say). Never addressed to anyone ("you"), never about the
 * result or the fighter getting stronger: a boost powers up the show, never the fight. The lines
 * are the `boost` pools of fightLines.ts and boxingLines.ts (bank.txt → gen-pools), so every hard
 * rule the commentary tests hold the lines to holds for them too.
 *
 * The Derby has no boost (live/boost.ts BOOST.games: the two fights): null there, and for any
 * other game.
 */
import { BOXING_LINES } from "./boxingLines";
import { crewOf, energyOf, type BoothKey } from "./booth";
import { COMMENTARY } from "./config";
import { fill, fnv, heatOf, rng, speakMs, spokenOf, type Call, type Energy, type Pools } from "./core";
import { FIGHT_LINES } from "./fightLines";

/** a boost's call: a Call (on the show clock at `at`), always the analyst's */
export type BoostCall = Call & { kind: "boost"; pool: "boost"; voice: "colour"; speaker: string; energy: Energy };

export type BoostCallOpts = {
  /** show ms the boost plays at (default 0: the caller places it) */
  at?: number;
  /** the boosted fighter's corner (0 red, 1 blue), carried on the call as `lane` */
  lane?: number;
};

const BOOSTED: Readonly<Record<string, { booth: BoothKey; lines: Pools; heat: typeof COMMENTARY.intensity.fightNight }>> = {
  "chog-fight": { booth: "fightNight", lines: FIGHT_LINES, heat: COMMENTARY.intensity.fightNight },
  "moncock-fight": { booth: "boxing", lines: BOXING_LINES, heat: COMMENTARY.intensity.boxing },
};

/** every line a boost of `game` may get, for `name` (filled, within COMMENTARY.maxChars); [] for a game with no boost */
export function boostLines(game: string, name: string): string[] {
  const b = BOOSTED[game];
  if (!b || !name) return [];
  const vars = { a: name, pbp: crewOf(b.booth).pbp.short };
  return (b.lines.boost ?? []).map((t) => fill(t, vars)).filter((t) => t.length <= COMMENTARY.maxChars);
}

/**
 * The analyst's line for a boost of `name` in `game`, chosen by `seed` (a number, or a string such
 * as the boost's id): deterministic, so everyone in the room hears the same call. Null for the
 * Derby (no boosts) and any other game, or with no name.
 */
export function boostCall(game: string, name: string, seed: number | string, opts: BoostCallOpts = {}): BoostCall | null {
  const b = BOOSTED[game];
  const lines = boostLines(game, name);
  if (!b || !lines.length) return null;
  const s = fnv(`boost:${game}:${name}:${typeof seed === "number" ? seed >>> 0 : seed}`);
  const pickAt = Math.floor(rng(s)() * lines.length);
  const text = lines[pickAt];
  // the same templates boostLines filled, in the same order: lines[i] is tpls[i] filled
  const vars = { a: name, pbp: crewOf(b.booth).pbp.short };
  const tpls = (b.lines.boost ?? []).filter((t) => fill(t, vars).length <= COMMENTARY.maxChars);
  const intensity = heatOf(b.heat, "boost");
  const call: BoostCall = {
    at: Math.round(opts.at ?? 0),
    text,
    kind: "boost",
    priority: 2,
    intensity,
    hold: speakMs(text),
    pool: "boost",
    voice: "colour",
    speaker: crewOf(b.booth).colour.name,
    energy: energyOf({ intensity, pool: "boost" }, "colour"),
  };
  if (opts.lane !== undefined) call.lane = opts.lane;
  if (tpls[pickAt] !== undefined && fill(tpls[pickAt], vars) === text) call.line = spokenOf(tpls[pickAt], vars);
  return call;
}
