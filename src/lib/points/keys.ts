import { P } from "./store";
import type { BucketId } from "./config";

/**
 * Every points key in one place — all lowercase addresses.
 *
 * Key strategy for rules v2 (2026-11-27): existing prefixes keep their
 * meaning; new state gets new prefixes, nothing is renamed in place.
 *   - `pool:<s>:<bucket>` is the INSTANT emission counter. `active` and
 *     `holding` are the same keys as before (old daily holding payouts stay
 *     counted there and are subtracted from the holding drop). The community
 *     pool's sub-pools are new keys `pool:<s>:card` / `pool:<s>:amu`; the old
 *     `pool:<s>:monad` key is no longer written (it only ever held test grants).
 *   - `poolend:<s>:<bucket>` counts season-end payouts (capped at the pot).
 *   - `lbb:<s>:<bucket>` is season points earned per bucket (pro-rata basis).
 */
export const K = {
  bal: (a: string) => `${P}:bal:${a}`,
  /** sPoints (bought points): a balance of their own, so they can never reach a board */
  sbal: (a: string) => `${P}:sbal:${a}`,
  /** wallet → sPoints it ever bought (src/lib/shop): who else the daily copy must hold */
  spBuyers: () => `${P}:sbuyers`,
  ref: (dir: string, a: string, refId: string) => `${P}:ref:${dir}:${a}:${refId}`,
  ledger: (a: string) => `${P}:ledger:${a}`,
  pool: (season: number, bucket: BucketId) => `${P}:pool:${season}:${bucket}`,
  poolEnd: (season: number, bucket: BucketId) => `${P}:poolend:${season}:${bucket}`,
  lb: (season: number) => `${P}:lb:${season}`,
  lbBucket: (season: number, bucket: BucketId) => `${P}:lbb:${season}:${bucket}`,
  /**
   * Display-only boards (never read by settlement): net game result per wallet
   * this season (wins − bets, can be negative), and season points + that net.
   */
  gameNet: (season: number) => `${P}:gnet:${season}`,
  lbTotal: (season: number) => `${P}:lbt:${season}`,
  /**
   * Telegram on the leaderboard (2026-12-15): the wallet's own choice to show
   * its bot-verified @handle ({ show, at }), and the public names hash
   * (lowercase address -> handle) the board reads. Only wallets that chose to
   * show, with a bot-verified handle, are ever in the hash.
   */
  /**
   * Weekly game board (week = Monday 00:00 UTC, id = that Monday's date):
   * net game result and rounds played; the close plan + lock for the top-5 bonus.
   */
  gameWeek: (week: string) => `${P}:gweek:${week}`,
  gameWeekRounds: (week: string) => `${P}:gweekn:${week}`,
  /** what each wallet bet that week, as a number below 0 (a stake is a debit); stakes handed back are taken off again */
  gameWeekStaked: (week: string) => `${P}:gweeks:${week}`,
  gameWeekClose: (week: string) => `${P}:gweekclose:${week}`,
  gameWeekLock: (week: string) => `${P}:gweeklock:${week}`,
  /** admin: Telegram handle confirmed as a Simp Cult group member ({ handle, at, by }) */
  tgConfirmed: (a: string) => `${P}:tgok:${a.toLowerCase()}`,
  /** admin removed the wallet's handle ({ handle, reason, at, by }); the wallet sees it */
  tgRemoved: (a: string) => `${P}:tgremoved:${a.toLowerCase()}`,
  /** handles an admin removed from this wallet (hash: lowercase handle → at); it can't re-add them */
  tgBlocked: (a: string) => `${P}:tgblocked:${a.toLowerCase()}`,
  /** admin Telegram actions log (remove / undo) */
  tgLog: () => `${P}:tglog`,
  /** admin forfeit record per wallet ({ id, at, by, note, revoked, house, restoredAt? }) */
  forfeit: (a: string) => `${P}:forfeit:${a.toLowerCase()}`,
  forfeitLog: () => `${P}:forfeitlog`,
  forfeitSet: () => `${P}:forfeited`,
  /** the wallet's own "I don't hold any Simp Cult NFT" statement from the join page ({ at, handle }) */
  noNft: (a: string) => `${P}:nonft:${a.toLowerCase()}`,
  tgShow: (a: string) => `${P}:tgshow:${a.toLowerCase()}`,
  tgNames: () => `${P}:tgnames`,
  stats: (season: number) => `${P}:stats:${season}`,

  streak: (a: string) => `${P}:streak:${a}`,
  checkinTokens: (day: string) => `${P}:checkin:tokens:${day}`,
  holdingTokens: (day: string) => `${P}:holding:tokens:${day}`,
  holdingRun: (day: string) => `${P}:holding:run:${day}`,
  /** zset owner → NFT-days counted this season, + the season total */
  nftDays: (season: number) => `${P}:nftdays:${season}`,
  nftDaysTotal: (season: number) => `${P}:nftdays:${season}:total`,

  /** list of taken snapshot records (newest first) + count + lock */
  snaps: (season: number) => `${P}:snap:${season}`,
  snapCount: (season: number) => `${P}:snap:${season}:n`,
  snapLock: (season: number) => `${P}:snap:${season}:lock`,
  /** set of wallets that were missing at a snapshot: no holding drop */
  holdOut: (season: number) => `${P}:holdout:${season}`,

  /** final-48h post: address → approved submission id; set of posters */
  seasonPost: (season: number, a: string) => `${P}:spost:${season}:${a}`,
  seasonPosters: (season: number) => `${P}:spost:${season}:all`,

  /** cached Monad transaction count */
  txCount: (a: string) => `${P}:txc:${a}`,
  /**
   * cached partner check (eligibility.ts): the listed NFTs / memecoins other than Simp Cult this
   * wallet holds, as labels (`[]` = none). 10 minutes either way: holdings can be sold.
   */
  partner: (a: string) => `${P}:partner:${a}`,
  /**
   * Simp day (POINTS_CONFIG.simpDaily): set once per wallet per UTC day by the first verified post
   * that turns it on ({ at, kind, sub }); ~50 h TTL, read for that day only.
   */
  simpDay: (a: string, day: string) => `${P}:simpday:${a}:${day}`,

  /** welcome bonus: first time we saw each token in the wallet; tokens already used; on-chain check cooldown */
  welcomeSeen: (a: string) => `${P}:welcome:seen:${a}`,
  welcomeTokens: () => `${P}:welcome:tokens`,
  welcomeCheck: (a: string) => `${P}:welcome:chk:${a}`,

  xHandle: (a: string) => `${P}:x:addr:${a}`, // address → handle
  /** follow rewards a wallet has had (target → time), and which wallet an X account claimed one for */
  follows: (a: string) => `${P}:follows:${a.toLowerCase()}`,
  followedBy: (handle: string, target: string) => `${P}:x:followed:${handle.toLowerCase()}:${target}`,
  /** set of `${handle}:${status id}`, a post by each X account that had a follow reward; hash of the same → the name its rewards are kept under */
  followPosts: () => `${P}:x:followposts`,
  followNames: () => `${P}:x:follownames`,
  /** the rewards given before those two existed have been added to them */
  followListed: () => `${P}:x:followlisted`,
  xOwner: (handle: string) => `${P}:x:handle:${handle.toLowerCase()}`, // handle → address
  tweet: (id: string) => `${P}:tweet:${id}`, // status id → submission id
  /** a released handle: { by, at }; other wallets can't verify it until it expires */
  xReleased: (handle: string) => `${P}:x:released:${handle.toLowerCase()}`,
  /** fixed-window rate-limit counter (kept under the points prefix) */
  rl: (scope: string, a: string, window: number) => `${P}:rl:${scope}:${a}:${window}`,

  sub: (id: string) => `${P}:sub:${id}`,
  subsPending: () => `${P}:subs:pending`,
  subsDone: () => `${P}:subs:done`,
  subsUser: (a: string) => `${P}:subs:user:${a}`,
  cap: (kind: string, a: string, day: string) => `${P}:cap:${kind}:${a}:${day}`,
  /** set of `${tokenId}:${slot}` — the daily submission slots each NFT has used */
  subTokens: (kind: string, day: string) => `${P}:subtok:${kind}:${day}`,

  /** auto-pace, per season / bucket / UTC day: allowance record, instant paid, weight units (zset + total), close plan */
  paceDay: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}`,
  paceSpent: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:spent`,
  paceUnits: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:units`,
  paceUnitsTotal: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:units:n`,
  /** zset: instant points each wallet got that day (for the per-wallet daily cap) */
  paceInstant: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:instant`,
  paceClose: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:close`,
  paceCursor: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:cursor`,
  paceLock: (season: number, bucket: BucketId, day: string) => `${P}:pace:${season}:${bucket}:${day}:lock`,
  /** welcome bonuses paid from a bucket this season */
  welcomePaid: (season: number, bucket: BucketId) => `${P}:welcome:paid:${season}:${bucket}`,

  /** who was active / signed in, per UTC day: a set per month (users.ts), and the day marks began */
  userDays: (month: string) => `${P}:userdays:${month}`,
  userDaysSince: () => `${P}:userdays:since`,

  owners: () => `${P}:nft:owners`,
  settle: (season: number) => `${P}:settle:${season}`,
  /** index of the next season-end share to credit after a freeze */
  payoutCursor: (season: number) => `${P}:settle:${season}:cursor`,
};
