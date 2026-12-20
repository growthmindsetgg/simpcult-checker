/**
 * Live commentary for the arena shows (Molandak Derby, Chog Fight and Moncock Fight): a pure,
 * deterministic timeline of lines per show, the same for every viewer (seeded from the show's own
 * numbers), read by the DOM ticker (ui/Commentary.tsx) and spoken by the browser's voice
 * (ui/speech.ts), each line at its own intensity (ui/delivery.ts).
 *
 *   raceCalls(script, lineup, opts)  → Call[] for a Derby race (the race caller)
 *   fightCalls(script, lineup, opts) → Call[] for a fight: Chog Fight in the fight-night booth,
 *                                      Moncock Fight in the boxing booth (opts.booth, by default
 *                                      from the lineup's game)
 *   walkoutCalls(lineup, opts)       → Call[] for Chog Fight's ring walks, before the bell
 *   callsFor(game, script, lineup, opts) → the show's call, or [] for a game without commentary
 *   callIndexAt(calls, ms)           → the line on air at show ms
 *   crewFor(game)                    → the game's two commentators (booth.ts): play-by-play and
 *                                      analyst, each with a name, a gender and the voice wanted
 *   boostCall(game, name, seed)      → the analyst's line for a backer's power boost (boost.ts)
 *
 * The two-person booth (booth.ts): every call carries `voice` ("pbp" | "colour"), `speaker` (the
 * commentator's name) and `energy` ("calm" | "build" | "peak"), besides its `intensity` (0–3).
 *
 * Tunables (spacing, speaking pace, lengths per race, thresholds) and the tone map (how hot each
 * moment is): config.ts. The lines, by pool and tier: raceLines.ts, fightLines.ts, boxingLines.ts
 * and walkoutLines.ts.
 */
import type { ArenaGameId } from "../config";
import type { AnyScript, Lineup } from "../engine";
import type { Call, CommentaryOpts } from "./core";
import { fightCalls } from "./fight";
import { raceCalls } from "./race";

export { COMMENTARY, type Commentator, type Crew } from "./config";
export { callIndexAt, intensityOf, speakMs, type Call, type CallKind, type CommentaryOpts, type Energy, type Intensity, type Voice } from "./core";
export { boothOfGame, crewFor, crewOf, energyOf, type BoothKey } from "./booth";
export { boostCall, boostLines, type BoostCall, type BoostCallOpts } from "./boost";
export { lengthsBucket, lengthsShort, lengthsWords, photoLengthsShort, photoLengthsWords } from "./lengths";
export { fightCalls, type Booth, type FightOpts } from "./fight";
export { raceCalls } from "./race";
export { evenFight, EVEN_WITHIN, walkoutCalls, WALKOUT_LINES } from "./walkout";

/** the games with commentary */
export const COMMENTARY_GAMES: readonly ArenaGameId[] = ["chog-fight", "molandak-race", "moncock-fight"];
export const hasCommentary = (g: ArenaGameId) => COMMENTARY_GAMES.includes(g);

export function callsFor(game: ArenaGameId, script: AnyScript, lineup: Lineup, opts: CommentaryOpts = {}): Call[] {
  if (game === "molandak-race" && script.kind === "race") return raceCalls(script, lineup, opts);
  if (game === "chog-fight" && script.kind === "fight") return fightCalls(script, lineup, { ...opts, booth: "fightNight" });
  // the same fight engine, the boxing booth's lines (and no ring walks: those are Chog's)
  if (game === "moncock-fight" && script.kind === "fight") return fightCalls(script, lineup, { ...opts, booth: "boxing" });
  return [];
}
