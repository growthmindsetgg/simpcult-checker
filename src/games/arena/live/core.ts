/**
 * The live arena's server logic, with its storage, points and seed injected so the sim can run it
 * against an in-memory store (src/games/arena/sim/live.ts). Wired for real in ./server.ts.
 *
 * Money safety:
 *  - a wallet may back up to LIVE_BETS.maxPicks contestants a round and top any of them up; every
 *    stake is its own hash field (`<address>#<n>`), created with HSETNX before any points move, so
 *    two concurrent requests can never share (or overwrite) a stake; one wallet's requests on a
 *    round also run one at a time under a short lock, which keeps the pick and size limits;
 *  - each stake's debit, its win credit and any refund are idempotent per (wallet, stake ref) in the
 *    Points ledger (stake 0's ref is the round id, as before v4), so a retried bet, a retried
 *    settlement, or two settlements racing can never double-charge or double-pay;
 *  - a request carries the client's id (`req`): a retry with the same id finishes the stake it
 *    started, never adds a second;
 *  - a request's writes to the round's stakes are fenced by its bet lock (KV.hwriteIf: applied only
 *    while the lock still holds this request's token), it stops writing and asking the ledger once
 *    it has held the lock for LIVE_BETS.lockBudgetMs (well inside the lock's TTL), it releases only
 *    its own lock (KV.delIf), and the routes are killed at maxDuration (below the TTL). So a request
 *    that stalls past its lock can never write over what a later request decided (a cancel, a
 *    finished retry), and two requests can never both create a stake for one `req`;
 *  - a cancel is decided by a write made before the lock ("cancelling", checked against the clock
 *    right before it's written); its refund is idempotent and retried by settlement, so a cancel can
 *    never be decided after the reveal and is paid exactly once;
 *  - a bet whose debit didn't answer stays "placing"; settlement retries the (idempotent) debit and
 *    either honours the bet or voids it, so a timeout can't take a stake without a bet;
 *  - settlement runs only after the show has ended (lockAt + show length), under a short lock; a
 *    round is marked done only when every bet in it reached a final state; anything left over is
 *    retried by the next caller (any viewer, the bettor, the daily cron);
 *  - a fight's boosts (rounds from LIVE.boostBackAt) are decided first, then the stakes, then each
 *    boost is paid back or spent: all of it a pure function of the round, its two seeds and what
 *    was stored before the show ended, every credit idempotent per boost, so a settlement that
 *    stops half-way finishes the same way whoever retries it;
 *  - each bet stores the commitment it was placed against; if the revealed seed doesn't match it
 *    (a rotated secret), the stake is returned and the mismatch is logged, never guessed.
 */
import { BET_STEPS, MAX_BET, MIN_BET } from "../config";
import { settle, type Lineup, type Script } from "../engine";
import { randomHex, scriptFor, sha256Hex, winnerFor } from "../fair";
import { showDuration } from "../ui/timeline";
import { FORM_WINDOW, formGuide, summarize, type FormGuide, type PastRound } from "./form";
import { LIVE, LIVE_BETS, LIVE_GAMES, botBets, isLiveGame, liveClientSeed, liveLineup, liveRoundId, liveScriptVersion, roundKey, shortAddr, slotAt, slotInfo, upcomingLocks, type LiveGame, type SlotInfo } from "./schedule";
import type { LiveBetRecord, LiveBetResponse, LiveBettor, LiveCancelResponse, LiveError, LiveMine, LivePayout, LivePublic } from "./types";
import type { PublicName } from "@/lib/points/names";
import type { LiveBoost, LiveBoostRecord, LiveBoostResponse, LiveBoostSeal } from "./types";
import { BOOST, BOOST_BACK, BOOST_REQ_RE, BOOST_STAKE, boostBackOn, boostChance, boostCost, boostField, boostFieldOwner, boostName, boostReason, boostRef, boostRoll, boostSealOf, boostWindow, cornerOf, isBoostGame, potAndOwn, publicBoosts, type BoostGame } from "./boost";

export type LiveKV = {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSec?: number): Promise<void>;
  del(key: string): Promise<void>;
  setnx(key: string, value: unknown, ttlSec?: number): Promise<boolean>;
  hsetnx(key: string, field: string, value: unknown): Promise<boolean>;
  hset(key: string, field: string, value: unknown): Promise<void>;
  hget<T>(key: string, field: string): Promise<T | null>;
  hgetall<T>(key: string): Promise<Record<string, T> | null>;
  hdel(key: string, field: string): Promise<void>;
  expire(key: string, ttlSec: number): Promise<void>;
  /** delete `key` only while it holds `value` (atomic): see KV.delIf */
  delIf(key: string, value: string): Promise<boolean>;
  /** a hash write applied only while `lock` holds `token` (atomic; null deletes): see KV.hwriteIf */
  hwriteIf(lock: string, token: string, key: string, field: string, value: unknown, opts?: { nx?: boolean }): Promise<"ok" | "exists" | "lost">;
};

export type LiveDeps = {
  kv: LiveKV;
  points: {
    /**
     * `countRound: false`: this stake-0 debit doesn't count a played round (settlement counts it: countRound).
     * `at`: when the bet was placed; the weekly board counts everything about a bet in that week.
     */
    debit(address: string, amount: number, reason: string, refId: string, opts?: { countRound?: boolean; sp?: boolean; at?: number }): Promise<unknown>;
    credit(address: string, amount: number, reason: string, refId: string, opts?: { sp?: "stake" | "win"; at?: number }): Promise<unknown>;
    getBalance(address: string): Promise<number>;
    /** both balances in one read (absent on a ledger without sPoints) */
    getPurse?(address: string): Promise<Purse>;
    isInsufficient(e: unknown): boolean;
    /** count one played round on the weekly game board, once per (address, refId), in the UTC week of `at` */
    countRound(address: string, refId: string, at: number): Promise<unknown>;
  };
  /** the round's server seed (hex); deterministic per (game, slot), secret until the lock */
  seed(game: LiveGame, slot: number): Promise<string>;
  /** the round's boost seed (hex): deterministic too, unrelated to `seed`, secret until the show is over */
  boostSeed(game: LiveGame, slot: number): Promise<string>;
  /** the public names of these wallets (null: the short address stands); only ever for show, so a failure is ignored */
  names?(addresses: string[]): Promise<(PublicName | null)[]>;
  now(): number;
  log(msg: string, ...rest: unknown[]): void;
};

