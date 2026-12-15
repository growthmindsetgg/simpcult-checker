/**
 * Chog Fight: the character's fixed colours (the team-approved look: cream face mask, pink
 * under-eye blush, pink nose, hands and feet, glossy black eyes) and the room's. Each house
 * fighter tints only the fur (`colors.body`) and its fight gear (`colors.accent`); the face,
 * blush and pink paws stay Chog's own, so both fighters always read as Chog.
 */
export const CHOG = {
  cream: "#fdf8d6",
  creamHi: "#fffbe6",
  creamShade: "#e4d8b6",
  pink: "#e872af",
  pinkDeep: "#b5258f",
  blush: "#ec6abf",
  eye: "#07040b",
  mouth: "#5c0b2c",
  mouthLine: "#33071a",
  tongue: "#e4578a",
  outline: "#2f2338",
} as const;

export const ROOM = {
  velvet: "#2a0b1f",
  plum: "#29133a",
  floor: "#0c0611",
  mat: "#6c5384",
  rope: "#a3195b",
  pad: "#7a1747",
  neonPink: [4.2, 0.75, 2.6] as const,
  neonLav: [2.2, 1.7, 4.6] as const,
} as const;

/** before a lineup arrives: the first two of the house roster */
export const DEFAULT_COLORS: readonly { body: string; accent: string }[] = [
  { body: "#8b5cf6", accent: "#f9a8d4" },
  { body: "#6d28d9", accent: "#e5e7eb" },
];

/**
 * Chog's proportions (metres; a fighter stands about 1.4 tall to the spike tips).
 * The head is an ellipsoid; the face mask, eyes, blush and mouth are placed on it by
 * (phi, theta) so the 3D eyes and the painted blush/mouth agree.
 */
export const HEAD = { rx: 0.29, ry: 0.265, rz: 0.27, cy: 0.99 } as const;
/** the face patch on the head sphere: phi is measured from straight ahead, theta from the crown */
export const FACE = { phiHalf: 1.05, th0: 0.5, thLen: 1.72 } as const;
export const EYE = { phi: 0.37, theta: 1.4, rx: 0.05, ry: 0.07, rz: 0.03 } as const;
export const NOSE = { theta: 1.63 } as const;
export const BLUSH = { phi: 0.52, theta: 1.6 } as const;
export const MOUTH = { theta: 1.84 } as const;

/** a fighter's stance offset from the ring centre along the fight line */
export const STANCE_X = 0.58;
