import "server-only";
import { createHmac } from "node:crypto";
import { kv } from "@/lib/server/store";
import { localLimit, rateLimit } from "@/lib/server/ratelimit";
import * as points from "./pointsAdapter";
import { isValidBet } from "./config";
import { ACTIONS, act, actionCost, cardCode, legal, replay, returned, staked, type Action, type Round } from "./engine";
import { CLIENT_SEED_RE, FairShoe, blockMessage, randomHex, sha256Hex } from "./fair";
import { redact } from "./view";
import type { BlackjackError, BlackjackState, HandResponse, RecentHand } from "./types";

/**
 * Server side of the 21 table. Cards are only ever decided here.
 *
 * ── one seed, one hand ────────────────────────────────────────────────────
 * Per address the KV holds one committed server seed, together with the hand
 * number (nonce) it will deal, both shown before the player picks a client
 * seed: the server can't re-pick either afterwards. A deal consumes it with an
 * atomic get-and-delete, so two hands can never share a seed.
 *
 * ── the hand is its inputs ────────────────────────────────────────────────
 * A live hand is stored as (commitment, client seed, nonce, bet, actions) and
 * replayed through the engine on every request: there is no deck or hole card
 * in storage to leak, and the client only ever gets `redact(round)`.
 *
 * ── idempotent, one request at a time ─────────────────────────────────────
 *   - every deal / action holds a short per-address lock (atomic SET NX), and the hand is only
 *     written while that lock is still held: a request that stalled past it saves nothing.
 *   - an action carries `seq`, the number of actions the client has seen. A
 *     repeat of an action already taken (a double click, a lost response)
 *     answers with the table as it stands; any other mismatch is refused with
 *     the current table, never applied.
 *   - points refIds are derived from the hand id and the action's position,
 *     so a retry after a crash can't debit or credit twice.
 *   - the bet is debited before the first card is shown; a double / split is
 *     written to the hand as pending, then debited, then applied (write-ahead,
 *     like the slot's run record): a crash between the debit and the save is
 *     finished by the next request, with the same move and the same refId.
 */

const COMMIT_TTL = 60 * 60 * 24 * 7;
const LIVE_TTL = 60 * 60 * 24 * 7; // an unfinished hand waits a week for you
/** hands dealt before the hand moved into the table's hash are still played to their end; none is left after this */
const OLD_LIVE_UNTIL = Date.UTC(2027, 1, 1);
const DONE_TTL = 60 * 60 * 24; // settled results stay replayable for a day
const AUDIT_TTL = 60 * 60 * 24 * 30;
const NONCE_TTL = 60 * 60 * 24 * 365;
const LOCK_TTL = 8;
const RECENT_KEEP = 20;

/** per address, per minute (atomic fixed window) */
export const RATE = { deals: 40, actions: 150 };
/** moves that don't fit the table, per minute, counted in this instance's memory only */
export const MISS = { wallet: 30, address: 300 };
/** how long an instance answers such moves by itself once there are too many */
const HOLD_MS = 10_000;

/** a seed commitment, and the hand number it will deal (fixed before the player picks a client seed) */
type Commit = { serverSeed: string; hash: string; nonce: number; at: number };
/**
 * A move that costs points (double / split), written to the hand BEFORE its debit. Until it is
 * applied, every request on this hand finishes it first, so a retry charges once and a failed save
 * can't be turned into a different move.
 */
type Pending = { seq: number; action: Action };
/** `sp`: every bet of the hand is taken from sPoints; wins are paid in Points, a push goes back (missing: a Points hand) */
type Live = { commit: Commit; clientSeed: string; nonce: number; bet: number; actions: Action[]; at: number; opened: boolean; pending?: Pending; sp?: true };
/** a settled hand, minus the parts that change per response */
type Settled = Omit<HandResponse, "balance" | "sPoints" | "nextServerSeedHash" | "nextNonce" | "replayed">;

