import { getPurse } from "@/lib/points";
import { MONAD_CARD_ENABLED, POINTS_CONFIG, checkinReward, previousUtcDay, scaledReward, seasonAt, utcDay } from "@/lib/points/config";
import { closeDueDays, quote, todayPool } from "@/lib/points/pace";
import { throttled } from "@/lib/points/memo";
import { store } from "@/lib/points/store";
import { K } from "@/lib/points/keys";
import type { LedgerEntry } from "@/lib/points/ledger";
import { checkinStatus } from "@/lib/points/checkin";
import { CATEGORY_LABEL, activityBucket, walletProfile } from "@/lib/points/eligibility";
import { holdingStatus } from "@/lib/points/holding";
import { maybeSnapshot, snapshotCount } from "@/lib/points/snapshots";
import { capsLeft, mySubmissions, seasonPostStatus } from "@/lib/points/submissions";
import { myRank, projection } from "@/lib/points/season";
import { syncPublicName, telegramStanding } from "@/lib/points/telegram";
import { welcomeStatus } from "@/lib/points/welcome";
import { markLater } from "@/lib/points/users";
import { simpDayStatus, simpDayTrigger } from "@/lib/points/simpday";
import { getHandle, verifiedHandle } from "@/lib/points/xhandle";
import { background, handle, HttpError, isAdminSession, ok, requireSession } from "@/lib/points/http";
import { localLimit, rateLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";
// room for the after-response work (snapshot, closing yesterday's daily split)
export const maxDuration = 60;

/**
 * Everything the portal needs about the signed-in wallet, in one call. Also
 * grants the one-time welcome bonus when it's due (idempotent), and after
 * responding takes a random holding snapshot and closes yesterday's daily
 * split if either is due.
 */
export const GET = handle(async () => {
  const s = await requireSession();
  const a = s.address;
  // dozens of Redis commands per call: one wallet looping on it would drain the monthly budget.
  // The memory check is free; the shared one costs two commands and holds across instances.
  if (!localLimit("points-me", a.toLowerCase(), 30, 60) || !(await rateLimit("points-me", a.toLowerCase(), 60, 60))) {
    throw new HttpError(429, "too many refreshes. wait a minute and try again.", "rate_limited");
  }
  markLater(a, "seen");
  background(() => maybeSnapshot());
  background(() => throttled("closeDueDays", 60_000, () => closeDueDays()));
  const season = Math.max(1, seasonAt());
  // the tx count is cached (≥50 for good, otherwise 10 min); an RPC hiccup shows as null
  const profile = await walletProfile(a, { withTx: true }).catch(() => walletProfile(a));
  const welcome = await welcomeStatus(profile);
  const [purse, checkin, x, xOk, caps, submissions, rank, tgSt, seasonPost, holding, snaps, projected, simpDay] = await Promise.all([
    getPurse(a),
    checkinStatus(a),
    getHandle(a),
    verifiedHandle(a),
    capsLeft(a),
    mySubmissions(a, 20),
    myRank(a),
    telegramStanding(a),
    seasonPostStatus(a, season),
    holdingStatus(a, season),
    snapshotCount(season),
    projection(a, season),
    simpDayStatus(a),
  ]);
  const tgLink = tgSt.link;
  const tg = tgLink !== null;
  background(() => syncPublicName(a, tgSt));
  /** the names this wallet can go by (names.ts), and the one everyone sees */
  const publicName = {
    shown: tgSt.publicName?.via === "x" && !xOk ? null : tgSt.publicName,
    ask: tgSt.askName,
    telegram: tgLink && tgSt.showable ? tgLink.handle : null,
    x: xOk?.handle ?? null,
  };
  const slipTotal = await store().zcard(K.subsUser(a.toLowerCase()));
  // a holder that missed a snapshot earns as community for the rest of the season
  const holder = profile.category === "holder";
  const activeMonad = profile.category === "active_monad";
  const partner = profile.category === "partner";

  // today's daily split for the wallet's sub-pool, and what its actions pay right now
  const bucket = seasonAt() >= 1 ? activityBucket(profile) : null;
  /** a holder's check-in counts 2× every day, on the check-in itself (checkin.ts) */
  const holderCheckin = bucket === "active" ? POINTS_CONFIG.rewards.checkin.holderMultiplier : 1;
  let today = null;
  if (bucket) {
    const mult = tgSt.multiplier;
    const r = POINTS_CONFIG.rewards;
    const postKind = holder ? "x_post" : "simp_post";
    const postBase = scaledReward(holder ? r.xPost.reward : r.simpPost.reward, season);
    // the simp day doubles a check-in once it's on; a post from today counts 2× either way
    // (it switches the day on before it's paid; an older post would pay 1×)
    const sd = Math.max(simpDay.active ? simpDay.multiplier : 1, holderCheckin);
    const postSd = simpDay.active || simpDayTrigger(postKind, Date.now()) ? simpDay.multiplier : 1;
    const yday = previousUtcDay(utcDay());
    const [pool, ck, post, prev] = await Promise.all([
      todayPool(bucket, a),
      checkin.checkedInToday
        ? Promise.resolve(null)
        : quote(bucket, Math.max(1, Math.round(checkinReward(season, checkin.streak + 1) * mult * sd))),
      quote(bucket, Math.max(1, Math.round(postBase * mult * postSd))),
      store().get<LedgerEntry>(K.ref("e", a.toLowerCase(), `dayshare:${yday}:${bucket}:${a.toLowerCase()}`)),
    ]);
    today = {
      ...pool,
      /** the most the midnight share tops this wallet up to; what an action pays on the spot isn't limited by it */
      maxToday: pool.walletCap,
      checkinNow: ck ? ck.instant : null,
      postNow: post.instant,
      yesterdayShare: prev ? prev.amount : null,
    };
  }
  return ok({
    address: a,
    balance: purse.balance,
    /** bought points (docs/v0.9/spoints.md): playable like points, on no board */
    sPoints: purse.sPoints,
    holder,
    nfts: profile.tokens.length,
    monadCard: { enabled: MONAD_CARD_ENABLED, holder: profile.card },
    category: profile.category,
    categoryLabel: CATEGORY_LABEL[profile.category],
    categories: { holder, card: profile.card, activeMonad, partner },
    /** the listed NFTs / memecoins (other than Simp Cult) that make this wallet a community holder */
    partnerHoldings: profile.partner ?? [],
    txCount: profile.txCount,
    /**
     * Simp day (POINTS_CONFIG.simpDaily): once the wallet's verified "simp" post of the UTC day is
     * in, activities count `multiplier`× until `endsAt` (00:00 UTC). `multiplier` is the bonus;
     * it applies only while `active`.
     */
    simpDay,
    telegram: {
      bound: tg,
      multiplier: tgSt.multiplier,
      bonus: POINTS_CONFIG.telegramMultiplier,
      // the 2026-12-15 show-your-Telegram rule (live once the bot runs)
      ...(tgSt.live || tgSt.link
        ? {
            rule: {
              live: tgSt.live,
              verified: tgSt.verified,
              showable: tgSt.showable,
              tier: tgSt.tier,
              show: !!tgSt.pref?.show,
              changedAt: tgSt.pref?.at ?? null,
              cooldownHours: POINTS_CONFIG.telegramShowCooldownHours,
              hiddenFactor: POINTS_CONFIG.telegramHiddenFactor,
            },
          }
        : {}),
    },
    name: publicName,
    welcome,
    seasonPost,
    holding: {
      ...holding,
      txOk: profile.txCount === null ? null : profile.txCount >= POINTS_CONFIG.tx.holdingDrop,
      snapshots: snaps,
    },
    projected,
    today,
    checkin: { ...checkin, holderBonus: holderCheckin },
    x: x ? { handle: x.handle, verified: !!xOk, code: x.verified ? undefined : x.code } : null,
    /**
     * The private profile (only ever sent to its own signed-in wallet). X posts
     * need `ready`: a verified handle this wallet still owns.
     */
    profile: {
      ready: !!xOk,
      x: x
        ? {
            handle: x.handle,
            verified: !!xOk,
            code: x.verified ? undefined : x.code,
            claimedAt: x.at,
            verifiedAt: xOk ? (x.verifiedAt ?? x.at) : undefined,
            name: xOk ? x.name : undefined,
            // public avatar proxy, loaded by the browser (img-src allows https:); the UI falls back to a monogram
            avatar: xOk ? `https://unavatar.io/x/${encodeURIComponent(x.handle)}?fallback=false` : null,
          }
        : null,
      telegram: tgLink
        ? { bound: true, handle: tgLink.handle, method: tgLink.method }
        : tgSt.removed
          ? { bound: false, removed: { handle: tgSt.removed.handle, reason: tgSt.removed.reason, at: tgSt.removed.at } }
          : { bound: false },
      // counts over the 20 latest slips, plus the all-time total
      slips: {
        total: slipTotal,
        paid: submissions.filter((y) => y.status === "approved").length,
        review: submissions.filter((y) => y.status === "pending").length,
        void: submissions.filter((y) => y.status === "rejected").length,
      },
      releaseCooldownDays: POINTS_CONFIG.x.releaseCooldownDays,
    },
    caps,
    submissions,
    rank,
    admin: isAdminSession(s),
  });
});
