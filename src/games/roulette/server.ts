import "server-only";
import { kv } from "@/lib/server/store";
import { rateLimit as withinRate } from "@/lib/server/ratelimit";
import * as points from "./pointsAdapter";
import { canonicalLayout, isLayoutError, layoutSignature, type Bet } from "./bets";
import { settle as payout } from "./engine";
import { CLIENT_SEED_RE, pocketFor, randomHex, sha256Hex } from "./fair";
import type { RecentRoulette, RouletteError, RouletteSpinResponse, RouletteState } from "./types";

/**
 * Server side of the roulette table. Outcomes are only ever decided here. The state machine is
 * the slot's (src/games/slot/server.ts), with a nonce in the commitment and a bet layout in
 * place of a single bet.
 *
 * ── one seed, one spin ────────────────────────────────────────────────────
 * Per address the KV holds one committed server seed and the nonce assigned to it (an atomic
 * per-address counter). A spin consumes the commitment with an atomic get-and-delete, so two
 * spins can never share a seed.
 *
 * ── every spin is idempotent ──────────────────────────────────────────────
 * A spin is fully defined by (address, commitment, client seed, canonical layout):
 *   - its id, and the Points refId for both the stake and the win, is derived from the seed
 *     commitment: unique per spin, the same on every retry. The Points API ignores a repeat.
 *   - before any points move, the spin is written to `roulette:run:<address>`. A repeat of the
 *     same request (lost response, double click, a function that died half-way) finds that
 *     record and finishes the SAME spin: same pocket, no second debit, no second credit.
 *   - once settled, the result is kept under `roulette:done:<address>:<hash>` and replayed.
 * Layouts are compared in canonical form (merged, sorted), so a retry that lists the same chips
 * in another order is still the same spin.
 */

const COMMIT_TTL = 60 * 60 * 24;
const RUN_TTL = 60 * 60 * 24;
const RUN_ORPHAN_MS = 10_000;
const DONE_TTL = 60 * 60 * 24;
const SPIN_TTL = 60 * 60 * 24 * 30;
const NONCE_TTL = 60 * 60 * 24 * 365 * 5;
const RECENT_KEEP = 20;

/** pacing: one new spin per second at most (a spin animates for several), 30 a minute */
export const RATE = { gapSec: 1, perMinute: 30 };

type Commit = { serverSeed: string; hash: string; nonce: number; at: number };
/** `sp`: the stake is taken from sPoints, and its win paid in Points (missing: a Points stake) */
type Run = { commit: Commit; clientSeed: string; bets: Bet[]; total: number; at: number; sp?: true };
type Settled = Omit<RouletteSpinResponse, "nextServerSeedHash" | "nextNonce" | "balance" | "sPoints" | "replayed">;

const K = {
  commit: (a: string) => `roulette:commit:${a}`,
  nonce: (a: string) => `roulette:nonce:${a}`,
  run: (a: string) => `roulette:run:${a}`,
  done: (a: string, hash: string) => `roulette:done:${a}:${hash}`,
  gap: (a: string) => `roulette:gap:${a}`,
  spin: (id: string) => `roulette:spin:${id}`,
  recent: (a: string) => `roulette:recent:${a}`,
  pending: (id: string) => `roulette:pending:${id}`,
};

const norm = (a: string) => a.toLowerCase();
/** unique per spin, stable across retries: also the Points refId */
const spinIdFor = (commit: Commit) => `roulette-${commit.hash.slice(0, 32)}`;