const K = {
  commit: (a: string) => `bj:commit:${a}`,
  /** a hash, so its writes can be fenced by the lock; the hand is its field "live" */
  table: (a: string) => `bj:table:${a}`,
  /** where the hand was kept before (see OLD_LIVE_UNTIL) */
  oldLive: (a: string) => `bj:live:${a}`,
  done: (a: string, handId: string) => `bj:done:${a}:${handId}`,
  /** the lock that went with it: an instance that still runs the earlier version plays under this one */
  oldLock: (a: string) => `bj:lock:${a}`,
  /** same cluster slot as the hash it guards */
  lock: (a: string) => `{bj:table:${a}}:lock`,
  nonce: (a: string) => `bj:nonce:${a}`,
  recent: (a: string) => `bj:recent:${a}`,
  audit: (handId: string) => `bj:hand:${handId}`,
  pending: (handId: string) => `bj:pending:${handId}`,
};

const norm = (a: string) => a.toLowerCase();
/** unique per hand, stable across retries; the root of every Points refId for the hand */
export const handIdFor = (hash: string) => `bj-${hash.slice(0, 32)}`;

export class TableError extends Error {
  status: number;
  body: BlackjackError;
  constructor(status: number, body: BlackjackError) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

/** node's HMAC (the sim checks it matches the browser's WebCrypto byte for byte) */
function shoeFor(live: Live) {
  const { commit, clientSeed, nonce } = live;
  return new FairShoe((b) => createHmac("sha256", commit.serverSeed).update(blockMessage(clientSeed, nonce, b)).digest());
}
const roundOf = (live: Live) => replay(shoeFor(live), live.bet, live.actions);

// ── commitments ────────────────────────────────────────────────────────────

async function newCommit(addr: string): Promise<Commit> {
  const serverSeed = randomHex(32);
  // each commitment reserves the next hand number (one left unused by an expired commitment is skipped)
  const nonce = await kv().incr(K.nonce(addr), NONCE_TTL);
  const c: Commit = { serverSeed, hash: await sha256Hex(serverSeed), nonce, at: Date.now() };
  await kv().set(K.commit(addr), c, COMMIT_TTL);
  return c;
}

type NextCommit = { hash: string; nonce: number };
/** the next hand's commitment (hash + hand number), creating one if needed; a spent one is never served again */
async function nextCommit(addr: string): Promise<NextCommit> {
  const c = await kv().get<Commit>(K.commit(addr));
  if (c && typeof c.nonce === "number" && !(await kv().get(K.done(addr, handIdFor(c.hash))))) return { hash: c.hash, nonce: c.nonce };
  const n = await newCommit(addr);
  return { hash: n.hash, nonce: n.nonce };
}
async function stale(addr: string, error: string): Promise<never> {
  const next = await nextCommit(addr);
  throw new TableError(409, { code: "stale-commit", error, serverSeedHash: next.hash, nonce: next.nonce });
}

// ── locking ────────────────────────────────────────────────────────────────

const busy = () => new TableError(409, { code: "busy", error: "the dealer is still on your last move" });

/** put the hand on the table (null clears it); refused as busy once the lock has passed to another request */
type Save = (live: Live | null) => Promise<void>;

async function withLock<T>(addr: string, fn: (save: Save) => Promise<T>): Promise<T> {
  // a letter first: the client reads a string of digits back as a number
  const token = `t${randomHex(8)}`;
  if (!(await kv().setnx(K.lock(addr), token, LOCK_TTL))) throw busy();
  try {
    return await fn(async (live) => {
      if ((await kv().hwriteIf(K.lock(addr), token, K.table(addr), "live", live)) === "lost") throw busy();
    });
  } finally {
    try {
      await kv().delIf(K.lock(addr), token);
    } catch {
      // expires by itself
    }
  }
}

/** the hand on the table */
async function liveHand(addr: string): Promise<Live | null> {
  const live = await kv().hget<Live>(K.table(addr), "live");
  return live || Date.now() > OLD_LIVE_UNTIL ? live : kv().get<Live>(K.oldLive(addr));
}

/** the same inside the lock: a hand from the old place moves over first (or goes, when it is already settled) */
async function takeUp(addr: string, save: Save): Promise<Live | null> {
  const live = await kv().hget<Live>(K.table(addr), "live");
  if (live || Date.now() > OLD_LIVE_UNTIL) return live;
  if (!(await kv().get<Live>(K.oldLive(addr)))) return null;
  // its old lock too, so nobody plays the hand in the old place while it moves
  const token = `t${randomHex(8)}`;
  if (!(await kv().setnx(K.oldLock(addr), token, LOCK_TTL))) throw busy();
  try {
    // read again: a move may have landed (or ended the hand) before the lock was ours
    const old = await kv().get<Live>(K.oldLive(addr));
    if (!old) return null;
    const over = await kv().get(K.audit(handIdFor(old.commit.hash)));
    if (!over) {
      await save(old);
      await kv().expire(K.table(addr), LIVE_TTL);
    }
    await kv().del(K.oldLive(addr));
    return over ? null : old;
  } finally {
    // one that can't be released expires by itself
    await kv().delIf(K.oldLock(addr), token).catch(() => {});
  }
}

async function limit(scope: "deal" | "act", addr: string) {
  const ok = await rateLimit(`bj-${scope}`, addr, scope === "deal" ? RATE.deals : RATE.actions, 60);
  if (!ok) throw new TableError(429, { code: "rate-limited", error: "easy, simp. the dealer needs a breath.", retryAfterMs: 60_000 - (Date.now() % 60_000) });
}

// ── views ──────────────────────────────────────────────────────────────────

function liveView(live: Live, round: Round, purse: Awaited<ReturnType<typeof points.purseOrNull>>, replayed = false): HandResponse {
  return {
    handId: handIdFor(live.commit.hash),
    bet: live.bet,
    nonce: live.nonce,
    serverSeedHash: live.commit.hash,
    clientSeed: live.clientSeed,
    table: redact(round),
    ...purse,
    ...(live.sp ? { sp: live.sp } : {}),
    ...(replayed ? { replayed } : {}),
  };
}

async function finished(address: string, addr: string, settled: Settled, replayed: boolean): Promise<HandResponse> {
  const [next, purse] = await Promise.all([
    nextCommit(addr).catch((e) => {
      console.error("[blackjack] next commit failed", e);
      return null;
    }),
    points.purseOrNull(address),
  ]);
  return { ...settled, nextServerSeedHash: next?.hash ?? null, nextNonce: next?.nonce ?? null, ...purse, ...(replayed ? { replayed } : {}) };
}

const balanceOrNull = points.purseOrNull;
/** "points" or "sPoints", for a refusal */
const named = (sp: boolean | undefined) => (sp ? "sPoints" : "points");

// ── the money path ─────────────────────────────────────────────────────────

/**
 * Make sure a live hand's opening bet is taken before any of it is shown.
 * Idempotent (one refId per hand). Returns false when the bet can't be taken
 * (the balance is short): the hand never happened, it is dropped and its seed
 * handed back.
 */
async function ensureOpened(address: string, addr: string, live: Live, save: Save): Promise<boolean> {
  if (live.opened) return true;
  const handId = handIdFor(live.commit.hash);
  try {
    await points.debit(address, live.bet, "game:blackjack:bet", `${handId}:bet`, { sp: live.sp, at: live.at });
  } catch (e) {
    if (points.isInsufficient(e)) {
      await save(null);
      const stored = await kv().get<Commit>(K.commit(addr));
      if (!stored) await kv().set(K.commit(addr), live.commit, COMMIT_TTL);
      return false;
    }
    console.error("[blackjack] bet debit failed", handId, e);
    throw new TableError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: null });
  }
  live.opened = true;
  await kv().expire(K.table(addr), LIVE_TTL);
  await save(live);
  return true;
}

