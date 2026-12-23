import "server-only";
import { POINTS_CONFIG, checkinReward, seasonAt, streakStands, utcDay } from "./config";
import { normAddr, PointsError, type Receipt } from "./ledger";
import { store } from "./store";
import { K } from "./keys";
import { HttpError } from "./http";
import { activityBucket, notEligible, walletProfile } from "./eligibility";
import { payActivity } from "./activity";

/**
 * Daily check-in: once per UTC day per wallet, for every wallet in the
 * season (holders → active pool, card holders → community 9%, active Monad
 * users and partner wallets → community 1%). For holders each tokenId can
 * only power one check-in per day, so one NFT hopping between wallets can't
 * farm it. A holder's check-in always counts 2× (rewards.checkin.holderMultiplier),
 * right here, no post needed. Telegram-bound wallets get the activity multiplier, and a check-in
 * after the day's verified "simp" post counts 2× (simp day, activity.ts).
 */

type Streak = { last: string; count: number };

/** the holders' 2× on a check-in paid from the holders' pool (a holder who missed a snapshot earns as community) */
const holderBonus = (bucket: string) =>
  bucket === "active" && POINTS_CONFIG.rewards.checkin.holderMultiplier > 1 ? { x: POINTS_CONFIG.rewards.checkin.holderMultiplier, why: "holder" as const } : undefined;

const refFor = (day: string) => `checkin:${day}`;

export async function checkinStatus(addr: string) {
  const a = normAddr(addr);
  const day = utcDay();
  const [done, saved] = await store().mget<unknown>([K.ref("e", a, refFor(day)), K.streak(a)]);
  const streak = saved as Streak | null;
  const alive = !!streak && (streak.last === day || streakStands(streak.last, day));
  const current = alive ? streak!.count : 0;
  return {
    checkedInToday: !!done,
    streak: current,
    /** today's base reward if not checked in yet, otherwise tomorrow's (before any Telegram bonus) */
    nextReward: checkinReward(seasonAt(), current + 1),
  };
}

export async function checkin(
  addr: string,
): Promise<Receipt & { streak: number; multiplier: number; units: number; simpDay: number; bonus: number }> {
  const a = normAddr(addr);
  const day = utcDay();
  const season = seasonAt();
  if (season < 1) throw new HttpError(409, "season 1 hasn't started yet", "season_closed");

  if (await store().get<unknown>(K.ref("e", a, refFor(day)))) {
    throw new HttpError(409, "already checked in today — back after midnight UTC", "already");
  }

  const profile = await walletProfile(a);
  const bucket = activityBucket(profile);
  if (!bucket) throw notEligible(profile);

  // holders: each NFT powers one check-in per day, whichever wallet holds it
  let mine: string[] = [];
  if (bucket === "active") {
    const ids = profile.tokens.map(String);
    const fresh = await store().saddEach(
      K.checkinTokens(day),
      ids,
      60 * 60 * 50, // keep ~2 days
    );
    mine = ids.filter((_, i) => fresh[i]);
    if (mine.length === 0) {
      throw new HttpError(409, "your simps already checked in today from another wallet", "tokens_used");
    }
  }

  const prev = await store().get<Streak>(K.streak(a));
  const streak = prev && streakStands(prev.last, day) ? prev.count + 1 : 1;
  const amount = checkinReward(season, streak);

  let receipt: Receipt & { multiplier: number; units: number; simpDay: number; bonus: number };
  try {
    receipt = await payActivity(bucket, a, amount, "checkin", refFor(day), { streak, day }, holderBonus(bucket));
  } catch (e) {
    // a PointsError means the store refused it and nothing was paid: hand the
    // tokens back so a retry today isn't told "already checked in from another
    // wallet". Any other error may have paid, so the tokens stay used.
    if (e instanceof PointsError && mine.length) await store().sremEach(K.checkinTokens(day), mine).catch(() => {});
    throw e;
  }
  if (!receipt.duplicate) await store().set(K.streak(a), { last: day, count: streak });
  return { ...receipt, streak };
}
