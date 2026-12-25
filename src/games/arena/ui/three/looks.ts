/**
 * Per-contestant looks for the fight scenes, so two fighters on stage can be told apart at a
 * glance while both still read as their character (Chog violet, Moncock purple rooster).
 *
 * A look is keyed by the contestant's stable roster id and is plain data: the rigs read it.
 *  - `hue` / `light` / `sat`: a shift of the fur or plumage colour in HSL (degrees, lightness
 *    delta, saturation multiplier) on top of the contestant's `colors.body`. Small enough to stay
 *    in the violet family, large enough that any two roster members differ.
 *  - `chog` / `cock`: one accessory per game, built in the rig from simple geometry and painted in
 *    the contestant's accent colour. Every house fighter wears a different one (Iron Paw's hand
 *    wraps, Brick's mouthguard, Spike's studded collar, Zen's prayer beads, Midnight's eyepatch;
 *    The Baron's gold chain, Thunder Spur's taped spurs, Saber's eyepatch, Dawn Caller's sash,
 *    Ember's sweatband, Gale's earring).
 *  - Chog only: a chog never wears an award (medal, crown, title belt) in the ring. `chog` is drawn
 *    from CHOG_GEAR; `walkout` is what it wears down the aisle and hands to its corner before the
 *    bell (a satin robe, a towel, Midnight's hoodie). The title belt over the shoulder is the
 *    favourite's, whoever that is on the night (chog/world.ts, by the tale of the tape's billing).
 *    The winner's medal is hung on it only after the result is announced (chog/ringside.ts
 *    `awardAt`). Its fight kit (trunks, gloves, boots) is chog/outfit.ts.
 *  - `comb`: Moncock's comb height (1 = the stock comb).
 *  - `scale`: the whole fighter, about ±6%.
 *  - `quirk`: the idle and guard stance only (bob amplitude and tempo, a lean, hand height, a head
 *    cock). The fight choreography layers on top of the guard, so these stay small.
 *
 * Unknown ids (staked entrants later) get a deterministic look from a hash of the id.
 */

/** what a chog may wear in the ring: fight gear, never an award */
export const CHOG_GEAR = ["headband", "earrings", "eyepatch", "scarf", "wraps", "collar", "beads", "mouthguard"] as const;
export type ChogGear = (typeof CHOG_GEAR)[number];
/** worn or carried on the walk-out only, handed to the corner before the bell (`beltCarry`: the favourite's title belt, on top of its own) */
export const CHOG_WALKOUT = ["robe", "towel", "beltCarry", "hoodie"] as const;
export type ChogWalkout = (typeof CHOG_WALKOUT)[number];
/** awards: only ever on the winner, and only once the result has been announced */
export const CHOG_AWARDS = ["medal", "crown", "champBelt"] as const;
export type ChogAward = (typeof CHOG_AWARDS)[number];
/** every chog accessory the rig builds */
export const CHOG_ACCESSORIES = [...CHOG_GEAR, ...CHOG_WALKOUT, ...CHOG_AWARDS] as const;
export type ChogAccessory = (typeof CHOG_ACCESSORIES)[number];
export const COCK_ACCESSORIES = ["chain", "eyepatch", "spurBands", "tailFlare", "neckerchief", "headband", "earring", "sash"] as const;
export type CockAccessory = (typeof COCK_ACCESSORIES)[number];

export type Quirk = {
  /** bob amplitude multiplier */
  bob: number;
  /** bob tempo multiplier */
  tempo: number;
  /** extra forward lean (rad) */
  lean: number;
  /** hands higher (+) or lower (−) in the guard (rad of arm pitch) */
  guard: number;
  /** head cocked to one side (rad of roll) */
  tilt: number;
};

export type Look = {
  hue: number;
  light: number;
  sat: number;
  scale: number;
  chog: ChogGear;
  /** Chog: the walk-out robe, towel or carried belt */
  walkout: ChogWalkout;
  cock: CockAccessory;
  comb: number;
  quirk: Quirk;
};

/** the two corners: the side-0 fighter wears red trim, the side-1 fighter blue (by side, never by contestant) */
export const CORNER = ["#d3202f", "#1f5fe0"] as const;
/** the same two corners lit up, for the dark back room of the Moncock pit (floor rings, gloves, tail tips) */
export const CORNER_LIT = ["#ff3347", "#2f74ff"] as const;

type Entry = Partial<Omit<Look, "quirk">> & { quirk?: Partial<Quirk> };

const q = (bob: number, tempo: number, lean: number, guard: number, tilt: number): Quirk => ({ bob, tempo, lean, guard, tilt });

/**
 * Chog Fight roster. Hue and lightness are spread over a grid (four hue steps × two lightness
 * bands) so any pair differs in at least one clearly; repeated accessories sit far apart in colour.
 */
