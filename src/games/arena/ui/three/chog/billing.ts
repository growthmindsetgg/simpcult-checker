/**
 * Chog Fight's billing on the tale of the tape (broadcast.ts): FAVOURITE / UNDERDOG, or EVEN.
 * Pure (no three.js), so the walk-out call and the card can be checked against each other.
 */
import { evenFight } from "../../../commentary";

/**
 * "FAVOURITE" / "UNDERDOG" from the two win chances (both "EVEN" when level or unknown). Level is
 * the walk-out call's own test (commentary.evenFight, within EVEN_WITHIN), so the card never bills a
 * favourite the announcer has just called a coin toss.
 */
export function billing(ch: readonly [number | null, number | null]): [string, string] {
  const [a, b] = ch;
  if (a === null || b === null || evenFight(a, b)) return ["EVEN", "EVEN"];
  return a > b ? ["FAVOURITE", "UNDERDOG"] : ["UNDERDOG", "FAVOURITE"];
}
