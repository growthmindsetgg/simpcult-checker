import "server-only";
import { randomUUID } from "node:crypto";
import {
  MONAD_CARD_ENABLED,
  POINTS_CONFIG,
  finalWindow,
  scaledReward,
  seasonAt,
  seasonBounds,
  utcDay,
  type BucketId,
} from "./config";
import { emit, normAddr } from "./ledger";
import { BUG_DAY_MAX, BUG_REWARD } from "./bugRules";
import { store } from "./store";
import { K } from "./keys";
import { HttpError } from "./http";
import { nftBalance } from "./chain";
import { hasKeyword, hasSimp, parseStatusUrl, readPost, statusTime } from "./x";
import { verifiedHandle } from "./xhandle";
import { communityBucket, notEligible, walletProfile } from "./eligibility";
import { payActivity } from "./activity";
import { withinLimit } from "./limit";
import { isForfeitedOrThrow } from "./forfeit";
import { simpDayTrigger, startSimpDay, undoSimpDay } from "./simpday";

/**
 * Submissions.
 *   x_post      — holders, about Simp Cult → active pool
 *   simp_post   — card holders (→ community 9%), active Monad users and
 *                 partner wallets (a listed NFT / memecoin other than Simp
 *                 Cult) (→ community 1%): any post that says "simp"
 *   alpha       — holders (→ active) and card holders (→ community 9%)
 *   bug         — a bug report from any signed-in wallet (bugs.ts); a flat BUG_REWARD on approval
 *   season_post — the final-48h "upcoming season" post, every category.
 *                 Pays nothing itself; it unlocks the season-end 90% share.
 *
 * X posts (owner, 2026-11-28) are checked by the machine and paid on the
 * spot, or refused with a reason. No human, no review pile:
 *   1. the wallet has a verified X handle (its profile, xhandle.ts);
 *   2. the post is in the age window (from the status id, no network);
 *   3. the status id was never used before, by any wallet, for any kind;
 *   4. X's oEmbed answers, the author is the wallet's handle, and the text
 *      says "simp" (`hasSimp`); the season post must also mention the season.
 * Only then are the status id, the daily slot and the NFT slot taken and the
 * payout made, so a refusal stores nothing. A failed payout hands all three
 * back. Alpha still lands in the admin queue.
 *
 * The bucket is fixed at submit time and stored on the submission. Payouts go
 * through `payActivity` (auto-paced, Telegram 3x, simp day 2x, 5% wallet cap).
 * An x_post / simp_post that passes every check above and was posted today
 * (UTC) switches the wallet's simp day on just before it is paid
 * (POINTS_CONFIG.simpDaily, simpday.ts), so it counts 2× itself; a refused
 * payout switches it off again. Admin approvals (alpha, legacy slips) never
 * switch it on.
 *
 * Daily caps are per wallet AND, for holder kinds, per NFT: each Simp Cult
 * tokenId carries `dailyCap(kind)` submission slots per UTC day, whichever
 * wallet holds it, so one NFT hopping between wallets can't multiply the cap
 * (same idea as the check-in token lock). Community posts are capped per
 * wallet only. The season post allows `dailyCap` tries per season.
 */

/** `bug` comes in through its own door (bugs.ts), so it isn't in SUBMISSION_KINDS */
export type SubmissionKind = "x_post" | "simp_post" | "alpha" | "season_post" | "bug";
export const SUBMISSION_KINDS: SubmissionKind[] = ["x_post", "simp_post", "alpha", "season_post"];
export type SubmissionStatus = "pending" | "approved" | "rejected";

