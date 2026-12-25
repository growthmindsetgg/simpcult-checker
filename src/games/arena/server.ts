import "server-only";
import { kv } from "@/lib/server/store";
import { rateLimit as withinRate } from "@/lib/server/ratelimit";
import * as points from "./pointsAdapter";
import { ARENA_GAMES, BET_STEPS, MAX_BET, MIN_BET, type ArenaGameId } from "./config";
import { lineupFor, settle, type Lineup } from "./engine";
import { CLIENT_SEED_RE, randomHex, scriptFor, sha256Hex, winnerFor } from "./fair";
import type { ArenaError, ArenaPlayResponse, ArenaRound, ArenaState } from "./types";

/**
 * Server side of the arena games (Chog Fight, Moncock Fight, Molandak Derby). Outcomes are only
 * decided here. Same state machine as roulette (src/games/roulette/server.ts), keyed per game:
 *
 *  - one committed server seed per (game, address), with a nonce from an atomic counter; a round
 *    consumes it with an atomic get-and-delete, so two rounds never share a seed;
 *  - the round id (also the Points refId for the stake and the win) comes from the commitment,
 *    so a retried request can't double-debit or double-credit;
 *  - the round is written to `arena:<game>:run:<address>` before any points move; a repeat of the
 *    same request finishes the SAME round; a settled round is kept and replayed.
 *
 * The lineup is fixed by the commitment (engine.lineupFor) and stored with the run, so the odds
 * you saw are the odds you get.
 */

const COMMIT_TTL = 60 * 60 * 24;
const RUN_TTL = 60 * 60 * 24;
const RUN_ORPHAN_MS = 10_000;
const DONE_TTL = 60 * 60 * 24;
const ROUND_TTL = 60 * 60 * 24 * 30;
const NONCE_TTL = 60 * 60 * 24 * 365 * 5;
const RECENT_KEEP = 20;
/** pacing: a round animates for several seconds; one per 2 s, 20 a minute */
export const RATE = { gapSec: 2, perMinute: 20 };

type Commit = { serverSeed: string; hash: string; nonce: number; at: number; lineup: Lineup };
/** `sp`: the stake is taken from sPoints, and its win paid in Points (missing: a Points stake) */
type Run = { commit: Commit; clientSeed: string; pick: number; stake: number; at: number; sp?: true };
type Settled = Omit<ArenaPlayResponse, "nextServerSeedHash" | "nextNonce" | "nextLineup" | "balance" | "sPoints" | "replayed">;

const keys = (game: ArenaGameId) => ({
  commit: (a: string) => `arena:${game}:commit:${a}`,
  nonce: (a: string) => `arena:${game}:nonce:${a}`,
  run: (a: string) => `arena:${game}:run:${a}`,
  done: (a: string, hash: string) => `arena:${game}:done:${a}:${hash}`,
  gap: (a: string) => `arena:gap:${a}`,
  round: (id: string) => `arena:round:${id}`,
  recent: (a: string) => `arena:${game}:recent:${a}`,
  pending: (id: string) => `arena:pending:${id}`,
});

const norm = (a: string) => a.toLowerCase();
const roundIdFor = (game: ArenaGameId, commit: Commit) => `${game}-${commit.hash.slice(0, 32)}`;

