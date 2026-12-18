import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { LiveBetError, liveArena, type LiveDeps } from "../core";
import { LIVE, LIVE_GAMES, slotAt, slotInfo, type LiveGame } from "../schedule";
import type { LiveBetRecord } from "../types";

/**
 * The live core against an in-memory store, a fake ledger and a hand-driven clock: bets close at
 * the lock even for a request that stalls, a failed stake debit gets one immediate retry, the seed
 * stays hidden until the lock, and the form guide only ever derives rounds that have locked.
 */

const SECRET = "test-live-secret-test-live-secret";
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");

type Ledger = { bal: Map<string, number>; refs: Set<string>; fail: number; debits: number };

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
  const ledger: Ledger = { bal: new Map(), refs: new Set(), fail: 0, debits: 0 };
  const seeded: { game: LiveGame; slot: number; at: number }[] = [];
  class Insufficient extends Error {}
  const deps: LiveDeps = {
    kv,
    points: {
      async debit(address, amount, _reason, refId) {
        ledger.debits++;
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
    },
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
    assert.equal((await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, ADDR))?.status, "placed");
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
    const rec = await r.kv.hget<LiveBetRecord>(`live:${game}:bets:${slot}`, ADDR);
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
