/**
 * Chog Fight's fight kit: what each fighter wears into the ring, as plain data. Pure (no three,
 * no DOM), so the choice is unit tested; chog/wardrobe.ts builds the pieces and paints the shorts,
 * chog/rig.ts shows the right ones.
 *
 * Deterministic per fighter: the house roster has a kit that fits its fighting style
 * (profiles.ts), any other id gets one from a hash of the id (never from the look's draws, so
 * Moncock's looks never shift). The colours always read red corner vs blue corner: the big pieces
 * (shorts, singlet, boxing gloves, MMA glove padding) are a shade of the corner's red or blue, and
 * the fighter's own accent is the trim (the waistband, the side stripes, the lettering), swapped for
 * white or gold when it is too close to the shade to read.
 *
 * The catalogue (OUTFIT_STYLES):
 *  - boxer:    satin trunks with a wide waistband (the name on it), piping or a double stripe down
 *              the sides, laced boxing gloves
 *  - mma:      longer fight shorts with a side panel and the number, fingerless MMA gloves (padded
 *              knuckles in the corner's shade, a dark wrist strap), often ankle wraps
 *  - wrestler: a singlet (straps over the shoulders, the name across the chest) or long tights,
 *              knee pads and high wrestling boots, taped fists or MMA gloves
 *  - brawler:  board shorts or trunks, taped fists (white hand wraps over the pink paws), ankle wraps,
 *              sometimes a headband
 * Painted motifs on the shorts: plain, flames up from the hem, stars, a checked hem, a lightning bolt.
 *
 * Tuning: HOUSE_KIT (the roster's kits), RED / BLUE (the corner shades), STYLE_ODDS (how often a
 * hashed fighter gets each style).
 */

export const OUTFIT_STYLES = ["boxer", "mma", "wrestler", "brawler"] as const;
export type OutfitStyle = (typeof OUTFIT_STYLES)[number];
export type Bottoms = "trunks" | "shorts" | "singlet" | "tights";
export type Hands = "boxing" | "mma" | "tape";
/** the side stripes: thin piping, two thin stripes, or a wide panel */
export type Stripe = "piping" | "double" | "panel";
export type Motif = "plain" | "flames" | "stars" | "checks" | "bolt";

export type ChogOutfit = {
  style: OutfitStyle;
  bottoms: Bottoms;
  hands: Hands;
  stripe: Stripe;
  motif: Motif;
  /** the corner's shade (shorts, singlet, boxing gloves, MMA padding) */
  main: string;
  /** the trim: waistband, stripes, lettering, glove cuffs (the fighter's accent when it reads on `main`) */
  trim: string;
  /** boots, knee pads, MMA wrist straps */
  kit: string;
  /** the lettering on the band (or across the singlet's chest), and the number on the hips */
  band: string;
  number: number;
  kneePads: boolean;
  boots: boolean;
  ankleWraps: boolean;
  /** a sweatband (shown only when the look's own gear leaves the brow free) */
  headband: boolean;
};

/** the corner shades: crimson, scarlet, deep red, cherry / royal, navy, bright blue, cobalt */
export const RED = ["#c8102e", "#e0313c", "#a3142a", "#d42a3c"] as const;
export const BLUE = ["#1d4ed8", "#1e3a8a", "#2563eb", "#1f5fe0"] as const;
/** boots, straps, knee pads: near-black plum, the room's own dark */
export const KIT_DARK = "#1b1420";
const WHITE = "#f4f0ea";
const GOLD = "#f0c24a";