const CHOG_LOOKS: Record<string, Entry> = {
  "chog-blush": { hue: 16, light: -0.01, sat: 1.08, scale: 0.97, chog: "earrings", walkout: "towel", quirk: q(1.25, 1.1, -0.02, -0.04, 0.05) },
  "chog-iron": { hue: -16, light: -0.07, sat: 0.92, scale: 1.05, chog: "wraps", walkout: "robe", quirk: q(0.7, 0.9, 0.04, 0.08, 0) },
  "chog-velvet": { hue: 7, light: 0.11, sat: 0.95, scale: 0.95, chog: "scarf", walkout: "robe", quirk: q(1.1, 0.95, -0.03, -0.06, -0.06) },
  "chog-spike": { hue: -16, light: 0.08, sat: 1.05, scale: 1.0, chog: "collar", walkout: "robe", quirk: q(1.3, 1.14, 0.02, 0.05, 0.04) },
  "chog-midnight": { hue: -6, light: -0.13, sat: 0.9, scale: 1.02, chog: "eyepatch", walkout: "hoodie", quirk: q(0.8, 0.88, 0.05, 0.07, -0.04) },
  "chog-sugar": { hue: 21, light: 0.12, sat: 1.12, scale: 0.94, chog: "headband", walkout: "towel", quirk: q(1.35, 1.12, -0.04, -0.08, 0.07) },
  "chog-brick": { hue: 7, light: -0.09, sat: 1.0, scale: 1.06, chog: "mouthguard", walkout: "robe", quirk: q(0.75, 0.92, 0.06, 0.1, 0) },
  "chog-zen": { hue: 2, light: 0.0, sat: 0.7, scale: 0.98, chog: "beads", walkout: "towel", quirk: q(0.6, 0.85, -0.01, 0, -0.03) },
};

/** Moncock Fight roster: plumage on the same kind of grid, plus a comb height per bird */
const COCK_LOOKS: Record<string, Entry> = {
  "cock-crimson": { hue: 10, light: -0.03, sat: 1.05, scale: 1.02, cock: "neckerchief", comb: 1.3, quirk: q(1.15, 1.05, 0.03, 0.05, 0.04) },
  "cock-dawn": { hue: -12, light: 0.07, sat: 1.0, scale: 0.96, cock: "sash", comb: 1.0, quirk: q(1.3, 1.12, -0.02, -0.04, -0.05) },
  "cock-thunder": { hue: -14, light: -0.08, sat: 1.0, scale: 1.05, cock: "spurBands", comb: 0.8, quirk: q(0.75, 0.9, 0.05, 0.08, 0) },
  "cock-plume": { hue: 14, light: 0.1, sat: 1.08, scale: 0.94, cock: "tailFlare", comb: 1.2, quirk: q(1.35, 1.14, -0.03, -0.07, 0.06) },
  "cock-saber": { hue: 0, light: -0.04, sat: 0.85, scale: 1.0, cock: "eyepatch", comb: 0.85, quirk: q(0.85, 0.95, 0.04, 0.06, -0.03) },
  "cock-ember": { hue: 6, light: 0.02, sat: 1.05, scale: 0.98, cock: "headband", comb: 1.15, quirk: q(1.2, 1.08, 0, -0.03, 0.05) },
  "cock-gale": { hue: -18, light: 0.03, sat: 0.95, scale: 0.97, cock: "earring", comb: 0.9, quirk: q(1.05, 1.0, -0.04, 0, -0.06) },
  "cock-baron": { hue: 4, light: -0.03, sat: 0.95, scale: 1.06, cock: "chain", comb: 1.25, quirk: q(0.65, 0.86, 0.06, 0.1, 0) },
};

/** FNV-1a: a stable 32-bit hash of the id */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** a deterministic look for any id (used for unknown ids, and to fill fields a table entry leaves out) */
function hashed(id: string): Look {
  let h = hash(id);
  // successive values from the hash (xorshift), each in [0, 1)
  const next = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    return h / 4294967296;
  };
  const span = (a: number, b: number) => a + (b - a) * next();
  return {
    hue: [-16, -6, 7, 18][Math.floor(next() * 4)] + span(-2, 2),
    light: next() < 0.5 ? span(-0.12, -0.04) : span(0.04, 0.12),
    sat: span(0.9, 1.1),
    scale: span(0.95, 1.05),
    // one draw from the gear list (never an award); the draws after it (cock, comb, quirk) are unchanged
    chog: CHOG_GEAR[Math.floor(next() * CHOG_GEAR.length)],
    cock: COCK_ACCESSORIES[Math.floor(next() * COCK_ACCESSORIES.length)],
    comb: span(0.8, 1.3),
    quirk: q(span(0.7, 1.3), span(0.88, 1.12), span(-0.04, 0.05), span(-0.07, 0.08), span(-0.05, 0.05)),
    // off its own hash, so it never shifts the draws above
    walkout: (["towel", "robe", "hoodie"] as const)[hash(`${id}:walkout`) % 3],
  };
}

const cache = new Map<string, Look>();

/** the look for a contestant id: the roster table, else a deterministic hash look */
export function lookFor(contestantId: string): Look {
  const hit = cache.get(contestantId);
  if (hit) return hit;
  const base = hashed(contestantId);
  const e = CHOG_LOOKS[contestantId] ?? COCK_LOOKS[contestantId];
  const look: Look = e ? { ...base, ...e, quirk: { ...base.quirk, ...e.quirk } } : base;
  cache.set(contestantId, look);
  return look;
}

/** the neutral stance (no quirk) */
export const NO_QUIRK: Quirk = q(1, 1, 0, 0, 0);
