/**
 * The table in metres. Y is up, the felt is at y = 0, the dealer stands at −Z
 * and you sit at +Z. Cards and chips are drawn over life size (×2.45 / ×1.7),
 * as card-room games do, so a face reads on a phone across the whole table.
 */

/** felt outline: a straight dealer edge at z = FELT.z0, an elliptical arc bulging toward the player */
export const FELT = { a: 0.95, b: 1.12, z0: -0.5 } as const;
/** the padded rail runs just outside the felt arc */
export const RAIL = { a: 1.0, b: 1.175, r: 0.05, y: 0.032 } as const;

export const CARD = { w: 0.063 * 2.45, h: 0.088 * 2.45, r: 0.011 } as const;
export const CHIP = { r: 0.0195 * 1.7, h: 0.0034 * 1.7 } as const;

/**
 * v0.6: the shoe and the discard holder sit a little nearer the middle and the dealer's edge than
 * before (0.6, −0.3), within the dealer's reach: she draws every card from the shoe's mouth with her
 * left hand and sweeps the discards with her right. Only where a card's flight starts moved; the
 * deal order and every timing are the scene's, unchanged.
 */
export const SHOE_POS = [0.47, 0, -0.39] as const;
/** yaw of the shoe: its low mouth points to the middle of the table, a little toward you */
export const SHOE_YAW = 2.1;
/** where a card leaves the shoe (its mouth), slightly raised: the shoe's position + (−0.09, 0.05, +0.055) */
export const SHOE_MOUTH = [0.38, 0.05, -0.335] as const;
export const DISCARD_POS = [-0.47, 0, -0.39] as const;
export const TRAY = { x: 0, z: -0.44, w: 0.6, d: 0.1 } as const;

export const DEALER_Z = -0.2;
export const HAND_Z = 0.18;
export const SPOT_Z = 0.38;

export const handX = (hand: number, hands: number) => (hands === 1 ? 0 : hand === 0 ? -0.26 : 0.26);

export type CardSlot = { x: number; y: number; z: number; yaw: number };

/** resting place of a card on the felt (y lifts later cards a hair so they stack) */
export function slotFor(owner: "dealer" | 0 | 1, index: number, hands: number, sideways: boolean): CardSlot {
  if (owner === "dealer") {
    // the up card and the hole card side by side, the dealer's draws overlapping to the right
    const x = index < 2 ? (index === 0 ? -0.56 : 0.56) * CARD.w : (0.56 + (index - 1) * 0.62) * CARD.w;
    return { x, y: 0.0012 + index * 0.0007, z: DEALER_Z, yaw: 0 };
  }
  // each later card leaves the one under it its corner: the rank and the suit stay in view
  const x = handX(owner, hands) + index * (hands === 1 ? 0.046 : 0.038);
  return {
    x: x + (sideways ? 0.02 : 0),
    y: 0.0012 + index * 0.0007,
    z: HAND_Z - index * 0.042 - (sideways ? 0.015 : 0),
    yaw: sideways ? Math.PI / 2 : 0,
  };
}

export function stackSpot(hand: number, hands: number, kind: "bet" | "double" | "pay"): [number, number] {
  const x = handX(hand, hands) + (kind === "double" ? 0.08 : kind === "pay" ? -0.08 : 0);
  return [x, SPOT_Z];
}

/** where the felt UV maps a world point (u right, v up the canvas = toward the dealer) */
export const FELT_BOUNDS = { x0: -1, x1: 1, z0: -0.6, z1: 0.65 } as const;
export function feltUV(x: number, z: number): [number, number] {
  const u = (x - FELT_BOUNDS.x0) / (FELT_BOUNDS.x1 - FELT_BOUNDS.x0);
  const v = 1 - (z - FELT_BOUNDS.z0) / (FELT_BOUNDS.z1 - FELT_BOUNDS.z0);
  return [u, v];
}