/** the house roster's kits, after its fighting styles (profiles.ts) */
type HouseKit = Pick<ChogOutfit, "style" | "bottoms" | "hands" | "stripe" | "motif"> & Partial<Pick<ChogOutfit, "kneePads" | "boots" | "ankleWraps" | "headband">>;
export const HOUSE_KIT: Readonly<Record<string, HouseKit>> = {
  // Iron Paw, the technician, and Midnight, the late-round puncher: old-school boxers
  "chog-iron": { style: "boxer", bottoms: "trunks", hands: "boxing", stripe: "piping", motif: "plain" },
  "chog-midnight": { style: "boxer", bottoms: "trunks", hands: "boxing", stripe: "double", motif: "stars" },
  // Spike's switch-hitting volume and Sugar Rush's first-round storm: MMA
  "chog-spike": { style: "mma", bottoms: "shorts", hands: "mma", stripe: "panel", motif: "bolt", ankleWraps: true },
  "chog-sugar": { style: "mma", bottoms: "shorts", hands: "mma", stripe: "double", motif: "checks" },
  // Velvet leans on you and smothers your work, Brick slams off the back foot: the grapplers
  "chog-velvet": { style: "wrestler", bottoms: "singlet", hands: "mma", stripe: "panel", motif: "plain", kneePads: true, boots: true },
  "chog-brick": { style: "wrestler", bottoms: "tights", hands: "tape", stripe: "panel", motif: "stars", kneePads: true, boots: true },
  // Blush swings for the rafters, Zen waits in the gap: bare-knuckle brawlers in hand wraps
  "chog-blush": { style: "brawler", bottoms: "shorts", hands: "tape", stripe: "piping", motif: "flames", ankleWraps: true, headband: true },
  "chog-zen": { style: "brawler", bottoms: "trunks", hands: "tape", stripe: "double", motif: "plain", ankleWraps: true },
};

/** how often a hashed (non-house) fighter gets each style, out of 100 */
export const STYLE_ODDS: Readonly<Record<OutfitStyle, number>> = { boxer: 30, mma: 30, wrestler: 20, brawler: 20 };

/** FNV-1a over a string */
function fnv(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** a stream of [0, 1) values from a seed (xorshift) */
function stream(seed: number) {
  let h = seed || 0x9e3779b9;
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    return h / 4294967296;
  };
}

/* ── colour ────────────────────────────────────────────────────────────────────────────────── */

