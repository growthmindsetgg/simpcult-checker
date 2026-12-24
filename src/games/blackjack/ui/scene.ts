/**
 * The table's presentation: what is on the felt and WHEN each thing arrives,
 * as a tiny module store. Three-free and React-free, so the HUD hook, the DOM
 * table and the lazy 3D table share it without pulling three.js into the page
 * bundle (the same role casino/contract.ts plays for the slot).
 *
 * The game hook turns each server answer into timestamps (performance.now()
 * ms): when a card leaves the shoe, when the hole card turns, when chips
 * land or leave. Renderers are pure functions of (scene, now), so the 3D table
 * can appear mid-hand, or drop out, and every card is already where it should
 * be. Nothing here gates the money path: the hook waits on its own clock.
 */
import type { Outcome } from "../engine";
import type { TableView } from "../view";

export type Owner = "dealer" | 0 | 1;

export type SceneCard = {
  key: string;
  /** null = face down */
  code: string | null;
  owner: Owner;
  index: number;
  /** leaves the shoe at (ms) */
  at: number;
  /** the hole card turns over at (ms) */
  flipAt: number | null;
  /** a double's card, dealt across the hand */
  sideways: boolean;
};

export type StackKind = "bet" | "double" | "pay";
export type SceneStack = {
  key: string;
  hand: 0 | 1;
  kind: StackKind;
  amount: number;
  at: number;
  /** when the stack slides off the felt, and to whom */
  leaveAt: number | null;
  leaveTo: "player" | "dealer" | null;
};

export type TableScene = {
  /** increments with every new hand */
  round: number;
  hands: 1 | 2;
  /** the hand being played (for the felt's quiet marker), -1 when none */
  active: number;
  cards: SceneCard[];
  /** last hand's cards on their way to the discard holder */
  discard: { cards: SceneCard[]; at: number } | null;
  stacks: SceneStack[];
  outcomes: (Outcome | null)[];
  /** results show at (ms); null while the hand is live */
  outcomeAt: number | null;
};

/** dealing rhythm (ms) */
export const T = {
  cadence: 440,
  /** the dealer looks at the total before each draw */
  dealerCadence: 900,
  flight: 440,
  /** a beat before the hole card turns, and one to read it */
  beforeHole: 480,
  flip: 440,
  afterHole: 380,
  chipStagger: 45,
  chipFlight: 360,
  collectAfter: 2600,
  sweep: 420,
} as const;

const EMPTY: TableScene = { round: 0, hands: 1, active: -1, cards: [], discard: null, stacks: [], outcomes: [], outcomeAt: null };

let scene: TableScene = EMPTY;
const subs = new Set<() => void>();
export const getScene = () => scene;
export function setScene(next: TableScene) {
  scene = next;
  subs.forEach((s) => s());
}
export function subscribeScene(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}
export const emptyScene = () => EMPTY;

// ── the stage handshake (3D present and drawing) ────────────────────────────

type StageState = { ready: boolean; failed: boolean };
let stage: StageState = { ready: false, failed: false };
const stageSubs = new Set<() => void>();
export const getStage = () => stage;
export function setStage(next: Partial<StageState>) {
  stage = { ...stage, ...next };
  stageSubs.forEach((s) => s());
}
export function subscribeStage(cb: () => void) {
  stageSubs.add(cb);
  return () => void stageSubs.delete(cb);
}

/** game-feel events the 3D table reacts to (camera trauma, felt glow); plain DOM events, no imports */
/** hand −1 is the round as a whole (the camera reacts to it); 0 / 1 are the hands (the felt does) */
export type TableFx = { kind: "blackjack" | "win" | "push" | "bust" | "lose"; hand: number; at: number };
export const FX_EVENT = "simp21:fx";
export function emitFx(fx: TableFx) {
  window.dispatchEvent(new CustomEvent<TableFx>(FX_EVENT, { detail: fx }));
}

// ── turning server answers into timed scenes ────────────────────────────────

/** what each chip breaks into */
const CHANGE: Record<number, number[]> = { 1000: [500, 500], 500: [100, 100, 100, 100, 100], 100: [50, 50], 50: [10, 10, 10, 10, 10] };
const MAX_CHIPS = 12;
/**
 * Chips for an amount, bottom to top (denominations the table stocks). Bigger amounts make taller
 * stacks: the smallest chip that can be is broken into change until the stack is as tall as the
 * amount deserves (10 → 1, 50 → 5, 100 → 6, 200 → 7, 500 → 10, 1000 → 11), never past MAX_CHIPS.
 * Small chips lie at the bottom, so raising a bet lays bigger ones on top: from above, where you
 * look from, the stack changes colour as it grows.
 */
