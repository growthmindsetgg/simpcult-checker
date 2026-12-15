import "server-only";
import { botConfigured, telegramLink } from "@/lib/server/telegram";
import { POINTS_CONFIG } from "./config";
import { K } from "./keys";
import { store } from "./store";

/**
 * Telegram and points.
 *
 * Before the bot runs (today): any link the link store returns counts as
 * bound, "declared" (self-confirmed @handle) or "bot" alike, and earns
 * `telegramMultiplier` (3×); no link earns 1×. Nothing is shown publicly.
 *
 * Once the bot is configured, the 2026-12-15 rule is live (the user's words:
 * "required and if the user doesn't want to show its fine but there points
 * will be down 50% from whatever they will earn"):
 *   - "shown":   bot-verified handle + the wallet chose to show it on the
 *                leaderboard → 3×, and the board shows @handle.
 *   - "hidden":  bot-verified, chose not to show → 3× × 0.5 = 1.5×.
 *   - "unbound": typed-only handle (unproven) or none → 1× × 0.5 = 0.5×.
 * A typed handle is never shown on its own: anyone can type anyone's name.
 * Until the bot runs, an admin can confirm a typed handle (checked in the
 * Simp Cult group); confirmed handles count as verified, and a wallet can
 * then choose to show it on the board (multipliers stay as today until live).
 * The multiplier is read at payout time; the show/hide choice can change once
 * a day, so it can't be flipped on just for a payout.
 *
 * Reads never throw: a failed read counts as "no Telegram" (1× today) so a
 * payout never fails over it. Never `linkedUsers()`: that SCANs every key.
 */

export type TelegramTier = "shown" | "hidden" | "unbound";
export type ShowPref = { show: boolean; at: number };

/** the 2026-12-15 rule is live only while the bot can verify handles */
export function telegramRuleLive(): boolean {
  return botConfigured();
}

async function readPref(address: string): Promise<ShowPref | null> {
  try {
    return await store().get<ShowPref>(K.tgShow(address));
  } catch {
    return null;
  }
}

export type Confirmed = { handle: string; at: number; by: string };

async function readConfirmed(address: string): Promise<Confirmed | null> {
  try {
    return await store().get<Confirmed>(K.tgConfirmed(address));
  } catch {
    return null;
  }
}

export type TelegramStanding = {
  /** the activity weight multiplier for this wallet right now */
  multiplier: number;
  live: boolean;
  /** only meaningful while live */
  tier: TelegramTier;
  /** an admin checked this handle is in the Simp Cult group (counts as verified, like the bot) */
  confirmed: boolean;
  /** the handle is proven (bot handshake or admin check), so it may be shown publicly */
  verified: boolean;
  /** the wallet's own link (for its own profile only; never public) */
  link: { handle: string; method: "declared" | "bot" } | null;
  pref: ShowPref | null;
  /** the name the public board may show, or null */
  publicName: string | null;
};

export async function telegramStanding(address: string): Promise<TelegramStanding> {
  const a = address.toLowerCase();
  const live = telegramRuleLive();
  const [link, pref, conf] = await Promise.all([
    telegramLink(a)
      .then((l) => (l ? { handle: l.handle, method: l.method } : null))
      .catch(() => null),
    readPref(a),
    readConfirmed(a),
  ]);
  const m = POINTS_CONFIG.telegramMultiplier;
  const confirmed = !!link && !!conf && conf.handle.toLowerCase() === link.handle.toLowerCase();
  const verified = !!link && (link.method === "bot" || confirmed);
  const tier: TelegramTier = verified ? (pref?.show ? "shown" : "hidden") : "unbound";
  // the board shows a handle only when it's proven AND the wallet chose to show it
  const publicName = tier === "shown" && link ? link.handle : null;
  if (!live) {
    // before the bot: today's multipliers (typed handle = 3x), nothing else changes
    return { multiplier: link ? m : 1, live, tier, confirmed, verified, link, pref, publicName };
  }
  const half = POINTS_CONFIG.telegramHiddenFactor;
  const multiplier = tier === "shown" ? m : tier === "hidden" ? m * half : half;
  return { multiplier, live, tier, confirmed, verified, link, pref, publicName };
}