/** pay every hand, record the result, clear the table. Safe to repeat (refIds). */
async function settle(address: string, addr: string, live: Live, round: Round, save: Save): Promise<Settled> {
  const handId = handIdFor(live.commit.hash);
  let creditPending = false;
  let creditFinal = false;
  const results = round.results ?? [];
  for (let i = 0; i < results.length; i++) {
    const { outcome, payout } = results[i];
    if (payout <= 0) continue;
    const reason = outcome === "push" ? "game:blackjack:push" : "game:blackjack:win";
    const ref = `${handId}:p${i}`;
    // an sPoints hand: a push hands the stake back to sPoints, a win is paid in Points
    const side = { at: live.at, ...(live.sp ? { sp: outcome === "push" ? ("stake" as const) : ("win" as const) } : {}) };
    try {
      await points.credit(address, payout, reason, ref, side);
    } catch {
      try {
        await points.credit(address, payout, reason, ref, side);
      } catch (e) {
        creditPending = true;
        // a refusal by the ledger itself won't change on a retry: don't hold the player's table for it
        if (e instanceof points.PointsError) creditFinal = true;
        console.error("[blackjack] credit failed", ref, e);
        await kv()
          .set(K.pending(ref), { address, amount: payout, reason, at: Date.now() })
          .catch(() => {});
      }
    }
  }

  const settled: Settled = {
    handId,
    bet: live.bet,
    nonce: live.nonce,
    serverSeedHash: live.commit.hash,
    clientSeed: live.clientSeed,
    table: redact(round),
    serverSeed: live.commit.serverSeed,
    actions: [...round.actions],
    ...(live.sp ? { sp: live.sp } : {}),
    ...(creditPending ? { creditPending } : {}),
  };

  // a payout isn't paid yet: keep the live hand (no done record), so the next request or state
  // load replays it, finds it over and settles it again, retrying the credits (idempotent per
  // refId). Marking it done here would leave the payout unpaid for good: nothing reads the
  // pending record. A new hand can't be dealt while this one is on the table.
  if (creditPending && !creditFinal) return settled;

  // points have moved: bookkeeping must never fail the hand
  try {
    const record: RecentHand = {
      handId,
      at: Date.now(),
      bet: live.bet,
      staked: staked(round),
      returned: returned(round),
      nonce: live.nonce,
      clientSeed: live.clientSeed,
      serverSeed: live.commit.serverSeed,
      serverSeedHash: live.commit.hash,
      actions: [...round.actions],
      hands: round.hands.map((h) => h.cards.map(cardCode)),
      dealer: round.dealer.map(cardCode),
    };
    await kv().set(K.done(addr, handId), settled, DONE_TTL);
    const recent = ((await kv().get<RecentHand[]>(K.recent(addr))) ?? []).filter((r) => r.handId !== handId);
    await Promise.all([
      kv().set(K.audit(handId), { address, ...record }, AUDIT_TTL),
      kv().set(K.recent(addr), [record, ...recent].slice(0, RECENT_KEEP), AUDIT_TTL),
    ]);
    await save(null);
  } catch (e) {
    console.error("[blackjack] bookkeeping failed", handId, e);
  }
  return settled;
}