export type Submission = {
  id: string;
  kind: SubmissionKind;
  address: string;
  status: SubmissionStatus;
  createdAt: number;
  season: number;
  /** where an approval pays from (absent on submissions before rules v2) */
  bucket?: BucketId;
  // x posts
  url?: string;
  tweetId?: string;
  handle?: string;
  /** false = the handle was never proven (only on submissions from before 2026-11-28) */
  handleVerified?: boolean;
  postedAt?: number;
  /** what oEmbed told us */
  check?: { author?: string; keyword?: boolean; reachable: boolean };
  // alpha
  title?: string;
  note?: string;
  proof?: string[];
  // review
  /** points actually paid (after any Telegram multiplier) */
  reward?: number;
  /** the simp-day factor this payout counted at (only when > 1) */
  simpDay?: number;
  /** this post switched the wallet's simp day on */
  simpDayStarted?: boolean;
  /** an admin approved it at 2× */
  double?: boolean;
  auto?: boolean;
  reviewedBy?: string;
  reviewedAt?: number;
  reviewNote?: string;
};

/** bucket for submissions made before rules v2 stored one */
const LEGACY_BUCKET: Record<SubmissionKind, BucketId> = {
  x_post: "active",
  simp_post: "card",
  alpha: "active",
  season_post: "active",
  bug: "card",
};

/** the reports still waiting, everyone's */
export const BUG_QUEUE = "{pts}:bug:pending";

const SEASON_POST_TRIES = 3;
/** what an admin's 2× approval counts */
const DOUBLE = 2;

export function dailyCap(kind: SubmissionKind): number {
  const r = POINTS_CONFIG.rewards;
  if (kind === "season_post") return SEASON_POST_TRIES;
  if (kind === "bug") return BUG_DAY_MAX;
  return kind === "x_post" ? r.xPost.dailyCap : kind === "simp_post" ? r.simpPost.dailyCap : r.alpha.dailyCap;
}

/** the base reward (before any Telegram multiplier); 0 for the season post */
export function defaultReward(kind: SubmissionKind, season = seasonAt()): number {
  const r = POINTS_CONFIG.rewards;
  if (kind === "season_post") return 0;
  if (kind === "bug") return BUG_REWARD; // the same in every season
  const base = kind === "x_post" ? r.xPost.reward : kind === "simp_post" ? r.simpPost.reward : r.alpha.default;
  return scaledReward(base, season);
}

/** admin-adjustable bounds for a base reward on approval */
export function rewardBounds(kind: SubmissionKind, season = seasonAt()): { min: number; max: number } {
  if (kind === "season_post") return { min: 0, max: 0 };
  if (kind === "bug") return { min: BUG_REWARD, max: BUG_REWARD };
  if (kind === "alpha") {
    const a = POINTS_CONFIG.rewards.alpha;
    return { min: scaledReward(a.min, season), max: scaledReward(a.max, season) };
  }
  const d = defaultReward(kind, season);
  return { min: 1, max: d * 2 };
}

const CAP_TTL_SEC = 60 * 60 * 50; // keep ~2 days
const SEASON_CAP_TTL_SEC = 60 * 60 * 24 * 60;

/** cap window: the UTC day, or the whole season for the season post */
const capWindow = (kind: SubmissionKind) => (kind === "season_post" ? `s${seasonAt()}` : utcDay());

/**
 * Take one of today's slots on one of `tokens`. Each SADD is atomic, so a
 * slot can only ever be taken once, whoever holds the token.
 */
async function takeTokenSlot(kind: SubmissionKind, tokens: number[], day: string): Promise<string | null> {
  const key = K.subTokens(kind, day);
  const slots = dailyCap(kind);
  for (const token of tokens) {
    for (let slot = 0; slot < slots; slot++) {
      const member = `${token}:${slot}`;
      const [fresh] = await store().saddEach(key, [member], CAP_TTL_SEC);
      if (fresh) return member;
    }
  }
  return null;
}

/**
 * Reserve a submission slot: the wallet's own cap first, then (for holder
 * kinds) a slot on one of its NFTs. The token slot is taken last and the
 * wallet counter is handed back if it fails, so a refusal costs nothing.
 * `tokens` is null for kinds that aren't backed by Simp Cult NFTs.
 * Returns a function that hands both back (for a payout that failed).
 */
