/**
 * Live arena simulation: runs the three staggered live games (each a round every six minutes) for an
 * hour of fake time with concurrent real bettors on all three (old clients with one bet a round,
 * and new ones backing several picks, topping up and cancelling), the house crowd, viewers polling,
 * duplicate requests, debits that time out, racing settlements and a secret rotated mid-round,
 * then checks the books.
 *
 *   node src/games/arena/sim/run.mjs --live
 *
 * Checks: every stake ends final exactly once; no stake taken twice; no win or refund paid twice;
 * a cancel is refunded once and never wins; every wallet's balance = start − stakes taken + paid;
 * each wallet's weekly-board round count is one per round it played to the result (never a round
 * it only cancelled or that was voided/refunded; never by a bet's debit); every round's result re-verifies from its
 * revealed seed; everyone polling sees the same lineup, reveal and winner; bets after the lock
 * are refused; the cycle order and timing hold.
 */
import { webcrypto } from "node:crypto";
import assert from "node:assert/strict";
import { settle } from "../engine";
import { randomHex, toHex, verifyRound } from "../fair";
import { liveArena, LiveBetError, type LiveKV } from "../live/core";
import {
  BOT_MAX,
  BOT_MIN,
  LIVE,
  LIVE_BETS,
  LIVE_GAMES,
  cycleMsOf,
  cycleStart,
  restsSlot,
  betMsOf,
  botBets,
  liveLineup,
  lockOffsetOf,
  onStage,
  phaseAt,
  roundKey,
  roundsAt,
  showMaxOf,
  slotAt,
  slotInfo,
  upcomingLocks,
  type LiveGame,
} from "../live/schedule";
import { showDuration } from "../ui/timeline";
import type { LiveBetRecord, LivePublic } from "../live/types";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

// well after the last cutover, so this is the timetable players get today
let clock = cycleStart(restsSlot + 20) + 1234;
const CYCLE = cycleMsOf(restsSlot + 20);
const tick = () => new Promise<void>((r) => setImmediate(r));

/* a store with real interleaving: every call yields first, so concurrent requests race */
function memKV(): LiveKV & { dump(): Map<string, unknown> } {
  const m = new Map<string, { v: unknown; exp: number }>();
  const live = (k: string) => {
    const e = m.get(k);
    if (!e) return null;
    if (e.exp && e.exp < clock) return (m.delete(k), null);
    return e;
  };
  const hash = (k: string, create: boolean) => {
    const e = live(k);
    if (e) return e.v as Map<string, unknown>;
    if (!create) return null;
    const h = new Map<string, unknown>();
    m.set(k, { v: h, exp: 0 });
    return h;
  };
  const c = <T,>(v: T): T => (v === undefined || v === null ? v : structuredClone(v));
  return {
    dump: () => m,
    async get(k) { await tick(); return c((live(k)?.v ?? null) as never); },
    async set(k, v, ttl) { await tick(); m.set(k, { v: c(v), exp: ttl ? clock + ttl * 1000 : 0 }); },
    async del(k) { await tick(); m.delete(k); },
    async setnx(k, v, ttl) { await tick(); if (live(k)) return false; m.set(k, { v: c(v), exp: ttl ? clock + ttl * 1000 : 0 }); return true; },
    async hsetnx(k, f, v) { await tick(); const h = hash(k, true)!; if (h.has(f)) return false; h.set(f, c(v)); return true; },
    async hset(k, f, v) { await tick(); hash(k, true)!.set(f, c(v)); },
    async hget(k, f) { await tick(); const v = hash(k, false)?.get(f); return v === undefined ? null : (c(v) as never); },
    async hgetall(k) { await tick(); const h = hash(k, false); return h && h.size ? (Object.fromEntries([...h].map(([f, v]) => [f, c(v)])) as never) : null; },
    async hdel(k, f) { await tick(); hash(k, false)?.delete(f); },
    async expire(k, ttl) { await tick(); const e = live(k); if (e) e.exp = clock + ttl * 1000; },
    async delIf(k, v) { await tick(); if (live(k)?.v !== v) return false; m.delete(k); return true; },
    async hwriteIf(lock, token, k, f, v, opts) {
      await tick();
      if (live(lock)?.v !== token) return "lost";
      if (v === null) return (hash(k, false)?.delete(f), "ok");
      const h = hash(k, true)!;
      if (opts?.nx && h.has(f)) return "exists";
      h.set(f, c(v));
      return "ok";
    },
  };
}