/** dev only: a test can make the hand's save fail right after a move's debit (BJ_TEST_FAULTS=1, never in production) */
export type Fault = "after-debit" | null;
const faultsOn = () => process.env.NODE_ENV !== "production" && process.env.BJ_TEST_FAULTS === "1";

/**
 * Finish the hand's pending move: debit it (idempotent per refId, so a move already charged is not
 * charged again), apply it, save. Returns the round after it, or the round unchanged (and the
 * pending move dropped) when the balance can't cover a move that was never charged.
 */
async function finishPending(address: string, live: Live, round: Round, save: Save, fault: Fault = null): Promise<{ round: Round; refused: boolean }> {
  const p = live.pending;
  if (!p) return { round, refused: false };
  const handId = handIdFor(live.commit.hash);
  // the move landed before a crash cleared the marker: nothing left to do
  if (p.seq < live.actions.length || round.phase !== "player" || !legal(round)[p.action]) {
    delete live.pending;
    await save(live);
    return { round, refused: false };
  }
  const ref = `${handId}:a${p.seq}`;
  try {
    await points.debit(address, actionCost(round, p.action), p.action === "split" ? "game:blackjack:split" : "game:blackjack:double", ref, { sp: live.sp, at: live.at });
  } catch (e) {
    if (points.isInsufficient(e)) {
      // a repeated refId is recognised before the balance is checked: this move was never charged
      delete live.pending;
      await save(live);
      return { round, refused: true };
    }
    console.error("[blackjack] action debit failed", ref, e);
    throw new TableError(503, { code: "server", error: "points are unavailable right now. try again." });
  }
  if (fault === "after-debit" && faultsOn()) throw new TableError(503, { code: "server", error: "test fault: the save after the debit failed" });
  const next = act(shoeFor(live), round, p.action);
  live.actions = [...next.actions];
  delete live.pending;
  await save(live);
  return { round: next, refused: false };
}