export async function bumpCap(kind: SubmissionKind, a: string, tokens: number[] | null): Promise<() => Promise<void>> {
  const day = utcDay();
  const key = K.cap(kind, a, capWindow(kind));
  const n = await store().incrby(key, 1, kind === "season_post" ? SEASON_CAP_TTL_SEC : CAP_TTL_SEC);
  if (n > dailyCap(kind)) {
    await store().incrby(key, -1);
    throw new HttpError(
      429,
      kind === "season_post"
        ? `That’s all ${dailyCap(kind)} claim post tries used this season.`
        : `Daily limit reached (${dailyCap(kind)} a day). Come back after 00:00 UTC.`,
      "cap",
    );
  }
  const giveBack = async () => {
    await store().incrby(key, -1);
  };
  if (!tokens) return giveBack;
  let took: string | null = null;
  try {
    took = await takeTokenSlot(kind, tokens, day);
  } finally {
    if (!took) await store().incrby(key, -1);
  }
  if (!took) {
    throw new HttpError(
      429,
      "Your NFTs already submitted today from another wallet. Come back after 00:00 UTC.",
      "tokens_used",
    );
  }
  const slot = took;
  return async () => {
    await giveBack();
    await store().sremEach(K.subTokens(kind, day), [slot]);
  };
}

/** read-only: would `bumpCap` refuse right now? (no slot is taken) */
async function capRoom(kind: SubmissionKind, a: string): Promise<boolean> {
  return (await store().num(K.cap(kind, a, capWindow(kind)))) < dailyCap(kind);
}

export async function capsLeft(addr: string): Promise<Record<SubmissionKind, number>> {
  const a = normAddr(addr);
  const used = await store().nums(SUBMISSION_KINDS.map((k) => K.cap(k, a, capWindow(k))));
  return Object.fromEntries(SUBMISSION_KINDS.map((k, i) => [k, Math.max(0, dailyCap(k) - used[i])])) as Record<
    SubmissionKind,
    number
  >;
}

export type SeasonPostStatus = {
  season: number;
  windowStart: number;
  windowEnd: number;
  open: boolean;
  state: "none" | "pending" | "approved";
};

/** final-48h post status for `season` (default: current) */
export async function seasonPostStatus(addr: string, season = seasonAt()): Promise<SeasonPostStatus> {
  const a = normAddr(addr);
  const s = Math.max(1, season);
  const w = finalWindow(s);
  const now = Date.now();
  const approvedId = await store().get<string>(K.seasonPost(s, a));
  let state: SeasonPostStatus["state"] = approvedId ? "approved" : "none";
  // no claim post can exist before the window opens, so there's nothing to look for until then
  if (!approvedId && now >= w.start) {
    const mine = await mySubmissions(a, 30);
    if (mine.some((x) => x.kind === "season_post" && x.season === s && x.status === "pending")) state = "pending";
  }
  return { season: s, windowStart: w.start, windowEnd: w.end, open: now >= w.start && now < w.end, state };
}

async function save(s: Submission) {
  await store().set(K.sub(s.id), s);
}

export async function getSubmission(id: string): Promise<Submission | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return store().get<Submission>(K.sub(id));
}

async function load(ids: string[]): Promise<Submission[]> {
  const rows = await store().mget<Submission>(ids.map((id) => K.sub(id)));
  return rows.filter((r): r is Submission => !!r);
}

export type SubmitInput = {
  kind: SubmissionKind;
  url?: string;
  title?: string;
  note?: string;
  proof?: string[];
};

