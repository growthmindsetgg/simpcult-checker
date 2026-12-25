/**
 * What may go on the board, and the life of an advert. Pure rules, shared by the form, the server
 * and the tests: no storage and no clock in here, the time is always passed in.
 *
 *   draft ── paid ── live ── over        "over" is not stored: it is a live advert past its last day
 *              └──────┴───── refused     refused while waiting, or taken down later
 */
export const PRICE_MON = 10_000;
export const BOARD_DAYS = 7;
export const TEXT_MAX = 60;
export const LINK_MAX = 200;
export const REASON_MAX = 200;
/** unpaid drafts one wallet can keep */
export const DRAFTS_MAX = 3;
/** adverts on the board at once: more would push each one off screen for minutes */
export const SPOTS = 6;

const DAY_MS = 86_400_000;

export type AdState = "draft" | "paid" | "live" | "refused";
export type AdPhase = AdState | "over";

export type Ad = {
  id: string;
  /** who wrote it (lowercase) */
  wallet: string;
  text: string;
  link: string;
  state: AdState;
  createdAt: number;
  updatedAt: number;
  /**
   * The payment, as Monad recorded it. A refund is this many wei, to this wallet, which may be another
   * one than the writer's. A transaction can hold several payments: `log` is this one's place in it.
   */
  paid?: { wallet: string; tx: string; log: number; wei: string; at: number };
  startsAt?: number;
  endsAt?: number;
  /** when an admin decided, and why it was refused */
  decidedAt?: number;
  reason?: string;
  /** the MON of a refused advert was sent back by hand */
  returnedAt?: number;
  /** which admin did it: a wallet, or "password" for the shared one. Only the admin's list shows these (withoutAdmins) */
  approvedBy?: string;
  refusedBy?: string;
  returnedBy?: string;
  /** a payment with nothing to show for it: "twice" for an advert already paid, "lost" when the draft is gone, "short" for less than the price */
  orphan?: "twice" | "lost" | "short";
};

/** what the board and the news feed need, and nothing about who paid */
export type LiveAd = { id: string; text: string; link: string; startsAt: number; endsAt: number };

/** ours are 18 long; a stray payment's line is named after its transaction and its place in it (ads.ts, markPaid) */
export const isAdId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{10,72}$/.test(v);

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const no = (error: string) => ({ ok: false, error }) as const;

export const textLength = (s: string) => [...s].length;

/** one line, up to 60 characters, all of them visible */
export function checkText(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || raw.length > 1_000) return no("Write the line for the board.");
  const text = raw.normalize("NFC").trim().replace(/ {2,}/g, " ");
  if (!text) return no("Write the line for the board.");
  if (/[\r\n\u2028\u2029]/.test(text)) return no("Keep it to one line.");
  // everything that isn't a letter, mark, number, sign or plain space: control, invisible and direction-changing characters
  const unseen = "Some characters in the line are invisible. Type it out again.";
  if (/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/u.test(text)) return no(unseen);
  // letters and signs that draw nothing (fillers, blank braille); U+FE0F stays, emoji such as ♥️ are written with it
  if (/(?!\uFE0F)\p{Default_Ignorable_Code_Point}|\u2800/u.test(text)) return no(unseen);
  if (/<\/?[a-z!]/i.test(text)) return no("Plain text only, no HTML.");
  // stacked accents climb out of the line and over the board
  if (/\p{M}{3,}/u.test(text)) return no("Too many accents on one letter.");
  if (textLength(text) > TEXT_MAX) return no(`Keep it to ${TEXT_MAX} characters.`);
  if ((text.match(/[\p{L}\p{N}]/gu) ?? []).length < 3) return no("Use at least three letters or numbers.");
  return { ok: true, value: text };
}

/** a link typed without a scheme, as people type it ("example.com"): the form completes it, then checks it */
export const withScheme = (typed: string): string => {
  const s = typed.trim();
  return /^[^\s/:?#]+\.[^\s/:?#]+(:\d+)?([/?#]|$)/.test(s) ? `https://${s}` : typed;
};

/** an https address on a public name; the browser's own parser turns look-alike letters into their plain xn-- form */
export function checkLink(raw: unknown): Checked<string> {
  if (typeof raw !== "string" || !raw.trim()) return no("Add the link people should open.");
  const s = raw.trim();
  if (s.length > LINK_MAX) return no(`Keep the link to ${LINK_MAX} characters.`);
  // the URL parser quietly drops or rewrites these, so the address read would not be the address opened
  if (/[\s\p{C}\\]/u.test(s)) return no("The link has a space or an invisible character in it.");
  if (!/^https:\/\/[^/]/i.test(s)) return no("The link must start with https://");
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return no("That link can't be opened.");
  }
  if (u.protocol !== "https:") return no("The link must start with https://");
  if (u.username || u.password) return no("The link can't carry a name or password.");
  if (u.port) return no("The link can't use a port number.");
  // a name with an ending in letters: no bare numbers (IP addresses), no localhost
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(u.hostname)) return no("The link needs a full site name, like https://example.com");
  if (/\.(local|localhost|internal|test|invalid|example|onion)$/.test(u.hostname)) return no("The link must be a public site.");
  if (u.href.length > LINK_MAX * 3) return no(`Keep the link to ${LINK_MAX} characters.`);
  return { ok: true, value: u.href };
}

