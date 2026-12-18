/**
 * Live arena simulation: runs the 5-minute cycle for several hours of fake time with concurrent
 * real bettors, the bots, viewers polling, duplicate requests, debits that time out, racing
 * settlements and a secret rotated mid-round, then checks the books.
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
import { LIVE, botBets, slotAt, slotInfo } from "../live/schedule";
import type { LiveBetRecord, LivePublic } from "../live/types";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

let clock = LIVE.epoch + 1000 * LIVE.slotMs + 1234;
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
let taken = 0;
let paid = 0;
const failNextDebit = new Set<string>();
const points = {
  async debit(a: string, amount: number, _reason: string, ref: string) {
    await tick();
    const id = `d:${a}:${ref}`;
    if (failNextDebit.delete(a)) {
      // the debit LANDS but the answer is lost (the worst case), half the time; else it never lands
      if (Math.random() < 0.5 && !receipts.has(id) && (balances.get(a) ?? START) >= amount) {
        receipts.set(id, amount);
        balances.set(a, (balances.get(a) ?? START) - amount);
        taken += amount;
      }
      throw new Error("timeout");
    }
    if (receipts.has(id)) return;
    const b = balances.get(a) ?? START;
    if (b < amount) throw new Insufficient();
    receipts.set(id, amount);
    balances.set(a, b - amount);
    taken += amount;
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
async function seed(slot: number) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`${LIVE.tag}:${slot}`))));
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

const SLOTS = 12; // an hour of rounds: four full cycles
const first = slotAt(clock);
const seenGames: string[] = [];
const views = new Map<number, LivePublic[]>();
let refusedLate = 0;
let dupes = 0;
let pending = 0;

for (let slot = first; slot < first + SLOTS; slot++) {
  const info = slotInfo(slot);
  seenGames.push(info.game);
  // walk through the slot in 5 s steps; at each step some wallets bet and viewers poll
  for (let t = info.openAt; t < info.closeAt; t += 5_000) {
    clock = t + Math.floor(Math.random() * 4_000);
    // the secret is rotated (and the app redeployed: fresh instances) in the middle of a round's betting
    if (slot === first + 7 && secret === "sim-secret-one" && clock > info.openAt + 90_000) {
      secret = "sim-secret-rotated";
      servers.splice(0, 2, mk(), mk());
    }
    const work: Promise<unknown>[] = [];
    // viewers polling (both instances)
    for (let v = 0; v < 3; v++) work.push(srv().publicState().then((p) => (views.get(slot) ?? views.set(slot, []).get(slot)!).push(p)));
    // real bettors: a few tries per step, some duplicated, some late
    for (const w of wallets) {
      if (Math.random() > 0.05) continue;
      const pub = await srv().publicState({ sweep: false });
      if (pub.slot.slot !== slot) continue;
      const pick = Math.floor(Math.random() * pub.lineup.entrants.length);
      const stake = [10, 25, 50, 100, 250, 500, 1000][Math.floor(Math.random() * 7)];
      if (Math.random() < 0.15) failNextDebit.add(w);
      const req = { slot, pick, stake, serverSeedHash: pub.serverSeedHash };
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
    // after the show, bettors check in (settlement racing the viewers')
    if (t > info.lockAt + 120_000) for (const w of wallets.slice(0, 4)) work.push(srv().mine(w));
    await Promise.all(work);
  }
  // a bet sent just after the lock must be refused
  clock = info.lockAt - LIVE.serverGraceMs + 1;
  const pub = await srv().publicState({ sweep: false }).catch(() => null);
  if (pub && pub.slot.slot === slot) {
    await assert.rejects(srv().placeBet(wallets[0], { slot, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash }), (e: unknown) => e instanceof LiveBetError && ["closed", "already"].includes(e.body.code));
  }
}
// let everything settle: an hour later, the daily sweep
clock += 60 * 60 * 1000;
await Promise.all([servers[0].sweepRecent(SLOTS + 15), servers[1].sweepRecent(SLOTS + 15)]);

// cycle order
for (let i = 0; i < seenGames.length; i++) assert.equal(seenGames[i], LIVE.rotation[((first + i) % 3 + 3) % 3]);
assert.ok(new Set(seenGames).size === 3);
ok(`cycle: ${SLOTS} rounds in order ${[...new Set(seenGames)].join(" → ")}, ${LIVE.slotMs / 60000} min each`);

// fits: the longest show ends before the next round opens
for (const [slot, vs] of views) {
  const withReveal = vs.find((v) => v.reveal);
  if (!withReveal) continue;
  assert.ok(withReveal.slot.lockAt + withReveal.reveal!.showMs < withReveal.slot.closeAt, `slot ${slot} show overruns`);
}
ok("every show ends before the next round opens");

// everyone saw the same round
for (const [slot, vs] of views) {
  if (slot === first + 7) continue; // the round whose secret was rotated mid-betting (checked below)
  const own = vs.filter((v) => v.slot.slot === slot);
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
  if (!k.startsWith("live:bets:")) continue;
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
assert.equal(stakesTaken, taken, "every stake taken belongs to exactly one standing bet");
assert.equal(winsPaid, paid, "every win paid exactly once");
for (const w of wallets) {
  const debits = [...receipts].filter(([id]) => id.startsWith(`d:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const credits = [...receipts].filter(([id]) => id.startsWith(`c:${w}:`)).reduce((s, [, a]) => s + a, 0);
  const start = w === wallets[13] ? 30 : START;
  assert.equal(balances.get(w) ?? start, start - debits + credits);
}
ok(`books balance: ${bets} bets (${voided} voided, ${refunded} refunded after the secret rotation), ${stakesTaken} staked, ${winsPaid} paid, no double charge or pay`);
assert.ok(dupes > 0 && pending > 0);
ok(`repeat requests absorbed (identical retries finish the same bet; ${dupes} second bets refused); ${pending} timed-out debits reconciled`);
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
  assert.ok(all.flat().every((b) => b.at >= 0 && b.at < LIVE.betMs));
  assert.ok(![...receipts.keys()].some((id) => id.includes("bot")), "bots never touch points");
  ok(`bots: deterministic per round, ${(perRound.reduce((a, b) => a + b, 0) / perRound.length).toFixed(1)} bets a round on average, all inside the betting window, no points moved`);
}

// the Redis budget: what one viewer, one bet and one settlement cost, in commands
{
  failNextDebit.clear(); // the stress run's injected timeouts are over
  const fresh = liveArena({ kv: store, points, seed, now: () => clock, log: () => {} });
  const quiet = slotAt(clock) + 50; // a round nobody bets on
  const qi = slotInfo(quiet);
  clock = qi.openAt + 10_000;
  await fresh.publicState();
  let c0 = commands;
  await fresh.publicState();
  const perPoll = commands - c0;
  clock = qi.closeAt - 1_000;
  c0 = commands;
  await fresh.publicState(); // settles the empty round
  const emptySettle = commands - c0 - perPoll;
  c0 = commands;
  await fresh.publicState();
  const afterDone = commands - c0;
  // one bet and the bettor's two checks
  const busy = quiet + 1;
  clock = slotInfo(busy).openAt + 5_000;
  const pub = await fresh.publicState({ sweep: false });
  c0 = commands;
  await fresh.placeBet(wallets[1], { slot: busy, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash });
  const perBet = commands - c0;
  c0 = commands;
  await fresh.mine(wallets[1]);
  const perMine = commands - c0;
  // one viewer with the page open all month: ~12 public calls a round (every 20 s while betting,
  // then the lock, the results, the next round); the CDN shares those between viewers
  const pollsPerRound = Math.ceil(LIVE.betMs / 20_000) + 3;
  const roundsPerMonth = (30 * 24 * 60 * 60_000) / LIVE.slotMs;
  const viewerMonth = roundsPerMonth * (pollsPerRound * perPoll + emptySettle);
  console.log(`  cost  one public poll ${perPoll} cmd (after settle ${afterDone}); an empty round settles in ${emptySettle}; a bet ${perBet}; your bets ${perMine}`);
  console.log(`  cost  the page open all month (any number of viewers, CDN-shared): ~${Math.round(viewerMonth / 1000)}k commands; each bet + its 2 checks ~${perBet + 2 * perMine}`);
  assert.ok(perPoll <= 1 && emptySettle <= 1, "a poll and an empty round cost at most one command each");
  ok("Redis cost per poll, empty round, bet and check are bounded");
}

console.log(`\n${n} checks passed`);
