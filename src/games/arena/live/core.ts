/**
 * The live arena's server logic, with its storage, points and seed injected so the sim can run it
 * against an in-memory store (src/games/arena/sim/live.ts). Wired for real in ./server.ts.
 *
 * Money safety:
 *  - one bet per wallet per round: the bet is a hash field written with HSETNX before any points
 *    move, so two concurrent requests can't both bet;
 *  - the stake debit and the win credit are idempotent per (wallet, round id) in the Points ledger,
 *    so a retried bet, a retried settlement, or two settlements racing can never double-charge or
 *    double-pay;
 *  - a bet whose debit didn't answer stays "placing"; settlement retries the (idempotent) debit and
 *    either honours the bet or voids it, so a timeout can't take a stake without a bet;
 *  - settlement runs only after the show has ended (lockAt + show length), under a short lock; a
 *    round is marked done only when every bet in it reached a final state; anything left over is
 *    retried by the next caller (any viewer, the bettor, the daily cron);
 *  - each bet stores the commitment it was placed against; if the revealed seed doesn't match it
 *    (a rotated secret), the stake is returned and the mismatch is logged, never guessed.
 */
import { BET_STEPS, MAX_BET, MIN_BET, type ArenaGameId } from "../config";
import { lineupFor, settle, type Lineup, type Script } from "../engine";
import { scriptFor, sha256Hex, winnerFor } from "../fair";
import { showDuration } from "../ui/timeline";
import { LIVE, botBets, liveClientSeed, liveRoundId, shortAddr, slotAt, slotInfo, type SlotInfo } from "./schedule";
import type { LiveBetRecord, LiveBetResponse, LiveError, LiveMine, LivePayout, LivePublic } from "./types";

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
};

export type LiveDeps = {
  kv: LiveKV;
  points: {
    debit(address: string, amount: number, reason: string, refId: string): Promise<unknown>;
    credit(address: string, amount: number, reason: string, refId: string): Promise<unknown>;
    getBalance(address: string): Promise<number>;
    isInsufficient(e: unknown): boolean;
  };
  /** the slot's server seed (hex); deterministic per slot, secret until the lock */
  seed(slot: number): Promise<string>;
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
  bets: (slot: number) => `live:bets:${slot}`,
  done: (slot: number) => `live:done:${slot}`,
  lock: (slot: number) => `live:settling:${slot}`,
  mine: (addr: string) => `live:mine:${addr}`,
};

type Round = { info: SlotInfo; seed: string; hash: string; lineup: Lineup; winner: number; script: Script; showMs: number };
type Done = { slot: number; game: ArenaGameId; hash: string; winner: number; at: number; bets: number; paid: number; payouts: LivePayout[] };

const FINAL = new Set(["void", "settled", "refunded"]);

