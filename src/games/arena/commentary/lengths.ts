/**
 * Distances between runners the way a race caller says them: "a nose", "a short head", "a neck",
 * "three-quarters of a length", "a length and a half", "three lengths". One rounding for both the
 * spoken words and the compact form the HUD's winner card shows ("1½ lengths"), so they agree.
 * The short margins: nose < 0.08, short head < 0.3, head < 0.45, neck < 0.7 lengths (the short
 * head reaches 0.3 so every v4 photo, 0.03–0.17 m at the line, is a nose or a short head).
 */

const WHOLE = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

type Bucket = { words: string; short: string; value: number };

/** round a margin (lengths) to how it is called */
export function lengthsBucket(l: number): Bucket {
  const x = Math.max(0, l);
  if (x < 0.08) return { words: "a nose", short: "a nose", value: 0.05 };
  // a v4 photo is decided by 0.03–0.17 m (≤ ~0.26 L): a nose or a short head, never "a head"
  if (x < 0.3) return { words: "a short head", short: "a short head", value: 0.15 };
  if (x < 0.45) return { words: "a head", short: "a head", value: 0.35 };
  if (x < 0.7) return { words: "a neck", short: "a neck", value: 0.5 };
  // quarters up to three lengths, halves up to six, then whole lengths
  const q = x < 3.125 ? Math.round(x * 4) / 4 : x < 6.25 ? Math.round(x * 2) / 2 : Math.round(x);
  const whole = Math.floor(q);
  const frac = Math.round((q - whole) * 4) / 4;
  const fShort = frac === 0.25 ? "¼" : frac === 0.5 ? "½" : frac === 0.75 ? "¾" : "";
  const short = `${whole > 0 ? whole : ""}${fShort} length${q > 1 ? "s" : ""}`;
  let words: string;
  if (q > 20) words = "a long way";
  else if (whole === 0) words = frac === 0.75 ? "three-quarters of a length" : "half a length";
  else if (whole === 1) words = frac === 0 ? "a length" : frac === 0.25 ? "a length and a quarter" : frac === 0.5 ? "a length and a half" : "a length and three-quarters";
  else {
    const w = WHOLE[whole];
    words = frac === 0 ? `${w} lengths` : frac === 0.25 ? `${w} and a quarter lengths` : frac === 0.5 ? `${w} and a half lengths` : `${w} and three-quarter lengths`;
  }
  return { words, short, value: q };
}

/** "a length and a half" */
export const lengthsWords = (l: number) => lengthsBucket(l).words;
/** "1½ lengths", "a neck" */
export const lengthsShort = (l: number) => lengthsBucket(l).short;
/** a photo finish's margin: a nose, else a short head (never more, in words or on the board) */
export const photoLengthsWords = (l: number) => (l < 0.08 ? "a nose" : "a short head");
export const photoLengthsShort = photoLengthsWords;
