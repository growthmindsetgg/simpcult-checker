import "server-only";
import { getAddress } from "viem";
import { botConfigured, declareHandle, handleOwner, removeTelegram, telegramLink } from "@/lib/server/telegram";
import { TEAM } from "@/lib/config";
import { POINTS_CONFIG } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { decodeName, encodeName, nameStanding, type NameChoice, type PublicName, type ShowPref } from "./names";
import type { XHandle } from "./xhandle";

export type { PublicName, ShowPref } from "./names";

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
 * The multiplier is read at payout time; once the bot runs, the show/hide choice
 * can change once a day, so it can't be flipped on just for a payout.
 *
 * 2026-12-24 (user): whichever of Telegram or X is linked is the wallet's name on
 * the site. Whose name shows is decided in names.ts; the choice, the names hash
 * and the bonus above live here.
 *
 * Reads never throw: a failed read counts as "no Telegram" (1× today) so a
 * payout never fails over it. Never `linkedUsers()`: that SCANs every key.
 */

export type TelegramTier = "shown" | "hidden" | "unbound";

/**
 * Team handles (the config TEAM list + the founders named on the join page)
 * can be linked, but never shown publicly until an admin confirms them, so
 * nobody can put a founder's name on the board.
 */
const RESERVED = new Set([...TEAM.map((t) => t.handle), "0xlive2own", "cryptodurgesh"].map((h) => h.toLowerCase()));
export const isReservedHandle = (h: string) => RESERVED.has(h.toLowerCase());

/** an admin took the wallet's handle off (wrong / not in the group); the wallet sees why */
export type Removed = {
  handle: string;
  reason: string;
  at: number;
  by: string;
  /** when it was linked, put back on undo (missing on removals from before 2026-12-24) */
  linkedAt?: number;
  /** the admin confirmation it had, put back on undo */
  confirmed?: Confirmed | null;
  /** the wallet has since added another handle: stop showing the notice */
  cleared?: boolean;
};

async function readRemoved(address: string): Promise<Removed | null> {
  try {
    return await store().get<Removed>(K.tgRemoved(address));
  } catch {
    return null;
  }
}

/** the 2026-12-15 rule is live only while the bot can verify handles */
export function telegramRuleLive(): boolean {
  return botConfigured();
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
  /** the verified X name, or null (for its own profile only, unless it's the public name) */
  x: string | null;
  pref: ShowPref | null;
  /** the name everyone sees (Telegram or X), or null for the wallet address */
  publicName: PublicName | null;
  /** the link or the choice couldn't be read, so no name may be shown or stored on this answer (the wallet may have chosen to hide it) */
  unread: boolean;
  /** it has a name linked before names showed by default, and hasn't said whether to show it */
  askName: boolean;
  /** the wallet may show its handle (it has one, and a team handle is confirmed) */
  showable: boolean;
  /** an admin removed the wallet's last handle (shown to the wallet only) */
  removed: Removed | null;
};

export async function telegramStanding(address: string): Promise<TelegramStanding> {
  const a = address.toLowerCase();
  const live = telegramRuleLive();
  let unread = false;
  const [found, [pref, conf, removed, xh]] = await Promise.all([
    telegramLink(a).catch(() => {
      unread = true;
      return null;
    }),
    // one command for the four; unreadable counts as not set, as in the single reads
    store()
      .mget<unknown>([K.tgShow(a), K.tgConfirmed(a), K.tgRemoved(a), K.xHandle(a)])
      .then((r) => r as [ShowPref | null, Confirmed | null, Removed | null, XHandle | null])
      .catch(() => {
        unread = true;
        return [null, null, null, null] as [null, null, null, null];
      }),
  ]);
  const link = found && { handle: found.handle, method: found.method };
  const m = POINTS_CONFIG.telegramMultiplier;
  const confirmed = !!link && !!conf && conf.handle.toLowerCase() === link.handle.toLowerCase();
  const verified = !!link && (link.method === "bot" || confirmed);
  // 2026-12-15 (user): a typed handle shows as soon as the wallet chooses to show it;
  // an admin can remove it later. Team handles need an admin confirmation first.
  const showable = !!link && (verified || !isReservedHandle(link.handle));
  const { shown: publicName, ask: askName } = unread
    ? { shown: null, ask: false }
    : nameStanding({
        telegram: found && { handle: found.handle, at: found.at, verified, showable },
        x: xh?.verified ? { handle: xh.handle, at: xh.verifiedAt ?? xh.at } : null,
        pref,
        live,
      });
  const tier: TelegramTier = verified ? (publicName?.via === "telegram" ? "shown" : "hidden") : "unbound";
  const x = xh?.verified ? xh.handle : null;
  const base = { live, tier, confirmed, verified, link, x, pref, publicName, unread, askName, showable, removed: link || removed?.cleared ? null : removed };
  if (!live) {
    // before the bot: today's multipliers (typed handle = 3x)
    return { multiplier: link ? m : 1, ...base };
  }
  const half = POINTS_CONFIG.telegramHiddenFactor;
  const multiplier = tier === "shown" ? m : tier === "hidden" ? m * half : half;
  return { multiplier, ...base };
}