export class RouletteSpinError extends Error {
  status: number;
  body: RouletteError;
  constructor(status: number, body: RouletteError) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

async function newCommit(addr: string): Promise<Commit> {
  const serverSeed = randomHex(32);
  const nonce = await kv().incr(K.nonce(addr), NONCE_TTL);
  const c: Commit = { serverSeed, hash: await sha256Hex(serverSeed), nonce, at: Date.now() };
  await kv().set(K.commit(addr), c, COMMIT_TTL);
  return c;
}

/** the commitment for the next spin, creating one if there is none (or the stored one is spent) */
async function nextCommit(addr: string): Promise<Commit> {
  const c = await kv().get<Commit>(K.commit(addr));
  if (c && !(await kv().get(K.done(addr, c.hash)))) return c;
  return newCommit(addr);
}

/** null for a moment while a spin is in flight; an interrupted spin is finished here */
async function currentCommit(address: string, addr: string): Promise<Commit | null> {
  const run = await kv().get<Run>(K.run(addr));
  if (run) {
    if (Date.now() - run.at < RUN_ORPHAN_MS) return null;
    try {
      if ((await settleRun(address, addr, run)).creditPending) throw new Error("win credit still pending");
    } catch (e) {
      if (await kv().get(K.run(addr))) {
        console.error("[roulette] could not finish interrupted spin", e);
        return null;
      }
    }
  }
  return nextCommit(addr);
}

export async function getState(address: string): Promise<RouletteState> {
  const addr = norm(address);
  const commit = await currentCommit(address, addr);
  const [purse, recent] = await Promise.all([points.getPurse(address), kv().get<RecentRoulette[]>(K.recent(addr))]);
  return { address, ...purse, serverSeedHash: commit?.hash ?? null, nonce: commit?.nonce ?? null, recent: recent ?? [] };
}

/** atomic pacing: a 1 s gap (SET NX EX) plus a per-minute window (INCR) */
async function rateLimit(addr: string): Promise<number> {
  if (!(await kv().setnx(K.gap(addr), 1, RATE.gapSec))) return RATE.gapSec * 1000;
  if (!(await withinRate("roulette-spin", addr, RATE.perMinute, 60))) return 60_000 - (Date.now() % 60_000);
  return 0;
}

async function respond(address: string, addr: string, settled: Settled, replayed: boolean): Promise<RouletteSpinResponse> {
  const [next, purse] = await Promise.all([
    nextCommit(addr).catch((e) => {
      console.error("[roulette] next commit failed", e);
      return null;
    }),
    points.purseOrNull(address),
  ]);
  return {
    ...settled,
    nextServerSeedHash: next?.hash ?? null,
    nextNonce: next?.nonce ?? null,
    ...purse,
    ...(replayed ? { replayed } : {}),
  };
}

/**
 * Finish the spin described by `run`. Safe to call more than once and concurrently: the outcome
 * is a pure function of the run, and the Points API drops repeated refIds.
 */
async function settleRun(address: string, addr: string, run: Run): Promise<Settled> {
  const { commit, clientSeed, bets, total, sp } = run;
  // both halves count for the week the round was played in, also when it is finished later
  const paid = { at: run.at, ...(sp ? { sp: "win" as const } : {}) };
  const spinId = spinIdFor(commit);

  try {
    await points.debit(address, total, "game:roulette:bet", spinId, { sp, at: run.at });
  } catch (e) {
    if (points.isInsufficient(e)) {
      // the Points API checks a repeated refId before the balance, so the stake was never taken:
      // the spin did not happen. Drop it and hand the unused seed back (unless a newer one exists).
      await kv().del(K.run(addr));
      const [stored, done] = await Promise.all([kv().get<Commit>(K.commit(addr)), kv().get(K.done(addr, commit.hash))]);
      if (!stored && !done) await kv().set(K.commit(addr), commit, COMMIT_TTL);
      const back = stored ?? (done ? null : commit);
      throw new RouletteSpinError(402, {
        code: "insufficient",
        error: `not enough ${sp ? "sPoints" : "points"} for those bets`,
        serverSeedHash: back?.hash ?? null,
        nonce: back?.nonce ?? null,
      });
    }
    console.error("[roulette] debit failed", spinId, e);
    throw new RouletteSpinError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: null });
  }

  const pocket = await pocketFor(commit.serverSeed, clientSeed, commit.nonce);
  const outcome = payout(bets, pocket);

  let creditPending = false;
  let creditFinal = false;
  if (outcome.totalWin > 0) {
    try {
      await points.credit(address, outcome.totalWin, "game:roulette:win", spinId, paid);
    } catch {
      try {
        await points.credit(address, outcome.totalWin, "game:roulette:win", spinId, paid); // idempotent per refId
      } catch (e) {
        creditPending = true;
        // a refusal by the ledger itself won't change on a retry: don't hold the player's table for it
        if (e instanceof points.PointsError) creditFinal = true;
        console.error("[roulette] credit failed", spinId, e);
        await kv()
          .set(K.pending(spinId), { address, amount: outcome.totalWin, at: Date.now() })
          .catch(() => {});
      }
    }
  }

  const settled: Settled = {
    spinId,
    pocket,
    bets,
    results: outcome.results,
    total,
    totalWin: outcome.totalWin,
    nonce: commit.nonce,
    serverSeed: commit.serverSeed,
    serverSeedHash: commit.hash,
    clientSeed,
    ...(sp ? { sp } : {}),
    ...(creditPending ? { creditPending } : {}),
  };

  // the win isn't paid yet: keep the run (no done record), so the next request or state load
  // settles this same spin again and retries the credit (idempotent per refId). Marking it done
  // here would leave the win unpaid for good: nothing reads the pending record.
  if (creditPending && !creditFinal) return settled;

  // points have moved: bookkeeping below must never fail the spin
  try {
    const record: RecentRoulette = {
      spinId,
      at: Date.now(),
      pocket,
      total,
      totalWin: outcome.totalWin,
      bets,
      nonce: commit.nonce,
      clientSeed,
      serverSeed: commit.serverSeed,
      serverSeedHash: commit.hash,
    };
    await kv().set(K.done(addr, commit.hash), settled, DONE_TTL);
    const recent = ((await kv().get<RecentRoulette[]>(K.recent(addr))) ?? []).filter((r) => r.spinId !== spinId);
    await Promise.all([
      kv().set(K.spin(spinId), { address, ...record }, SPIN_TTL),
      kv().set(K.recent(addr), [record, ...recent].slice(0, RECENT_KEEP), SPIN_TTL),
    ]);
    await kv().del(K.run(addr));
  } catch (e) {
    console.error("[roulette] spin bookkeeping failed", spinId, e);
  }
  return settled;
}

