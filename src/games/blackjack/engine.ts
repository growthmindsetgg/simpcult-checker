/**
 * The 21 rules engine: a pure reducer over a pre-shuffled shoe.
 *
 *   deal(shoe, bet)            → Round   (the opening four cards, dealer check)
 *   act(shoe, round, action)   → Round   (hit / stand / double / split)
 *   replay(shoe, bet, actions) → Round   (deal + every action, in order)
 *
 * The server keeps only (seed commitment, client seed, nonce, bet, actions)
 * and replays them on every request; the browser verifier and the RTP sim call
 * the same functions, so a hand can be re-run anywhere from its revealed
 * seeds. Isomorphic: no `server-only`, no `@/` imports.
 *
 * Cards are numbers 0..311 (six 52-card decks). rank = id % 13 (0 = ace,
 * 9..12 = ten, jack, queen, king), suit = floor(id / 13) % 4.
 */
import { BLACKJACK_PAYS, DEALER_HITS_SOFT_17, DOUBLE_AFTER_SPLIT, MAX_HANDS } from "./config";

export type Card = number;

/** the shoe, in dealing order: position 0 is dealt first */
export interface Shoe {
  at(position: number): Card;
}

export type Action = "hit" | "stand" | "double" | "split";
export const ACTIONS: readonly Action[] = ["hit", "stand", "double", "split"];
export type Outcome = "blackjack" | "win" | "push" | "lose";

export type PlayerHand = {
  cards: Card[];
  /** points riding on this hand (doubled hands carry twice the bet) */
  bet: number;
  doubled: boolean;
  /** one of the two hands of a split */
  split: boolean;
  /** no more cards: stood, doubled, busted, 21, or a split ace */
  done: boolean;
};

export type HandResult = { outcome: Outcome; /** points returned, stake included (0 on a loss) */ payout: number };

export type Round = {
  bet: number;
  hands: PlayerHand[];
  /** index of the hand being played; -1 once the player's turn is over */
  active: number;
  dealer: Card[];
  /** next shoe position to deal */
  cursor: number;
  phase: "player" | "done";
  actions: Action[];
  /** set when phase is "done", one per hand */
  results: HandResult[] | null;
};

// ── cards ───────────────────────────────────────────────────────────────────

export const RANKS = "A23456789TJQK";
export const SUITS = "SHDC";

export const rankOf = (c: Card) => c % 13;
export const suitOf = (c: Card) => Math.floor(c / 13) % 4;
/** two-character code: rank (A 2-9 T J Q K) + suit (S H D C), e.g. "TH" */
export const cardCode = (c: Card) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
/** blackjack value with aces as 1 (the soft bonus is added by handValue) */
export const cardPoints = (c: Card) => Math.min(10, rankOf(c) + 1);

export function codePoints(code: string): number {
  const r = RANKS.indexOf(code[0]);
  return Math.min(10, r + 1);
}

/** best total and whether an ace is counted as 11 */
export function totalOf(points: readonly number[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const p of points) {
    total += p;
    if (p === 1) aces++;
  }
  if (aces > 0 && total + 10 <= 21) return { total: total + 10, soft: true };
  return { total, soft: false };
}

export const handValue = (cards: readonly Card[]) => totalOf(cards.map(cardPoints));

export const isNatural = (cards: readonly Card[]) => cards.length === 2 && handValue(cards).total === 21;
/** a two-card 21 that pays 3:2 (never on a split hand) */
export const isBlackjack = (h: PlayerHand) => !h.split && isNatural(h.cards);
const isSplitAce = (h: PlayerHand) => h.split && cardPoints(h.cards[0]) === 1;

// ── rules ───────────────────────────────────────────────────────────────────

export class RuleError extends Error {}

export type Legal = Record<Action, boolean>;
const NONE: Legal = { hit: false, stand: false, double: false, split: false };

export function legal(r: Round): Legal {
  if (r.phase !== "player" || r.active < 0) return NONE;
  const h = r.hands[r.active];
  if (!h || h.done) return NONE;
  const two = h.cards.length === 2;
  return {
    hit: handValue(h.cards).total < 21,
    stand: true,
    double: two && !h.doubled && (!h.split || DOUBLE_AFTER_SPLIT) && !isSplitAce(h),
    split: two && r.hands.length < MAX_HANDS && cardPoints(h.cards[0]) === cardPoints(h.cards[1]),
  };
}

/** total points on the table for this round: the bet, plus any double and split */
export const staked = (r: Round) => r.hands.reduce((s, h) => s + h.bet, 0);
export const returned = (r: Round) => (r.results ?? []).reduce((s, x) => s + x.payout, 0);

/** points the next action will take from the balance (0 for hit / stand) */
export function actionCost(r: Round, a: Action): number {
  if (a === "double") return r.hands[r.active]?.bet ?? 0;
  if (a === "split") return r.bet;
  return 0;
}