export const DENOMS = [1000, 500, 100, 50, 10] as const;
export function chipsFor(amount: number): number[] {
  const out: number[] = [];
  let left = amount;
  for (const d of DENOMS) {
    while (left >= d && out.length < MAX_CHIPS) {
      out.push(d);
      left -= d;
    }
  }
  const tall = Math.round(1 + 1.5 * Math.log2(Math.max(10, amount) / 10));
  while (out.length < tall) {
    let i = out.length - 1;
    while (i >= 0 && !CHANGE[out[i]]) i--;
    if (i < 0 || out.length - 1 + CHANGE[out[i]].length > MAX_CHIPS) break;
    out.splice(i, 1, ...CHANGE[out[i]]);
    out.sort((a, b) => b - a);
  }
  return out.reverse();
}

const cardKey = (round: number, owner: Owner, n: number) => `${round}:${owner}:${n}`;

/**
 * A new hand: the old cards go to the discard, the bet lands, and the four
 * opening cards come out player, dealer, player, dealer. Returns the scene and
 * the time (ms) the last card has landed.
 */
export function presentDeal(prev: TableScene, view: TableView, now: number, quick: boolean): { scene: TableScene; doneAt: number } {
  const round = prev.round + 1;
  const sweep = prev.cards.length > 0 ? (quick ? 0 : T.sweep) : 0;
  const start = now + sweep;
  const cadence = quick ? 0 : T.cadence;
  const p = view.hands[0];
  const order: [Owner, number, string | null][] = [
    [0, 0, p.cards[0]],
    ["dealer", 0, view.dealer.cards[0]],
    [0, 1, p.cards[1]],
    ["dealer", 1, view.dealer.cards[1]],
  ];
  const cards: SceneCard[] = order.map(([owner, index, code], i) => ({
    key: cardKey(round, owner, index),
    code,
    owner,
    index,
    at: start + T.chipFlight * (quick ? 0 : 0.6) + i * cadence,
    flipAt: null,
    sideways: false,
  }));
  let t = cards[cards.length - 1].at + (quick ? 0 : T.flight);
  const bet: SceneStack = { key: `${round}:bet:0`, hand: 0, kind: "bet", amount: view.bet, at: start, leaveAt: null, leaveTo: null };
  let next: TableScene = {
    round,
    hands: 1,
    active: view.active,
    cards,
    discard: prev.cards.length ? { cards: prev.cards, at: now } : null,
    stacks: [bet],
    outcomes: [],
    outcomeAt: null,
  };
  if (view.phase === "done") {
    // ended on the deal: a blackjack either side. The hole card turns, the dealer never draws.
    const r = finishScene(next, view, t, quick);
    next = r.scene;
    t = r.doneAt;
  }
  return { scene: next, doneAt: t };
}

/**
 * Any later answer: new player cards in hand order, then the hole card, then
 * the dealer's draws, each on its own beat. A split moves the second card to
 * the new hand. Stacks follow doubles and splits.
 */
export function presentStep(prev: TableScene, before: TableView, view: TableView, now: number, quick: boolean): { scene: TableScene; doneAt: number } {
  const cadence = quick ? 0 : T.cadence;
  let t = now + (quick ? 0 : 60);
  const cards = prev.cards.map((c) => ({ ...c }));
  const stacks = prev.stacks.map((s) => ({ ...s }));
  const round = prev.round;

  // a split: the second card becomes hand 1's first, and a matching bet lands beside it
  if (before.hands.length === 1 && view.hands.length === 2) {
    const moved = cards.find((c) => c.owner === 0 && c.index === 1);
    if (moved) {
      moved.owner = 1;
      moved.index = 0;
      moved.key = cardKey(round, 1, 0);
    }
    stacks.push({ key: `${round}:bet:1`, hand: 1, kind: "bet", amount: view.bet, at: t, leaveAt: null, leaveTo: null });
    t += quick ? 0 : 280;
  }
  // doubles: a second stack beside the bet, before the card
  view.hands.forEach((h, i) => {
    const was = before.hands[i];
    const hand = i as 0 | 1;
    if (h.doubled && !(was && was.doubled && before.hands.length === view.hands.length)) {
      if (!stacks.some((s) => s.kind === "double" && s.hand === hand)) {
        stacks.push({ key: `${round}:double:${i}`, hand, kind: "double", amount: h.bet / 2, at: t, leaveAt: null, leaveTo: null });
        t += quick ? 0 : 240;
      }
    }
  });
  // new player cards, hand by hand
  view.hands.forEach((h, i) => {
    const owner = i as 0 | 1;
    h.cards.forEach((code, index) => {
      if (cards.some((c) => c.owner === owner && c.index === index)) return;
      cards.push({ key: cardKey(round, owner, index), code, owner, index, at: t, flipAt: null, sideways: h.doubled && index === 2 });
      t += cadence;
    });
  });
  const next: TableScene = { ...prev, hands: view.hands.length as 1 | 2, active: view.active, cards, stacks };
  if (view.phase === "done") {
    const r = finishScene(next, view, t + (quick ? 0 : T.flight - cadence), quick);
    return r;
  }
  return { scene: next, doneAt: t + (quick ? 0 : T.flight) };
}