export class LiveBetError extends Error {
  status: number;
  body: LiveError;
  constructor(status: number, body: LiveError) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

const BETS_TTL = 60 * 60 * 24 * 7;
const DONE_TTL = 60 * 60 * 24 * 30;
const MINE_TTL = 60 * 60 * 24 * 30;
const MINE_KEEP = 20;
const LOCK_SEC = 30;

const K = {
  bets: (g: LiveGame, slot: number) => `live:${g}:bets:${slot}`,
  done: (g: LiveGame, slot: number) => `live:${g}:done:${slot}`,
  lock: (g: LiveGame, slot: number) => `live:${g}:settling:${slot}`,
  mine: (addr: string) => `live:mine:${addr}`,
  /** rounds that have real bets and aren't settled yet ("game:slot" → time): the cron's to-do list */
  open: "live:open",
  /**
   * one wallet's bet requests on a round run one at a time. Named with the round's bets hash as its
   * hash tag, so the lock and the hash share a cluster slot and a fenced write (KV.hwriteIf) is one
   * single-slot script on any Redis topology
   */
  betLock: (g: LiveGame, slot: number, addr: string) => `{live:${g}:bets:${slot}}:betlock:${addr}`,
  /** v0.6: the round's power boosts (`<address>#<k>` → LiveBoostRecord), apart from the stakes (settlement reads them from LIVE.boostBackAt) */
  boosts: (g: LiveGame, slot: number) => `live:${g}:boosts:${slot}`,
  /** v0.6: one wallet's boost requests on a round run one at a time; hash-tagged with the boosts hash, like betLock */
  boostLock: (g: LiveGame, slot: number, addr: string) => `{live:${g}:boosts:${slot}}:boostlock:${addr}`,
};

/**
 * v0.6: a round's stakes can't change from lockAt + LIVE_BETS.lockSec (every fenced stake write
 * has landed by then: a bet request's lock was taken before the lock and lives lockSec) until its
 * show ends (settlement only starts then). Reads in that stretch (the show-time polls that carry
 * the boosts, and the boost checks) share one read per instance; this margin keeps clear of clock
 * skew at both ends.
 */
const FROZEN_MARGIN_MS = 2_000;

/**
 * Weekly-board rounds (LIVE.roundsCountAt): a round locking from then on is counted for a wallet
 * once, at settlement, if one of its stakes ran to the result; its stake-0 debit doesn't count.
 * Earlier rounds were counted by that debit, as before.
 */
const countsAtSettle = (lockAt: number) => lockAt >= LIVE.roundsCountAt;
/** the ledger options for a stake's debit: a round counted at settlement isn't counted by its stake-0 debit */
const debitOpts = (lockAt: number) => (countsAtSettle(lockAt) ? { countRound: false } : undefined);

/** what a request can do while it holds a wallet's bet lock on a round */
type Held = {
  /** false once the lock has been held for LIVE_BETS.lockBudgetMs: no further writes or ledger calls */
  alive(): boolean;
  /** throw `fail()` unless alive */
  check(fail: () => LiveBetError): void;
  /**
   * A write to the round's bets hash, fenced by the lock (null deletes the field; `nx` only if
   * absent). Throws `fail()` (nothing written) when past the budget, when the lock was only taken
   * at or after the round's lock time, or when the store finds the lock gone or someone else's.
   */
  write(field: string, value: LiveBetRecord | null, fail: () => LiveBetError, nx?: boolean): Promise<"ok" | "exists">;
};

const busy = () => new LiveBetError(409, { code: "busy", error: "your last bet on this round is still going through. try again in a moment." });
const betPending = () => new LiveBetError(503, { code: "pending", error: "couldn't confirm your bet yet. it will settle or cancel on its own; you won't be charged twice." });
const cancelPending = () => new LiveBetError(503, { code: "pending", error: "cancelled. your points are on their way back." });

/** Points and sPoints (bought points; docs/v0.9/spoints.md) */
type Purse = { balance: number; sPoints: number };
/** where a stake that is handed back goes: the balance it came from (and the week it was placed in) */
const handBack = (r: { sp?: true }, at: number) => ({ at, ...(r.sp ? ({ sp: "stake" } as const) : {}) });
/** a win is always paid in Points; from an sPoints stake it stays off the boards */
const payWin = (r: { sp?: true }, at: number) => ({ at, ...(r.sp ? ({ sp: "win" } as const) : {}) });
const shortOf = (r: { sp?: true }) => `not enough ${r.sp ? "sPoints" : "points"}`;

/** a stake's hash field: `<address>#<n>`; a record from before v4 sits under the bare address (stake 0) */
const fieldOf = (addr: string, n: number) => `${addr}#${n}`;
export function parseField(f: string): { addr: string; n: number } {
  const i = f.indexOf("#");
  return i < 0 ? { addr: f, n: 0 } : { addr: f.slice(0, i), n: Number(f.slice(i + 1)) };
}
/** the ledger ref of stake n's debit and win (stake 0 keeps the round id, as before v4) */
const stakeRef = (roundId: string, n: number) => (n === 0 ? roundId : `${roundId}:${n}`);
/** a boost belongs to its wallet's bet on that fighter: the time of the first one (`own`: the boost's, without a bet to go by) */
function betTime(bets: Record<string, LiveBetRecord>, addr: string, pick: number, own: number): number {
  const times = Object.entries(bets).filter(([f, b]) => parseField(f).addr === addr && b.pick === pick && Number.isFinite(b.at)).map(([, b]) => b.at);
  return times.length ? Math.min(...times) : own;
}
/** a stake that holds points on the round right now (or will, once its debit is confirmed) */
const LIVE_STAKE = new Set(["placing", "placed"]);
/** a stake the bettors list shows */
const SHOWN = new Set(["placed", "settled"]);
const REQ_RE = /^[A-Za-z0-9_-]{6,64}$/;

type Round = { info: SlotInfo; seed: string; hash: string; lineup: Lineup; winner: number; script: Script; showMs: number; /** a round whose boosts pay back: their seed and its hash */ boost?: { seed: string; hash: string } };
type Done = { slot: number; game: LiveGame; hash: string; winner: number; at: number; bets: number; paid: number; payouts: LivePayout[] };
type MineRef = { game: LiveGame; slot: number };

const FINAL = new Set(["void", "settled", "refunded", "cancelled"]);
export const FINAL_STAKES: ReadonlySet<string> = FINAL;
/** a round's stakes, for the weekly count of shared rounds (sharedRounds.ts), which only reads them */
export const liveBetsKey = K.bets;

export function liveArena(d: LiveDeps) {
  const rounds = new Map<string, Promise<Round>>();
  /** rounds this instance has seen settled (saves a read per request) */
  const doneSeen = new Map<string, Done>();
  const remember = (done: Done) => {
    doneSeen.delete(roundKey(done.game, done.slot));
    doneSeen.set(roundKey(done.game, done.slot), done);
    // a Map iterates in insertion order: the first key is the oldest
    if (doneSeen.size > 600) doneSeen.delete(doneSeen.keys().next().value!);
  };

  function round(game: LiveGame, slot: number): Promise<Round> {
    const key = roundKey(game, slot);
    let r = rounds.get(key);
    if (!r) {
      r = (async () => {
        const info = slotInfo(game, slot);
        const seed = await d.seed(game, slot);
        const hash = await sha256Hex(seed);
        const lineup = liveLineup(game, slot, hash);
        const clientSeed = liveClientSeed(game, slot);
        const winner = await winnerFor(game, lineup, seed, clientSeed, slot);
        const script = (await scriptFor(game, lineup, winner, seed, clientSeed, slot, liveScriptVersion(game, slot))) as Script;
        const bs = boostBackOn(game, info.lockAt) ? await d.boostSeed(game, slot) : null;
        return { info, seed, hash, lineup, winner, script, showMs: Math.ceil(showDuration(script)), ...(bs ? { boost: { seed: bs, hash: await boostSealOf(bs) } } : {}) };
      })();
      r.catch(() => rounds.delete(key));
      rounds.set(key, r);
      if (rounds.size > 24) rounds.delete(rounds.keys().next().value!);
    }
    return r;
  }

  const settlesAt = (r: Round) => r.info.lockAt + r.showMs;

  /** v0.6: the stakes read while they can't change (FROZEN_MARGIN_MS), one per round per instance */
  const frozen = new Map<string, Promise<Record<string, LiveBetRecord>>>();
  /** the round's stakes as stored: one shared read while they're frozen (during the show), else a fresh one */
  function roundBets(game: LiveGame, slot: number, r: Round): Promise<Record<string, LiveBetRecord>> {
    const now = d.now();
    const still = now >= r.info.lockAt + LIVE_BETS.lockSec * 1000 + FROZEN_MARGIN_MS && now < settlesAt(r) - FROZEN_MARGIN_MS;
    if (!still) return d.kv.hgetall<LiveBetRecord>(K.bets(game, slot)).then((x) => x ?? {});
    const key = roundKey(game, slot);
    let p = frozen.get(key);
    if (!p) {
      p = d.kv.hgetall<LiveBetRecord>(K.bets(game, slot)).then((x) => x ?? {});
      p.catch(() => frozen.delete(key));
      frozen.set(key, p);
      if (frozen.size > 8) frozen.delete(frozen.keys().next().value!);
    }
    return p;
  }

  const purse = async (addr: string): Promise<{ balance: number; sPoints?: number }> => (d.points.getPurse ? d.points.getPurse(addr) : { balance: await d.points.getBalance(addr) });
  /** the balances after a bet that went through: a failed read never fails the bet */
  const purseOrNull = (addr: string): Promise<{ balance: number | null; sPoints?: number | null }> => purse(addr).catch(() => ({ balance: null, sPoints: null }));

  const botPayouts = (r: Round): LivePayout[] =>
    botBets(r.hash, r.lineup, r.info.slot)
      .map((bb) => ({ name: bb.name, bot: true, pick: bb.pick, stake: bb.stake, win: settle(r.lineup, bb.pick, bb.stake, r.winner, r.info.lockAt).win }))
      .sort((a, b) => b.win - a.win || b.stake - a.stake);

  /**
   * One stake's settlement step (idempotent; the caller writes the result back):
   *  - placing: the debit never answered. This runs after the reveal, so the outcome must not
   *    depend on what the bettor did since (spending the stake elsewhere to void a loser): the stake
   *    stands only if its debit went through before the lock (a duplicate receipt carries the
   *    ledger's original entry and its time); a debit taken now is handed back and the stake is void;
   *  - cancelling: the bettor cancelled before the lock; pay the (idempotent) refund;
   *  - placed: pays floor(stake × multiplier) if its contestant won (the payout rule of the round's
   *    lock time: engine.winOf); a stake placed against another commitment (a rotated secret) is
   *    refunded and logged, never guessed. `saved`: the wallet's boost came in on this losing
   *    contestant, so the stake is paid as if it had won.
   */
  async function settleStake(r: Round, game: LiveGame, slot: number, addr: string, n: number, b0: LiveBetRecord, saved = false): Promise<LiveBetRecord> {
    const ref = stakeRef(liveRoundId(game, slot), n);
    let b = b0;
    if (b.status === "placing") {
      try {
        const rcpt = (await d.points.debit(addr, b.stake, `game:${game}:${n === 0 ? "bet" : "add"}`, ref, { ...debitOpts(r.info.lockAt), at: b.at, ...(b.sp ? { sp: true } : {}) })) as { entry?: { ts?: unknown } } | null | undefined;
        const ts = rcpt?.entry?.ts;
        if (typeof ts === "number" && ts < r.info.lockAt) b = { ...b, status: "placed" };
        else {
          await d.points.credit(addr, b.stake, `game:${game}:win`, `${ref}:void`, handBack(b, b.at));
          b = { ...b, status: "void" };
        }
      } catch (e) {
        if (!d.points.isInsufficient(e)) throw e;
        b = { ...b, status: "void" };
      }
    }
    if (b.status === "cancelling") {
      await d.points.credit(addr, b.stake, `game:${game}:cancel`, `${ref}:cancel`, handBack(b, b.at));
      b = { ...b, status: "cancelled" };
    }
    if (b.status === "placed") {
      if (b.hash !== r.hash) {
        d.log(`[live] settlement mismatch: ${game} round ${slot} bet hash ${b.hash} != revealed ${r.hash}; refunding ${addr} stake ${n}`);
        await d.points.credit(addr, b.stake, `game:${game}:win`, `${ref}:refund`, handBack(b, b.at));
        b = { ...b, status: "refunded", win: b.stake };
      } else {
        const s = settle(r.lineup, b.pick, b.stake, saved ? b.pick : r.winner, r.info.lockAt);
        if (s.win > 0) await d.points.credit(addr, s.win, `game:${game}:win`, ref, payWin(b, b.at));
        b = { ...b, status: "settled", win: s.win, ...(saved ? { saved: true as const } : {}) };
      }
    }
    return b;
  }

  /** one wallet's paid-for boosts on one fighter */
  type Boosted = { addr: string; pick: number; at: number; list: { field: string; rec: LiveBoostRecord }[]; saved: boolean };

  /**
   * A round's boosts, decided (before its stakes settle). A boost whose debit never answered is
   * asked about again, exactly as a "placing" stake is: it counts only if the ledger took it in
   * time (a duplicate receipt carries the original entry and its time); a debit taken now is handed
   * back. Then each wallet that boosted the loser gets its one roll. `undecided`: wallets whose
   * boost couldn't be asked about; nothing of theirs settles until a retry can.
   */
  async function decideBoosts(r: Round, game: LiveGame, slot: number, bets: Record<string, LiveBetRecord>): Promise<{ groups: Map<string, Boosted>; undecided: Set<string> }> {
    const groups = new Map<string, Boosted>();
    const undecided = new Set<string>();
    if (!r.boost) return { groups, undecided };
    const until = boostWindow(r.info.lockAt, r.showMs).to + BOOST_BACK.lateMs;
    const all = (await d.kv.hgetall<LiveBoostRecord>(K.boosts(game, slot))) ?? {};
    for (const [field, b0] of Object.entries(all)) {
      const addr = boostFieldOwner(field);
      let b = b0;
      const at = betTime(bets, addr, b.pick, b.at);
      if (b.status === "pending")
        try {
          const ref = boostRef(game, slot, b.req);
          let status: LiveBoostRecord["status"] = "void";
          try {
            const rcpt = (await d.points.debit(addr, b.cost, boostReason(game), ref, { countRound: false, at, ...(b.sp ? { sp: true } : {}) })) as { entry?: { ts?: unknown } } | null | undefined;
            const ts = rcpt?.entry?.ts;
            if (typeof ts === "number" && ts < until) status = "on";
            else await d.points.credit(addr, b.cost, boostReason(game), `${ref}:void`, handBack(b, at));
          } catch (e) {
            if (!d.points.isInsufficient(e)) throw e;
          }
          b = { ...b, status };
          await d.kv.hset(K.boosts(game, slot), field, b);
        } catch (e) {
          undecided.add(addr);
          d.log(`[live] boost ${game} round ${slot} ${field} undecided; will retry`, e);
          continue;
        }
      if (b.status === "void") continue;
      const key = `${addr}:${b.pick}`;
      const g = groups.get(key) ?? { addr, pick: b.pick, at, list: [], saved: false };
      g.list.push({ field, rec: b });
      groups.set(key, g);
    }
    for (const g of groups.values())
      if (g.pick !== r.winner && !undecided.has(g.addr)) g.saved = (await boostRoll(r.boost.seed, game, slot, g.addr)) < boostChance(g.list.length);
    return { groups, undecided };
  }

  /** pay a wallet's boosts on one fighter back (it won, or the second chance came in, or the round was refunded), or mark them spent */
  async function closeBoosts(game: LiveGame, slot: number, g: Boosted, back: boolean): Promise<{ spent: number; back: number }> {
    let spent = 0;
    for (const { field, rec } of g.list) {
      spent += rec.cost;
      const status = back ? "back" : "spent";
      if (back && rec.status !== "back") await d.points.credit(g.addr, rec.cost, boostReason(game), `${boostRef(game, slot, rec.req)}:back`, handBack(rec, g.at));
      if (rec.status !== status) await d.kv.hset(K.boosts(game, slot), field, { ...rec, status });
    }
    return { spent, back: back ? spent : 0 };
  }

  /**
   * Pay out one round. Safe to call any number of times from anywhere: returns the round's
   * summary once every bet is final, null while it's too early, busy, or something is left to retry.
   */
  async function settleSlot(game: LiveGame, slot: number): Promise<Done | null> {
    const r = await round(game, slot);
    // never before the show ends, nor while a bet request's lock (taken before lockAt) could still
    // be alive: every fenced stake write lands before lockAt + lockSec (shows run far longer anyway)
    if (d.now() < Math.max(settlesAt(r), r.info.lockAt + LIVE_BETS.lockSec * 1000)) return null;
    // most rounds have no real bets: one read settles that (no bets can arrive after the lock),
    // remembered on this instance only, so an empty round costs one command per instance
    const any = await d.kv.hgetall<LiveBetRecord>(K.bets(game, slot));
    if (!any) {
      const empty: Done = { slot, game, hash: r.hash, winner: r.winner, at: d.now(), bets: 0, paid: 0, payouts: botPayouts(r) };
      remember(empty);
      return empty;
    }
    const prior = await d.kv.get<Done>(K.done(game, slot));
    if (prior) {
      remember(prior);
      await d.kv.hdel(K.open, roundKey(game, slot)).catch(() => {});
      return prior;
    }
    if (!(await d.kv.setnx(K.lock(game, slot), d.now(), LOCK_SEC))) return null;
    let incomplete = 0;
    let paid = 0;
    const payouts: LivePayout[] = [];
    try {
      const bets = (await d.kv.hgetall<LiveBetRecord>(K.bets(game, slot))) ?? {};
      const boosts = await decideBoosts(r, game, slot, bets);
      /** where each wallet's boosts on a contestant are reported: its first counted stake there */
      const boostNoteOn = new Map<string, { field: string; b: LiveBetRecord }>();
      /** each wallet's settled stakes, per contestant, for the payouts list */
      const mine = new Map<string, { addr: string; pick: number; stake: number; win: number; saved?: true }>();
      /** wallets with a stake that ran to the result (won or lost): they played the round */
      const played = new Set<string>();
      /** wallets with a stake left to retry: their round is counted once all of theirs are through */
      const waiting = new Set<string>();
      /** each wallet's first stake that ran to the result: the week the round counts in (a stake that
       *  was cancelled, voided or refunded doesn't place it) */
      const firstAt = new Map<string, number>();
      for (const [field, b0] of Object.entries(bets)) {
        const { addr, n } = parseField(field);
        if (boosts.undecided.has(addr)) {
          incomplete++;
          waiting.add(addr);
          continue;
        }
        let b = b0;
        try {
          if (!FINAL.has(b.status)) {
            b = await settleStake(r, game, slot, addr, n, b, boosts.groups.get(`${addr}:${b.pick}`)?.saved);
            await d.kv.hset(K.bets(game, slot), field, b);
          }
          if (b.status === "settled" || b.status === "refunded") {
            paid += b.win ?? 0;
            const gk = `${addr}:${b.pick}`;
            if (boosts.groups.has(gk) && !boostNoteOn.has(gk)) boostNoteOn.set(gk, { field, b });
            if (b.status === "settled") {
              // a stake from sPoints is on no board, so it doesn't place the round in a week either
              if (!b.sp) {
                played.add(addr);
                if (Number.isFinite(b.at)) firstAt.set(addr, Math.min(firstAt.get(addr) ?? Infinity, b.at));
              }
              const key = `${addr}:${b.pick}`;
              const row = mine.get(key) ?? { addr, pick: b.pick, stake: 0, win: 0 };
              row.stake += b.stake;
              row.win += b.win ?? 0;
              if (b.saved) row.saved = true;
              mine.set(key, row);
            }
          }
        } catch (e) {
          incomplete++;
          waiting.add(addr);
          d.log(`[live] settle ${game} round ${slot} ${field} failed; will retry`, e);
        }
      }
      const users = await usersOf([...mine.values()].map((row) => row.addr));
      for (const row of mine.values()) payouts.push({ name: shortAddr(row.addr), ...userOf(users, row.addr), bot: false, pick: row.pick, stake: row.stake, win: row.win, ...(row.saved ? { saved: true as const } : {}) });
      // the boosts: back in full on a winner (or a second chance, or a refunded round), else spent
      for (const [key, g] of boosts.groups) {
        if (boosts.undecided.has(g.addr)) continue;
        try {
          const at = boostNoteOn.get(key);
          const boost = await closeBoosts(game, slot, g, g.pick === r.winner || g.saved || at?.b.status === "refunded");
          if (at && !at.b.boost) await d.kv.hset(K.bets(game, slot), at.field, { ...at.b, boost });
        } catch (e) {
          incomplete++;
          d.log(`[live] boosts of ${game} round ${slot} ${key} not closed; will retry`, e);
        }
      }
      // the weekly board's round count: once per wallet that played (idempotent per round), never
      // for a round that was all cancelled, voided or refunded; a failure is retried with the round
      if (countsAtSettle(r.info.lockAt))
        for (const addr of played)
          if (!waiting.has(addr))
            try {
              await d.points.countRound(addr, liveRoundId(game, slot), firstAt.get(addr) ?? r.info.lockAt);
            } catch (e) {
              incomplete++;
              d.log(`[live] round count for ${game} round ${slot} ${addr} failed; will retry`, e);
            }
      if (incomplete) return null;
      // players first: the house crowd never pushes one off the short list
      const all = [...payouts, ...botPayouts(r)].sort((a, b) => Number(a.bot) - Number(b.bot) || b.win - a.win || b.stake - a.stake);
      const done: Done = { slot, game, hash: r.hash, winner: r.winner, at: d.now(), bets: Object.keys(bets).length, paid, payouts: all.slice(0, 12) };
      await d.kv.set(K.done(game, slot), done, DONE_TTL);
      remember(done);
      await d.kv.hdel(K.open, roundKey(game, slot)).catch(() => {});
      return done;
    } finally {
      if (incomplete) await d.kv.del(K.lock(game, slot)).catch(() => {});
    }
  }

  /** settle anything recent that's due; cheap when it's all done (one read per slot per instance) */
  async function sweep(list: MineRef[]) {
    for (const { game, slot } of list) {
      if (doneSeen.has(roundKey(game, slot))) continue;
      try {
        await settleSlot(game, slot);
      } catch (e) {
        d.log(`[live] sweep ${game} round ${slot} failed`, e);
      }
    }
  }

  /** the wallets' public names, in one read; an empty map if that fails (the short addresses stand) */
  async function usersOf(addresses: string[]): Promise<Map<string, PublicName>> {
    const all = [...new Set(addresses)].sort();
    const out = new Map<string, PublicName>();
    if (!d.names || !all.length) return out;
    try {
      const found = await d.names(all);
      all.forEach((a, i) => found[i] && out.set(a, found[i]));
    } catch (e) {
      d.log("[live] names read failed", e);
    }
    return out;
  }
  const userOf = (users: ReadonlyMap<string, PublicName>, addr: string) => {
    const user = users.get(addr);
    return user ? { user } : {};
  };

  async function publicState(game: LiveGame, opts: { sweep: boolean } = { sweep: true }): Promise<LivePublic> {
    const now = d.now();
    const slot = slotAt(game, now);
    const r = await round(game, slot);
    if (opts.sweep) await sweep([slot - 2, slot - 1, slot].map((k) => ({ game, slot: k })));
    let bets: Record<string, LiveBetRecord> = {};
    try {
      // v0.6: during the show (stakes frozen) one read per instance serves every poll
      bets = await roundBets(game, slot, r);
    } catch (e) {
      d.log("[live] bettors read failed", e);
    }
    // v0.6: the fight's power boosts, read only while a fight with real stakes is on (a boost needs
    // a confirmed stake, so a round without one has none: a quiet round costs nothing extra)
    let boosts: LiveBoost[] = [];
    const users = await usersOf(Object.entries(bets).flatMap(([field, b]) => (SHOWN.has(b.status) ? [parseField(field).addr] : [])));
    if (isBoostGame(game) && now >= r.info.lockAt && now < settlesAt(r) && Object.values(bets).some((b) => BOOST_STAKE.has(b.status)))
      try {
        boosts = publicBoosts(await d.kv.hgetall<LiveBoostRecord>(K.boosts(game, slot)), now, users);
      } catch (e) {
        d.log("[live] boosts read failed", e);
      }
    // one row per wallet and contestant: its confirmed stakes added up, from the first one's time
    const rows = new Map<string, LiveBettor>();
    for (const [field, b] of Object.entries(bets)) {
      if (!SHOWN.has(b.status)) continue;
      const { addr } = parseField(field);
      const key = `${addr}:${b.pick}`;
      const row = rows.get(key) ?? { name: shortAddr(addr), ...userOf(users, addr), pick: b.pick, stake: 0, at: b.at - r.info.openAt };
      row.stake += b.stake;
      row.at = Math.min(row.at, b.at - r.info.openAt);
      rows.set(key, row);
    }
    const bettors = [...rows.values()].sort((a, b) => a.at - b.at);
    let previous: LivePublic["previous"] = null;
    const p = await round(game, slot - 1);
    if (now >= settlesAt(p)) previous = { slot: p.info, lineup: p.lineup, winner: p.winner, payouts: doneSeen.get(roundKey(game, slot - 1))?.payouts ?? [], ...(p.boost ? { boostSeal: p.boost } : {}) };
    // the boost seed: its hash from the open, itself only once the show (so every boost) is over
    const boostSeal: LiveBoostSeal | undefined = r.boost && { hash: r.boost.hash, seed: now >= settlesAt(r) ? r.boost.seed : null };
    return {
      now,
      slot: r.info,
      serverSeedHash: r.hash,
      lineup: r.lineup,
      bettors,
      bots: botBets(r.hash, r.lineup, r.info.slot),
      reveal:
        now >= r.info.lockAt
          ? { serverSeed: r.seed, serverSeedHash: r.hash, clientSeed: liveClientSeed(game, slot), nonce: slot, winner: r.winner, script: r.script, showMs: r.showMs }
          : null,
      results: now >= settlesAt(r) ? (doneSeen.get(roundKey(game, slot))?.payouts ?? null) : null,
      previous,
      upcoming: upcomingLocks(now, 4),
      boosts,
      ...(boostSeal ? { boostSeal } : {}),
    };
  }

  /** this wallet's stakes on a round, by stake number, each with the hash field it lives in (a pre-v4 record is stake 0, under the bare address) */
  async function stakesOf(game: LiveGame, slot: number, addr: string): Promise<Map<number, LiveBetRecord & { field: string }>> {
    const all = (await d.kv.hgetall<LiveBetRecord>(K.bets(game, slot))) ?? {};
    const out = new Map<number, LiveBetRecord & { field: string }>();
    for (const [field, b] of Object.entries(all)) {
      const p = parseField(field);
      if (p.addr === addr && Number.isInteger(p.n) && !out.has(p.n)) out.set(p.n, { ...b, n: p.n, field });
    }
    return out;
  }
  /** a stake as stored and sent (without the field it lives in) */
  const bare = ({ field: _field, ...b }: LiveBetRecord & { field?: string }): LiveBetRecord => (void _field, b);

  /**
   * Run `fn` holding the wallet's bet lock for the round (refused, not queued, if another request
   * holds it). The lock holds this request's own token: `fn` writes the round's stakes only through
   * `held.write` (fenced by the token, so nothing lands once the lock is gone), stops writing and
   * asking the ledger once it has held the lock for LIVE_BETS.lockBudgetMs, and the release deletes
   * the lock only while it is still this request's. A lock that only came back at or after
   * `lockAt` (a stalled SETNX) writes nothing, so every fenced write lands before
   * lockAt + lockSec: long before the round can settle.
   */
  async function underLock<T>(game: LiveGame, slot: number, addr: string, lockAt: number, fn: (held: Held) => Promise<T>): Promise<T> {
    const key = K.betLock(game, slot, addr);
    const token = `${d.now().toString(36)}.${randomHex(8)}`;
    // read before the SETNX is sent: its TTL starts when it lands, so the lock outlives since + lockSec
    const since = d.now();
    if (!(await d.kv.setnx(key, token, LIVE_BETS.lockSec))) throw busy();
    const late = d.now() >= lockAt;
    const alive = () => d.now() - since < LIVE_BETS.lockBudgetMs;
    const check = (fail: () => LiveBetError) => {
      if (!alive()) throw fail();
    };
    const held: Held = {
      alive,
      check,
      async write(field, value, fail, nx) {
        if (late) throw fail();
        check(fail);
        const res = await d.kv.hwriteIf(key, token, K.bets(game, slot), field, value, nx ? { nx: true } : undefined);
        if (res === "lost") throw fail();
        return res;
      },
    };
    try {
      return await fn(held);
    } finally {
      await d.kv.delIf(key, token).catch(() => {});
    }
  }

  /**
   * Take stake n's points (one immediate retry) and mark it placed; throws LiveBetError on a
   * refusal or an unknown answer. Its writes are fenced by the bet lock: a request that finds the
   * lock gone (or its budget spent) answers "pending" and leaves the stake to whoever holds the
   * lock now, to a retry with the same request id, or to settlement.
   */
  async function takeStake(held: Held, game: LiveGame, slot: number, addr: string, field: string, rec: LiveBetRecord, lockAt: number): Promise<LiveBetRecord> {
    const n = rec.n ?? 0;
    const ref = stakeRef(liveRoundId(game, slot), n);
    const reason = `game:${game}:${n === 0 ? "bet" : "add"}`;
    const debit = async () => {
      held.check(betPending);
      return d.points.debit(addr, rec.stake, reason, ref, { ...debitOpts(lockAt), at: rec.at, ...(rec.sp ? { sp: true } : {}) });
    };
    try {
      try {
        await debit();
      } catch (e) {
        if (e instanceof LiveBetError || d.points.isInsufficient(e)) throw e;
        // one immediate retry (idempotent per stake ref): a stake left "placing" is only decided at
        // settlement, after the result is public, when the bettor's balance (theirs to spend
        // meanwhile) decides whether the debit is taken or the stake is voided
        await debit();
      }
    } catch (e) {
      // the lock budget ran out before the ledger answered: the stake stays "placing"
      if (e instanceof LiveBetError) throw e;
      if (d.points.isInsufficient(e)) {
        // backed out only while the lock is still ours: a late delete could remove a stake that a
        // later request (a retry with the same id) has placed since
        await held.write(field, null, betPending);
        throw new LiveBetError(402, { code: "insufficient", error: `${shortOf(rec)} for that stake` });
      }
      // unknown: the stake stays "placing"; settlement retries the debit and keeps or voids it
      d.log(`[live] debit for ${game} round ${slot} ${field} failed; left placing`, e);
      // unfenced and idempotent: a stake that exists is always listed in /me, even one whose
      // request ran out of lock budget (settlement decides it; the bettor must see the result)
      await rememberMine(addr, rec);
      throw betPending();
    }
    const done: LiveBetRecord = { ...rec, status: "placed" };
    // fenced: never over a stake a later request has decided since (a cancel, say)
    await held.write(field, done, betPending);
    await rememberMine(addr, done);
    return done;
  }

  /**
   * Back a contestant on the game's open round, or add to a contestant you already back.
   * `req` (the client's id for this request) makes a retry finish the same stake instead of
   * adding another; without it (an old client) a repeat of your one and only stake is a retry.
   */
  async function placeBet(address: string, req: { game: unknown; slot: unknown; pick: unknown; stake: unknown; serverSeedHash: unknown; req?: unknown; sp?: unknown }): Promise<LiveBetResponse> {
    const addr = address.toLowerCase();
    const now = d.now();
    const { stake, pick, game } = req;
    if (!isLiveGame(game)) throw new LiveBetError(400, { code: "bad-request", error: "pick one of the live games" });
    const slot = slotAt(game, now);
    if (typeof stake !== "number" || !Number.isInteger(stake) || stake < MIN_BET || stake > MAX_BET || !(BET_STEPS as readonly number[]).includes(stake))
      throw new LiveBetError(400, { code: "bad-request", error: `stake must be one of ${BET_STEPS.join(", ")}` });
    if (req.slot !== slot) throw new LiveBetError(409, { code: "closed", error: "that round has closed. the next one is on." });
    const r = await round(game, slot);
    if (now >= r.info.lockAt - LIVE.serverGraceMs) throw new LiveBetError(409, { code: "closed", error: "bets are closed for this round." });
    if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= r.lineup.entrants.length)
      throw new LiveBetError(400, { code: "bad-request", error: "pick a contestant from the lineup" });
    if (typeof req.serverSeedHash !== "string" || req.serverSeedHash.toLowerCase() !== r.hash)
      throw new LiveBetError(409, { code: "stale", error: "the lineup changed. check the odds and bet again.", serverSeedHash: r.hash });
    if (req.req !== undefined && (typeof req.req !== "string" || !REQ_RE.test(req.req))) throw new LiveBetError(400, { code: "bad-request", error: "bad request id" });
    const reqId = req.req as string | undefined;
    const sp = req.sp === true;

    return underLock(game, slot, addr, r.info.lockAt, async (held) => {
      const mine = await stakesOf(game, slot, addr);
      // a retry: finish the stake it started (or answer with it)
      const again = reqId ? [...mine.values()].find((b) => b.req === reqId) : mine.size === 1 && !mine.get(0)?.req ? mine.get(0) : undefined;
      if (again) {
        if (again.pick !== pick || again.stake !== stake || !!again.sp !== sp) throw new LiveBetError(409, { code: "already", error: "that request was already used for another bet." });
        if (again.status === "void") throw new LiveBetError(402, { code: "insufficient", error: `${shortOf(again)} for that stake` });
        if (again.status !== "placing") return { bet: bare(again), ...(await purseOrNull(addr)) };
        if (d.now() >= r.info.lockAt) throw new LiveBetError(409, { code: "closed", error: "bets are closed for this round." });
        return { bet: await takeStake(held, game, slot, addr, again.field, bare(again), r.info.lockAt), ...(await purseOrNull(addr)) };
      }
      if (!reqId && mine.size) throw new LiveBetError(409, { code: "already", error: "you already have a bet on this round. refresh to add to it." });
      // the limits: contestants backed, points on one contestant, stakes a round
      const holding = [...mine.values()].filter((b) => LIVE_STAKE.has(b.status));
      const picks = new Set(holding.map((b) => b.pick));
      if (!picks.has(pick) && picks.size >= LIVE_BETS.maxPicks) throw new LiveBetError(409, { code: "limit", error: `you can back up to ${LIVE_BETS.maxPicks} in a round. add to one you already back.` });
      const onPick = holding.filter((b) => b.pick === pick).reduce((a, b) => a + b.stake, 0);
      if (onPick + stake > LIVE_BETS.maxPerPick) throw new LiveBetError(409, { code: "limit", error: `that's over ${LIVE_BETS.maxPerPick} on one pick (you have ${onPick} on it).` });
      if (mine.size >= LIVE_BETS.maxStakes) throw new LiveBetError(409, { code: "limit", error: "that's the most bets one wallet can place on a round." });
      let n = mine.size ? Math.max(...mine.keys()) + 1 : 0;
      const rec0 = (k: number): LiveBetRecord => ({ slot, game, hash: r.hash, n: k, pick, stake, at: d.now(), status: "placing", ...(reqId ? { req: reqId } : {}), ...(sp ? { sp: true as const } : {}) });
      // the cron's to-do list, written before the stake so a stake can never exist off the list (a
      // listed round with no stake left, say a refused one, is cleared by the cron). It isn't
      // fenced (another slot): an entry that lands late only gives the cron a round to look at
      held.check(busy);
      await d.kv.hset(K.open, roundKey(game, slot), now);
      // checked again right before the stake is written: a request that stalled must not write a
      // bet after the lock (the seed is public from then on, and a bet written after settlement
      // would never settle)
      if (d.now() >= r.info.lockAt) throw new LiveBetError(409, { code: "closed", error: "bets are closed for this round." });
      let rec = rec0(n);
      // HSETNX fenced by the lock: a request whose lock has gone creates nothing (so two requests
      // with one id can't both create a stake); a number already taken moves on to the next
      while ((await held.write(fieldOf(addr, n), rec, busy, true)) === "exists") {
        if (n > LIVE_BETS.maxStakes + 20) throw new LiveBetError(409, { code: "busy", error: "too many bets at once. try again." });
        rec = rec0(++n);
      }
      // listed in /me as soon as it exists (unfenced, idempotent): whatever happens to this
      // request from here, the stake and its result show for the bettor
      await rememberMine(addr, rec);
      if (!mine.size) await d.kv.expire(K.bets(game, slot), BETS_TTL).catch(() => {});
      return { bet: await takeStake(held, game, slot, addr, fieldOf(addr, n), rec, r.info.lockAt), ...(await purseOrNull(addr)) };
    });
  }

