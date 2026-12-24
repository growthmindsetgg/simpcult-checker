import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { LiveBetError, liveArena, type LiveDeps } from "../core";
import { LIVE, slotInfo, type LiveGame } from "../schedule";

/**
 * A bet request that outlives its bet lock (Redis stalls for seconds) must never write over what a
 * later request decided. The store is the real in-memory twin (MemoryKV) on the test's clock, so
 * the lock really expires after LIVE_BETS.lockSec; a gate holds one store call (it was sent, it
 * hasn't landed) or one ledger answer (the debit went through, the answer is slow) until the test
 * lets it go. Before the fix (a blind lock release, blind writes, no deadline) the first case paid
 * a cancelled stake's win: debit 100, cancel +100, win +164.
 */

const SECRET = "test-lock-secret-test-lock-secret";
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");
const ADDR = "0x00000000000000000000000000000000000a11ce";

type Gate = { entered: Promise<void>; release: () => void };
type Hook = { op: string; match: (args: unknown[]) => boolean; enter: () => void; wait: Promise<void> };

function rig(start: number, startBalance = 1_000) {
  let now = start;
  const mem = new MemoryKV(() => now);
  const hooks: Hook[] = [];
  /** hold the next call of `op` whose arguments match, until released */
  const gate = (op: string, match: (args: unknown[]) => boolean = () => true): Gate => {
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((r) => (enter = r));
    const wait = new Promise<void>((r) => (release = r));
    hooks.push({ op, match, enter, wait });
    return { entered, release };
  };
  const held = async (op: string, args: unknown[]) => {
    const i = hooks.findIndex((h) => h.op === op && h.match(args));
    if (i < 0) return;
    const [h] = hooks.splice(i, 1);
    h.enter();
    await h.wait;
  };
  const kv = new Proxy(mem, {
    get(t, p) {
      const v = Reflect.get(t, p);
      if (typeof v !== "function") return v;
      // a held call has been sent but not applied: it applies (and checks the lock) when released
      return async (...a: unknown[]) => (await held(String(p), a), (v as (...x: unknown[]) => unknown).apply(t, a));
    },
  });
  const bal = new Map<string, number>([[ADDR, startBalance]]);
  const refs = new Map<string, { ts: number }>();
  const ledger: string[] = [];
  class Insufficient extends Error {}
  const deps: LiveDeps = {
    kv,
    points: {
      async debit(a, amount, reason, ref) {
        const id = `d:${a}:${ref}`;
        let out: unknown;
        if (refs.has(id)) out = { duplicate: true, entry: refs.get(id) };
        else {
          const b = bal.get(a) ?? 0;
          if (b < amount) {
            await held("debit-answer", [ref]);
            throw new Insufficient();
          }
          bal.set(a, b - amount);
          refs.set(id, { ts: now });
          ledger.push(`debit ${amount} ${ref}`);
          out = { duplicate: false, entry: { ts: now } };
        }
        // applied on the ledger; the answer is what's slow
        await held("debit-answer", [ref]);
        return out;
      },
      async credit(a, amount, reason, ref) {
        const id = `c:${a}:${ref}`;
        if (refs.has(id)) return { duplicate: true };
        bal.set(a, (bal.get(a) ?? 0) + amount);
        refs.set(id, { ts: now });
        ledger.push(`credit ${amount} ${ref}`);
        return { duplicate: false };
      },
      async getBalance(a) {
        return bal.get(a) ?? 0;
      },
      isInsufficient: (e) => e instanceof Insufficient,
      async countRound() {},
    },
    boostSeed: async (g, s) => createHmac("sha256", "boost-test-secret").update(`${LIVE.boostTag}:${g}:${s}`).digest("hex"),
    async seed(game, slot) {
      return seedOf(game, slot);
    },
    now: () => now,
    log: () => {},
  };
  const arena = liveArena(deps);
  const outcome = <T,>(p: Promise<T>) =>
    p.then(
      (x) => ({ ok: x }),
      (e: unknown) => ({ err: e instanceof LiveBetError ? e.body.code : String(e) }),
    );
  return { arena, mem, gate, bal, ledger, outcome, setNow: (t: number) => (now = t), getNow: () => now };
}

describe("a stake left placing past the lock budget", () => {
  const game: LiveGame = "chog-fight";
  const slot = 700;
  const info = slotInfo(game, slot);
  it("is listed by /me straight away and after settlement (the bettor sees the stake and its result)", async () => {
    const r = rig(info.openAt + 30_000);
    const rr = await r.arena.round(game, slot);
    const T = r.getNow();
    const answer = r.gate("debit-answer");
    const A = r.outcome(r.arena.placeBet(ADDR, { game, slot, pick: rr.winner, stake: 100, serverSeedHash: rr.hash, req: "req-review-1" }));
    await answer.entered; // debit applied on the ledger, its answer is slow
    r.setNow(T + 6_500); // past lockBudgetMs, lock still alive
    answer.release();
    assert.deepEqual(await A, { err: "pending" });
    const me = await r.arena.mine(ADDR);
    assert.equal(me.bets.length, 1, "the stake shows in /me");
    assert.equal(me.bets[0].stake, 100);
    r.setNow(info.lockAt + 120_000);
    await r.arena.settleSlot(game, slot);
    const me2 = await r.arena.mine(ADDR);
    assert.equal(me2.bets.length, 1, "and so does its result");
    assert.ok(Number(r.bal.get(ADDR)) > 1_000, "the winning stake was paid");
  });
});
