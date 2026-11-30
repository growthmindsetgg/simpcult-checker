/**
 * What a player may see of a round. The server sends only this; the engine's
 * Round (with its shoe position) never leaves the server, and the dealer's
 * hole card is `null` until the hand is over. Isomorphic, three-free: the DOM
 * HUD, the 3D table and the API all share it.
 */
import { cardCode, handValue, legal, returned, staked, totalOf, codePoints, type Legal, type Outcome, type Round } from "./engine";

export type HandView = {
  cards: string[];
  bet: number;
  doubled: boolean;
  split: boolean;
  total: number;
  soft: boolean;
  done: boolean;
  outcome: Outcome | null;
  /** points returned for this hand, stake included (null until settled) */
  payout: number | null;
};

export type TableView = {
  phase: "player" | "done";
  bet: number;
  hands: HandView[];
  /** hand being played, -1 when the player's turn is over */
  active: number;
  dealer: { cards: (string | null)[]; total: number; soft: boolean };
  legal: Legal;
  /** actions taken so far: the next action must carry this number */
  seq: number;
  staked: number;
  returned: number | null;
};

export function redact(r: Round): TableView {
  const done = r.phase === "done";
  const dealerCards = done ? r.dealer.map(cardCode) : [cardCode(r.dealer[0]), null];
  const dv = done ? handValue(r.dealer) : totalOf([codePoints(cardCode(r.dealer[0]))]);
  return {
    phase: r.phase,
    bet: r.bet,
    hands: r.hands.map((h, i) => {
      const v = handValue(h.cards);
      const res = r.results?.[i] ?? null;
      return {
        cards: h.cards.map(cardCode),
        bet: h.bet,
        doubled: h.doubled,
        split: h.split,
        total: v.total,
        soft: v.soft,
        done: h.done,
        outcome: res?.outcome ?? null,
        payout: res?.payout ?? null,
      };
    }),
    active: r.active,
    dealer: { cards: dealerCards, total: dv.total, soft: dv.soft },
    legal: legal(r),
    seq: r.actions.length,
    staked: staked(r),
    returned: done ? returned(r) : null,
  };
}

/** a hand's total as players say it: "soft 17", "21", "bust" */
export function sayTotal(total: number, soft: boolean, cards: number): string {
  if (total > 21) return "bust";
  if (total === 21 && cards === 2) return "21";
  return soft && total < 21 ? `soft ${total}` : String(total);
}