/** the hole card turns, the dealer draws, the results show, the chips settle */
function finishScene(s: TableScene, view: TableView, from: number, quick: boolean): { scene: TableScene; doneAt: number } {
  let t = from;
  const cards = s.cards.map((c) => ({ ...c }));
  const hole = cards.find((c) => c.owner === "dealer" && c.index === 1);
  if (hole && hole.code === null) {
    hole.code = view.dealer.cards[1];
    hole.flipAt = t + (quick ? 0 : T.beforeHole);
    t += quick ? 0 : T.beforeHole + T.flip + T.afterHole;
  }
  view.dealer.cards.forEach((code, index) => {
    if (cards.some((c) => c.owner === "dealer" && c.index === index)) return;
    cards.push({ key: cardKey(s.round, "dealer", index), code, owner: "dealer", index, at: t, flipAt: null, sideways: false });
    t += quick ? 0 : T.dealerCadence;
  });
  if (!quick && view.dealer.cards.length > 2) t += T.flight - T.dealerCadence;
  const outcomeAt = t + (quick ? 0 : 120);
  const leaveAt = outcomeAt + (quick ? 600 : T.collectAfter);
  const stacks = s.stacks.map((x) => ({ ...x }));
  const outcomes = view.hands.map((h) => h.outcome);
  view.hands.forEach((h, i) => {
    const hand = i as 0 | 1;
    const o = h.outcome;
    const won = o === "win" || o === "blackjack";
    if (won && h.payout) {
      // the house pays beside the bet: the winnings only (payout less the stake already on the felt)
      stacks.push({ key: `${s.round}:pay:${i}`, hand, kind: "pay", amount: h.payout - h.bet, at: outcomeAt, leaveAt: null, leaveTo: null });
    }
    for (const st of stacks) {
      if (st.hand !== hand) continue;
      st.leaveAt = leaveAt + (st.kind === "pay" ? 0 : 40);
      st.leaveTo = o === "lose" ? "dealer" : "player";
    }
  });
  return { scene: { ...s, cards, stacks, active: -1, outcomes, outcomeAt }, doneAt: outcomeAt };
}

/** a table restored from the server (page load mid-hand): everything already in place */
export function sceneFromView(view: TableView, round: number): TableScene {
  const past = -1e6;
  const cards: SceneCard[] = [];
  view.hands.forEach((h, i) =>
    h.cards.forEach((code, index) =>
      cards.push({ key: cardKey(round, i as 0 | 1, index), code, owner: i as 0 | 1, index, at: past, flipAt: null, sideways: h.doubled && index === 2 }),
    ),
  );
  view.dealer.cards.forEach((code, index) => cards.push({ key: cardKey(round, "dealer", index), code, owner: "dealer", index, at: past, flipAt: null, sideways: false }));
  const stacks: SceneStack[] = view.hands.map((h, i) => ({
    key: `${round}:bet:${i}`,
    hand: i as 0 | 1,
    kind: "bet" as const,
    amount: view.bet,
    at: past,
    leaveAt: null,
    leaveTo: null,
  }));
  view.hands.forEach((h, i) => {
    if (h.doubled) stacks.push({ key: `${round}:double:${i}`, hand: i as 0 | 1, kind: "double", amount: h.bet / 2, at: past, leaveAt: null, leaveTo: null });
  });
  return { round, hands: view.hands.length as 1 | 2, active: view.active, cards, discard: null, stacks, outcomes: [], outcomeAt: null };
}

// ── easing shared by both renderers ─────────────────────────────────────────

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** overshoots a little and settles: a card or chip landing with weight */
export const easeOutBack = (x: number, s = 1.4) => 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