const HTTPS_RE = /^https:\/\/[^\s<>"]{3,500}$/i;

export async function submit(addr: string, input: SubmitInput): Promise<Submission> {
  const a = normAddr(addr);
  const season = seasonAt();
  if (season < 1) throw new HttpError(409, "season 1 hasn't started yet", "season_closed");
  const kind = input.kind;
  if (kind === "bug" || !SUBMISSION_KINDS.includes(kind)) throw new HttpError(400, "unknown submission type");

  // ── eligibility (live-ish reads: owner map ≤60s, tx count ≤10 min) ──
  const profile = await walletProfile(a);
  if (profile.category === "none") {
    // the owner snapshot is up to a minute behind a fresh purchase
    if (
      !profile.missedSnapshot &&
      (kind === "x_post" || kind === "alpha") &&
      (await nftBalance(a as `0x${string}`).catch(() => 0)) > 0
    ) {
      throw new HttpError(403, "Just got your simp? Give it a minute and try again.", "not_holder");
    }
    throw notEligible(profile);
  }
  const holder = profile.category === "holder";
  /** Simp Cult tokenIds backing this submission; null for community kinds */
  let tokens: number[] | null = null;
  let bucket: BucketId;
  if (kind === "x_post") {
    if (!holder) {
      throw new HttpError(
        403,
        profile.missedSnapshot
          ? "This wallet missed a holding snapshot, so it earns as community this season. Use simp posts."
          : "X posts about the cult are for holders. Community wallets earn with simp posts.",
        "not_holder",
      );
    }
    tokens = profile.tokens;
    bucket = "active";
  } else if (kind === "alpha") {
    if (holder) {
      tokens = profile.tokens;
      bucket = "active";
    } else if (profile.card) {
      bucket = "card";
    } else {
      throw new HttpError(403, "Alpha is for Simp Cult holders and Monad Card holders.", "not_holder");
    }
  } else if (kind === "simp_post") {
    const b = communityBucket(profile);
    if (!b) {
      throw new HttpError(
        403,
        MONAD_CARD_ENABLED
          ? "Simp posts are for community wallets: Monad Card holders, active Monad users and holders of a listed NFT or memecoin. Holders use X posts."
          : "Simp posts are for community wallets: active Monad users and holders of a listed NFT or memecoin. Holders use X posts.",
        "not_community",
      );
    }
    bucket = b;
  } else {
    const w = finalWindow(season);
    const now = Date.now();
    if (now < w.start || now >= w.end) {
      throw new HttpError(409, "The claim post opens in the last 48 hours of the season.", "window_closed");
    }
    if (await store().get<string>(K.seasonPost(season, a))) {
      throw new HttpError(409, "Your claim post is in. You’re set for the season-end bonus.", "already");
    }
    bucket = holder ? "active" : (communityBucket(profile) ?? "active");
  }

  const base: Submission = {
    id: randomUUID(),
    kind,
    address: a,
    status: "pending",
    createdAt: Date.now(),
    season,
    bucket,
  };

  if (kind === "alpha") {
    const title = (input.title ?? "").trim();
    const note = (input.note ?? "").trim();
    const proof = (input.proof ?? []).map((p) => String(p).trim()).filter(Boolean);
    if (title.length < 4 || title.length > 120) throw new HttpError(400, "give it a title (4–120 chars)");
    if (note.length > 2000) throw new HttpError(400, "keep the details under 2000 chars");
    if (proof.length < 1 || proof.length > 3) throw new HttpError(400, "add 1–3 proof links");
    if (!proof.every((p) => HTTPS_RE.test(p))) throw new HttpError(400, "proof links must be https:// urls");
    await bumpCap(kind, a, tokens);
    const s: Submission = { ...base, title, note, proof };
    await persistNew(s);
    return s;
  }

  // ── X posts: checked by the machine, paid on the spot or refused ──
  return submitPost(a, kind, input.url ?? "", base, tokens);
}

/** a refusal the UI can show next to the slip; `cant_read` is worth retrying */
function refuse(status: number, message: string, code: string): never {
  throw new HttpError(status, message, code);
}

const PROFILE_FIRST =
  "Set up your profile first: verify your X handle on your profile, then your posts pay on the spot.";

async function submitPost(
  a: string,
  kind: "x_post" | "simp_post" | "season_post",
  url: string,
  base: Submission,
  tokens: number[] | null,
): Promise<Submission> {
  const season = base.season;
  // 1. a verified profile (handle proven and still owned by this wallet)
  const h = await verifiedHandle(a);
  if (!h) refuse(403, PROFILE_FIRST, "profile_required");

  // 2. the link and the age window — from the status id, no network
  const parsed = parseStatusUrl(url);
  if (!parsed) refuse(400, "Paste a post link like x.com/you/status/123…", "bad_url");
  const postedAt = statusTime(parsed.id);
  const maxAge = (kind === "x_post" ? POINTS_CONFIG.rewards.xPost : POINTS_CONFIG.rewards.simpPost).maxAgeDays;
  if (postedAt > Date.now() + 60_000) refuse(400, "That post link looks off.", "bad_url");
  if (postedAt < seasonBounds(season).start) refuse(400, "That post is from before this season.", "too_old");
  if (kind === "season_post" && postedAt < finalWindow(season).start) {
    refuse(400, "The claim post has to be posted inside the last 48 hours. Post a new one, then submit that link.", "too_old");
  }
  if (Date.now() - postedAt > maxAge * 86_400_000) refuse(400, `Posts older than ${maxAge} days don’t count.`, "too_old");

  // 3. cheap read-only refusals before we call X
  if (await store().get<string>(K.tweet(parsed.id))) refuse(409, "That post was already used.", "already_used");
  if (!(await capRoom(kind, a))) {
    refuse(
      429,
      kind === "season_post"
        ? `That’s all ${dailyCap(kind)} claim post tries used this season.`
        : `Daily limit reached (${dailyCap(kind)} a day). Come back after 00:00 UTC.`,
      "cap",
    );
  }
  if (!(await withinLimit("xpost", a, POINTS_CONFIG.x.triesPer10Min, 600))) {
    refuse(429, "Too many tries. Wait a few minutes and try again.", "rate_limited");
  }

  // 4. ask X: author + "simp" (+ "season" for the season post)
  const o = await readPost(parsed.canonical);
  if (!o.ok) {
    if (o.reason === "gone") {
      refuse(422, "X can’t show that post. Check it’s public and not deleted, then try again in a minute.", "cant_read");
    }
    refuse(503, "Couldn’t read that post from X right now. Try again in a minute.", "cant_read");
  }
  if (o.authorHandle.toLowerCase() !== h.handle.toLowerCase()) {
    refuse(400, `That post is by @${o.authorHandle}. Only posts from your verified @${h.handle} count.`, "not_your_handle");
  }
  if (!hasSimp(o.text)) {
    refuse(
      400,
      "No “simp” in that post. Say simp (simps, simping and #simp count; “simple” doesn’t), early on: X’s embed only shows about the first 280 characters.",
      "no_simp",
    );
  }
  if (kind === "season_post" && !hasKeyword(o.text, POINTS_CONFIG.x.seasonKeywords)) {
    refuse(400, "The claim post has to mention the season. Say “season” and “simp”, then submit the new link.", "no_season");
  }
  if (kind === "season_post" && (await store().get<unknown>(K.settle(season)))) {
    refuse(409, `Season ${season} is already closed.`, "season_frozen");
  }

  // 5. take the status id (first wins, forever), then the slot, then pay
  if (!(await store().set(K.tweet(parsed.id), base.id, { nx: true }))) {
    refuse(409, "That post was already used.", "already_used");
  }
  let giveBack: () => Promise<void> = async () => {};
  let paidOut = false;
  /** the UTC day this post switched the simp day on (undone if its payout is refused) */
  let simpDayOn: string | null = null;
  try {
    giveBack = await bumpCap(kind, a, tokens);
    const s: Submission = {
      ...base,
      url: parsed.canonical,
      tweetId: parsed.id,
      handle: h.handle,
      handleVerified: true,
      postedAt,
      check: { reachable: true, author: o.authorHandle, keyword: true },
    };
    let paid = 0;
    let simpDay = 1;
    if (kind === "season_post") {
      await store().set(K.seasonPost(season, a), base.id);
      await store().saddEach(K.seasonPosters(season), [a]);
    } else {
      // a verified "simp" post from today switches the simp day on, before it's paid: it counts 2× too
      if (simpDayTrigger(kind, postedAt)) simpDayOn = await startSimpDay(a, { kind, sub: s.id });
      // idempotent on the post's number: a second try finds the first payout
      const r = await payActivity(s.bucket ?? LEGACY_BUCKET[kind], a, defaultReward(kind, season), kind, `post:${parsed.id}`, {
        submission: s.id,
      });
      paid = r.entry.amount;
      simpDay = r.simpDay;
    }
    paidOut = true;
    const done: Submission = {
      ...s,
      status: "approved",
      reward: paid,
      auto: true,
      reviewedBy: "auto",
      reviewedAt: Date.now(),
      ...(simpDay > 1 ? { simpDay } : {}),
      ...(simpDayOn ? { simpDayStarted: true } : {}),
    };
    await save(done);
    // the wallet's slips only: the admin's "reviewed" list is for human calls
    await store().zadd(K.subsUser(a), done.createdAt, done.id);
    return done;
  } catch (e) {
    // refused before anything was paid (slot gone, instant budget empty…):
    // free the id and the slot so the post can be tried again
    if (!paidOut) {
      await store().del(K.tweet(parsed.id));
      await giveBack();
      if (simpDayOn) await undoSimpDay(a, base.id, simpDayOn).catch(() => {});
      if (kind === "season_post" && (await store().get<string>(K.seasonPost(season, a))) === base.id) {
        await store().del(K.seasonPost(season, a));
      }
    }
    throw e;
  }
}

export async function persistNew(s: Submission) {
  await save(s);
  await store().zadd(K.subsPending(), s.createdAt, s.id);
  await store().zadd(K.subsUser(s.address), s.createdAt, s.id);
  if (s.kind === "bug") await store().zadd(BUG_QUEUE, s.createdAt, s.id);
}

export async function mySubmissions(addr: string, limit = 30): Promise<Submission[]> {
  const ids = (await store().zrevrange(K.subsUser(normAddr(addr)), 0, limit - 1)).map((r) => r.member);
  return load(ids);
}

/**
 * The admin pile. Alpha and bug reports are what lands here now; X slips left
 * over from before auto-checking (2026-11-28) are listed apart as `legacy`
 * until an admin clears them (a pending season post blocks the freeze).
 */
export async function adminPile(limit = 200): Promise<{ alpha: Submission[]; legacy: Submission[] }> {
  const all = await pendingQueue(limit);
  const forReview = (x: Submission) => x.kind === "alpha" || x.kind === "bug";
  return { alpha: all.filter(forReview), legacy: all.filter((x) => !forReview(x)) };
}

export async function pendingQueue(limit = 100): Promise<Submission[]> {
  return load(await store().zrange(K.subsPending(), 0, limit - 1));
}

/** pending final-48h posts for a season (they block its freeze) */
export async function pendingSeasonPosts(season: number): Promise<number> {
  return (await pendingQueue(1000)).filter((s) => s.kind === "season_post" && s.season === season).length;
}

export async function recentlyReviewed(limit = 50): Promise<Submission[]> {
  return load((await store().zrevrange(K.subsDone(), 0, limit - 1)).map((r) => r.member));
}

async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const key = `${K.sub(id)}:lock`;
  if (!(await store().set(key, "1", { nx: true, ex: 30 }))) {
    throw new HttpError(409, "someone else is reviewing this one right now", "locked");
  }
  try {
    return await fn();
  } finally {
    await store().del(key);
  }
}

