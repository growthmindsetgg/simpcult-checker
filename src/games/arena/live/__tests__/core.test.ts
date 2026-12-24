import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { LiveBetError, liveArena, type LiveDeps } from "../core";
import { LIVE, LIVE_BETS, LIVE_GAMES, liveRoundId, slotAt, slotInfo, type LiveGame } from "../schedule";
import { settle } from "../../engine";
import type { LiveBetRecord } from "../types";

/**
 * The live core against an in-memory store, a fake ledger and a hand-driven clock: bets close at
 * the lock even for a request that stalls, a failed stake debit gets one immediate retry, the seed
 * stays hidden until the lock, and the form guide only ever derives rounds that have locked.
 */

const SECRET = "test-live-secret-test-live-secret";
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");

type Ledger = { bal: Map<string, number>; refs: Set<string>; fail: number; debits: number; failCredit: number; counted: string[]; failCount: number; stake0Counts: boolean[] };

function rig(start: number, opts: { hsetDelayMs?: number } = {}) {
  let now = start;
  const mem = new MemoryKV();
  // the store's HSET can "take time" on the fake clock: a request that stalls on the network
  const kv = new Proxy(mem, {
    get(t, p) {
      const v = Reflect.get(t, p);
      if (typeof v !== "function") return v;
      return async (...a: unknown[]) => {
        if (p === "hset" && opts.hsetDelayMs) now += opts.hsetDelayMs;
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  });
  const ledger: Ledger = { bal: new Map(), refs: new Set(), fail: 0, debits: 0, failCredit: 0, counted: [], failCount: 0, stake0Counts: [] };
  const seeded: { game: LiveGame; slot: number; at: number }[] = [];
  class Insufficient extends Error {}
  const deps: LiveDeps = {
    kv,
    points: {
      async debit(address, amount, reason, refId, opts) {
        ledger.debits++;
        // would the ledger count a played round for this debit (a `:bet` debit not told otherwise)?
        if (reason.endsWith(":bet")) ledger.stake0Counts.push(opts?.countRound !== false);
        if (ledger.fail > 0) {
          ledger.fail--;
          throw new Error("simulated redis timeout");
        }
        const key = `d:${address}:${refId}`;
        if (ledger.refs.has(key)) return { duplicate: true };
        const b = ledger.bal.get(address) ?? 0;
        if (b < amount) throw new Insufficient("insufficient");
        ledger.bal.set(address, b - amount);
        ledger.refs.add(key);
        return { duplicate: false };
      },
      async credit(address, amount, _reason, refId) {
        if (ledger.failCredit > 0) {
          ledger.failCredit--;
          throw new Error("simulated redis timeout");
        }
        const key = `c:${address}:${refId}`;
        if (ledger.refs.has(key)) return { duplicate: true };
        ledger.bal.set(address, (ledger.bal.get(address) ?? 0) + amount);
        ledger.refs.add(key);
        return { duplicate: false };
      },
      async getBalance(address) {
        return ledger.bal.get(address) ?? 0;
      },
      isInsufficient: (e) => e instanceof Insufficient,
      async countRound(address, refId) {
        if (ledger.failCount > 0) {
          ledger.failCount--;
          throw new Error("simulated redis timeout");
        }
        const key = `n:${address}:${refId}`;
        if (!ledger.refs.has(key)) ledger.counted.push(refId);
        ledger.refs.add(key);
      },
    },
    boostSeed: async (g, s) => createHmac("sha256", "boost-test-secret").update(`${LIVE.boostTag}:${g}:${s}`).digest("hex"),
    async seed(game, slot) {
      seeded.push({ game, slot, at: now });
      return seedOf(game, slot);
    },
    now: () => now,
    log: () => {},
  };
  return { arena: liveArena(deps), kv, ledger, seeded, setNow: (t: number) => (now = t), getNow: () => now };
}

const ADDR = "0x00000000000000000000000000000000000000aa";

describe("live arena core", () => {
  const game: LiveGame = "chog-fight";
  const slot = 500;
  const info = slotInfo(game, slot);

  it("refuses a bet whose request stalls past the lock (checked again right before the write)", async () => {
    // the request starts 1.5 s before the lock (inside the window) and passes the first check,
    // then its first store write (the to-do list HSET) takes 3 s: the bet's HSETNX would land after
    // the lock, when the seed is already public
    const r = rig(info.lockAt - 1_500, { hsetDelayMs: 3_000 });
    r.ledger.bal.set(ADDR, 1_000);
    const pub = await r.arena.publicState(game, { sweep: false });
    await assert.rejects(
      r.arena.placeBet(ADDR, { game, slot, pick: 0, stake: 10, serverSeedHash: pub.serverSeedHash }),
      (e: unknown) => e instanceof LiveBetError && e.body.code === "closed",
    );
    assert.ok(r.getNow() > info.lockAt, "the stall really crossed the lock");
    assert.equal(await r.kv.hgetall(`live:${game}:bets:${slot}`), null, "no bet written");
    assert.equal(r.ledger.bal.get(ADDR), 1_000, "nothing debited");
  });

  it("takes the stake on one immediate retry when the first debit times out", async () => {
    const r = rig(info.openAt + 10_000);
    r.ledger.bal.set(ADDR, 1_000);
    const pub = await r.arena.publicState(game, { sweep: false });
    r.ledger.fail = 1;
    const res = await r.arena.placeBet(ADDR, { game, slot, pick: 1, stake: 25, serverSeedHash: pub.serverSeedHash });
    assert.equal(res.bet.status, "placed", "decided before the lock, not left placing");
    assert.equal((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, `${ADDR}#0`))?.status, "placed");
    assert.equal(r.ledger.bal.get(ADDR), 975);
    assert.equal(r.ledger.debits, 2);
  });

  it("leaves a bet placing (503 pending) only when the retry fails too", async () => {
    const r = rig(info.openAt + 10_000);
    r.ledger.bal.set(ADDR, 1_000);
    const pub = await r.arena.publicState(game, { sweep: false });
    r.ledger.fail = 2;
    await assert.rejects(
      r.arena.placeBet(ADDR, { game, slot, pick: 1, stake: 25, serverSeedHash: pub.serverSeedHash }),
      (e: unknown) => e instanceof LiveBetError && e.status === 503 && e.body.code === "pending",
    );
    const rec = await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, `${ADDR}#0`);
    assert.equal(rec?.status, "placing");
    // the bettor's own retry before the lock finishes it, charging once
    const again = await r.arena.placeBet(ADDR, { game, slot, pick: 1, stake: 25, serverSeedHash: pub.serverSeedHash });
    assert.equal(again.bet.status, "placed");
    assert.equal(r.ledger.bal.get(ADDR), 975);
  });

  it("keeps the server seed secret until the lock, then reveals the committed one", async () => {
    const r = rig(info.lockAt - 1);
    const before = await r.arena.publicState(game, { sweep: false });
    assert.equal(before.reveal, null);
    assert.ok(!JSON.stringify(before).includes(seedOf(game, slot)), "the seed is nowhere in the public state");
    r.setNow(info.lockAt);
    const after = await r.arena.publicState(game, { sweep: false });
    assert.equal(after.reveal?.serverSeed, seedOf(game, slot));
    assert.equal(after.serverSeedHash, before.serverSeedHash, "the commitment didn't move");
  });

  for (const g of LIVE_GAMES) {
    it(`${g}: the form guide derives no round that hasn't locked, and refuses rounds not yet open`, async () => {
      const s = 300;
      const open = slotInfo(g, s).openAt;
      for (const at of [open, open + 1, slotInfo(g, s).lockAt - 1]) {
        const r = rig(at);
        assert.equal(slotAt(g, at), s);
        const guide = await r.arena.form(g, s);
        const text = JSON.stringify(guide);
        for (const x of r.seeded) {
          // the guide's own round is derived for its lineup only: its seed and result never appear
          if (x.slot === s) continue;
          assert.ok(x.slot < s, `derived round ${x.slot} is not before ${s}`);
          assert.ok(slotInfo(g, x.slot).lockAt <= at, `round ${x.slot} hadn't locked when the guide was built`);
        }
        assert.ok(!text.includes(seedOf(g, s)), "the open round's seed is not in the guide");
        assert.throws(() => r.arena.form(g, s + 1), (e: unknown) => e instanceof LiveBetError && e.status === 400);
      }
    });
  }
});