/** a live hand, opened and replayed; settles it if it is already over (an interrupted settle) */
async function resume(address: string, addr: string, live: Live, replayed: boolean, save: Save): Promise<HandResponse | null> {
  if (!(await ensureOpened(address, addr, live, save))) return null;
  // a double / split interrupted after its debit is finished, never dropped
  const { round } = await finishPending(address, live, roundOf(live), save);
  if (round.phase === "done") return finished(address, addr, await settle(address, addr, live, round, save), replayed);
  return liveView(live, round, await balanceOrNull(address), replayed);
}

// ── public API ─────────────────────────────────────────────────────────────

export async function getState(address: string): Promise<BlackjackState> {
  const addr = norm(address);
  let hand: HandResponse | null = null;
  let serverSeedHash: string | null = null;
  let nonce: number | null = null;
  const live = await liveHand(addr);
  if (live) {
    try {
      hand = await withLock(addr, async (save) => {
        const again = await takeUp(addr, save);
        return again ? resume(address, addr, again, true, save) : null;
      });
    } catch (e) {
      if (!(e instanceof TableError)) throw e;
      // busy (a move in flight) or points down: the client asks again shortly
    }
    // a hand that just finished during this load hands over to a fresh commitment
    if (hand && hand.table.phase === "done") {
      serverSeedHash = hand.nextServerSeedHash ?? null;
      nonce = hand.nextNonce ?? null;
      hand = null;
    }
  } else {
    const next = await nextCommit(addr);
    serverSeedHash = next.hash;
    nonce = next.nonce;
  }
  const [purse, recent] = await Promise.all([points.getPurse(address), kv().get<RecentHand[]>(K.recent(addr))]);
  return { address, ...purse, serverSeedHash: hand ? null : serverSeedHash, nonce: hand ? null : nonce, hand, recent: recent ?? [] };
}

export type DealRequest = { bet: unknown; clientSeed: unknown; serverSeedHash: unknown; nonce: unknown; sp?: unknown };

