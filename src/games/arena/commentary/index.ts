/**
 * Live commentary for the arena shows (Chog Fight and Molandak Derby): a pure, deterministic
 * timeline of lines per show, the same for every viewer (seeded from the show's own numbers), read
 * by the DOM ticker (ui/Commentary.tsx) and spoken by the browser's voice (ui/speech.ts).
 *
 *   raceCalls(script, lineup, opts)  → Call[] for a Derby race
 *   fightCalls(script, lineup, opts) → Call[] for a fight
 *   callsFor(game, script, lineup, opts) → either, or [] for a game without commentary
 *   callIndexAt(calls, ms)           → the line on air at show ms
 *
 * Tunables (spacing, speaking pace, lengths per race, thresholds): config.ts. The lines: raceLines.ts
 * and fightLines.ts.
 */
import type { ArenaGameId } from "../config";
import type { AnyScript, Lineup } from "../engine";
import type { Call, CommentaryOpts } from "./core";
import { fightCalls } from "./fight";
import { raceCalls } from "./race";

export { COMMENTARY } from "./config";
export { callIndexAt, speakMs, type Call, type CallKind, type CommentaryOpts } from "./core";
export { lengthsBucket, lengthsShort, lengthsWords, photoLengthsShort, photoLengthsWords } from "./lengths";
export { fightCalls } from "./fight";
export { raceCalls } from "./race";
export { walkoutCalls, WALKOUT_LINES } from "./walkout";

/** the games with commentary (Moncock Fight keeps its own show) */
export const COMMENTARY_GAMES: readonly ArenaGameId[] = ["chog-fight", "molandak-race"];
export const hasCommentary = (g: ArenaGameId) => COMMENTARY_GAMES.includes(g);

export function callsFor(game: ArenaGameId, script: AnyScript, lineup: Lineup, opts: CommentaryOpts = {}): Call[] {
  if (game === "molandak-race" && script.kind === "race") return raceCalls(script, lineup, opts);
  if (game === "chog-fight" && script.kind === "fight") return fightCalls(script, lineup, opts);
  return [];
}