/* a points ledger with the real contract: debit refuses a short balance; both idempotent per (address, refId) */
class Insufficient extends Error {}
const START = 5_000;
const balances = new Map<string, number>();
const receipts = new Map<string, number>();
/** when each receipt was written (the ledger entry's ts) */
const receiptAt = new Map<string, number>();
let taken = 0;
let paid = 0;
/** wallet → how many of its next debit calls time out (2: the bet's debit and core's one retry) */
const failNextDebit = new Map<string, number>();
/** "<wallet>|<round id>" counted for the weekly board, and how many times (must be once) */
const roundCounts = new Map<string, number>();
/** bet debits that would have counted a round themselves (the live core counts at settlement) */
let debitsCounting = 0;
const points = {
  async debit(a: string, amount: number, reason: string, ref: string, opts?: { countRound?: boolean }) {
    await tick();
    if (reason.endsWith(":bet") && opts?.countRound !== false) debitsCounting++;
    const id = `d:${a}:${ref}`;
    const fails = failNextDebit.get(a) ?? 0;
    if (fails > 0) {
      if (fails === 1) failNextDebit.delete(a);
      else failNextDebit.set(a, fails - 1);
      // the debit LANDS but the answer is lost (the worst case), half the time; else it never lands
      if (Math.random() < 0.5 && !receipts.has(id) && (balances.get(a) ?? START) >= amount) {
        receipts.set(id, amount);
        receiptAt.set(id, clock);
        balances.set(a, (balances.get(a) ?? START) - amount);
        taken += amount;
      }
      throw new Error("timeout");
    }
    // like the real ledger: a duplicate answers with the original entry (and its time)
    if (receipts.has(id)) return { duplicate: true, entry: { ts: receiptAt.get(id) } };
    const b = balances.get(a) ?? START;
    if (b < amount) throw new Insufficient();
    receipts.set(id, amount);
    receiptAt.set(id, clock);
    balances.set(a, b - amount);
    taken += amount;
    return { duplicate: false, entry: { ts: clock } };
  },
  async credit(a: string, amount: number, _reason: string, ref: string) {
    await tick();
    const id = `c:${a}:${ref}`;
    if (receipts.has(id)) return;
    receipts.set(id, amount);
    balances.set(a, (balances.get(a) ?? START) + amount);
    paid += amount;
  },
  async getBalance(a: string) {
    await tick();
    return balances.get(a) ?? START;
  },
  isInsufficient: (e: unknown) => e instanceof Insufficient,
  // the ledger's countGameRound: idempotent per (address, refId)
  async countRound(a: string, ref: string) {
    await tick();
    const k = `${a}|${ref}`;
    roundCounts.set(k, (roundCounts.get(k) ?? 0) + 1);
  },
};

let secret = "sim-secret-one";
async function seed(game: LiveGame, slot: number) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${LIVE.tag}:${game}:${slot}`))));
}

/** the boosts' own seed (LIVE.boostTag), from the same secret */
async function boostSeed(game: LiveGame, slot: number) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${LIVE.boostTag}:${game}:${slot}`))));
}

