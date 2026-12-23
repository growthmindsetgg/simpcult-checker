import "server-only";
import { POINTS_CONFIG, nextUtcMidnight, utcDay } from "./config";
import { normAddr } from "./ledger";
import { store } from "./store";
import { K } from "./keys";

/**
 * Simp day, the daily 2× (rules: POINTS_CONFIG.simpDaily in config.ts).
 *
 * One key per wallet per UTC day (K.simpDay, ~50 h TTL; only that day's key is
 * ever read, so it ends at 00:00 UTC whatever the TTL). The first verified
 * post that may switch it on writes it (NX) just before that post is paid
 * (submissions.ts submitPost); payActivity (activity.ts) reads it for every
 * activity payout and multiplies the weight units. Nothing else reads it, so
 * games, welcome bonuses, admin grants, the weekly game board and the holding
 * drop can't be doubled. Redis: 1 GET per activity payout and per /me, 1 SET
 * (+ a DEL only if the post's payout is refused) per switch-on.
 */

export type SimpDayRecord = { at: number; kind: string; sub: string; note?: string };

export type SimpDay = {
  enabled: boolean;
  active: boolean;
  /** the bonus multiplier (applied only while `active`) */
  multiplier: number;
  /** when today's bonus ends (next 00:00 UTC); null when not active */
  endsAt: number | null;
  /** when it was switched on today */
  since: number | null;
};

const TTL_SEC = 60 * 60 * 50;

const cfg = () => POINTS_CONFIG.simpDaily;

/** today's record for the wallet, or null (a failed read counts as not switched on) */
export async function simpDayRecord(addr: string, now = Date.now()): Promise<SimpDayRecord | null> {
  if (!cfg().enabled) return null;
  try {
    return await store().get<SimpDayRecord>(K.simpDay(normAddr(addr), utcDay(now)));
  } catch {
    return null;
  }
}

export async function simpDayStatus(addr: string, now = Date.now()): Promise<SimpDay> {
  const c = cfg();
  const rec = await simpDayRecord(addr, now);
  return {
    enabled: c.enabled,
    active: !!rec,
    multiplier: c.multiplier,
    endsAt: rec ? nextUtcMidnight(now) : null,
    since: rec?.at ?? null,
  };
}

/**
 * The factor for an activity payout right now: `multiplier` on the wallet's
 * simp day, else 1. Never throws: like the Telegram read, a failed read pays
 * 1× rather than failing the payout.
 */
export async function simpDayFactor(addr: string, now = Date.now()): Promise<number> {
  return (await simpDayRecord(addr, now)) ? cfg().multiplier : 1;
}

/** would a verified post of `kind`, posted at `postedAt`, switch the simp day on today? */
export function simpDayTrigger(kind: string, postedAt: number, now = Date.now()): boolean {
  const c = cfg();
  if (!c.enabled || !c.triggers.includes(kind)) return false;
  return !c.samePostDay || utcDay(postedAt) === utcDay(now);
}

/** switch today's simp day on; returns the UTC day when this call did, null when it was already on */
export async function startSimpDay(addr: string, rec: Omit<SimpDayRecord, "at">, now = Date.now()): Promise<string | null> {
  const day = utcDay(now);
  const value: SimpDayRecord = { at: now, ...rec };
  return (await store().set(K.simpDay(normAddr(addr), day), value, { nx: true, ex: TTL_SEC })) ? day : null;
}

/**
 * An admin's 2× day for one wallet (a post X couldn't show us, an event, a special contribution):
 * the same switch a verified post flips, for today only, so it can never stack with one.
 */
export async function grantDoubleDay(addr: string, by: string, note: string): Promise<boolean> {
  return (await startSimpDay(addr, { kind: "admin", sub: by, note })) !== null;
}

/** take back an admin's 2× day (never one the wallet's own post switched on); points already paid stay */
export async function revokeDoubleDay(addr: string): Promise<boolean> {
  const rec = await simpDayRecord(addr);
  if (rec?.kind !== "admin") return false;
  await store().del(K.simpDay(normAddr(addr), utcDay()));
  return true;
}

/** undo a switch-on whose post was then refused (only if that post's submission set it) */
export async function undoSimpDay(addr: string, sub: string, day: string): Promise<void> {
  const key = K.simpDay(normAddr(addr), day);
  const cur = await store().get<SimpDayRecord>(key);
  if (cur?.sub === sub) await store().del(key);
}
