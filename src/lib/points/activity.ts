import "server-only";
import { type BucketId } from "./config";
import { emit, PointsError, type Receipt } from "./ledger";
import { isForfeitedOrThrow } from "./forfeit";
import { syncPublicName, telegramStanding } from "./telegram";
import { isShareBucket, quote, recordActivity } from "./pace";
import { simpDayFactor } from "./simpday";

/**
 * Activity payouts (check-ins, X / simp posts, alpha), auto-paced.
 *
 * weight units = base reward (the reward table, season-scaled) × Telegram
 * multiplier × the day bonus (the larger of the simp-day factor and `bonus`: the
 * holders' 2× check-in, or a 2× an admin approved; never both), read at payout time and rounded to whole
 * units. Telegram: 3× when bound today; once the bot runs, 3× shown / 1.5×
 * hidden / 0.5× unproven or none (telegram.ts). Simp day: 2× for the rest of
 * the UTC day once the wallet's verified "simp" post switched it on
 * (simpday.ts, POINTS_CONFIG.simpDaily); the two multiply. Both are applied
 * here only, once, as weight: day shares and season-end shares follow from it,
 * so pool accounting is unchanged. The wallet gets the day's instant amount
 * for those units right away (pace.ts) and the units count toward that day's
 * split at UTC day close. The instant amount goes through the atomic
 * instant-cap check like any emission.
 * Ledger meta: `multiplier` is the Telegram factor (the portal prints it as
 * "N× Telegram"); `simpDay` (only when > 1) marks a simp-day payout.
 * Welcome bonuses, admin grants, the weekly game board and the holding drop
 * call `emit` / `emitSeasonEnd` directly, and games move points with
 * credit / debit: flat, never paced, never multiplied.
 */
export async function payActivity(
  bucket: BucketId,
  address: string,
  base: number,
  reason: string,
  refId: string,
  meta: Record<string, unknown> = {},
  bonus?: { x: number; why: "holder" | "admin" },
): Promise<Receipt & { multiplier: number; units: number; simpDay: number; bonus: number }> {
  // when it can't be read, nothing is paid: the visitor can try again
  if (await isForfeitedOrThrow(address)) {
    throw new PointsError("forfeited", "this wallet's points were forfeited. ask an admin if you think that's wrong.");
  }
  const [st, simpDay] = await Promise.all([telegramStanding(address), simpDayFactor(address)]);
  await syncPublicName(address, st);
  const multiplier = st.multiplier;
  const extra = Math.max(1, bonus?.x ?? 1);
  const day2x = Math.max(simpDay, extra);
  const units = Math.max(1, Math.round(base * multiplier * day2x));
  const marks = { base, multiplier, ...(simpDay > 1 ? { simpDay } : {}), ...(extra > 1 ? { bonus: extra, bonusWhy: bonus!.why } : {}) };
  if (!isShareBucket(bucket)) {
    const r = await emit(bucket, address, units, reason, refId, { ...meta, ...marks });
    return { ...r, multiplier, units, simpDay: r.duplicate ? Number(r.entry.meta?.simpDay ?? 1) : simpDay, bonus: r.duplicate ? Number(r.entry.meta?.bonus ?? 1) : extra };
  }
  const q = await quote(bucket, units);
  const r = await emit(bucket, address, q.instant, reason, refId, {
    ...meta,
    ...marks,
    units,
    day: q.day.day,
    ...(q.throttled ? { throttled: true } : {}),
  });
  if (!r.duplicate) {
    // the payout already landed: pacing bookkeeping failing must not make the
    // caller think it didn't (it would free the post's slot and a resubmit would
    // pay twice; audit 2026-12-15). Worst case this payout's weight misses the day split.
    await recordActivity(q.day, address, units, q.instant).catch((e) =>
      console.error("[points] recordActivity failed after payout", (e as Error)?.message ?? e),
    );
  }
  return {
    ...r,
    multiplier,
    units: r.duplicate ? Number(r.entry.meta?.units ?? units) : units,
    simpDay: r.duplicate ? Number(r.entry.meta?.simpDay ?? 1) : simpDay,
    bonus: r.duplicate ? Number(r.entry.meta?.bonus ?? 1) : extra,
  };
}