/** the activity weight multiplier (3× / 1.5× / 0.5× live; 3× / 1× before) */
export async function telegramMultiplierFor(address: string): Promise<number> {
  return (await telegramStanding(address)).multiplier;
}

/**
 * Keep the public names hash in step with the wallet's standing. Called on
 * every profile read and payout, and after any Telegram or X change, so a dropped
 * link or a hidden choice leaves the site at once.
 *
 * `seen` is a standing the caller already has. It only says whether anything looks
 * different: before a change the standing is read again, and once more after it, so
 * a slow request can't put back a name the wallet has hidden or dropped meanwhile.
 */
export async function syncPublicName(address: string, seen?: TelegramStanding): Promise<void> {
  const a = address.toLowerCase();
  try {
    if (seen) {
      if (seen.unread) return;
      const [cur] = await store().hmgetStr(K.tgNames(), [a]);
      if (cur === (seen.publicName ? encodeName(seen.publicName) : null)) return;
    }
    let put = false;
    for (let i = 0; i < 4; i++) {
      const s = await telegramStanding(a);
      if (s.unread) {
        // what stands, stands until it can be read again; a name just put up and not checked doesn't
        if (put) await store().hdel(K.tgNames(), a);
        return;
      }
      let want = s.publicName ? encodeName(s.publicName) : null;
      const [cur] = await store().hmgetStr(K.tgNames(), [a]);
      if (want && cur !== want && !(await ownsName(a, s.publicName!))) want = null;
      if (cur === want) return;
      if (want) await store().hsetStr(K.tgNames(), a, want);
      else await store().hdel(K.tgNames(), a);
      put = !!want;
    }
  } catch {
    // display only; the next read fixes it
  }
}

/** one account, one wallet: a name goes up only while no other wallet holds it */
async function ownsName(a: string, n: PublicName): Promise<boolean> {
  if (n.via === "x") return (await store().get<string>(K.xOwner(n.name))) === a;
  const owner = await handleOwner(n.name);
  return !owner || owner === a;
}

/** drop a wallet from the public names at once (handle removed, changed or unlinked) */
export async function dropPublicName(address: string): Promise<void> {
  try {
    await store().hdel(K.tgNames(), address.toLowerCase());
  } catch {
    // display only
  }
}

/** public names for a list of wallets, in one read; hidden wallets are never in the hash */
export async function publicNameInfo(addresses: string[]): Promise<(PublicName | null)[]> {
  if (addresses.length === 0) return [];
  try {
    const raw = await store().hmgetStr(
      K.tgNames(),
      addresses.map((x) => x.toLowerCase()),
    );
    return raw.map(decodeName);
  } catch {
    return addresses.map(() => null);
  }
}

/** just the handles (null where a wallet shows its address) */
export async function publicNames(addresses: string[]): Promise<(string | null)[]> {
  return (await publicNameInfo(addresses)).map((x) => x?.name ?? null);
}

export type SetNameResult =
  | { ok: true; pref: ShowPref }
  | { ok: false; reason: "no_link" | "no_x" | "reserved" | "cooldown"; retryAt?: number };

/**
 * The wallet's own choice of name: its Telegram, its verified X, or its wallet
 * address. Free to change, except once the bot runs: then showing Telegram sets
 * the bonus, so turning it on or off waits out the cooldown (the first choice is free).
 */
