/**
 * What the felt shows of you outside the dealt hand: the chips of the bet you're about to make, and
 * the last place you touched. Kept apart from the timed scene (scene.ts) on purpose: the dealer's
 * hands follow the scene's stacks, and nothing here is a bet until Deal.
 */
let bet: number | null = null;
const subs = new Set<() => void>();
let touch = { x: 0, z: 0, at: -Infinity, ripple: false };

/** the bet on the stepper between hands (null while a hand is on, or with nobody seated) */
export function setBetPreview(v: number | null) {
  if (v === bet) return;
  bet = v;
  subs.forEach((s) => s());
}
export const getBetPreview = () => bet;
/** for the flat table, which draws on change; the 3D one reads it every frame */
export function subscribeBetPreview(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

/** a touch on the table (metres); `ripple`: on bare felt, which answers with a ring */
export function touchTable(x: number, z: number, ripple: boolean) {
  touch = { x, z, at: performance.now(), ripple };
}
export const getTouch = () => touch;