describe("live arena core: several picks, top-ups and cancels", () => {
  const game: LiveGame = "molandak-race";
  const slot = 600;
  const info = slotInfo(game, slot);
  const B = (pick: number, stake: number, req: string, hash: string) => ({ game, slot, pick, stake, serverSeedHash: hash, req });
  const field = (n: number) => `${ADDR}#${n}`;
  async function open(at = info.openAt + 20_000, bal = 10_000) {
    const r = rig(at);
    r.ledger.bal.set(ADDR, bal);
    const pub = await r.arena.publicState(game, { sweep: false });
    return { r, hash: pub.serverSeedHash, n: pub.lineup.entrants.length };
  }

  it(`backs up to ${LIVE_BETS.maxPicks} contestants, adds to any of them, and refuses a ${LIVE_BETS.maxPicks + 1}th`, async () => {
    const { r, hash, n } = await open();
    assert.ok(n >= 2);
    const picks = Array.from({ length: Math.min(n, LIVE_BETS.maxPicks) }, (_, i) => i);
    for (const [i, p] of picks.entries()) assert.equal((await r.arena.placeBet(ADDR, B(p, 100, `req-pick-${i}`, hash))).bet.n, i);
    const top = await r.arena.placeBet(ADDR, B(0, 250, "req-top-up-1", hash));
    assert.equal(top.bet.n, picks.length);
    assert.equal(top.bet.pick, 0);
    if (n > LIVE_BETS.maxPicks)
      await assert.rejects(r.arena.placeBet(ADDR, B(LIVE_BETS.maxPicks, 100, "req-fourth-pick", hash)), (e: unknown) => e instanceof LiveBetError && e.body.code === "limit");
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 100 * picks.length - 250);
    // the room shows one row per wallet and contestant, the stakes added up
    const pub = await r.arena.publicState(game, { sweep: false });
    const mineRows = pub.bettors.filter((b) => b.name.startsWith("0x"));
    assert.equal(mineRows.length, picks.length);
    assert.equal(mineRows.find((b) => b.pick === 0)?.stake, 350);
    // your bets: every stake, in order
    const m = await r.arena.mine(ADDR);
    assert.deepEqual(m.bets.map((b) => [b.n, b.pick, b.stake, b.status]), [...picks.map((p, i) => [i, p, 100, "placed"]), [picks.length, 0, 250, "placed"]]);
  });

  it(`keeps one contestant to ${LIVE_BETS.maxPerPick} points in all`, async () => {
    const { r, hash } = await open();
    await r.arena.placeBet(ADDR, B(0, 2_500, "req-big-one", hash));
    await r.arena.placeBet(ADDR, B(0, 2_500, "req-big-two", hash));
    await assert.rejects(r.arena.placeBet(ADDR, B(0, 10, "req-over-cap", hash)), (e: unknown) => e instanceof LiveBetError && e.body.code === "limit");
  });

  it("a retry with the same request id finishes the same stake, never a second; a reused id with other terms is refused", async () => {
    const { r, hash } = await open();
    const a = await r.arena.placeBet(ADDR, B(1, 50, "req-retry-me", hash));
    const b = await r.arena.placeBet(ADDR, B(1, 50, "req-retry-me", hash));
    assert.equal(a.bet.n, b.bet.n);
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 50);
    await assert.rejects(r.arena.placeBet(ADDR, B(1, 100, "req-retry-me", hash)), (e: unknown) => e instanceof LiveBetError && e.body.code === "already");
    // a debit that never answered: the same id finishes it before the lock, charging once
    r.ledger.fail = 2;
    await assert.rejects(r.arena.placeBet(ADDR, B(0, 25, "req-flaky-net", hash)), (e: unknown) => e instanceof LiveBetError && e.body.code === "pending");
    const done = await r.arena.placeBet(ADDR, B(0, 25, "req-flaky-net", hash));
    assert.equal(done.bet.status, "placed");
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 75);
  });

  it("an old client (no request id) still gets exactly one bet a round", async () => {
    const { r, hash } = await open();
    const req = { game, slot, pick: 0, stake: 10, serverSeedHash: hash };
    await r.arena.placeBet(ADDR, req);
    await r.arena.placeBet(ADDR, req); // a double-tap is a retry
    await assert.rejects(r.arena.placeBet(ADDR, { ...req, pick: 1 }), (e: unknown) => e instanceof LiveBetError && e.body.code === "already");
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 10);
  });

  it("two requests at once from one wallet: one goes through, the other is told to wait (no double stake)", async () => {
    const { r, hash } = await open();
    const res = await Promise.allSettled([r.arena.placeBet(ADDR, B(0, 100, "req-twin-aaa", hash)), r.arena.placeBet(ADDR, B(0, 100, "req-twin-bbb", hash))]);
    const ok = res.filter((x) => x.status === "fulfilled").length;
    assert.ok(ok >= 1);
    for (const x of res) if (x.status === "rejected") assert.equal((x.reason as LiveBetError).body.code, "busy");
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 100 * ok);
    assert.equal(Object.keys((await r.kv.hgetall(`live:${game}:bets:${slot}`)) ?? {}).length, ok);
  });

  it("cancels a stake within 5 s for a full refund; twice is the same cancel; after 5 s it stands", async () => {
    const { r, hash } = await open();
    const t = r.getNow();
    const a = await r.arena.placeBet(ADDR, B(0, 500, "req-cancel-1", hash));
    r.setNow(t + 4_000);
    const c = await r.arena.cancelBet(ADDR, { game, slot, n: a.bet.n });
    assert.equal(c.bet.status, "cancelled");
    assert.equal(r.ledger.bal.get(ADDR), 10_000);
    assert.equal((await r.arena.cancelBet(ADDR, { game, slot, n: a.bet.n })).bet.status, "cancelled");
    assert.equal(r.ledger.bal.get(ADDR), 10_000, "refunded once");
    // the cancelled stake frees its pick: re-bet it, and a fourth contestant is still not allowed
    const b = await r.arena.placeBet(ADDR, B(0, 100, "req-rebet-0", hash));
    r.setNow(t + 4_000 + LIVE_BETS.cancelMs + LIVE_BETS.cancelGraceMs + 1);
    await assert.rejects(r.arena.cancelBet(ADDR, { game, slot, n: b.bet.n }), (e: unknown) => e instanceof LiveBetError && e.body.code === "too-late");
    assert.equal(r.ledger.bal.get(ADDR), 9_900);
    const pub = await r.arena.publicState(game, { sweep: false });
    assert.equal(pub.bettors.filter((x) => x.name.startsWith("0x")).reduce((s, x) => s + x.stake, 0), 100, "a cancelled stake isn't shown");
  });

  it("no cancel in the last stretch before the off, even inside the 5 s", async () => {
    const { r, hash } = await open(info.lockAt - LIVE_BETS.serverCancelCutoffMs - 2_000);
    const a = await r.arena.placeBet(ADDR, B(0, 100, "req-late-one", hash));
    r.setNow(info.lockAt - LIVE_BETS.serverCancelCutoffMs);
    await assert.rejects(r.arena.cancelBet(ADDR, { game, slot, n: a.bet.n }), (e: unknown) => e instanceof LiveBetError && e.body.code === "too-late");
    r.setNow(info.lockAt + 1);
    await assert.rejects(r.arena.cancelBet(ADDR, { game, slot, n: a.bet.n }), (e: unknown) => e instanceof LiveBetError && e.body.code === "too-late");
    assert.equal(r.ledger.bal.get(ADDR), 9_900);
  });

  it("a cancel whose refund doesn't answer is decided anyway: settlement pays it, once, and it never wins", async () => {
    const { r, hash } = await open();
    const rr = await r.arena.round(game, slot);
    const a = await r.arena.placeBet(ADDR, B(rr.winner, 1_000, "req-cancel-net", hash));
    r.ledger.failCredit = 1;
    await assert.rejects(r.arena.cancelBet(ADDR, { game, slot, n: a.bet.n }), (e: unknown) => e instanceof LiveBetError && e.body.code === "pending");
    assert.equal((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, field(a.bet.n!)))?.status, "cancelling");
    r.setNow(info.lockAt + 70_000);
    const done = await r.arena.settleSlot(game, slot);
    assert.ok(done);
    assert.equal((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, field(a.bet.n!)))?.status, "cancelled");
    assert.equal(r.ledger.bal.get(ADDR), 10_000, "the stake came back and nothing more (it backed the winner)");
  });

  it("settles each stake on its own: the winner's stakes pay their multiplier, the rest lose, and a retry pays nothing more", async () => {
    const { r, hash, n } = await open();
    const rr = await r.arena.round(game, slot);
    const loser = (rr.winner + 1) % n;
    await r.arena.placeBet(ADDR, B(rr.winner, 100, "req-win-aaa", hash));
    await r.arena.placeBet(ADDR, B(rr.winner, 250, "req-win-bbb", hash));
    await r.arena.placeBet(ADDR, B(loser, 500, "req-lose-aa", hash));
    r.setNow(info.lockAt + 70_000);
    const done = await r.arena.settleSlot(game, slot);
    const expect = settle(rr.lineup, rr.winner, 100, rr.winner, info.lockAt).win + settle(rr.lineup, rr.winner, 250, rr.winner, info.lockAt).win;
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 850 + expect);
    const row = done!.payouts.find((p) => !p.bot);
    assert.deepEqual([row?.pick, row?.stake, row?.win], [rr.winner, 350, expect], "the payout list shows your two stakes on the winner as one row");
    await r.arena.settleSlot(game, slot);
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 850 + expect);
    assert.ok(r.ledger.refs.has(`d:${ADDR}:${liveRoundId(game, slot)}`), "stake 0 keeps the round id as its ref");
    assert.ok(r.ledger.refs.has(`d:${ADDR}:${liveRoundId(game, slot)}:1`));
  });

  it("a bet stored before v4 (under the bare address) is stake 0: it shows, cancels and settles as before", async () => {
    const { r, hash } = await open();
    const rr = await r.arena.round(game, slot);
    // as the old code wrote it: the debit taken under the round id, the record under the address
    await r.kv.hset(`live:${game}:bets:${slot}`, ADDR, { slot, game, hash, pick: rr.winner, stake: 100, at: r.getNow(), status: "placed" } satisfies LiveBetRecord);
    r.ledger.bal.set(ADDR, 9_900);
    r.ledger.refs.add(`d:${ADDR}:${liveRoundId(game, slot)}`);
    const m = await r.arena.mine(ADDR);
    assert.equal(m.bets.length, 0, "not on the old wallet index: nothing to show (the round list still has it)");
    const more = await r.arena.placeBet(ADDR, B(rr.winner, 50, "req-after-old", hash));
    assert.equal(more.bet.n, 1, "the next stake is number 1");
    r.setNow(info.lockAt + 70_000);
    await r.arena.settleSlot(game, slot);
    const want = settle(rr.lineup, rr.winner, 100, rr.winner, info.lockAt).win + settle(rr.lineup, rr.winner, 50, rr.winner, info.lockAt).win;
    assert.equal(r.ledger.bal.get(ADDR), 9_850 + want);
    assert.equal((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, ADDR))?.status, "settled");
  });
});