export async function setPublicName(address: string, choice: NameChoice, now = Date.now()): Promise<SetNameResult> {
  const a = address.toLowerCase();
  const st = await telegramStanding(a);
  if (st.unread) throw new Error("name choice unreadable");
  if (choice === "telegram" && !st.link) return { ok: false, reason: "no_link" };
  if (choice === "telegram" && !st.showable) return { ok: false, reason: "reserved" };
  if (choice === "x" && !st.x) return { ok: false, reason: "no_x" };
  const prev = st.pref;
  const show = choice === "telegram";
  const flips = !!prev && prev.show !== show;
  const cool = POINTS_CONFIG.telegramShowCooldownHours * 3_600_000;
  if (st.live && prev && flips && now - prev.at < cool) return { ok: false, reason: "cooldown", retryAt: prev.at + cool };
  const pref: ShowPref = { show, at: prev && !flips ? prev.at : now, ...(choice === "x" ? { x: true as const } : {}) };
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

/** admin: drop that mark again; `by` is the admin, for the log */
export async function unconfirmTelegram(address: string, by?: string): Promise<void> {
  const a = address.toLowerCase();
  const was = await readConfirmed(a);
  await store().del(K.tgConfirmed(a));
  await syncPublicName(a);
  if (was) await store().lpush(K.tgLog(), { action: "unconfirm", address: a, handle: was.handle, at: Date.now(), by: by ?? "admin", confirmedBy: was.by }, 500);
}

/**
 * admin: take a wallet's Telegram handle off (wrong, or not in the group).
 * Drops the link (and frees the handle for its real owner), keeps the reason
 * for the wallet to see, logs it. Undo re-links the same handle if still free.
 */
export async function removeHandle(address: string, by: string, reason: string): Promise<Removed> {
  const a = address.toLowerCase();
  const link = await telegramLink(a).catch(() => null);
  if (!link) throw new Error("no_link");
  const rec: Removed = { handle: link.handle, reason, at: Date.now(), by, linkedAt: link.at, confirmed: await readConfirmed(a) };
  await store().set(K.tgRemoved(a), rec);
  // the wallet can't simply type the same handle back in; only an admin undo frees it
  await store().hsetStr(K.tgBlocked(a), link.handle.toLowerCase(), String(rec.at));
  // the wallet's own change was running: the press can be repeated, everything above stays as it is
  if ((await removeTelegram(getAddress(a))) === false) throw new Error("busy");
  await store().del(K.tgConfirmed(a));
  await dropPublicName(a);
  await syncPublicName(a); // a verified X name may take over
  await store().lpush(K.tgLog(), { action: "remove", address: a, ...rec }, 500);
  return rec;
}

/**
 * Undo the last removal: unblock the handle and, if the wallet has no handle
 * now, re-link it (with the confirmation it had). If the wallet has added
 * another handle since, it's only unblocked ("unblocked").
 */
export async function undoRemoveHandle(address: string, by: string): Promise<"restored" | "unblocked" | "none" | "taken"> {
  const a = address.toLowerCase();
  const rec = await readRemoved(a);
  if (!rec) return "none";
  await store().hdel(K.tgBlocked(a), rec.handle.toLowerCase());
  if (await telegramLink(a).catch(() => null)) {
    await store().del(K.tgRemoved(a));
    await store().lpush(K.tgLog(), { action: "unblock", address: a, handle: rec.handle, at: Date.now(), by }, 500);
    return "unblocked";
  }
  // with the date it was first linked: a name from before names showed by default is asked about, not shown
  const r = await declareHandle(getAddress(a), rec.handle, rec.linkedAt ?? 0);
  if (!r.ok && r.reason === "busy") throw new Error("busy");
  if (!r.ok) return "taken";
  if (rec.confirmed && rec.confirmed.handle.toLowerCase() === rec.handle.toLowerCase()) await store().set(K.tgConfirmed(a), rec.confirmed);
  await store().del(K.tgRemoved(a));
  await syncPublicName(a);
  await store().lpush(K.tgLog(), { action: "undo_remove", address: a, handle: rec.handle, at: Date.now(), by }, 500);
  return "restored";
}

/** an admin removed this handle from this wallet, so the wallet can't re-add it */
export async function isHandleBlocked(address: string, handle: string): Promise<boolean> {
  try {
    const [v] = await store().hmgetStr(K.tgBlocked(address.toLowerCase()), [handle.toLowerCase()]);
    return v !== null;
  } catch {
    return false;
  }
}

/** the last removal, for the admin panel (also after the wallet added another handle) */
export async function removedRecord(address: string): Promise<Removed | null> {
  return readRemoved(address.toLowerCase());
}

/** the wallet entered a new handle: the removal notice has done its job (kept for an admin undo) */
export async function clearRemoved(address: string): Promise<void> {
  const a = address.toLowerCase();
  const rec = await readRemoved(a);
  if (rec && !rec.cleared) await store().set(K.tgRemoved(a), { ...rec, cleared: true } satisfies Removed).catch(() => {});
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