export type SpinRequest = { bets: unknown; clientSeed: unknown; serverSeedHash: unknown; sp?: unknown };

export async function spin(address: string, req: SpinRequest): Promise<RouletteSpinResponse> {
  const addr = norm(address);
  const layout = canonicalLayout(req.bets);
  if (isLayoutError(layout)) throw new RouletteSpinError(400, { code: "bad-request", error: layout.error });
  const { clientSeed } = req;
  const sp = req.sp === true;
  if (typeof clientSeed !== "string" || !CLIENT_SEED_RE.test(clientSeed))
    throw new RouletteSpinError(400, { code: "bad-request", error: "your seed must be 8–64 letters, digits, - or _" });
  if (typeof req.serverSeedHash !== "string" || !/^[0-9a-f]{64}$/i.test(req.serverSeedHash))
    throw new RouletteSpinError(400, { code: "bad-request", error: "missing server seed hash" });
  const hash = req.serverSeedHash.toLowerCase();
  const sig = layoutSignature(layout.bets);
  const same = (r: { clientSeed: string; bets: Bet[] }) => r.clientSeed === clientSeed && layoutSignature(r.bets) === sig;

  /** is this request a repeat of a spin we already know? then answer with that spin */
  const repeatOf = async (): Promise<RouletteSpinResponse | null> => {
    const done = await kv().get<Settled>(K.done(addr, hash));
    if (done) {
      if (same(done)) return respond(address, addr, done, true);
      const next = await nextCommit(addr);
      throw new RouletteSpinError(409, {
        code: "stale-commit",
        error: "that seed commitment was already used",
        serverSeedHash: next.hash,
        nonce: next.nonce,
      });
    }
    const run = await kv().get<Run>(K.run(addr));
    if (run && run.commit.hash === hash) {
      if (!same(run)) throw new RouletteSpinError(409, { code: "busy", error: "a spin is already running", serverSeedHash: null });
      return respond(address, addr, await settleRun(address, addr, run), true);
    }
    return null;
  };

  const repeated = await repeatOf();
  if (repeated) return repeated;

  // a request on an old commitment is answered before pacing, so the client's immediate resend on
  // the fresh one isn't refused as too fast
  const peek = await kv().get<Commit>(K.commit(addr));
  if (peek && peek.hash !== hash && !(await kv().get(K.done(addr, peek.hash)))) {
    throw new RouletteSpinError(409, { code: "stale-commit", error: "seed commitment changed. refreshed it.", serverSeedHash: peek.hash, nonce: peek.nonce });
  }

  const wait = await rateLimit(addr);
  if (wait > 0) throw new RouletteSpinError(429, { code: "rate-limited", error: "easy, simp. one spin at a time.", retryAfterMs: wait });

  // an earlier spin that never finished must settle before a new one starts
  const unfinished = await kv().get<Run>(K.run(addr));
  if (unfinished && unfinished.commit.hash !== hash) {
    if (Date.now() - unfinished.at < RUN_ORPHAN_MS)
      throw new RouletteSpinError(409, { code: "busy", error: "a spin is already running", serverSeedHash: null });
    try {
      if ((await settleRun(address, addr, unfinished)).creditPending) throw new Error("win credit still pending");
    } catch (e) {
      if (await kv().get(K.run(addr))) {
        console.error("[roulette] previous spin still unsettled", e);
        throw new RouletteSpinError(503, { code: "server", error: "still settling your last spin. try again in a moment.", serverSeedHash: null });
      }
    }
  }

  // consume the commitment (atomic get+delete): one spin per seed
  const commit = await kv().take<Commit>(K.commit(addr));
  if (!commit) {
    const joined = await repeatOf();
    if (joined) return joined;
    throw new RouletteSpinError(409, { code: "busy", error: "a spin is already running", serverSeedHash: null });
  }
  /** no spin happened after all: hand the pacing slot back */
  const releaseGap = () => kv().del(K.gap(addr)).catch(() => {});
  if (commit.hash !== hash) {
    await kv().set(K.commit(addr), commit, COMMIT_TTL);
    await releaseGap();
    throw new RouletteSpinError(409, {
      code: "stale-commit",
      error: "seed commitment changed. refreshed it.",
      serverSeedHash: commit.hash,
      nonce: commit.nonce,
    });
  }

  let balance: number;
  try {
    const purse = await points.getPurse(address);
    balance = sp ? purse.sPoints : purse.balance;
  } catch (e) {
    await kv().set(K.commit(addr), commit, COMMIT_TTL);
    await releaseGap();
    console.error("[roulette] balance read failed", e);
    throw new RouletteSpinError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: commit.hash, nonce: commit.nonce });
  }
  if (balance < layout.total) {
    await kv().set(K.commit(addr), commit, COMMIT_TTL);
    await releaseGap();
    throw new RouletteSpinError(402, { code: "insufficient", error: `not enough ${sp ? "sPoints" : "points"} for those bets`, serverSeedHash: commit.hash, nonce: commit.nonce });
  }

  // from here the spin exists: any repeat of this request resumes it
  const run: Run = { commit, clientSeed, bets: layout.bets, total: layout.total, at: Date.now(), ...(sp ? { sp } : {}) };
  await kv().set(K.run(addr), run, RUN_TTL);
  return respond(address, addr, await settleRun(address, addr, run), false);
}