const logs: string[] = [];
const raw = memKV();
/* every store call counted: the Redis budget (free plan: 500k commands a month) */
let commands = 0;
const store = new Proxy(raw, {
  get(t, k) {
    const v = (t as unknown as Record<string | symbol, unknown>)[k];
    if (typeof v !== "function" || k === "dump") return v;
    return (...a: unknown[]) => (commands++, (v as (...x: unknown[]) => unknown).apply(t, a));
  },
}) as typeof raw;
// two server instances on one store (separate caches), like two serverless instances
const mk = () => liveArena({ kv: store, points, seed, boostSeed, now: () => clock, log: (m) => logs.push(m) });
const servers = [mk(), mk()];
const srv = () => servers[Math.floor(Math.random() * servers.length)];

let n = 0;
const ok = (name: string) => (n++, console.log(`  pass  ${name}`));

const wallets = Array.from({ length: 14 }, () => `0x${randomHex(20)}`);
// one wallet is nearly broke
balances.set(wallets[13], 30);

const CYCLES = 12; // twelve rounds of each game, 36 in all
const t0 = cycleStart(slotAt("chog-fight", clock) + 2);
const tEnd = t0 + CYCLES * CYCLE;
const views = new Map<string, LivePublic[]>();
const rotatedKey = roundKey("molandak-race", slotAt("molandak-race", t0 + 7 * CYCLE));
let refusedLate = 0;
let dupes = 0;
let pending = 0;
let limited = 0;
let busy = 0;
let cancels = 0;
let rotated = false;
/** the rounds open when the secret rotated (their commitment changed under them; checked below) */
const rotatedKeys = new Set<string>();