export async function approve(
  id: string,
  opts: { by: string; amount?: number; note?: string; auto?: boolean; /** pay it at 2× (never on top of a simp day's 2×) */ double?: boolean },
): Promise<Submission> {
  return withLock(id, async () => {
    const s = await getSubmission(id);
    if (!s) throw new HttpError(404, "submission not found");
    if (s.status !== "pending") throw new HttpError(409, `already ${s.status}`);
    const season = seasonAt();
    const isSeasonPost = s.kind === "season_post";
    const amount = isSeasonPost ? 0 : (opts.amount ?? defaultReward(s.kind, season));
    const { min, max } = rewardBounds(s.kind, season);
    if (!isSeasonPost && (!Number.isSafeInteger(amount) || amount < min || amount > max)) {
      throw new HttpError(400, `reward must be a whole number between ${min} and ${max}`);
    }
    // a frozen season's share basis can't change under it
    if (isSeasonPost && (await store().get<unknown>(K.settle(s.season)))) {
      throw new HttpError(409, `season ${s.season} is already frozen — this post came too late to count`, "season_frozen");
    }
    if (s.tweetId) {
      // Only X slips from before 2026-11-28 can still be pending (new X posts
      // are paid or refused on the spot). The handle may have been proven by
      // someone else since it was submitted.
      const owner = s.handle ? await store().get<string>(K.xOwner(s.handle)) : null;
      if (owner && owner !== s.address) {
        throw new HttpError(409, `@${s.handle} is now verified by another wallet — reject this one`, "handle_taken");
      }
      // one post, one payout: claim the status id
      const claimed = await store().set(K.tweet(s.tweetId), s.id, { nx: true });
      if (!claimed && (await store().get<string>(K.tweet(s.tweetId))) !== s.id) {
        throw new HttpError(409, "that post was already credited to another submission", "already_used");
      }
    }
    let paid = 0;
    let simpDay = 1;
    if (isSeasonPost) {
      // counts for the season it was submitted in, whenever it's approved
      await store().set(K.seasonPost(s.season, s.address), s.id);
      await store().saddEach(K.seasonPosters(s.season), [s.address]);
    } else if (s.kind === "bug") {
      if (opts.double) throw new HttpError(400, "a bug report pays a flat reward");
      if (await isForfeitedOrThrow(s.address)) throw new HttpError(403, "this wallet's points were forfeited", "forfeited");
      // flat: no multiplier, no pacing; once per report
      const r = await emit(s.bucket ?? LEGACY_BUCKET.bug, s.address, BUG_REWARD, "bug_report", `sub:${s.id}`, { submission: s.id });
      paid = r.entry.amount;
    } else {
      // idempotent on the submission id — a retry can never double-pay
      const r = await payActivity(s.bucket ?? LEGACY_BUCKET[s.kind], s.address, amount, s.kind, `sub:${s.id}`, {
        submission: s.id,
      }, opts.double ? { x: DOUBLE, why: "admin" } : undefined);
      paid = r.entry.amount;
      simpDay = r.simpDay;
    }
    const done: Submission = {
      ...s,
      status: "approved",
      reward: paid,
      auto: !!opts.auto,
      ...(simpDay > 1 ? { simpDay } : {}),
      ...(opts.double && !isSeasonPost ? { double: true } : {}),
      reviewedBy: opts.by,
      reviewedAt: Date.now(),
      ...(opts.note ? { reviewNote: opts.note.slice(0, 500) } : {}),
    };
    await finish(done);
    return done;
  });
}

export async function reject(id: string, opts: { by: string; note?: string }): Promise<Submission> {
  return withLock(id, async () => {
    const s = await getSubmission(id);
    if (!s) throw new HttpError(404, "submission not found");
    if (s.status !== "pending") throw new HttpError(409, `already ${s.status}`);
    const done: Submission = {
      ...s,
      status: "rejected",
      reviewedBy: opts.by,
      reviewedAt: Date.now(),
      ...(opts.note ? { reviewNote: opts.note.slice(0, 500) } : {}),
    };
    await finish(done);
    // an old slip from an unproven handle may not be the submitter's: if it
    // holds the status id, free it for the real author
    if (s.tweetId && !s.handleVerified && (await store().get<string>(K.tweet(s.tweetId))) === s.id) {
      await store().del(K.tweet(s.tweetId));
    }
    return done;
  });
}

async function finish(s: Submission) {
  await save(s);
  await store().zrem(K.subsPending(), s.id);
  if (s.kind === "bug") await store().zrem(BUG_QUEUE, s.id);
  await store().zadd(K.subsDone(), s.reviewedAt ?? Date.now(), s.id);
}