export async function dealHand(address: string, req: DealRequest): Promise<HandResponse> {
  const addr = norm(address);
  const { bet, clientSeed } = req;
  const sp = req.sp === true;
  if (!isValidBet(bet)) throw new TableError(400, { code: "bad-request", error: "pick one of the listed bet sizes" });
  if (typeof clientSeed !== "string" || !CLIENT_SEED_RE.test(clientSeed))
    throw new TableError(400, { code: "bad-request", error: "your seed must be 8–64 letters, digits, - or _" });
  if (typeof req.serverSeedHash !== "string" || !/^[0-9a-f]{64}$/i.test(req.serverSeedHash))
    throw new TableError(400, { code: "bad-request", error: "missing server seed hash" });
  if (typeof req.nonce !== "number" || !Number.isSafeInteger(req.nonce) || req.nonce < 1)
    throw new TableError(400, { code: "bad-request", error: "missing hand number" });
  const wantNonce = req.nonce;
  const hash = req.serverSeedHash.toLowerCase();
  const handId = handIdFor(hash);
  const same = (r: { clientSeed: string; bet: number }) => r.clientSeed === clientSeed && r.bet === bet;

  const dealt = await withLock(addr, async (save) => {
    // a repeat of a hand that's already over: answer with it
    const done = await kv().get<Settled>(K.done(addr, handId));
    if (done) {
      if (same(done)) return finished(address, addr, done, true);
      return stale(addr, "that seed commitment was already used");
    }
    const live = await takeUp(addr, save);
    if (live) {
      if (live.commit.hash === hash && same(live)) {
        const resumed = await resume(address, addr, live, true, save);
        if (resumed) return resumed;
        throw new TableError(402, { code: "insufficient", error: `not enough ${named(live.sp)} for that bet`, serverSeedHash: hash, nonce: live.commit.nonce });
      }
      const current = await resume(address, addr, live, false, save);
      throw new TableError(409, { code: "hand-live", error: "finish the hand on the table first", hand: current, serverSeedHash: null });
    }

    await limit("deal", addr);

    // consume the commitment: one hand per seed
    const commit = await kv().take<Commit>(K.commit(addr));
    if (!commit || typeof commit.nonce !== "number") return stale(addr, "seed commitment expired. refreshed it.");
    if (commit.hash !== hash || commit.nonce !== wantNonce) {
      await kv().set(K.commit(addr), commit, COMMIT_TTL);
      throw new TableError(409, { code: "stale-commit", error: "seed commitment changed. refreshed it.", serverSeedHash: commit.hash, nonce: commit.nonce });
    }
    const putBack = () => kv().set(K.commit(addr), commit, COMMIT_TTL);

    let balance: number;
    try {
      const purse = await points.getPurse(address);
      balance = sp ? purse.sPoints : purse.balance;
    } catch (e) {
      await putBack();
      console.error("[blackjack] balance read failed", e);
      throw new TableError(503, { code: "server", error: "points are unavailable right now. try again.", serverSeedHash: commit.hash, nonce: commit.nonce });
    }
    if (balance < bet) {
      await putBack();
      throw new TableError(402, { code: "insufficient", error: `not enough ${named(sp)} for that bet`, serverSeedHash: commit.hash, nonce: commit.nonce });
    }

    // from here the hand exists: any repeat of this request resumes it
    const fresh: Live = { commit, clientSeed, nonce: commit.nonce, bet, actions: [], at: Date.now(), opened: false, ...(sp ? { sp } : {}) };
    await save(fresh);
    const view = await resume(address, addr, fresh, false, save);
    if (!view) throw new TableError(402, { code: "insufficient", error: `not enough ${named(sp)} for that bet`, serverSeedHash: commit.hash, nonce: commit.nonce });
    return view;
  });
  held.delete(addr);
  return dealt;
}

/** `ip`: the caller's address, when known */
export type ActionRequest = { handId: unknown; seq: unknown; action: unknown; fault?: Fault; ip?: string };

/**
 * Moves that don't fit the table (an old move number, another hand, a repeat) are counted in
 * memory. Past MISS, this instance answers the next ones for the wallet by itself for a few
 * seconds, without the lock or the store. The move that fits the table the wallet was last shown
 * always goes through, and so does one other request, in case the table moved on elsewhere.
 */
type Hold = { until: number; hand: HandResponse | null; asked: boolean };
const held = new Map<string, Hold>();

const fits = (hand: HandResponse | null, handId: string, seq: number, a: Action) => !!hand && hand.handId === handId && hand.table.seq === seq && hand.table.legal[a];

function missed(addr: string, ip: string | undefined, hand: HandResponse | null, shared: boolean) {
  const own = localLimit("bj-miss", addr, MISS.wallet, 60);
  // phones share addresses: a wallet is only held for a miss of its own
  const all = !shared || !ip || ip === "unknown" || localLimit("bj-miss-ip", ip, MISS.address, 60);
  if (own && all) return;
  const now = Date.now();
  if (held.size > 2_000) for (const [k, h] of held) if (h.until <= now) held.delete(k);
  const before = held.get(addr);
  held.set(addr, { until: now + HOLD_MS, hand: hand ?? before?.hand ?? null, asked: !!before && before.until > now });
}