// in the second half hour nobody's polls settle anything and no bettor checks in: those rounds are
// left for the daily cron to find on its to-do list
const quietFrom = t0 + (CYCLES / 2) * CYCLE;
// walk the hour in 5 s steps; at each step viewers poll every game and some wallets bet on whichever game is open
for (let t = t0; t < tEnd; t += 5_000) {
  clock = t + Math.floor(Math.random() * 4_000);
  // the secret is rotated (and the app redeployed: fresh instances) in the middle of one round's betting
  const rot = slotInfo("molandak-race", Number(rotatedKey.split(":")[1]));
  if (!rotated && clock > rot.openAt + 90_000) {
    rotated = true;
    for (const r of roundsAt(clock)) rotatedKeys.add(roundKey(r.game, r.slot));
    secret = "sim-secret-rotated";
    servers.splice(0, 2, mk(), mk());
  }
  const work: Promise<unknown>[] = [];
  for (const game of LIVE_GAMES)
    for (let v = 0; v < 2; v++)
      work.push(
        srv()
          .publicState(game, { sweep: t < quietFrom })
          .then((p) => {
            const k = roundKey(p.slot.game, p.slot.slot);
            (views.get(k) ?? views.set(k, []).get(k)!).push(p);
          }),
      );
  const refused = (e: unknown) => {
    if (!(e instanceof LiveBetError)) throw e;
    if (e.body.code === "closed") refusedLate++;
    else if (e.body.code === "already") dupes++;
    else if (e.body.code === "pending") pending++;
    else if (e.body.code === "limit") limited++;
    else if (e.body.code === "busy") busy++;
  };
  for (const [wi, w] of wallets.entries()) {
    // the first half are old clients (one bet a round, no request id); the rest are new ones:
    // several picks, top-ups, now and then a cancel
    const modern = wi >= 7;
    if (Math.random() > (modern ? 0.1 : 0.06)) continue;
    const game = LIVE_GAMES[Math.floor(Math.random() * 3)];
    const pub = await srv().publicState(game, { sweep: false });
    const pick = Math.floor(Math.random() * pub.lineup.entrants.length);
    const stake = [10, 25, 50, 100, 250, 500, 1000][Math.floor(Math.random() * 7)];
    if (Math.random() < 0.15) failNextDebit.set(w, Math.random() < 0.5 ? 1 : 2); // 1: the retry rescues it; 2: it's left pending
    const req = { game, slot: pub.slot.slot, pick, stake, serverSeedHash: pub.serverSeedHash, ...(modern ? { req: randomHex(8) } : {}) };
    const copies = Math.random() < 0.3 ? 3 : 1; // a double-tap / retry storm (the same request id)
    for (let c = 0; c < copies; c++)
      work.push(
        srv()
          .placeBet(w, req)
          .then(async (r) => {
            // a new client sometimes thinks better of it inside the 5 s
            if (modern && c === 0 && Math.random() < 0.25) {
              await srv()
                .cancelBet(w, { game, slot: req.slot, n: r.bet.n })
                .then(() => cancels++)
                .catch(refused);
            }
          })
          .catch(refused),
      );
  }
  // bettors check in now and then (settlement racing the viewers')
  if (t < quietFrom && Math.random() < 0.3) for (const w of wallets.slice(0, 4)) work.push(srv().mine(w));
  await Promise.all(work);
}
// a bet sent just after each game's lock must be refused
for (const game of LIVE_GAMES) {
  const info = slotInfo(game, slotAt(game, clock) + 1);
  clock = info.lockAt - LIVE.serverGraceMs + 1;
  const pub = await srv().publicState(game, { sweep: false });
  await assert.rejects(srv().placeBet(wallets[0], { game, slot: info.slot, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash }), (e: unknown) => e instanceof LiveBetError && ["closed", "already"].includes(e.body.code));
  await assert.rejects(srv().placeBet(wallets[0], { game: "slot", slot: info.slot, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash }), (e: unknown) => e instanceof LiveBetError && e.body.code === "bad-request");
}
// one new client's whole round on each game: three picks, a fourth refused, top-ups sent at once,
// a cancel, a double cancel, a re-bet on the cancelled pick, and a cancel that races the lock
const probe = `0x${randomHex(20)}`;
wallets.push(probe);
for (const game of LIVE_GAMES) {
  const info = slotInfo(game, slotAt(game, clock) + 1);
  clock = info.openAt + 15_000;
  const pub = await srv().publicState(game, { sweep: false });
  const k = pub.lineup.entrants.length;
  const B = (pick: number, stake: number) => srv().placeBet(probe, { game, slot: info.slot, pick, stake, serverSeedHash: pub.serverSeedHash, req: randomHex(8) });
  const picks = Array.from({ length: Math.min(k, LIVE_BETS.maxPicks) }, (_, i) => i);
  for (const p of picks) await B(p, 100);
  if (k > LIVE_BETS.maxPicks) await assert.rejects(B(LIVE_BETS.maxPicks, 10), (e: unknown) => e instanceof LiveBetError && e.body.code === "limit");
  // three top-ups at once: each is either taken or told to wait, never doubled
  const tops = await Promise.allSettled([B(0, 50), B(0, 50), B(0, 50)]);
  const took = tops.filter((x) => x.status === "fulfilled").length;
  assert.ok(took >= 1 && tops.every((x) => x.status === "fulfilled" || (x.reason as LiveBetError).body.code === "busy"));
  const c = await B(1, 250);
  const [x, y] = await Promise.allSettled([srv().cancelBet(probe, { game, slot: info.slot, n: c.bet.n }), srv().cancelBet(probe, { game, slot: info.slot, n: c.bet.n })]);
  assert.ok([x, y].some((r) => r.status === "fulfilled" && r.value.bet.status === "cancelled"));
  assert.equal((await srv().cancelBet(probe, { game, slot: info.slot, n: c.bet.n })).bet.status, "cancelled", "a second cancel is the same cancel");
  await B(1, 25); // the cancelled pick can be backed again
  // a cancel sent in the last seconds before the off is refused, inside its 5 s or not
  clock = info.lockAt - LIVE_BETS.serverCancelCutoffMs - 1_000;
  const late = await B(2 % k, 10);
  clock = info.lockAt - LIVE_BETS.serverCancelCutoffMs + 1;
  await assert.rejects(srv().cancelBet(probe, { game, slot: info.slot, n: late.bet.n }), (e: unknown) => e instanceof LiveBetError && e.body.code === "too-late");
  cancels++;
  const m = await srv().mine(probe);
  const mineHere = m.bets.filter((b) => b.game === game && b.slot === info.slot);
  assert.equal(mineHere.length, picks.length + took + 3);
  assert.equal(mineHere.filter((b) => b.status === "cancelled").length, 1);
}
ok(`a new client's round on each game: ${LIVE_BETS.maxPicks} picks then a refused one, top-ups at once never doubled, cancel + double cancel refunded once, re-bet after a cancel, no cancel in the last ${LIVE_BETS.serverCancelCutoffMs / 1000} s`);
// let everything settle the way production does: nobody looks again; a day later the daily cron
// runs on fresh instances (no memory of the run) and reaches back only 24 rounds (2 h) per game, so
// every older round with a bet must be found through the to-do list alone
clock += 24 * 60 * 60 * 1000;
failNextDebit.clear();
const openList = () => (raw.dump().get("live:open") as { v: Map<string, unknown> } | undefined)?.v.size ?? 0;
const listedBefore = openList();
const cron = await Promise.all([mk().sweepRecent(24), mk().sweepRecent(24)]); // two cron calls racing
// a round the race left half-done (the other instance held its lock) is still listed; the next run finishes it
clock += 60_000;
const again = await mk().sweepRecent(24);
assert.equal(openList(), 0, "the to-do list is empty once everything has settled");
assert.ok(listedBefore >= 12, `the quiet half hour left its rounds to the cron (${listedBefore} listed)`);
ok(`the daily cron alone settles every round older than its 2 h reach: ${listedBefore} listed rounds (${cron.map((c) => c.listed).join(" / ")} seen by two racing runs, ${again.listed} left for the next), list empty after`);