/** the activity weight multiplier (3× / 1.5× / 0.5× live; 3× / 1× before) */
export async function telegramMultiplierFor(address: string): Promise<number> {
  return (await telegramStanding(address)).multiplier;
}

/**
 * Keep the public names hash in step with the wallet's standing. Called on
 * every profile read and payout, and after any Telegram change, so a dropped
 * bot link or a hidden choice leaves the board at once.
 */
export async function syncPublicName(address: string, st?: TelegramStanding): Promise<void> {
  const a = address.toLowerCase();
  try {
    const s = st ?? (await telegramStanding(a));
    const [cur] = await store().hmgetStr(K.tgNames(), [a]);
    if (s.publicName && cur !== s.publicName) await store().hsetStr(K.tgNames(), a, s.publicName);
    else if (!s.publicName && cur !== null) await store().hdel(K.tgNames(), a);
  } catch {
    // display only; the next read fixes it
  }
}

/** drop a wallet from the public names at once (handle removed, changed or unlinked) */
export async function dropPublicName(address: string): Promise<void> {
  try {
    await store().hdel(K.tgNames(), address.toLowerCase());
  } catch {
    // display only
  }
}

/** public names for leaderboard rows (lowercase addresses); hidden wallets are never in the hash */
export async function publicNames(addresses: string[]): Promise<(string | null)[]> {
  if (addresses.length === 0) return [];
  try {
    return await store().hmgetStr(
      K.tgNames(),
      addresses.map((x) => x.toLowerCase()),
    );
  } catch {
    return addresses.map(() => null);
  }
}

export type SetShowResult =
  | { ok: true; pref: ShowPref }
  | { ok: false; reason: "not_verified" | "cooldown"; retryAt?: number };

/**
 * The wallet's choice to show (or hide) its bot-verified @handle. The first
 * choice is free; after that it can change once per cooldown.
 */
export async function setShowTelegram(address: string, show: boolean, now = Date.now()): Promise<SetShowResult> {
  const a = address.toLowerCase();
  const st = await telegramStanding(a);
  if (show && !st.verified) return { ok: false, reason: "not_verified" };
  const prev = st.pref;
  if (prev && prev.show === show) return { ok: true, pref: prev };
  const cool = POINTS_CONFIG.telegramShowCooldownHours * 3_600_000;
  if (prev && now - prev.at < cool) return { ok: false, reason: "cooldown", retryAt: prev.at + cool };
  const pref: ShowPref = { show, at: now };
  await store().set(K.tgShow(a), pref);
  await syncPublicName(a);
  return { ok: true, pref };
}

/** admin: mark the wallet's current Telegram handle as checked (in the Simp Cult group) */
export async function confirmTelegram(address: string, by: string): Promise<Confirmed> {
  const a = address.toLowerCase();
  const link = await telegramLink(a).catch(() => null);
  if (!link) throw new Error("no_link");
  const c: Confirmed = { handle: link.handle, at: Date.now(), by };
  await store().set(K.tgConfirmed(a), c);
  await syncPublicName(a);
  return c;
}

export async function unconfirmTelegram(address: string): Promise<void> {
  const a = address.toLowerCase();
  await store().del(K.tgConfirmed(a));
  await syncPublicName(a);
}

/** kept for callers that only need yes/no (the 3× before the rule is live) */
export async function telegramBound(address: string): Promise<boolean> {
  try {
    return (await telegramLink(address.toLowerCase())) !== null;
  } catch {
    return false;
  }
}

/** the Telegram link for the profile panel (read-only); null when unbound or unreadable */
export async function telegramProfile(address: string): Promise<{ handle: string; method: "declared" | "bot" } | null> {
  try {
    const l = await telegramLink(address.toLowerCase());
    return l ? { handle: l.handle, method: l.method } : null;
  } catch {
    return null;
  }
}
