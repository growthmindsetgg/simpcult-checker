/**
 * Pure text helpers for X posts (no I/O, no server-only), so scripts can load
 * them directly.
 */

/**
 * The "simp" rule (owner, 2026-11-28): the post must say "simp" as a word or
 * as the start of a word, case-insensitive. "monadsimp…" counts too, for
 * @monadsimpcult.
 *
 *   counts:   simp, Simps, SIMPING, simped, simpcult, simpmachine, $simp,
 *             #simp, #SimpCult, @monadsimpcult, simp-4f2a9c, "simp."
 *   doesn't:  simple, simply, simplify, simpleton (any "simpl…"),
 *             gimp, asimp, oversimp (letters or digits right before it)
 *
 * The text is NFKC-normalised first, so fullwidth or "bold" Unicode letters
 * (𝐬𝐢𝐦𝐩) read as plain ones.
 */
export const SIMP_RE = /(?<![\p{L}\p{N}_])(?:monad)?simp(?!l)/iu;

export function hasSimp(text: string): boolean {
  return SIMP_RE.test(text.normalize("NFKC"));
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whole-word keyword match (case-insensitive), with plural / verb endings
 * ("seasons"). Used for the season post's "season" check.
 */
export function hasKeyword(text: string, keywords: readonly string[]): boolean {
  const t = text.normalize("NFKC");
  return keywords.some((k) =>
    new RegExp(`(^|[^\\p{L}\\p{N}_])${esc(k.toLowerCase())}(s|es|ing|ed|er|ers|in)?(?=$|[^\\p{L}\\p{N}_])`, "iu").test(t),
  );
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/**
 * The post's own words from an oEmbed `html` blob: only the first <p> (the
 * blockquote's trailing "— Name (@handle) date" line and any link targets
 * don't count), line breaks kept, tags stripped, entities decoded.
 * Link text stays (a hashtag reads as "#simp", a mention as "@monadsimpcult").
 */
export function oembedText(html: string): string {
  const p = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(html);
  if (!p) return "";
  return decodeEntities(p[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/ /g, " ")
    .trim();
}
