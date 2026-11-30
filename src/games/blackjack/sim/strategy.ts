/**
 * Basic strategy for these exact rules: 6 decks, dealer stands on soft 17,
 * double on any two cards, double after split, one split (no re-split), split
 * aces get one card, dealer checks for blackjack, no surrender, no insurance.
 * Used by the RTP sim (the house edge is quoted for a player who plays it).
 */
import { cardPoints, handValue, legal, type Action, type Round } from "../engine";

type Move = "H" | "S" | "D" | "Ds" | "P";

/** dealer up value: 2..10, ace = 11 */
const up = (r: Round) => {
  const p = cardPoints(r.dealer[0]);
  return p === 1 ? 11 : p;
};

function hard(total: number, d: number): Move {
  if (total <= 8) return "H";
  if (total === 9) return d >= 3 && d <= 6 ? "D" : "H";
  if (total === 10) return d <= 9 ? "D" : "H";
  if (total === 11) return d <= 10 ? "D" : "H";
  if (total === 12) return d >= 4 && d <= 6 ? "S" : "H";
  if (total <= 16) return d <= 6 ? "S" : "H";
  return "S";
}

/** soft totals: `other` is the non-ace part (A+2 → 2) */
function soft(other: number, d: number): Move {
  if (other <= 3) return d === 5 || d === 6 ? "D" : "H"; // A2, A3
  if (other <= 5) return d >= 4 && d <= 6 ? "D" : "H"; // A4, A5
  if (other === 6) return d >= 3 && d <= 6 ? "D" : "H"; // A6
  if (other === 7) return d >= 3 && d <= 6 ? "Ds" : d <= 8 ? "S" : "H"; // A7
  return "S"; // A8, A9
}

function pair(p: number, d: number): Move | null {
  switch (p) {
    case 1:
    case 8:
      return "P";
    case 10:
    case 5:
      return null;
    case 9:
      return d <= 9 && d !== 7 ? "P" : "S";
    case 7:
      return d <= 7 ? "P" : null;
    case 6:
      return d <= 6 ? "P" : null;
    case 4:
      return d === 5 || d === 6 ? "P" : null;
    default: // 2, 3
      return d <= 7 ? "P" : null;
  }
}

export function basicStrategy(r: Round): Action {
  const ok = legal(r);
  const h = r.hands[r.active];
  const d = up(r);
  if (ok.split) {
    const m = pair(cardPoints(h.cards[0]), d);
    if (m === "P") return "split";
    if (m === "S") return "stand";
  }
  const v = handValue(h.cards);
  let m: Move;
  if (v.soft) m = soft(v.total - 11, d);
  else m = hard(v.total, d);
  if (m === "D") return ok.double ? "double" : "hit";
  if (m === "Ds") return ok.double ? "double" : "stand";
  if (m === "H") return ok.hit ? "hit" : "stand";
  return "stand";
}