describe("live arena core: the weekly board counts a round once it was played", () => {
  const game: LiveGame = "chog-fight";
  const B = (slot: number, pick: number, stake: number, req: string, hash: string) => ({ game, slot, pick, stake, serverSeedHash: hash, req });
  /** a round locking after LIVE.roundsCountAt: settlement counts it */
  const after = slotAt(game, LIVE.roundsCountAt) + 3;
  /** one locking before it: its stake-0 debit counted it, as before */
  const before = slotAt(game, LIVE.roundsCountAt) - 3;
  async function open(slot: number) {
    const info = slotInfo(game, slot);
    const r = rig(info.openAt + 20_000);
    r.ledger.bal.set(ADDR, 10_000);
    const pub = await r.arena.publicState(game, { sweep: false });
    return { r, info, hash: pub.serverSeedHash };
  }

  it("a bet then a cancel is not a round played; a stake run to the result is, once, however often settlement runs", async () => {
    assert.ok(slotInfo(game, after).lockAt >= LIVE.roundsCountAt && slotInfo(game, before).lockAt < LIVE.roundsCountAt);
    const { r, info, hash } = await open(after);
    const t = r.getNow();
    const a = await r.arena.placeBet(ADDR, B(after, 0, 100, "req-count-a", hash));
    r.setNow(t + 1_000);
    assert.equal((await r.arena.cancelBet(ADDR, { game, slot: after, n: a.bet.n })).bet.status, "cancelled");
    r.setNow(info.closeAt);
    assert.ok(await r.arena.settleSlot(game, after));
    assert.deepEqual(r.ledger.counted, [], "bet then cancel: no round counted");

    const next = after + 1;
    const n = slotInfo(game, next);
    r.setNow(n.openAt + 20_000);
    const pub = await r.arena.publicState(game, { sweep: false });
    const b = await r.arena.placeBet(ADDR, B(next, 0, 100, "req-count-b", pub.serverSeedHash));
    r.setNow(n.openAt + 21_000);
    await r.arena.cancelBet(ADDR, { game, slot: next, n: b.bet.n });
    await r.arena.placeBet(ADDR, B(next, 1, 50, "req-count-c", pub.serverSeedHash)); // a second stake, and it stands
    r.setNow(n.closeAt);
    assert.ok(await r.arena.settleSlot(game, next));
    await r.arena.settleSlot(game, next);
    assert.deepEqual(r.ledger.counted, [liveRoundId(game, next)], "one stake stood: the round counts, once");
    assert.deepEqual(r.ledger.stake0Counts, [false, false], "no stake-0 debit counted a round itself");
  });

  it("a count that fails keeps the round's settlement open, and the retry counts it", async () => {
    const { r, info, hash } = await open(after);
    await r.arena.placeBet(ADDR, B(after, 0, 100, "req-count-f", hash));
    r.setNow(info.closeAt);
    r.ledger.failCount = 1;
    assert.equal(await r.arena.settleSlot(game, after), null, "not done: the count is retried");
    assert.deepEqual(r.ledger.counted, []);
    assert.ok(await r.arena.settleSlot(game, after));
    assert.deepEqual(r.ledger.counted, [liveRoundId(game, after)]);
    assert.equal(r.ledger.bal.get(ADDR), 10_000 - 100 + ((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${after}`, `${ADDR}#0`))?.win ?? 0), "paid once");
  });

  it("a round locking before the cutover is counted by its stake-0 debit, as before, and settlement counts nothing", async () => {
    const { r, info, hash } = await open(before);
    await r.arena.placeBet(ADDR, B(before, 0, 100, "req-count-old", hash));
    r.setNow(info.closeAt);
    assert.ok(await r.arena.settleSlot(game, before));
    assert.deepEqual(r.ledger.counted, []);
    assert.deepEqual(r.ledger.stake0Counts, [true], "the debit counted it");
  });
});