type Draft = Round;
const clone = (r: Round): Draft => ({
  ...r,
  hands: r.hands.map((h) => ({ ...h, cards: [...h.cards] })),
  dealer: [...r.dealer],
  actions: [...r.actions],
  results: r.results ? r.results.map((x) => ({ ...x })) : null,
});

function draw(shoe: Shoe, r: Draft): Card {
  return shoe.at(r.cursor++);
}

/** a dealer showing an ace or a ten-value card checks the hole card for blackjack */
const dealerChecks = (r: Round) => {
  const up = cardPoints(r.dealer[0]);
  return up === 1 || up === 10;
};

export function deal(shoe: Shoe, bet: number): Round {
  const r: Draft = {
    bet,
    hands: [{ cards: [], bet, doubled: false, split: false, done: false }],
    active: 0,
    dealer: [],
    cursor: 0,
    phase: "player",
    actions: [],
    results: null,
  };
  // player, dealer (up), player, dealer (hole)
  r.hands[0].cards.push(draw(shoe, r));
  r.dealer.push(draw(shoe, r));
  r.hands[0].cards.push(draw(shoe, r));
  r.dealer.push(draw(shoe, r));

  const dealerBJ = dealerChecks(r) && isNatural(r.dealer);
  if (dealerBJ || isBlackjack(r.hands[0])) {
    r.hands[0].done = true;
    return finish(r, false);
  }
  return r;
}

export function act(shoe: Shoe, round: Round, action: Action): Round {
  if (!legal(round)[action]) throw new RuleError(`${action} isn't allowed right now`);
  const r = clone(round);
  r.actions.push(action);
  const h = r.hands[r.active];
  switch (action) {
    case "hit": {
      h.cards.push(draw(shoe, r));
      if (handValue(h.cards).total >= 21) h.done = true;
      break;
    }
    case "stand":
      h.done = true;
      break;
    case "double": {
      h.bet *= 2;
      h.doubled = true;
      h.cards.push(draw(shoe, r));
      h.done = true;
      break;
    }
    case "split": {
      const [a, b] = h.cards;
      r.hands = [
        { cards: [a], bet: r.bet, doubled: false, split: true, done: false },
        { cards: [b], bet: r.bet, doubled: false, split: true, done: false },
      ];
      r.active = 0;
      if (cardPoints(a) === 1) {
        // split aces: one card each, then the dealer
        for (const s of r.hands) {
          s.cards.push(draw(shoe, r));
          s.done = true;
        }
      } else {
        // the first hand gets its second card now; the second when the first is finished
        const first = r.hands[0];
        first.cards.push(draw(shoe, r));
        if (handValue(first.cards).total === 21) first.done = true;
      }
      break;
    }
  }
  return advance(shoe, r);
}

/** move past finished hands; deal a split hand its second card when its turn comes; then the dealer */
function advance(shoe: Shoe, r: Draft): Round {
  while (r.active < r.hands.length && r.hands[r.active].done) {
    r.active++;
    const next = r.hands[r.active];
    if (next && next.cards.length === 1) {
      next.cards.push(draw(shoe, r));
      if (handValue(next.cards).total === 21) next.done = true;
    }
  }
  if (r.active < r.hands.length) return r;
  return finish(r, true, shoe);
}

/** the dealer plays (only when a hand is still live) and every hand is settled */
function finish(r: Draft, dealerPlays: boolean, shoe?: Shoe): Round {
  r.active = -1;
  r.phase = "done";
  const live = r.hands.some((h) => handValue(h.cards).total <= 21);
  if (dealerPlays && live && shoe) {
    for (;;) {
      const v = handValue(r.dealer);
      if (v.total > 17 || (v.total === 17 && !(v.soft && DEALER_HITS_SOFT_17))) break;
      r.dealer.push(draw(shoe, r));
    }
  }
  const d = handValue(r.dealer);
  const dealerBJ = isNatural(r.dealer) && r.dealer.length === 2 && !dealerPlays;
  r.results = r.hands.map((h): HandResult => {
    const p = handValue(h.cards).total;
    if (isBlackjack(h)) {
      if (dealerBJ) return { outcome: "push", payout: h.bet };
      return { outcome: "blackjack", payout: h.bet + (h.bet * BLACKJACK_PAYS[0]) / BLACKJACK_PAYS[1] };
    }
    if (dealerBJ) return { outcome: "lose", payout: 0 };
    if (p > 21) return { outcome: "lose", payout: 0 };
    if (d.total > 21 || p > d.total) return { outcome: "win", payout: h.bet * 2 };
    if (p === d.total) return { outcome: "push", payout: h.bet };
    return { outcome: "lose", payout: 0 };
  });
  return r;
}

export function replay(shoe: Shoe, bet: number, actions: readonly Action[]): Round {
  let r = deal(shoe, bet);
  for (const a of actions) r = act(shoe, r, a);
  return r;
}