export async function takeAction(address: string, req: ActionRequest): Promise<HandResponse> {
  const addr = norm(address);
  const { handId, seq, action } = req;
  if (typeof handId !== "string" || !/^bj-[0-9a-f]{32}$/.test(handId)) throw new TableError(400, { code: "bad-request", error: "missing hand id" });
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0 || seq > 40) throw new TableError(400, { code: "bad-request", error: "missing move number" });
  if (typeof action !== "string" || !ACTIONS.includes(action as Action)) throw new TableError(400, { code: "bad-request", error: "hit, stand, double or split" });
  const a = action as Action;

  const h = held.get(addr);
  if (h && h.until > Date.now() && !fits(h.hand, handId, seq, a)) {
    if (h.asked) throw new TableError(429, { code: "rate-limited", error: "easy, simp. the dealer needs a breath.", retryAfterMs: h.until - Date.now() });
    h.asked = true;
  }

  try {
    const hand = await makeMove(address, addr, handId, seq, a, req.fault ?? null);
    if (hand.replayed) missed(addr, req.ip, hand, true);
    else held.delete(addr);
    return hand;
  } catch (e) {
    if (e instanceof TableError && (e.status === 409 || e.status === 429)) missed(addr, req.ip, e.body.hand ?? null, e.body.code !== "busy");
    throw e;
  }
}

function makeMove(address: string, addr: string, handId: string, seq: number, a: Action, fault: Fault): Promise<HandResponse> {
  return withLock(addr, async (save) => {
    const live = await takeUp(addr, save);
    if (!live || handIdFor(live.commit.hash) !== handId) {
      // a repeat of the move that ended this hand: answer with the result
      const done = await kv().get<Settled>(K.done(addr, handId));
      if (done && done.actions && done.actions[seq] === a) return finished(address, addr, done, true);
      const hand = done ? await finished(address, addr, done, false) : live ? await resume(address, addr, live, false, save) : null;
      throw new TableError(409, { code: "no-hand", error: done ? "that hand is already over" : "no hand on the table", hand });
    }
    if (!(await ensureOpened(address, addr, live, save))) throw new TableError(409, { code: "no-hand", error: "no hand on the table", hand: null });

    // a pending double / split is finished first, whatever this request asks for
    const hadPending = live.pending;
    let round = replay(shoeFor(live), live.bet, live.actions);
    if (hadPending) {
      const r = await finishPending(address, live, round, save, fault);
      round = r.round;
      if (r.refused && hadPending.seq === seq && hadPending.action === a) {
        const hand = round.phase === "done" ? null : liveView(live, round, await balanceOrNull(address));
        throw new TableError(402, { code: "insufficient", error: `not enough ${named(live.sp)} to ${a}`, hand });
      }
    }
    const view = async (replayed = false) =>
      round.phase === "done" ? finished(address, addr, await settle(address, addr, live, round, save), replayed) : liveView(live, round, await balanceOrNull(address), replayed);

    if (seq < live.actions.length) {
      if (live.actions[seq] === a) return view(true);
      throw new TableError(409, { code: "stale-seq", error: "the table moved on. here’s where it stands.", hand: await view() });
    }
    if (seq > live.actions.length || round.phase !== "player") {
      throw new TableError(409, { code: "stale-seq", error: "the table moved on. here’s where it stands.", hand: await view() });
    }
    if (!legal(round)[a]) throw new TableError(409, { code: "illegal", error: `you can’t ${a} right now`, hand: await view() });

    await limit("act", addr);

    let next: Round;
    if (actionCost(round, a) > 0) {
      // write-ahead: the move is on the hand before any point moves
      live.pending = { seq, action: a };
      await save(live);
      const r = await finishPending(address, live, round, save, fault);
      if (r.refused) throw new TableError(402, { code: "insufficient", error: `not enough ${named(live.sp)} to ${a}`, hand: await view() });
      next = r.round;
    } else {
      next = act(shoeFor(live), round, a);
      live.actions = [...next.actions];
      await save(live);
    }
    if (next.phase === "done") return finished(address, addr, await settle(address, addr, live, next, save), false);
    return liveView(live, next, await balanceOrNull(address));
  });
}
