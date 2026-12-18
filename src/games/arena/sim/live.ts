/**
 * Live arena simulation: runs the three staggered live games (each a round every 5 minutes) for an
 * hour of fake time with concurrent real bettors on all three, the bots, viewers polling, duplicate
 * requests, debits that time out, racing settlements and a secret rotated mid-round, then checks
 * the books.
 *
 *   node src/games/arena/sim/run.mjs --live
 *
 * Checks: every bet ends final exactly once; no stake taken twice; no win paid twice; every
 * wallet's balance = start − stakes taken + wins paid; every round's result re-verifies from its
 * revealed seed; everyone polling sees the same lineup, reveal and winner; bets after the lock
 * are refused; the cycle order and timing hold.
 */
import { webcrypto } from "node:crypto";
import assert from "node:assert/strict";
import { lineupFor, settle } from "../engine";
import { randomHex, toHex, verifyRound } from "../fair";
import { liveArena, LiveBetError, type LiveKV } from "../live/core";
import { LIVE, LIVE_GAMES, botBets, onStage, phaseAt, roundKey, roundsAt, slotAt, slotInfo, upcomingLocks, type LiveGame } from "../live/schedule";
import { showDuration } from "../ui/timeline";
import type { LiveBetRecord, LivePublic } from "../live/types";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