// the schedule: each game once a cycle; one show at a time; always a game open for bets
{
  for (const g of LIVE_GAMES) {
    const a = slotInfo(g, 500);
    const b = slotInfo(g, 501);
    assert.equal(b.openAt - a.openAt, LIVE.cycleMs);
    assert.equal(slotInfo(g, slotAt(g, t0) + 1).openAt - slotInfo(g, slotAt(g, t0)).openAt, CYCLE);
    assert.equal(a.closeAt, b.openAt);
    assert.equal(slotAt(g, a.openAt), 500);
    assert.equal(slotAt(g, a.closeAt - 1), 500);
  }
  // every game's show fits its slot in the cycle (real scripts, many rounds), and never overruns the next show
  for (const [, vs] of views) {
    const v = vs.find((x) => x.reveal);
    if (!v) continue;
    assert.ok(v.reveal!.showMs <= showMaxOf(v.slot.game, v.slot.slot), `${v.slot.game} show ${v.reveal!.showMs} ms is longer than its window`);
    assert.equal(v.reveal!.showMs, Math.ceil(showDuration(v.reveal!.script)));
  }
  let minOpen = Infinity;
  let maxShowing = 0;
  // while a show is on, the other two games both take bets, bar a short handover after each bell
  // (since Derby v4: Chog's round reopens ~11 s into the Derby's show, ~14 s since v5's earlier gates)
  const HANDOVER = 14_500;
  let handover = 0;
  for (let t = t0; t < t0 + CYCLE; t += 250) {
    const rs = roundsAt(t);
    const on = rs.filter((r) => phaseAt(r, t) === "showing");
    const open = rs.filter((r) => t < r.lockAt - LIVE.clientGraceMs);
    maxShowing = Math.max(maxShowing, on.length);
    minOpen = Math.min(minOpen, open.length);
    if (on.length === 1 && open.length < 2) {
      assert.ok(t - on[0].lockAt <= HANDOVER, `${on[0].game} is on at +${((t - t0) / 1000).toFixed(1)} s but only ${open.map((r) => r.game).join(", ")} take bets`);
      handover += 250;
    }
    assert.ok(upcomingLocks(t, 1)[0].lockAt > t);
    assert.ok(LIVE_GAMES.includes(onStage(t)));
  }
  assert.equal(maxShowing, 1, "never two shows at once");
  assert.ok(minOpen >= 1, "at every moment at least one game is taking bets");
  // each game's result stays up a while before its next round opens
  for (const g of LIVE_GAMES) {
    const k = slotAt(g, t0);
    const i = slotInfo(g, k);
    assert.ok(i.closeAt - (i.lockAt + showMaxOf(g, k)) >= 10_000, `${g}: result shows at least 10 s`);
  }
  const ends = LIVE_GAMES.map((g) => {
    const k = slotAt(g, t0);
    return { g, start: lockOffsetOf(g, k), end: lockOffsetOf(g, k) + showMaxOf(g, k) };
  }).sort((a, b) => a.start - b.start);
  const gaps = ends.map((e, i) => (i + 1 < ends.length ? ends[i + 1].start : ends[0].start + CYCLE) - e.end);
  // (0.8 s with Derby v5's five-minute cycle; the six-minute one gives every show a breather)
  assert.ok(Math.min(...gaps) >= 9_000, "at least 9 s between shows");
  ok(`schedule: each game every ${CYCLE / 60000} min; shows back to back with ${gaps.map((x) => (x / 1000).toFixed(1)).join(" / ")} s between; one show at a time; while one is on the other two take bets (handovers ${(handover / 1000).toFixed(1)} s a cycle in all)`);
}