  /**
   * Cancel one of your stakes on the open round: within LIVE_BETS.cancelMs of placing it, and not
   * in the last LIVE_BETS.serverCancelCutoffMs before the lock. Idempotent: cancelling a cancelled
   * stake answers with it. The "cancelling" mark is written (before the lock) before the refund;
   * a refund that doesn't answer is paid by settlement.
   */
  async function cancelBet(address: string, req: { game: unknown; slot: unknown; n: unknown }): Promise<LiveCancelResponse> {
    const addr = address.toLowerCase();
    const now = d.now();
    const { game, n } = req;
    if (!isLiveGame(game)) throw new LiveBetError(400, { code: "bad-request", error: "pick one of the live games" });
    const slot = slotAt(game, now);
    if (req.slot !== slot) throw new LiveBetError(409, { code: "too-late", error: "that round has closed." });
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 999) throw new LiveBetError(400, { code: "bad-request", error: "which bet?" });
    const info = slotInfo(game, slot);
    const cutoff = info.lockAt - LIVE_BETS.serverCancelCutoffMs;
    if (now >= cutoff) throw new LiveBetError(409, { code: "too-late", error: "too close to the off to cancel." });
    return underLock(game, slot, addr, info.lockAt, async (held) => {
      const found = (await stakesOf(game, slot, addr)).get(n);
      if (!found) throw new LiveBetError(404, { code: "bad-request", error: "no such bet." });
      const at = found.field;
      let b = bare(found);
      if (b.status === "cancelled") return { bet: b, ...(await purseOrNull(addr)) };
      if (b.status === "placing") throw new LiveBetError(409, { code: "pending", error: "that bet is still being confirmed. try again in a second." });
      if (b.status !== "placed" && b.status !== "cancelling") throw new LiveBetError(409, { code: "too-late", error: "that bet can't be cancelled." });
      if (b.status === "placed") {
        if (now > b.at + LIVE_BETS.cancelMs + LIVE_BETS.cancelGraceMs) throw new LiveBetError(409, { code: "too-late", error: "the cancel window for that bet has passed." });
        // decided here, before the lock: the mark is written only while the round is still open
        if (d.now() >= cutoff) throw new LiveBetError(409, { code: "too-late", error: "too close to the off to cancel." });
        b = { ...b, status: "cancelling" };
        // fenced: a request that lost its lock changes nothing (and is told to try again)
        await held.write(at, b, busy);
      }
      // the mark is down: from here a request past its budget leaves the refund to settlement
      held.check(cancelPending);
      try {
        await d.points.credit(addr, b.stake, `game:${game}:cancel`, `${stakeRef(liveRoundId(game, slot), n)}:cancel`, handBack(b, b.at));
      } catch (e) {
        d.log(`[live] cancel refund for ${game} round ${slot} ${at} failed; settlement pays it`, e);
        throw cancelPending();
      }
      b = { ...b, status: "cancelled" };
      await held.write(at, b, cancelPending);
      return { bet: b, ...(await purseOrNull(addr)) };
    });
  }

  /* ── v0.6: the fight power boost (live/boost.ts; docs/v0.6/boost.md) ─────────────────────────
   * Visual and social only. Nothing below reads or writes the round's settlement, payouts or
   * results, writes its stakes, or counts a played round: a boost lives in the round's boosts hash
   * (never the bets hash settlement walks) and its debit is a game spend (`countRound: false`, and
   * its reason never ends in ":bet"). The fight it powers up was fixed by the seed before the bell. */

  const boostBusy = () => new LiveBetError(409, { code: "busy", error: "your last boost is still going through. try again in a moment." });
  const boostPending = () => new LiveBetError(503, { code: "pending", error: "couldn't confirm your boost yet. try again: you won't be charged twice." });
  const boostClosed = () => new LiveBetError(409, { code: "closed", error: "boosts are closed: the fight is nearly over." });

  /** what a request can do while it holds a wallet's boost lock on a round */
  type BoostHeld = {
    check(fail: () => LiveBetError): void;
    /** a write to the round's boosts hash, fenced by the lock (null deletes; `nx` only if absent) */
    write(field: string, value: LiveBoostRecord | null, fail: () => LiveBetError, nx?: boolean): Promise<"ok" | "exists">;
  };

  /**
   * Run `fn` holding the wallet's boost lock for the round (refused, not queued, if another request
   * holds it): the bet lock's pattern (underLock) on the boosts hash. Writes go through `held.write`
   * (fenced by this request's token), stop once the lock has been held LIVE_BETS.lockBudgetMs, and
   * the release deletes the lock only while it is still this request's.
   */
  async function underBoostLock<T>(game: BoostGame, slot: number, addr: string, fn: (held: BoostHeld) => Promise<T>): Promise<T> {
    const key = K.boostLock(game, slot, addr);
    const token = `${d.now().toString(36)}.${randomHex(8)}`;
    const since = d.now();
    if (!(await d.kv.setnx(key, token, LIVE_BETS.lockSec))) throw boostBusy();
    const check = (fail: () => LiveBetError) => {
      if (d.now() - since >= LIVE_BETS.lockBudgetMs) throw fail();
    };
    const held: BoostHeld = {
      check,
      async write(field, value, fail, nx) {
        check(fail);
        const res = await d.kv.hwriteIf(key, token, K.boosts(game, slot), field, value, nx ? { nx: true } : undefined);
        if (res === "lost") throw fail();
        return res;
      },
    };
    try {
      return await fn(held);
    } finally {
      await d.kv.delIf(key, token).catch(() => {});
    }
  }

  /**
   * Buy a power boost for a fighter you back, while its fight is on: { game, slot, pick, requestId,
   * cost? } (`cost`: the price you were shown; refused with the new one if it's gone up).
   *
   * Rules: a fight game; from the bell until BOOST.closeBeforeEndMs before the show ends; you hold
   * a confirmed stake on that fighter in that round; cost = boostCost(pot, own) (the round's
   * confirmed real stakes, all wallets; yours on that fighter); at most BOOST.maxPerRound a wallet a
   * round; idempotent on requestId (its ledger ref).
   *
   * A boost is written "pending" before its debit and "on" after it. A refused debit deletes it; a
   * debit that doesn't answer (after one immediate retry) leaves it pending and answers "pending":
   * a retry with the same id finishes it (the debit is idempotent per request id: never charged
   * twice). A pending boost already shows (a boost that was paid for must never go unseen). A retry
   * that only lands after the window keeps a debit taken in time and hands a fresh one straight back.
   */
  async function boost(address: string, req: { game: unknown; slot: unknown; pick: unknown; requestId: unknown; cost?: unknown; sp?: unknown }): Promise<LiveBoostResponse> {
    const addr = address.toLowerCase();
    const { game, pick, requestId } = req;
    if (!isBoostGame(game)) throw new LiveBetError(400, { code: "bad-request", error: "boosts are for the live fights" });
    if (typeof requestId !== "string" || !BOOST_REQ_RE.test(requestId)) throw new LiveBetError(400, { code: "bad-request", error: "bad request id" });
    const quoted = req.cost;
    const sp = req.sp === true;
    if (quoted !== undefined && (typeof quoted !== "number" || !Number.isSafeInteger(quoted) || quoted <= 0)) throw new LiveBetError(400, { code: "bad-request", error: "bad price" });
    const current = slotAt(game, d.now());
    const slot = req.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || (slot !== current && slot !== current - 1)) throw new LiveBetError(409, { code: "closed", error: "that fight is over." });
    const r = await round(game, slot);
    if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= r.lineup.entrants.length)
      throw new LiveBetError(400, { code: "bad-request", error: "pick the red or the blue corner" });
    const win = boostWindow(r.info.lockAt, r.showMs);
    if (d.now() < win.from) throw new LiveBetError(409, { code: "closed", error: "boosts open when the fight starts." });
    const ref = boostRef(game, slot, requestId);
    const reason = boostReason(game);

    return underBoostLock(game, slot, addr, async (held) => {
      const all = (await d.kv.hgetall<LiveBoostRecord>(K.boosts(game, slot))) ?? {};
      const mine = Object.entries(all).filter(([f]) => boostFieldOwner(f) === addr);

      /** take the boost's points (one immediate retry: idempotent per request id) and mark it on */
      const pay = async (field: string, rec: LiveBoostRecord, betAt: number): Promise<LiveBoostResponse> => {
        const debit = () => {
          held.check(boostPending);
          return d.points.debit(addr, rec.cost, reason, ref, { countRound: false, at: betAt, ...(rec.sp ? { sp: true } : {}) });
        };
        let rcpt: unknown;
        try {
          try {
            rcpt = await debit();
          } catch (e) {
            if (e instanceof LiveBetError || d.points.isInsufficient(e)) throw e;
            rcpt = await debit();
          }
        } catch (e) {
          // the lock budget ran out before the ledger answered: the boost stays pending
          if (e instanceof LiveBetError) throw e;
          if (d.points.isInsufficient(e)) {
            await held.write(field, null, boostPending);
            throw new LiveBetError(402, { code: "insufficient", error: `${shortOf(rec)}: a boost costs ${rec.cost.toLocaleString("en-US")}.`, cost: rec.cost });
          }
          d.log(`[live] boost debit for ${game} round ${slot} ${field} failed; left pending`, e);
          throw boostPending();
        }
        // a retry after the window: a debit the ledger took in time stands (a duplicate carries the
        // original entry's time); one taken only now goes straight back and the boost is dropped
        const ts = (rcpt as { entry?: { ts?: unknown } } | null | undefined)?.entry?.ts;
        const at = typeof ts === "number" ? ts : d.now();
        if (at >= win.to + (r.boost ? BOOST_BACK.lateMs : LIVE_BETS.lockBudgetMs)) {
          try {
            await d.points.credit(addr, rec.cost, reason, `${ref}:void`, handBack(rec, betAt));
          } catch (e) {
            d.log(`[live] late boost refund for ${game} round ${slot} ${field} failed; a retry pays it`, e);
            throw boostPending();
          }
          await held.write(field, null, boostPending);
          throw boostClosed();
        }
        const on: LiveBoostRecord = { ...rec, status: "on" };
        await held.write(field, on, boostPending);
        const bal = (rcpt as { balance?: unknown } | null | undefined)?.balance;
        return { boost: { name: on.name, pick: on.pick, at: on.at, cost: on.cost }, ...(rec.sp ? { balance: null, sPoints: typeof bal === "number" ? bal : null } : { balance: typeof bal === "number" ? bal : null }), boosts: publicBoosts({ ...all, [field]: on }, d.now()) };
      };

      // a retry: answer with the boost it bought, or finish paying for it
      const again = mine.find(([, b]) => b.req === requestId);
      if (again) {
        const [field, b] = again;
        if (b.pick !== pick || !!b.sp !== sp) throw new LiveBetError(409, { code: "already", error: "that request was already used for another boost." });
        if (b.status === "void") throw boostClosed();
        if (b.status !== "pending") return { boost: { name: b.name, pick: b.pick, at: b.at, cost: b.cost }, balance: null, boosts: publicBoosts(all, d.now()) };
        return pay(field, b, betTime(await roundBets(game, slot, r), addr, pick, b.at));
      }
      if (d.now() >= win.to) throw boostClosed();
      if (mine.length >= BOOST.maxPerRound) throw new LiveBetError(409, { code: "limit", error: `that's the most boosts one wallet can buy in a fight (${BOOST.maxPerRound}).` });
      const bets = await roundBets(game, slot, r);
      const { pot, own } = potAndOwn(bets, addr, pick);
      const who = r.lineup.entrants[pick]?.name ?? `the ${cornerOf(pick).toLowerCase()} corner`;
      if (own <= 0) throw new LiveBetError(403, { code: "no-stake", error: `only bettors can boost: you need a bet on ${who} this fight.` });
      const cost = boostCost(pot, own);
      if (typeof quoted === "number" && cost > quoted)
        throw new LiveBetError(409, { code: "price", error: `a boost costs ${cost.toLocaleString("en-US")} now (more bets landed). check it and boost again.`, cost });
      const taken = new Set(mine.map(([f]) => f));
      let k = 0;
      while (taken.has(boostField(addr, k))) k++;
      const field = boostField(addr, k);
      const rec: LiveBoostRecord = { name: boostName(addr), pick, at: d.now(), cost, req: requestId, status: "pending", ...(sp ? { sp: true as const } : {}) };
      // checked again right before the write: a request that stalled must not buy a boost after the window
      if (d.now() >= win.to) throw boostClosed();
      if ((await held.write(field, rec, boostBusy, true)) === "exists") throw boostBusy();
      if (!Object.keys(all).length) await d.kv.expire(K.boosts(game, slot), r.boost ? BOOST_BACK.ttlSec : BOOST.ttlSec).catch(() => {});
      return pay(field, rec, betTime(bets, addr, pick, rec.at));
    });
  }

  async function rememberMine(addr: string, rec: LiveBetRecord) {
    try {
      const list = (await d.kv.get<MineRef[]>(K.mine(addr))) ?? [];
      if (list.some((x) => x.slot === rec.slot && x.game === rec.game)) return;
      await d.kv.set(K.mine(addr), [{ game: rec.game, slot: rec.slot }, ...list].slice(0, MINE_KEEP), MINE_TTL);
    } catch (e) {
      d.log("[live] could not index bet", e);
    }
  }

  /** your balance and your recent live stakes (newest round first); settles any of them that are due */
  async function mine(address: string): Promise<LiveMine> {
    const addr = address.toLowerCase();
    // one round per game can be open at once: the three newest rounds cover them
    const list = ((await d.kv.get<MineRef[]>(K.mine(addr))) ?? []).filter((x) => isLiveGame(x.game)).slice(0, 3);
    const bets: LiveBetRecord[] = [];
    for (const { game, slot } of list) {
      let stakes = await stakesOf(game, slot, addr);
      if ([...stakes.values()].some((b) => !FINAL.has(b.status))) {
        const r = await round(game, slot);
        if (d.now() >= settlesAt(r)) {
          await settleSlot(game, slot).catch((e) => d.log(`[live] settle on read failed`, e));
          stakes = await stakesOf(game, slot, addr);
        }
      }
      bets.push(...[...stakes.values()].sort((a, b) => (a.n ?? 0) - (b.n ?? 0)).map(bare));
    }
    return { now: d.now(), ...(await purse(addr)), bets };
  }

  /**
   * The daily backstop: settle every round that took a real bet and hasn't settled (the to-do list
   * the bets themselves write), plus each game's last `n` rounds as a net under the list.
   */
  async function sweepRecent(n: number) {
    const todo = new Map<string, MineRef>();
    const listed = (await d.kv.hgetall<number>(K.open).catch(() => null)) ?? {};
    for (const key of Object.keys(listed)) {
      const [game, slot] = [key.slice(0, key.lastIndexOf(":")), Number(key.slice(key.lastIndexOf(":") + 1))];
      if (isLiveGame(game) && Number.isInteger(slot)) todo.set(key, { game, slot });
    }
    for (const game of LIVE_GAMES) {
      const s = slotAt(game, d.now());
      for (let k = n; k >= 0; k--) todo.set(roundKey(game, s - k), { game, slot: s - k });
    }
    await sweep([...todo.values()]);
    // cross off the listed rounds that are final now (an empty one never touches the list itself)
    let cleared = 0;
    for (const key of Object.keys(listed))
      if (doneSeen.has(key) || !todo.has(key)) {
        await d.kv.hdel(K.open, key).catch(() => {});
        cleared++;
      }
    return { checked: todo.size, listed: Object.keys(listed).length, cleared };
  }

  /* ── the form guide: computed from the seeds alone (no storage), cached per instance ── */
  const past = new Map<string, Promise<PastRound>>();
  function pastRound(game: LiveGame, slot: number): Promise<PastRound> {
    const key = roundKey(game, slot);
    let p = past.get(key);
    if (!p) {
      p = (async () => {
        const info = slotInfo(game, slot);
        const seed = await d.seed(game, slot);
        const hash = await sha256Hex(seed);
        const lineup = liveLineup(game, slot, hash);
        const clientSeed = liveClientSeed(game, slot);
        const winner = await winnerFor(game, lineup, seed, clientSeed, slot);
        const script = (await scriptFor(game, lineup, winner, seed, clientSeed, slot, liveScriptVersion(game, slot))) as Script;
        return summarize(game, slot, info.lockAt, lineup, winner, script);
      })();
      p.catch(() => past.delete(key));
      past.set(key, p);
      // ~ a guide's window for each game, plus room for the next few rounds
      if (past.size > LIVE_GAMES.length * (FORM_WINDOW + 8)) past.delete(past.keys().next().value!);
    }
    return p;
  }
  const guides = new Map<string, Promise<FormGuide>>();
  /**
   * The form guide for one of the game's rounds. Only rounds whose results are public (locked
   * before `slot`'s round opened) are read, so the round open now (or an earlier one) is the
   * latest anyone can ask about.
   */
  function form(game: LiveGame, slot: number): Promise<FormGuide> {
    if (slot > slotAt(game, d.now())) throw new LiveBetError(400, { code: "bad-request", error: "that round hasn't opened yet" });
    const key = roundKey(game, slot);
    let g = guides.get(key);
    if (!g) {
      g = (async () => {
        const r = await round(game, slot);
        const rows: PastRound[] = [];
        for (let k = slot - FORM_WINDOW; k < slot; k++) if (k >= 0) rows.push(await pastRound(game, k));
        return formGuide(game, slot, r.info.lockAt, r.lineup, rows);
      })();
      g.catch(() => guides.delete(key));
      guides.set(key, g);
      if (guides.size > 12) guides.delete(guides.keys().next().value!);
    }
    return g;
  }

  return { publicState, placeBet, cancelBet, mine, settleSlot, sweepRecent, round, form, boost };
}

export type LiveArena = ReturnType<typeof liveArena>;