let clock = LIVE.epoch + 1000 * LIVE.cycleMs + 1234;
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
const points = {
  async debit(a: string, amount: number, _reason: string, ref: string) {
    await tick();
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
};

let secret = "sim-secret-one";
async function seed(game: LiveGame, slot: number) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${LIVE.tag}:${game}:${slot}`))));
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
const mk = () => liveArena({ kv: store, points, seed, now: () => clock, log: (m) => logs.push(m) });
const servers = [mk(), mk()];
const srv = () => servers[Math.floor(Math.random() * servers.length)];

let n = 0;
const ok = (name: string) => (n++, console.log(`  pass  ${name}`));

const wallets = Array.from({ length: 14 }, () => `0x${randomHex(20)}`);
// one wallet is nearly broke
balances.set(wallets[13], 30);

const CYCLES = 12; // an hour: twelve rounds of each game, 36 in all
const t0 = LIVE.epoch + slotAt("chog-fight", clock) * LIVE.cycleMs + 2 * LIVE.cycleMs;
const tEnd = t0 + CYCLES * LIVE.cycleMs;
const views = new Map<string, LivePublic[]>();
const rotatedKey = roundKey("molandak-race", slotAt("molandak-race", t0 + 7 * LIVE.cycleMs));
let refusedLate = 0;
let dupes = 0;
let pending = 0;
let rotated = false;
/** the rounds open when the secret rotated (their commitment changed under them; checked below) */
const rotatedKeys = new Set<string>();

// in the second half hour nobody's polls settle anything and no bettor checks in: those rounds are
// left for the daily cron to find on its to-do list
const quietFrom = t0 + (CYCLES / 2) * LIVE.cycleMs;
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
  for (const w of wallets) {
    if (Math.random() > 0.06) continue;
    const game = LIVE_GAMES[Math.floor(Math.random() * 3)];
    const pub = await srv().publicState(game, { sweep: false });
    const pick = Math.floor(Math.random() * pub.lineup.entrants.length);
    const stake = [10, 25, 50, 100, 250, 500, 1000][Math.floor(Math.random() * 7)];
    if (Math.random() < 0.15) failNextDebit.set(w, Math.random() < 0.5 ? 1 : 2); // 1: the retry rescues it; 2: it's left pending
    const req = { game, slot: pub.slot.slot, pick, stake, serverSeedHash: pub.serverSeedHash };
    const copies = Math.random() < 0.3 ? 3 : 1; // a double-tap / retry storm
    for (let c = 0; c < copies; c++)
      work.push(
        srv()
          .placeBet(w, req)
          .catch((e) => {
            if (!(e instanceof LiveBetError)) throw e;
            if (e.body.code === "closed") refusedLate++;
            else if (e.body.code === "already") dupes++;
            else if (e.body.code === "pending") pending++;
          }),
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

// the schedule: each game every 5 minutes; one show at a time; always a game open for bets
{
  for (const g of LIVE_GAMES) {
    const a = slotInfo(g, 500);
    const b = slotInfo(g, 501);
    assert.equal(b.openAt - a.openAt, LIVE.cycleMs);
    assert.equal(a.closeAt, b.openAt);
    assert.equal(slotAt(g, a.openAt), 500);
    assert.equal(slotAt(g, a.closeAt - 1), 500);
  }
  // every game's show fits its slot in the cycle (real scripts, many rounds), and never overruns the next show
  for (const [, vs] of views) {
    const v = vs.find((x) => x.reveal);
    if (!v) continue;
    assert.ok(v.reveal!.showMs <= LIVE.showMaxMs[v.slot.game], `${v.slot.game} show ${v.reveal!.showMs} ms is longer than its window`);
    assert.equal(v.reveal!.showMs, Math.ceil(showDuration(v.reveal!.script)));
  }
  let minOpen = Infinity;
  let maxShowing = 0;
  // while a show is on, the other two games both take bets, bar a short handover after each bell
  const HANDOVER = 3_000;
  let handover = 0;
  for (let t = t0; t < t0 + LIVE.cycleMs; t += 250) {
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
    const i = slotInfo(g, 500);
    assert.ok(i.closeAt - (i.lockAt + LIVE.showMaxMs[g]) >= 10_000, `${g}: result shows at least 10 s`);
  }
  const ends = LIVE_GAMES.map((g) => ({ g, start: LIVE.lockOffsetMs[g], end: LIVE.lockOffsetMs[g] + LIVE.showMaxMs[g] })).sort((a, b) => a.start - b.start);
  const gaps = ends.map((e, i) => (i + 1 < ends.length ? ends[i + 1].start : ends[0].start + LIVE.cycleMs) - e.end);
  assert.ok(Math.min(...gaps) >= 10_000, "at least 10 s between shows");
  ok(`schedule: each game every ${LIVE.cycleMs / 60000} min; shows back to back with ${gaps.map((x) => (x / 1000).toFixed(1)).join(" / ")} s between; one show at a time; while one is on the other two take bets (handovers ${(handover / 1000).toFixed(1)} s a cycle in all)`);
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
  const check = await verifyRound({ game: v.slot.game, serverSeed: r.serverSeed, serverSeedHash: r.serverSeedHash, clientSeed: r.clientSeed, nonce: r.nonce, pick: 0, stake: 100, winner: r.winner, win: settle(v.lineup, 0, 100, r.winner).win }, lineupFor(v.slot.game, r.serverSeedHash));
  assert.ok(check.hashOk && check.outcomeOk);
}
ok("every round re-verifies from its revealed seed");

// the books
let stakesTaken = 0;
let winsPaid = 0;
let bets = 0;
let refunded = 0;
let voided = 0;
for (const [k, v] of store.dump()) {
  if (!/^live:[a-z-]+:bets:/.test(k)) continue;
  for (const [addr, b] of (v as { v: Map<string, LiveBetRecord> }).v) {
    bets++;
    assert.ok(["settled", "void", "refunded"].includes(b.status), `bet ${k} ${addr} left ${b.status}`);
    if (b.status === "void") voided++;
    else {
      stakesTaken += b.stake;
      winsPaid += b.win ?? 0;
      if (b.status === "refunded") refunded++;
    }
  }
}
// a bet whose debit landed only after the lock (settlement's retry) is void, its stake handed back
const voidRefunds = [...receipts].filter(([id]) => id.startsWith("c:") && id.endsWith(":void")).reduce((s, [, a]) => s + a, 0);
assert.equal(stakesTaken + voidRefunds, taken, "every stake taken belongs to exactly one standing bet, or was handed back");
assert.equal(winsPaid + voidRefunds, paid, "every win paid exactly once");
for (const w of wallets) {
  const debits = [...receipts].filter(([id]) => id.startsWith(`d:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const credits = [...receipts].filter(([id]) => id.startsWith(`c:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const start = w === wallets[13] ? 30 : START;
  assert.equal(balances.get(w) ?? start, start - debits + credits);
}
ok(`books balance: ${bets} bets (${voided} voided, ${refunded} refunded after the secret rotation), ${stakesTaken} staked, ${winsPaid} paid, no double charge or pay`);
assert.ok(dupes > 0 && pending > 0);
ok(`repeat requests absorbed (identical retries finish the same bet; ${dupes} second bets refused); ${pending} timed-out debits reconciled (${voidRefunds} points handed back for debits that only landed after the lock)`);
assert.ok(refunded > 0, "the rotated secret's in-flight bets were refunded");
assert.ok(logs.some((l) => l.includes("settlement mismatch")), "mismatch logged");
ok("a secret rotated mid-round refunds that round's bets and logs the mismatch");
ok(`late bets refused at the lock (${refusedLate} during the run, plus one probe per round)`);

// bots: deterministic, marked, never touch points
{
  const h = randomHex(32);
  const L = lineupFor("chog-fight", h);
  assert.deepEqual(botBets(h, L), botBets(h, L));
  const all = Array.from({ length: 300 }, () => {
    const hh = randomHex(32);
    return botBets(hh, lineupFor("molandak-race", hh));
  });
  const perRound = all.map((b) => b.length);
  assert.ok(Math.min(...perRound) >= 3 && Math.max(...perRound) <= 5, "3 to 5 bots every round");
  assert.ok(perRound.reduce((a, b) => a + b, 0) / perRound.length >= 3, "3+ bots per round on average");
  assert.ok(all.flat().every((b) => b.at >= 0 && b.at < LIVE.betMs["molandak-race"]));
  const chogBots = Array.from({ length: 200 }, () => {
    const hh = randomHex(32);
    return botBets(hh, lineupFor("chog-fight", hh));
  });
  assert.ok(chogBots.flat().every((b) => b.at >= 0 && b.at < LIVE.betMs["chog-fight"]), "each game's bots bet inside its own window");
  assert.ok(![...receipts.keys()].some((id) => id.includes("bot")), "bots never touch points");
  ok(`bots: deterministic per round, ${(perRound.reduce((a, b) => a + b, 0) / perRound.length).toFixed(1)} bets a round on average, all inside the betting window, no points moved`);
}

// the Redis budget: what one viewer, one bet and one settlement cost, in commands
{
  failNextDebit.clear(); // the stress run's injected timeouts are over
  const fresh = liveArena({ kv: store, points, seed, now: () => clock, log: () => {} });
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
  const pollsPerRound = Math.ceil(LIVE.betMs[G] / 30_000) + 3;
  const roundsPerMonth = (30 * 24 * 60 * 60_000) / LIVE.cycleMs;
  const viewerMonth = roundsPerMonth * (pollsPerRound * perPoll + emptySettle);
  console.log(`  cost  one public poll ${perPoll} cmd (after settle ${afterDone}); an empty round settles in ${emptySettle}; a bet ${perBet}; your bets ${perMine}`);
  console.log(`  cost  one game's room open all month (any number of viewers, CDN-shared): ~${Math.round(viewerMonth / 1000)}k commands (all three watched round the clock: ~${Math.round((3 * viewerMonth) / 1000)}k); each bet + its 2 checks ~${perBet + 2 * perMine}`);
  assert.ok(perPoll <= 1 && emptySettle <= 1, "a poll and an empty round cost at most one command each");
  ok("Redis cost per poll, empty round, bet and check are bounded");
}

console.log(`\n${n} checks passed`);