export class ArenaPlayError extends Error {
  status: number;
  body: ArenaError;
  constructor(status: number, body: ArenaError) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

function arena(game: ArenaGameId) {
  const K = keys(game);
  const cfg = ARENA_GAMES[game];

  async function newCommit(addr: string): Promise<Commit> {
    const serverSeed = randomHex(32);
    const nonce = await kv().incr(K.nonce(addr), NONCE_TTL);
    const hash = await sha256Hex(serverSeed);
    const c: Commit = { serverSeed, hash, nonce, at: Date.now(), lineup: lineupFor(game, hash, cfg.roster) };
    await kv().set(K.commit(addr), c, COMMIT_TTL);
    return c;
  }

  async function nextCommit(addr: string): Promise<Commit> {
    const c = await kv().get<Commit>(K.commit(addr));
    if (c && !(await kv().get(K.done(addr, c.hash)))) return c;
    return newCommit(addr);
  }

  async function currentCommit(address: string, addr: string): Promise<Commit | null> {
    const run = await kv().get<Run>(K.run(addr));
    if (run) {
      if (Date.now() - run.at < RUN_ORPHAN_MS) return null;
      try {
        if ((await settleRun(address, addr, run)).creditPending) throw new Error("win credit still pending");
      } catch (e) {
        if (await kv().get(K.run(addr))) {
          console.error(`[arena:${game}] could not finish interrupted round`, e);
          return null;
        }
      }
    }
    return nextCommit(addr);
  }

  async function getState(address: string): Promise<ArenaState> {
    const addr = norm(address);
    const commit = await currentCommit(address, addr);
    const [purse, recent] = await Promise.all([points.getPurse(address), kv().get<ArenaRound[]>(K.recent(addr))]);
    return {
      game,
      address,
      ...purse,
      serverSeedHash: commit?.hash ?? null,
      nonce: commit?.nonce ?? null,
      lineup: commit?.lineup ?? null,
      recent: recent ?? [],
    };
  }

  /** one pacing slot shared by all arena games (a 2 s gap plus a per-minute window) */
  async function rateLimit(addr: string): Promise<number> {
    if (!(await kv().setnx(K.gap(addr), 1, RATE.gapSec))) return RATE.gapSec * 1000;
    if (!(await withinRate("arena-play", addr, RATE.perMinute, 60))) return 60_000 - (Date.now() % 60_000);
    return 0;
  }

  async function respond(address: string, addr: string, settled: Settled, replayed: boolean): Promise<ArenaPlayResponse> {
    const [next, purse] = await Promise.all([
      nextCommit(addr).catch((e) => {
        console.error(`[arena:${game}] next commit failed`, e);
        return null;
      }),
      points.purseOrNull(address),
    ]);
    return {
      ...settled,
      nextServerSeedHash: next?.hash ?? null,
      nextNonce: next?.nonce ?? null,
      nextLineup: next?.lineup ?? null,
      ...purse,
      ...(replayed ? { replayed } : {}),
    };
  }

  async function settleRun(address: string, addr: string, run: Run): Promise<Settled> {
    const { commit, clientSeed, pick, stake, sp } = run;
    // both halves count for the week the round was played in, also when it is finished later
    const paid = { at: run.at, ...(sp ? { sp: "win" as const } : {}) };
    const roundId = roundIdFor(game, commit);
    try {
      await points.debit(address, stake, `game:${game}:bet`, roundId, { sp, at: run.at });
    } catch (e) {
      if (points.isInsufficient(e)) {
        await kv().del(K.run(addr));
        const [stored, done] = await Promise.all([kv().get<Commit>(K.commit(addr)), kv().get(K.done(addr, commit.hash))]);
        if (!stored && !done) await kv().set(K.commit(addr), commit, COMMIT_TTL);
        const back = stored ?? (done ? null : commit);
        throw new ArenaPlayError(402, {
          code: "insufficient",
          error: `not enough ${sp ? "sPoints" : "points"} for that stake`,
          serverSeedHash: back?.hash ?? null,
          nonce: back?.nonce ?? null,
          lineup: back?.lineup ?? null,
        });
      }
      console.error(`[arena:${game}] debit failed`, roundId, e);
      throw new ArenaPlayError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: null });
    }
    const winner = await winnerFor(game, commit.lineup, commit.serverSeed, clientSeed, commit.nonce);
    // priced by the rule in force when the round was played (run.at, the same on every retry), which
    // is also the record's `at`: a verifier passes it to fair.verifyRound
    const outcome = settle(commit.lineup, pick, stake, winner, run.at);
    const script = await scriptFor(game, commit.lineup, winner, commit.serverSeed, clientSeed, commit.nonce);
    let creditPending = false;
    let creditFinal = false;
    if (outcome.win > 0) {
      try {
        await points.credit(address, outcome.win, `game:${game}:win`, roundId, paid);
      } catch {
        try {
          await points.credit(address, outcome.win, `game:${game}:win`, roundId, paid);
        } catch (e) {
          creditPending = true;
          // a refusal by the ledger itself won't change on a retry: don't hold the player's table for it
          if (e instanceof points.PointsError) creditFinal = true;
          console.error(`[arena:${game}] credit failed`, roundId, e);
          await kv()
            .set(K.pending(roundId), { address, amount: outcome.win, at: Date.now() })
            .catch(() => {});
        }
      }
    }
    const record: ArenaRound = {
      roundId,
      game,
      at: run.at,
      lineup: commit.lineup,
      pick,
      stake,
      winner,
      multiplier: outcome.multiplier,
      win: outcome.win,
      nonce: commit.nonce,
      clientSeed,
      serverSeed: commit.serverSeed,
      serverSeedHash: commit.hash,
    };
    const settled: Settled = { ...record, script, ...(sp ? { sp } : {}), ...(creditPending ? { creditPending } : {}) };
    // the win isn't paid yet: keep the run (no done record), so the next request or state load
    // settles this same round again and retries the credit (idempotent per refId). Marking it done
    // here would leave the win unpaid for good: nothing reads the pending record.
    if (creditPending && !creditFinal) return settled;
    try {
      await kv().set(K.done(addr, commit.hash), settled, DONE_TTL);
      const recent = ((await kv().get<ArenaRound[]>(K.recent(addr))) ?? []).filter((r) => r.roundId !== roundId);
      await Promise.all([
        kv().set(K.round(roundId), { address, ...record }, ROUND_TTL),
        kv().set(K.recent(addr), [record, ...recent].slice(0, RECENT_KEEP), ROUND_TTL),
      ]);
      await kv().del(K.run(addr));
    } catch (e) {
      console.error(`[arena:${game}] round bookkeeping failed`, roundId, e);
    }
    return settled;
  }

  async function play(address: string, req: PlayRequest): Promise<ArenaPlayResponse> {
    const addr = norm(address);
    const { clientSeed } = req;
    if (typeof clientSeed !== "string" || !CLIENT_SEED_RE.test(clientSeed))
      throw new ArenaPlayError(400, { code: "bad-request", error: "your seed must be 8–64 letters, digits, - or _" });
    if (typeof req.serverSeedHash !== "string" || !/^[0-9a-f]{64}$/i.test(req.serverSeedHash))
      throw new ArenaPlayError(400, { code: "bad-request", error: "missing server seed hash" });
    const stake = req.stake;
    const sp = req.sp === true;
    if (typeof stake !== "number" || !Number.isInteger(stake) || stake < MIN_BET || stake > MAX_BET || !(BET_STEPS as readonly number[]).includes(stake))
      throw new ArenaPlayError(400, { code: "bad-request", error: `stake must be one of ${BET_STEPS.join(", ")}` });
    const pick = req.pick;
    if (typeof pick !== "number" || !Number.isInteger(pick) || pick < 0 || pick >= cfg.field)
      throw new ArenaPlayError(400, { code: "bad-request", error: "pick a contestant from the lineup" });
    const hash = req.serverSeedHash.toLowerCase();
    const same = (r: { clientSeed: string; pick: number; stake: number }) => r.clientSeed === clientSeed && r.pick === pick && r.stake === stake;

    const repeatOf = async (): Promise<ArenaPlayResponse | null> => {
      const done = await kv().get<Settled>(K.done(addr, hash));
      if (done) {
        if (same(done)) return respond(address, addr, done, true);
        const next = await nextCommit(addr);
        throw new ArenaPlayError(409, { code: "stale-commit", error: "that seed commitment was already used", serverSeedHash: next.hash, nonce: next.nonce, lineup: next.lineup });
      }
      const run = await kv().get<Run>(K.run(addr));
      if (run && run.commit.hash === hash) {
        if (!same(run)) throw new ArenaPlayError(409, { code: "busy", error: "a round is already running", serverSeedHash: null });
        return respond(address, addr, await settleRun(address, addr, run), true);
      }
      return null;
    };

    const repeated = await repeatOf();
    if (repeated) return repeated;

    const peek = await kv().get<Commit>(K.commit(addr));
    if (peek && peek.hash !== hash && !(await kv().get(K.done(addr, peek.hash)))) {
      throw new ArenaPlayError(409, { code: "stale-commit", error: "the lineup changed. refreshed it.", serverSeedHash: peek.hash, nonce: peek.nonce, lineup: peek.lineup });
    }

    const wait = await rateLimit(addr);
    if (wait > 0) throw new ArenaPlayError(429, { code: "rate-limited", error: "easy, simp. one round at a time.", retryAfterMs: wait });

    const unfinished = await kv().get<Run>(K.run(addr));
    if (unfinished && unfinished.commit.hash !== hash) {
      if (Date.now() - unfinished.at < RUN_ORPHAN_MS) throw new ArenaPlayError(409, { code: "busy", error: "a round is already running", serverSeedHash: null });
      try {
        if ((await settleRun(address, addr, unfinished)).creditPending) throw new Error("win credit still pending");
      } catch (e) {
        if (await kv().get(K.run(addr))) {
          console.error(`[arena:${game}] previous round still unsettled`, e);
          throw new ArenaPlayError(503, { code: "server", error: "still settling your last round. try again in a moment.", serverSeedHash: null });
        }
      }
    }

    const commit = await kv().take<Commit>(K.commit(addr));
    if (!commit) {
      const joined = await repeatOf();
      if (joined) return joined;
      throw new ArenaPlayError(409, { code: "busy", error: "a round is already running", serverSeedHash: null });
    }
    const releaseGap = () => kv().del(K.gap(addr)).catch(() => {});
    const giveBack = async () => {
      await kv().set(K.commit(addr), commit, COMMIT_TTL);
      await releaseGap();
    };
    if (commit.hash !== hash) {
      await giveBack();
      throw new ArenaPlayError(409, { code: "stale-commit", error: "the lineup changed. refreshed it.", serverSeedHash: commit.hash, nonce: commit.nonce, lineup: commit.lineup });
    }
    if (pick >= commit.lineup.entrants.length) {
      await giveBack();
      throw new ArenaPlayError(400, { code: "bad-request", error: "pick a contestant from the lineup" });
    }
    let balance: number;
    try {
      const purse = await points.getPurse(address);
      balance = sp ? purse.sPoints : purse.balance;
    } catch (e) {
      await giveBack();
      console.error(`[arena:${game}] balance read failed`, e);
      throw new ArenaPlayError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: commit.hash, nonce: commit.nonce, lineup: commit.lineup });
    }
    if (balance < stake) {
      await giveBack();
      throw new ArenaPlayError(402, { code: "insufficient", error: `not enough ${sp ? "sPoints" : "points"} for that stake`, serverSeedHash: commit.hash, nonce: commit.nonce, lineup: commit.lineup });
    }
    const run: Run = { commit, clientSeed, pick, stake, at: Date.now(), ...(sp ? { sp } : {}) };
    await kv().set(K.run(addr), run, RUN_TTL);
    return respond(address, addr, await settleRun(address, addr, run), false);
  }

  return { getState, play };
}

export type PlayRequest = { pick: unknown; stake: unknown; clientSeed: unknown; serverSeedHash: unknown; /** true: stake sPoints instead of Points */ sp?: unknown };

const cache = new Map<ArenaGameId, ReturnType<typeof arena>>();
export function arenaFor(game: ArenaGameId) {
  let a = cache.get(game);
  if (!a) cache.set(game, (a = arena(game)));
  return a;
}