/** "#rrggbb" → [r, g, b] in 0..1 (sRGB); a bad value reads as mid grey */
export function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.5, 0.5, 0.5];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** hue (degrees), saturation and lightness (0..1) of an sRGB hex */
export function hslOf(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = rgbOf(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** WCAG relative luminance, for the contrast between the trim and the shade it sits on */
export function luminance(hex: string) {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgbOf(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** the trim needs at least this contrast on the shade (WCAG large-text AA) */
export const TRIM_CONTRAST = 3;

/** is this colour a red (the red corner) or a blue (the blue corner)? */
export const cornerOfColor = (hex: string): 0 | 1 | -1 => {
  const { h, s } = hslOf(hex);
  if (s < 0.45) return -1;
  if (h >= 340 || h <= 12) return 0;
  if (h >= 205 && h <= 240) return 1;
  return -1;
};

/* ── lettering ─────────────────────────────────────────────────────────────────────────────── */

/** the band's lettering from a fighter's name: upper case, plain letters, at most 10 (the longest word that fits, else cut) */
export function bandText(name: string): string {
  const clean = name
    .toUpperCase()
    .replace(/[^A-Z0-9 .'-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "CHOG";
  if (clean.length <= 10) return clean;
  const words = clean.split(" ").filter((w) => w.length <= 10);
  if (words.length) return words.sort((a, b) => b.length - a.length)[0];
  return clean.slice(0, 10);
}

/* ── the choice ────────────────────────────────────────────────────────────────────────────── */

/**
 * The kit for fighter `id` (named `name`) in corner `side` (0 red, 1 blue), trimmed in its
 * `accent`. The same fighter always gets the same kit (style, cut, motif, number, shade); only the
 * corner it fights out of changes the shade's colour.
 */
export function outfitFor(id: string, name: string, side: 0 | 1, accent: string): ChogOutfit {
  const r = stream(fnv(`${id}:outfit`));
  const house = HOUSE_KIT[id];
  // the draws are taken in the same order for every id, so a house kit never shifts the shade or number
  const styleRoll = r() * 100;
  const cutRoll = r();
  const handsRoll = r();
  const stripeRoll = r();
  const motifRoll = r();
  const extraRoll = [r(), r(), r(), r()];
  const shadeRoll = r();
  const number = 1 + Math.floor(r() * 99);

  let style: OutfitStyle = "boxer";
  for (let acc = 0, i = 0; i < OUTFIT_STYLES.length; i++) {
    acc += STYLE_ODDS[OUTFIT_STYLES[i]];
    if (styleRoll < acc) {
      style = OUTFIT_STYLES[i];
      break;
    }
  }
  const pick = <T>(xs: readonly T[], u: number) => xs[Math.min(xs.length - 1, Math.floor(u * xs.length))];
  const base: HouseKit & { kneePads: boolean; boots: boolean; ankleWraps: boolean; headband: boolean } = (() => {
    switch (style) {
      case "boxer":
        return { style, bottoms: "trunks", hands: "boxing", stripe: pick(["piping", "double"] as const, stripeRoll), motif: pick(["plain", "plain", "stars", "flames"] as const, motifRoll), kneePads: false, boots: false, ankleWraps: false, headband: false };
      case "mma":
        return { style, bottoms: "shorts", hands: "mma", stripe: pick(["panel", "double"] as const, stripeRoll), motif: pick(["plain", "bolt", "checks"] as const, motifRoll), kneePads: false, boots: false, ankleWraps: extraRoll[0] < 0.55, headband: extraRoll[1] < 0.2 };
      case "wrestler":
        return { style, bottoms: cutRoll < 0.55 ? "singlet" : "tights", hands: handsRoll < 0.5 ? "tape" : "mma", stripe: "panel", motif: pick(["plain", "stars"] as const, motifRoll), kneePads: true, boots: extraRoll[2] < 0.8, ankleWraps: false, headband: false };
      case "brawler":
        return { style, bottoms: cutRoll < 0.6 ? "shorts" : "trunks", hands: "tape", stripe: pick(["piping", "double", "panel"] as const, stripeRoll), motif: pick(["flames", "checks", "plain"] as const, motifRoll), kneePads: false, boots: false, ankleWraps: extraRoll[0] < 0.7, headband: extraRoll[3] < 0.4 };
    }
  })();
  const kit = house ? { ...base, kneePads: false, boots: false, ankleWraps: false, headband: false, ...house } : base;
  const main = (side === 0 ? RED : BLUE)[Math.floor(shadeRoll * 4)];
  // the accent as trim when it reads on the shade (and isn't itself the other corner's colour), else white or gold
  const other = cornerOfColor(accent);
  const trim = contrast(accent, main) >= TRIM_CONTRAST && other !== 1 - side ? accent : contrast(WHITE, main) >= contrast(GOLD, main) ? WHITE : GOLD;
  // boots over the tights: never boots without something to tuck into (or the singlet's bare legs)
  return {
    style: kit.style,
    bottoms: kit.bottoms,
    hands: kit.hands,
    stripe: kit.stripe,
    motif: kit.motif,
    main,
    trim,
    kit: KIT_DARK,
    band: bandText(name),
    number,
    kneePads: kit.kneePads,
    boots: kit.boots,
    ankleWraps: kit.ankleWraps && !kit.boots,
    headband: kit.headband,
  };
}

/** a key that changes whenever anything painted on the kit changes (the textures are redrawn on it) */
export const outfitKey = (o: ChogOutfit) => [o.style, o.bottoms, o.stripe, o.motif, o.main, o.trim, o.band, o.number].join("|");

/* ── the texture layout (chog/wardrobe.ts paints it, the geometry's UVs read it) ──────────────── */

/**
 * The shorts / singlet texture: u runs round the body from the back (0) through the fighter's
 * right side (0.25), the front (0.5) and its left side (0.75). The body piece reads v in [legV, 1],
 * v a straight line of its height (CUTS y0..y1), so a print is never warped by a hem or a neckline.
 * Below legV: the thigh sleeves (their outer side on a side panel, u within 0.2 of it toward the
 * front) and, where no sleeve reads, the plain swatches the rolled hems and piping take.
 */
export const TEX = {
  /** px on the high tier (chog/wardrobe.ts kitDetail halves it on the others) */
  w: 2048,
  h: 1024,
  legV: 0.3,
  /** where the side panels run (u) */
  sides: [0.25, 0.75],
  /** a plain patch of the trim (u, v) */
  trimAt: [0.07, 0.1],
} as const;

/** each cut (metres, chog space): the hem and top heights, the waistband's depth (0: none) */
export const CUTS: Readonly<Record<Bottoms, { y0: number; y1: number; band: number }>> = {
  trunks: { y0: 0.188, y1: 0.442, band: 0.054 },
  shorts: { y0: 0.198, y1: 0.442, band: 0.05 },
  tights: { y0: 0.205, y1: 0.436, band: 0.042 },
  singlet: { y0: 0.212, y1: 0.84, band: 0 },
};