/** the site name shown beside an advert, exactly as the browser would open it */
export function hostOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** a name written with look-alike or foreign letters: worth a second look before it goes up */
export const isPunycode = (link: string) => hostOf(link).split(".").some((p) => p.startsWith("xn--"));

/** the state an advert is in at a moment: its last day ends by itself, no job has to run */
export const phaseAt = (ad: Ad, now: number): AdPhase => (ad.state === "live" && (ad.endsAt ?? 0) <= now ? "over" : ad.state);

/** an advert as its owner sees it: who decided stays with the admins */
export const withoutAdmins = (ad: Ad): Ad => {
  const { approvedBy: _a, refusedBy: _r, returnedBy: _b, ...rest } = ad;
  return rest;
};

export const asLive = (ad: Ad): LiveAd => ({ id: ad.id, text: ad.text, link: ad.link, startsAt: ad.startsAt!, endsAt: ad.endsAt! });

/** on the board from its first moment up to, not including, its last */
export const isShowing = (a: { startsAt: number; endsAt: number }, now: number) => a.startsAt <= now && now < a.endsAt;

/** a paid advert the board has no room for yet: `from` is when a spot opens for it, if that is known */
export type Wait = { from?: number };

/**
 * A price stands for half an hour and a payment can't be stopped, so the last spot can be paid for
 * twice. The later payment waits its turn: null when there is room, or nothing to wait for.
 */
export function waitOf(ad: Ad, all: Ad[], now: number): Wait | null {
  if (ad.state !== "paid" || ad.orphan || !ad.paid) return null;
  const { at, tx, log } = ad.paid;
  const sooner = ({ paid: p }: Ad) => !!p && (p.at !== at ? p.at < at : p.tx !== tx ? p.tx < tx : p.log < log);
  const ends = all.filter((a) => phaseAt(a, now) === "live").map((a) => a.endsAt!).sort((a, b) => a - b);
  const over = ends.length + all.filter((a) => a.state === "paid" && !a.orphan && sooner(a)).length - SPOTS;
  if (over < 0) return null;
  // those before it in the line take the first spots that open
  return over < ends.length ? { from: ends[over] } : {};
}

export const pay = (ad: Ad, paid: NonNullable<Ad["paid"]>): Ad => ({ ...ad, state: "paid", paid, updatedAt: paid.at });

/** The week runs from the approval, not the payment, so nobody loses days to the queue. */
export function approved(ad: Ad, now: number): Checked<Ad> {
  if (ad.orphan) return no(`${{ twice: "This advert was paid for twice.", lost: "The text of this advert is gone.", short: "This payment is less than the price." }[ad.orphan]} Refuse it and send the MON back.`);
  if (ad.state !== "paid") return no(ad.state === "refused" ? "This advert was already refused." : "This advert isn't waiting for review.");
  // written under older rules, or by hand: what goes up is checked again
  const text = checkText(ad.text);
  const link = checkLink(ad.link);
  if (!text.ok) return text;
  if (!link.ok) return link;
  return { ok: true, value: { ...ad, state: "live", startsAt: now, endsAt: now + BOARD_DAYS * DAY_MS, decidedAt: now, updatedAt: now } };
}

/** waiting, or already on the board (a take-down) */
export function refused(ad: Ad, reason: string, now: number): Checked<Ad> {
  const phase = phaseAt(ad, now);
  if (phase !== "paid" && phase !== "live") return no(phase === "refused" ? "This advert was already refused." : "There is nothing to refuse here.");
  const why = reason.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim();
  if (!why) return no("Write the reason. The buyer sees it.");
  return { ok: true, value: { ...ad, state: "refused", reason: [...why].slice(0, REASON_MAX).join(""), decidedAt: now, updatedAt: now, ...(phase === "live" ? { endsAt: now } : {}) } };
}

export function returned(ad: Ad, now: number): Checked<Ad> {
  if (ad.state !== "refused") return no("Only a refused advert's MON goes back.");
  return { ok: true, value: ad.returnedAt ? ad : { ...ad, returnedAt: now, updatedAt: now } };
}
