/**
 * Chog Fight: the character's fixed colours (the team-approved look: cream face mask, pink
 * under-eye blush, pink nose, hands and feet, glossy black eyes) and the room's. Each house
 * fighter tints only the fur (`colors.body`) and its fight gear (`colors.accent`); the face,
 * blush and pink paws stay Chog's own, so both fighters always read as Chog.
 */
/** Chog's own violet: the community art's deep indigo-violet coat (#5B37B0 and darker), lit toward magenta on top */
export const CHOG_VIOLET = "#5533bd";

export const CHOG = {
  cream: "#fcf4cf",
  creamHi: "#fffbe8",
  creamShade: "#eadcb0",
  pink: "#de4f8e",
  pinkDeep: "#a8296f",
  blush: "#da4583",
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
 * Chog's proportions (metres; a fighter stands about 1.4 tall to the spike tips). A grown
 * fighter's build, not a toddler's: the head is about a third of the height (it was half), set on
 * a deep chest, so the mane of spikes and the brows carry the attitude. The head is an ellipsoid; the face mask, eyes, blush and mouth are placed on it by
 * (phi, theta) so the 3D eyes and the painted blush/mouth agree.
 */
export const HEAD = { rx: 0.25, ry: 0.228, rz: 0.242, cy: 1.02 } as const;
/** the face patch on the head sphere: phi is measured from straight ahead, theta from the crown */
export const FACE = { phiHalf: 1.05, th0: 0.5, thLen: 1.72 } as const;
/** the eyes: still Chog's glossy black ovals, but smaller and set under heavy brows (no baby stare) */
export const EYE = { phi: 0.37, theta: 1.47, rx: 0.044, ry: 0.052, rz: 0.014 } as const;
export const NOSE = { theta: 1.67 } as const;
/** the pink under-eye bags sit right under each eye (the community art's signature tired look) */
export const BLUSH = { phi: 0.375, theta: 1.735 } as const;
export const MOUTH = { theta: 1.9 } as const;

/** a fighter's stance offset from the ring centre along the fight line */
export const STANCE_X = 0.58;

/**
 * The torso's lathe profile, [radius, height] from the bottom of the hips to the neck (chog space;
 * the body is then squeezed to 0.9 front to back): a firm waist under the trunks, a deep chest and
 * square shoulders into a short thick neck. The rig builds the body from it, the wardrobe fits the
 * singlet to it.
 */
export const BODY_PROFILE: readonly (readonly [number, number])[] = [
  [0, 0.17],
  [0.09, 0.175],
  [0.15, 0.2],
  [0.185, 0.26],
  [0.196, 0.36],
  [0.197, 0.46],
  [0.21, 0.56],
  [0.222, 0.65],
  [0.216, 0.73],
  [0.185, 0.8],
  [0.13, 0.87],
  [0.1, 0.92],
  [0.0, 0.96],
];
