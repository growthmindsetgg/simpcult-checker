/**
 * Whose name stands on the site for a wallet: its Telegram @name, its X @name, or the short wallet
 * address. Pure rules (no reads); telegram.ts reads the pieces and keeps the public names hash.
 *
 * 2026-12-24 (user): "irrespective if the user connects telegram or twitter, whichever his username
 * is becomes his name". So:
 *   - a Telegram linked, or an X name verified, from NAMES_FROM on IS the name, unless the wallet
 *     picks the other one or its wallet address (the pages say so before anything is linked);
 *   - names linked before NAMES_FROM were linked under "nothing shows unless you choose", so those
 *     wallets are asked first (`ask`): linking a name to a wallet in public can't be taken back;
 *   - an X name counts only once verified (a post from that account); a typed Telegram name shows as
 *     typed, and a team name only once an admin confirms it (`showable`).
 */

/** names linked from here on show by default: once the pages say so (never before the release) */
export const NAMES_FROM = Date.UTC(2026, 11, 24, 14, 0, 0);

export type NameVia = "telegram" | "x";
/** what a wallet can choose to be called */
export type NameChoice = NameVia | "wallet";

/** a name as the public sees it */
export type PublicName = { name: string; verified: boolean; via: NameVia };

/**
 * The stored choice (K.tgShow). `show` is the older show-my-Telegram answer, which also sets the
 * Telegram bonus once the bot runs; `x` is only there when the wallet picked its X name instead.
 */
export type ShowPref = { show: boolean; at: number; x?: true };

export type NameParts = {
  telegram: { handle: string; at: number; verified: boolean; showable: boolean } | null;
  /** the verified X name, or null */
  x: { handle: string; at: number } | null;
  pref: ShowPref | null;
  /** the show-your-Telegram bonus is live (the bot runs) */
  live: boolean;
};

export type NameStanding = {
  /** the name the public sees, or null for the short wallet address */
  shown: PublicName | null;
  /** nothing chosen, nothing shown, but there is a name to show: ask the wallet */
  ask: boolean;
};

export function nameStanding({ telegram, x, pref, live }: NameParts): NameStanding {
  const tg: (PublicName & { at: number }) | null = telegram?.showable ? { name: telegram.handle, verified: telegram.verified, via: "telegram", at: telegram.at } : null;
  const ex: (PublicName & { at: number }) | null = x ? { name: x.handle, verified: true, via: "x", at: x.at } : null;
  const out = (n: (PublicName & { at: number }) | null): PublicName | null => (n ? { name: n.name, verified: n.verified, via: n.via } : null);

  if (pref) {
    // picked the wallet address: nothing shows, whatever is linked later
    if (!pref.show && !pref.x) return { shown: null, ask: false };
    const picked = pref.show ? tg : ex;
    if (picked) return { shown: out(picked), ask: false };
    // the picked one is gone: the other takes over only if it was linked knowing it would show
    const other = pref.show ? ex : tg;
    return { shown: other && other.at >= NAMES_FROM ? out(other) : null, ask: !!other && other.at < NAMES_FROM };
  }

  const fresh = [tg, ex].filter((n) => n !== null).filter((n) => n.at >= NAMES_FROM);
  if (!fresh.length) return { shown: null, ask: !!(tg || ex) };
  // a proven name goes before a typed one, then the one linked first; while the bonus is live a
  // proven Telegram goes first, so nobody loses it without choosing to
  fresh.sort((a, b) => (live ? rank(b) - rank(a) : 0) || Number(b.verified) - Number(a.verified) || a.at - b.at);
  return { shown: out(fresh[0]), ask: false };
}
const rank = (n: PublicName) => (n.via === "telegram" && n.verified ? 1 : 0);

/* ── the names hash (field: lowercase address, value: the name and how it was proven) ─────────── */

/** a proven Telegram name (names can't contain "|") */
const TELEGRAM_MARK = "|v";
/** a verified X name */
const X_MARK = "|x";

export const encodeName = (n: PublicName): string => n.name + (n.via === "x" ? X_MARK : n.verified ? TELEGRAM_MARK : "");

export function decodeName(v: string | null): PublicName | null {
  if (!v) return null;
  if (v.endsWith(X_MARK)) return { name: v.slice(0, -X_MARK.length), verified: true, via: "x" };
  if (v.endsWith(TELEGRAM_MARK)) return { name: v.slice(0, -TELEGRAM_MARK.length), verified: true, via: "telegram" };
  return { name: v, verified: false, via: "telegram" };
}

/** what hovering a name says */
export const nameTitle = (n: { verified?: boolean; via?: NameVia }): string =>
  n.via === "x" ? "Verified X" : n.verified ? "Verified Telegram" : "Typed Telegram handle, not verified yet";