// everyone saw the same round
for (const [key, vs] of views) {
  if (rotatedKeys.has(key)) continue; // rounds open when the secret rotated (checked below)
  const own = vs;
  assert.ok(own.length > 0);
  for (const v of own) {
    assert.equal(v.serverSeedHash, own[0].serverSeedHash);
    assert.deepEqual(v.lineup, own[0].lineup);
    assert.deepEqual(v.bots, own[0].bots);
    assert.equal(v.reveal === null, v.now < v.slot.lockAt, "reveal only after the lock");
  }
  const reveals = own.filter((v) => v.reveal).map((v) => v.reveal!);
  for (const r of reveals) assert.deepEqual(r, reveals[0]);
}
ok("all viewers (both instances) saw the same lineup, bots, reveal and winner; no reveal before the lock");

// each round verifies from its revealed seed
for (const [, vs] of views) {
  const v = vs.find((x) => x.reveal);
  if (!v) continue;
  const r = v.reveal!;
  const L = liveLineup(v.slot.game, v.slot.slot, r.serverSeedHash);
  assert.deepEqual(v.lineup, L, "the lineup re-derives from the commitment");
  const check = await verifyRound({ game: v.slot.game, serverSeed: r.serverSeed, serverSeedHash: r.serverSeedHash, clientSeed: r.clientSeed, nonce: r.nonce, pick: 0, stake: 100, winner: r.winner, win: settle(v.lineup, 0, 100, r.winner, v.slot.lockAt).win }, L);
  assert.ok(check.hashOk && check.outcomeOk);
}
ok("every round re-verifies from its revealed seed");

