import { MAX_HANDS } from "../config";
import type { TableView } from "../view";
import { fmtPoints } from "../../shared/guest";

/**
 * Why Double or Split is grey on this hand: one short line under the keys, "" when both can be
 * pressed. A stake the player can't match comes first (the rules would have allowed it), then the
 * rules. `balance` is the one the hand is played with (Points or sPoints). It has to fit a 320 px row.
 */
export function whyGrey(t: TableView, balance: number): string {
  const h = t.hands[t.active];
  if (t.phase !== "player" || !h) return "";
  const { double, split } = t.legal;
  const short = [double && balance < h.bet && "Double", split && balance < h.bet && "Split"].filter(Boolean);
  if (short.length) return `${short.join(" and ")} need${short.length > 1 ? "" : "s"} ${fmtPoints(h.bet)} more. You have ${fmtPoints(balance)}.`;
  if (h.cards.length > 2) return "Double and Split are for your first two cards.";
  if (split) return "";
  return t.hands.length >= MAX_HANDS ? "A hand can be split once." : "Split needs two cards of the same value.";
}
