/**
 * Everything the board shows was written by somebody else, so it goes through here first. A title
 * comes out as one short line of plain text; a link comes out only if it is https and on a host we
 * chose.
 */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "-", mdash: "-",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", trade: "™", copy: "©", reg: "®",
};

/** a character reference that is no real character (a surrogate, past the end) is dropped */
function fromCode(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, ref: string) => {
    if (ref[0] !== "#") return NAMED[ref.toLowerCase()] ?? all;
    return fromCode(ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : Number(ref.slice(1)));
  });
}

const stripTags = (s: string) => s.replace(/<[^<>]*>/g, " ");

export const TITLE_MAX = 90;

/**
 * One line of plain text, or "" when nothing readable is left. Feeds escape their HTML once or
 * twice, so tags are taken out, the entities decoded, and tags taken out again; any angle bracket
 * still standing goes too, so no markup can come out whatever went in.
 */
export function cleanTitle(raw: unknown, max = TITLE_MAX): string {
  if (typeof raw !== "string") return "";
  let s = raw.slice(0, 2_000);
  for (let i = 0; i < 2; i++) s = stripTags(decodeEntities(stripTags(s)));
  s = s
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    // control, zero-width and direction-changing characters: nobody sees them, and they can turn a line around
    .replace(/\p{C}/gu, "")
    .replace(/\s*[\u2013\u2014]\s*/g, (m) => (m.length > 1 ? " - " : "-"))
    .replace(/ {2,}/g, " ")
    .trim();
  return cut(s, max);
}

/** cut at a word, counted in characters people see rather than UTF-16 units */
export function cut(s: string, max: number): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  const head = chars.slice(0, max - 1).join("");
  const space = head.lastIndexOf(" ");
  return `${(space > max * 0.6 ? head.slice(0, space) : head).replace(/[\s,;:.\-]+$/, "")}…`;
}

/** a host, and the paths on it we link to (none given: all) */
export type AllowedHost = { host: string; paths?: readonly string[] };

export const NEWS_HOSTS: readonly AllowedHost[] = [
  { host: "monad.xyz" },
  { host: "forum.monad.xyz" },
  { host: "docs.monad.xyz" },
  // anybody can have a GitHub page: only the teams that build Monad
  { host: "github.com", paths: ["/category-labs/", "/monad-developers/"] },
  { host: "www.coingecko.com" },
  { host: "coinpaprika.com" },
];

/** the address, tidied, or null when it isn't https on a host from the list */
export function safeUrl(raw: unknown, allowed: readonly AllowedHost[] = NEWS_HOSTS): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const rule = allowed.find((a) => a.host === u.hostname);
  if (!rule || (rule.paths && !rule.paths.some((p) => u.pathname.startsWith(p)))) return null;
  u.hash = "";
  return u.href;
}

/** a date as ISO, or undefined: unreadable, before Monad, or in the future (a feed that wants to stay on top) */
export function safeDate(raw: unknown, now: number): string | undefined {
  if (typeof raw !== "string" || raw.length > 60) return undefined;
  const t = Date.parse(raw);
  if (!Number.isFinite(t) || t < Date.UTC(2022, 0, 1) || t > now + 36 * 3600_000) return undefined;
  return new Date(t).toISOString();
}