// the books
let stakesTaken = 0;
let winsPaid = 0;
let bets = 0;
let refunded = 0;
let voided = 0;
let cancelled = 0;
let cancelledStakes = 0;
for (const [k, v] of store.dump()) {
  if (!/^live:[a-z-]+:bets:/.test(k)) continue;
  for (const [addr, b] of (v as { v: Map<string, LiveBetRecord> }).v) {
    bets++;
    assert.ok(["settled", "void", "refunded", "cancelled"].includes(b.status), `bet ${k} ${addr} left ${b.status}`);
    if (b.status === "void") voided++;
    else if (b.status === "cancelled") {
      cancelled++;
      cancelledStakes += b.stake;
      assert.equal(b.win, undefined, "a cancelled stake never wins");
    } else {
      stakesTaken += b.stake;
      winsPaid += b.win ?? 0;
      if (b.status === "refunded") refunded++;
    }
  }
}
// a bet whose debit landed only after the lock (settlement's retry) is void, its stake handed back
const voidRefunds = [...receipts].filter(([id]) => id.startsWith("c:") && id.endsWith(":void")).reduce((s, [, a]) => s + a, 0);
const cancelRefunds = [...receipts].filter(([id]) => id.startsWith("c:") && id.endsWith(":cancel")).reduce((s, [, a]) => s + a, 0);
assert.equal(cancelRefunds, cancelledStakes, "every cancelled stake came back exactly once");
assert.equal(stakesTaken + voidRefunds + cancelRefunds, taken, "every stake taken belongs to exactly one standing bet, or was handed back");
assert.equal(winsPaid + voidRefunds + cancelRefunds, paid, "every win paid exactly once");
for (const w of wallets) {
  const debits = [...receipts].filter(([id]) => id.startsWith(`d:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const credits = [...receipts].filter(([id]) => id.startsWith(`c:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const start = w === wallets[13] ? 30 : START;
  assert.equal(balances.get(w) ?? start, start - debits + credits);
}
ok(`books balance: ${bets} stakes (${voided} voided, ${cancelled} cancelled, ${refunded} refunded after the secret rotation), ${stakesTaken} staked, ${winsPaid} paid, ${cancelRefunds} cancelled back, no double charge or pay`);
// the weekly board: a round counts for a wallet iff one of its stakes there settled (won or lost)
{
  assert.ok(slotInfo("chog-fight", slotAt("chog-fight", t0)).lockAt >= LIVE.roundsCountAt, "the sim's rounds are all counted at settlement");
  const want = new Set<string>();
  let cancelOnly = 0;
  for (const [k, v] of store.dump()) {
    const m = /^live:([a-z-]+):bets:(\d+)$/.exec(k);
    if (!m) continue;
    const byWallet = new Map<string, string[]>();
    for (const [field, b] of (v as { v: Map<string, LiveBetRecord> }).v) {
      const a = field.split("#")[0];
      byWallet.set(a, [...(byWallet.get(a) ?? []), b.status]);
    }
    for (const [a, st] of byWallet) {
      if (st.includes("settled")) want.add(`${a}|live-${m[1]}-${m[2]}`);
      else if (st.includes("cancelled")) cancelOnly++;
    }
  }
  // a count call may repeat (a settlement retried): the ledger keeps one per (wallet, round)
  assert.deepEqual([...roundCounts.keys()].sort(), [...want].sort(), "a count for each wallet and round played to the result, none for cancelled/voided/refunded ones");
  assert.equal(debitsCounting, 0, "no bet debit counts a round itself");
  ok(`weekly board: ${want.size} (wallet, round) pairs counted at settlement (the ledger keeps one per pair); ${cancelOnly} cancelled-only rounds not counted; no debit counted a round`);
}
assert.ok(dupes > 0 && pending > 0 && cancelled > 3);
ok(`new clients: ${cancels} stakes cancelled in time, ${limited} stakes over a limit refused, ${busy} overlapping requests told to wait`);
ok(`repeat requests absorbed (identical retries finish the same bet; ${dupes} second bets refused); ${pending} timed-out debits reconciled (${voidRefunds} points handed back for debits that only landed after the lock)`);
assert.ok(refunded > 0, "the rotated secret's in-flight bets were refunded");
assert.ok(logs.some((l) => l.includes("settlement mismatch")), "mismatch logged");
ok("a secret rotated mid-round refunds that round's bets and logs the mismatch");
ok(`late bets refused at the lock (${refusedLate} during the run, plus one probe per round)`);

// the house crowd: deterministic, BOT_MIN to BOT_MAX a round, inside the window, never touching points
{
  const slot = slotAt("molandak-race", clock);
  const h = randomHex(32);
  const L = liveLineup("chog-fight", slot, h);
  assert.deepEqual(botBets(h, L, slot), botBets(h, L, slot));
  const all = Array.from({ length: 300 }, () => {
    const hh = randomHex(32);
    return botBets(hh, liveLineup("molandak-race", slot, hh), slot);
  });
  const perRound = all.map((b) => b.length);
  assert.ok(Math.min(...perRound) >= BOT_MIN && Math.max(...perRound) <= BOT_MAX, `${BOT_MIN} to ${BOT_MAX} in the room every round`);
  assert.ok(new Set(perRound).size >= 6, "the room's size varies");
  assert.ok(all.flat().every((b) => b.at >= 0 && b.at < betMsOf("molandak-race", slot)));
  const chogSlot = slotAt("chog-fight", clock);
  const chogBots = Array.from({ length: 200 }, () => {
    const hh = randomHex(32);
    return botBets(hh, liveLineup("chog-fight", chogSlot, hh), chogSlot);
  });
  assert.ok(chogBots.flat().every((b) => b.at >= 0 && b.at < betMsOf("chog-fight", chogSlot)), "each game's crowd bets inside its own window");
  assert.ok(![...receipts.keys()].some((id) => id.includes("crowd") || id.includes("bot")), "the crowd never touches points");
  ok(`house crowd: deterministic per round, ${(perRound.reduce((a, b) => a + b, 0) / perRound.length).toFixed(1)} a round on average (${Math.min(...perRound)}–${Math.max(...perRound)}), all inside the betting window, no points moved`);
}

// the Redis budget: what one viewer, one bet and one settlement cost, in commands
{
  failNextDebit.clear(); // the stress run's injected timeouts are over
  const fresh = liveArena({ kv: store, points, seed, boostSeed, now: () => clock, log: () => {} });
  const G: LiveGame = "chog-fight";
  const quiet = slotAt(G, clock) + 50; // a round nobody bets on
  const qi = slotInfo(G, quiet);
  clock = qi.openAt + 10_000;
  await fresh.publicState(G);
  let c0 = commands;
  await fresh.publicState(G);
  const perPoll = commands - c0;
  clock = qi.closeAt - 1_000;
  c0 = commands;
  await fresh.publicState(G); // settles the empty round
  const emptySettle = commands - c0 - perPoll;
  c0 = commands;
  await fresh.publicState(G);
  const afterDone = commands - c0;
  // one bet and the bettor's two checks
  const busy = quiet + 1;
  clock = slotInfo(G, busy).openAt + 5_000;
  const pub = await fresh.publicState(G, { sweep: false });
  c0 = commands;
  await fresh.placeBet(wallets[1], { game: G, slot: busy, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash });
  const perBet = commands - c0;
  c0 = commands;
  await fresh.mine(wallets[1]);
  const perMine = commands - c0;
  // one viewer with a room open all month: ~9 public calls a round (every 30 s while betting,
  // then the lock, the results, the next round); the CDN shares those between viewers
  const pollsPerRound = Math.ceil(betMsOf(G, quiet) / 30_000) + 3;
  const roundsPerMonth = (30 * 24 * 60 * 60_000) / CYCLE;
  const viewerMonth = roundsPerMonth * (pollsPerRound * perPoll + emptySettle);
  console.log(`  cost  one public poll ${perPoll} cmd (after settle ${afterDone}); an empty round settles in ${emptySettle}; a bet ${perBet}; your bets ${perMine}`);
  console.log(`  cost  one game's room open all month (any number of viewers, CDN-shared): ~${Math.round(viewerMonth / 1000)}k commands (all three watched round the clock: ~${Math.round((3 * viewerMonth) / 1000)}k); each bet + its 2 checks ~${perBet + 2 * perMine}`);
  assert.ok(perPoll <= 1 && emptySettle <= 1, "a poll and an empty round cost at most one command each");
  ok("Redis cost per poll, empty round, bet and check are bounded");
}

console.log(`\n${n} checks passed`);