export function liveArena(d: LiveDeps) {
  const rounds = new Map<number, Promise<Round>>();
  /** rounds this instance has seen settled (saves a read per request) */
  const doneSeen = new Map<number, Done>();
  const remember = (done: Done) => {
    doneSeen.set(done.slot, done);
    if (doneSeen.size > 400) doneSeen.delete(Math.min(...doneSeen.keys()));
  };

  function round(slot: number): Promise<Round> {
    let r = rounds.get(slot);
    if (!r) {
      r = (async () => {
        const info = slotInfo(slot);
        const seed = await d.seed(slot);
        const hash = await sha256Hex(seed);
        const lineup = lineupFor(info.game, hash);
        const clientSeed = liveClientSeed(slot);
        const winner = await winnerFor(info.game, lineup, seed, clientSeed, slot);
        const script = await scriptFor(info.game, lineup, winner, seed, clientSeed, slot);
        return { info, seed, hash, lineup, winner, script, showMs: Math.ceil(showDuration(script)) };
      })();
      r.catch(() => rounds.delete(slot));
      rounds.set(slot, r);
      if (rounds.size > 12) rounds.delete(Math.min(...rounds.keys()));
    }
    return r;
  }

  const settlesAt = (r: Round) => r.info.lockAt + r.showMs;
  const botPayouts = (r: Round): LivePayout[] =>
    botBets(r.hash, r.lineup)
      .map((bb) => ({ name: bb.name, bot: true, pick: bb.pick, stake: bb.stake, win: settle(r.lineup, bb.pick, bb.stake, r.winner).win }))
      .sort((a, b) => b.win - a.win || b.stake - a.stake);

  /**
   * Pay out one round. Safe to call any number of times from anywhere: returns the round's
   * summary once every bet is final, null while it's too early, busy, or something is left to retry.
   */
  async function settleSlot(slot: number): Promise<Done | null> {
    const r = await round(slot);
    if (d.now() < settlesAt(r)) return null;
    // most rounds have no real bets: one read settles that (no bets can arrive after the lock),
    // remembered on this instance only, so an empty round costs one command per instance
    const any = await d.kv.hgetall<LiveBetRecord>(K.bets(slot));
    if (!any) {
      const empty: Done = { slot, game: r.info.game, hash: r.hash, winner: r.winner, at: d.now(), bets: 0, paid: 0, payouts: botPayouts(r) };
      remember(empty);
      return empty;
    }
    const prior = await d.kv.get<Done>(K.done(slot));
    if (prior) {
      remember(prior);
      return prior;
    }
    if (!(await d.kv.setnx(K.lock(slot), d.now(), LOCK_SEC))) return null;
    const { game } = r.info;
    const roundId = liveRoundId(slot, game);
    let incomplete = 0;
    let paid = 0;
    const payouts: LivePayout[] = [];
    try {
      const bets = (await d.kv.hgetall<LiveBetRecord>(K.bets(slot))) ?? {};
      for (const [addr, b0] of Object.entries(bets)) {
        let b = b0;
        try {
          if (!FINAL.has(b.status)) {
            if (b.status === "placing") {
              // the bet's debit never answered: retry it (idempotent). Taken → the bet stands.
              try {
                await d.points.debit(addr, b.stake, `game:${game}:bet`, roundId);
                b = { ...b, status: "placed" };
              } catch (e) {
                if (!d.points.isInsufficient(e)) throw e;
                b = { ...b, status: "void" };
              }
            }
            if (b.status === "placed") {
              if (b.hash !== r.hash) {
                d.log(`[live] settlement mismatch: slot ${slot} bet hash ${b.hash} != revealed ${r.hash}; refunding ${addr}`);
                await d.points.credit(addr, b.stake, `game:${game}:win`, `${roundId}:refund`);
                b = { ...b, status: "refunded", win: b.stake };
              } else {
                const s = settle(r.lineup, b.pick, b.stake, r.winner);
                if (s.win > 0) await d.points.credit(addr, s.win, `game:${game}:win`, roundId);
                b = { ...b, status: "settled", win: s.win };
              }
            }
            await d.kv.hset(K.bets(slot), addr, b);
          }
          if (b.status === "settled" || b.status === "refunded") {
            paid += b.win ?? 0;
            if (b.status === "settled") payouts.push({ name: shortAddr(addr), bot: false, pick: b.pick, stake: b.stake, win: b.win ?? 0 });
          }
        } catch (e) {
          incomplete++;
          d.log(`[live] settle slot ${slot} ${addr} failed; will retry`, e);
        }
      }
      if (incomplete) return null;
      const all = [...payouts, ...botPayouts(r)].sort((a, b) => b.win - a.win || b.stake - a.stake);
      const done: Done = { slot, game, hash: r.hash, winner: r.winner, at: d.now(), bets: Object.keys(bets).length, paid, payouts: all.slice(0, 12) };
      await d.kv.set(K.done(slot), done, DONE_TTL);
      remember(done);
      return done;
    } finally {
      if (incomplete) await d.kv.del(K.lock(slot)).catch(() => {});
    }
  }

  /** settle anything recent that's due; cheap when it's all done (one read per slot per instance) */
  async function sweep(slots: number[]) {
    for (const s of slots) {
      if (doneSeen.has(s)) continue;
      try {
        await settleSlot(s);
      } catch (e) {
        d.log(`[live] sweep slot ${s} failed`, e);
      }
    }
  }

  async function publicState(opts: { sweep: boolean } = { sweep: true }): Promise<LivePublic> {
    const now = d.now();
    const slot = slotAt(now);
    const r = await round(slot);
    if (opts.sweep) await sweep([slot - 2, slot - 1, slot]);
    let bets: Record<string, LiveBetRecord> = {};
    try {
      bets = (await d.kv.hgetall<LiveBetRecord>(K.bets(slot))) ?? {};
    } catch (e) {
      d.log("[live] bettors read failed", e);
    }
    const bettors = Object.entries(bets)
      .filter(([, b]) => b.status !== "void" && b.status !== "placing")
      .map(([a, b]) => ({ name: shortAddr(a), pick: b.pick, stake: b.stake, at: b.at - r.info.openAt }))
      .sort((a, b) => a.at - b.at);
    let previous: LivePublic["previous"] = null;
    const p = await round(slot - 1);
    if (now >= settlesAt(p)) previous = { slot: p.info, lineup: p.lineup, winner: p.winner, payouts: doneSeen.get(slot - 1)?.payouts ?? [] };
    return {
      now,
      slot: r.info,
      serverSeedHash: r.hash,
      lineup: r.lineup,
      bettors,
      bots: botBets(r.hash, r.lineup),
      reveal:
        now >= r.info.lockAt
          ? { serverSeed: r.seed, serverSeedHash: r.hash, clientSeed: liveClientSeed(slot), nonce: slot, winner: r.winner, script: r.script, showMs: r.showMs }
          : null,
      results: now >= settlesAt(r) ? (doneSeen.get(slot)?.payouts ?? null) : null,
      previous,
      upcoming: [1, 2, 3].map((k) => slotInfo(slot + k)),
    };
  }

  async function placeBet(address: string, req: { slot: unknown; pick: unknown; stake: unknown; serverSeedHash: unknown }): Promise<LiveBetResponse> {
    const addr = address.toLowerCase();
    const now = d.now();
    const slot = slotAt(now);
    const { stake, pick } = req;
    if (typeof stake !== "number" || !Number.isInteger(stake) || stake < MIN_BET || stake > MAX_BET || !(BET_STEPS as readonly number[]).includes(stake))
      throw new LiveBetError(400, { code: "bad-request", error: `stake must be one of ${BET_STEPS.join(", ")}` });
    if (req.slot !== slot) throw new LiveBetError(409, { code: "closed", error: "that round has closed. the next one is on." });
    const r = await round(slot);
    if (now >= r.info.lockAt - LIVE.serverGraceMs) throw new LiveBetError(409, { code: "closed", error: "bets are closed for this round." });
    if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= r.lineup.entrants.length)
      throw new LiveBetError(400, { code: "bad-request", error: "pick a contestant from the lineup" });
    if (typeof req.serverSeedHash !== "string" || req.serverSeedHash.toLowerCase() !== r.hash)
      throw new LiveBetError(409, { code: "stale", error: "the lineup changed. check the odds and bet again.", serverSeedHash: r.hash });

    const { game } = r.info;
    const roundId = liveRoundId(slot, game);
    let rec: LiveBetRecord = { slot, game, hash: r.hash, pick, stake, at: now, status: "placing" };
    if (!(await d.kv.hsetnx(K.bets(slot), addr, rec))) {
      const had = await d.kv.hget<LiveBetRecord>(K.bets(slot), addr);
      // the same bet sent twice (a retry): finish it rather than refuse it
      if (!had || had.pick !== pick || had.stake !== stake) throw new LiveBetError(409, { code: "already", error: "you already have a bet on this round." });
      if (had.status === "void") throw new LiveBetError(402, { code: "insufficient", error: "not enough points for that stake" });
      rec = had;
      if (rec.status !== "placing") return { bet: rec, balance: await d.points.getBalance(addr).catch(() => null) };
    } else {
      await d.kv.expire(K.bets(slot), BETS_TTL).catch(() => {});
    }
    try {
      await d.points.debit(addr, stake, `game:${game}:bet`, roundId);
    } catch (e) {
      if (d.points.isInsufficient(e)) {
        await d.kv.hdel(K.bets(slot), addr);
        throw new LiveBetError(402, { code: "insufficient", error: "not enough points for that stake" });
      }
      // unknown: the bet stays "placing"; settlement retries the debit and keeps or voids it
      d.log(`[live] debit for slot ${slot} ${addr} failed; left placing`, e);
      await rememberMine(addr, rec);
      throw new LiveBetError(503, { code: "pending", error: "couldn't confirm your bet yet. it will settle or cancel on its own; you won't be charged twice." });
    }
    rec = { ...rec, status: "placed" };
    await d.kv.hset(K.bets(slot), addr, rec);
    await rememberMine(addr, rec);
    return { bet: rec, balance: await d.points.getBalance(addr).catch(() => null) };
  }

  async function rememberMine(addr: string, rec: LiveBetRecord) {
    try {
      const list = (await d.kv.get<{ slot: number }[]>(K.mine(addr))) ?? [];
      if (list.some((x) => x.slot === rec.slot)) return;
      await d.kv.set(K.mine(addr), [{ slot: rec.slot }, ...list].slice(0, MINE_KEEP), MINE_TTL);
    } catch (e) {
      d.log("[live] could not index bet", e);
    }
  }

  /** your balance and your recent live bets; settles any of them that are due */
  async function mine(address: string): Promise<LiveMine> {
    const addr = address.toLowerCase();
    const list = ((await d.kv.get<{ slot: number }[]>(K.mine(addr))) ?? []).slice(0, 3);
    const bets: LiveBetRecord[] = [];
    for (const { slot } of list) {
      let b = await d.kv.hget<LiveBetRecord>(K.bets(slot), addr);
      if (b && !FINAL.has(b.status)) {
        const r = await round(slot);
        if (d.now() >= settlesAt(r)) {
          await settleSlot(slot).catch((e) => d.log(`[live] settle on read failed`, e));
          b = (await d.kv.hget<LiveBetRecord>(K.bets(slot), addr)) ?? b;
        }
      }
      if (b) bets.push(b);
    }
    return { now: d.now(), balance: await d.points.getBalance(addr), bets };
  }

  /** the daily backstop: settle the last `n` slots */
  async function sweepRecent(n: number) {
    const s = slotAt(d.now());
    const slots: number[] = [];
    for (let k = n; k >= 0; k--) slots.push(s - k);
    await sweep(slots);
    return { checked: slots.length };
  }

  return { publicState, placeBet, mine, settleSlot, sweepRecent, round };
}

export type LiveArena = ReturnType<typeof liveArena>;
