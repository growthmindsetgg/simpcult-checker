import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { LiveBetError, liveArena, type LiveDeps } from "../core";
import { kvContract } from "../kvContract";
import { LIVE, LIVE_BETS, liveRoundId, slotInfo, type LiveGame } from "../schedule";
import type { LiveBetRecord } from "../types";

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

const isOpen = (a: unknown[]) => a[0] === "live:open";
const writesStatus = (status: string) => (a: unknown[]) => (a[4] as LiveBetRecord | null)?.status === status;
const deletes = (a: unknown[]) => a[4] === null;
const creates = (a: unknown[]) => (a[5] as { nx?: boolean } | undefined)?.nx === true;

describe("live arena: a bet request that outlives its lock", () => {
  const game: LiveGame = "chog-fight";
  const slot = 700;
  const info = slotInfo(game, slot);
  const stake0 = `${ADDR}#0`;
  const betsKey = `live:${game}:bets:${slot}`;

  async function setup(startBalance = 1_000) {
    const r = rig(info.openAt + 30_000, startBalance);
    const rr = await r.arena.round(game, slot);
    const bet = (req: string, pick = rr.winner, stake = 100) => r.arena.placeBet(ADDR, { game, slot, pick, stake, serverSeedHash: rr.hash, req });
    return { ...r, rr, bet, T: r.getNow() };
  }

  it("can't put a cancelled stake back to placed (the audit's repro: the deadline stops it)", async () => {
    const r = await setup();
    const open = r.gate("hset", isOpen);
    const answer = r.gate("debit-answer");
    const A = r.outcome(r.bet("req-alice-1"));
    await open.entered; // A holds the lock; its to-do-list write is slow
    r.setNow(r.T + 5_000);
    open.release();
    await answer.entered; // A's stake is written and debited; the debit's answer is slow
    r.setNow(r.T + 10_100); // A's lock has expired
    assert.deepEqual(await r.outcome(r.bet("req-alice-1").then((x) => x.bet.status)), { ok: "placed" }, "a retry with the same id finishes the stake");
    r.setNow(r.T + 10_400); // inside the stake's cancel window (it was placed at T + 5 s)
    assert.deepEqual(await r.outcome(r.arena.cancelBet(ADDR, { game, slot, n: 0 }).then((x) => x.bet.status)), { ok: "cancelled" });
    answer.release(); // A's answer finally arrives
    assert.deepEqual(await A, { err: "pending" }, "A writes nothing more and says so");
    assert.equal((await r.mem.hget<LiveBetRecord>(betsKey, stake0))?.status, "cancelled", "the cancel stands");
    r.setNow(info.lockAt + 120_000);
    assert.ok(await r.arena.settleSlot(game, slot));
    assert.equal(r.bal.get(ADDR), 1_000, "stake back, no win on a cancelled stake");
    assert.deepEqual(r.ledger, [`debit 100 ${liveRoundId(game, slot)}`, `credit 100 ${liveRoundId(game, slot)}:cancel`]);
  });

  it("can't, even when its write went out in time and only lands after the lock expired (the store's fence stops it)", async () => {
    const r = await setup();
    const open = r.gate("hset", isOpen);
    const late = r.gate("hwriteIf", writesStatus("placed"));
    const A = r.outcome(r.bet("req-alice-2"));
    await open.entered;
    r.setNow(r.T + 4_000);
    open.release();
    await late.entered; // A's "placed" write went out at T + 4 s, inside its budget, and is stuck in flight
    r.setNow(r.T + 10_100); // A's lock has expired
    assert.deepEqual(await r.outcome(r.bet("req-alice-2").then((x) => x.bet.status)), { ok: "placed" });
    r.setNow(r.T + 10_200);
    assert.deepEqual(await r.outcome(r.arena.cancelBet(ADDR, { game, slot, n: 0 }).then((x) => x.bet.status)), { ok: "cancelled" });
    late.release(); // A's write lands now: the lock isn't A's any more
    assert.deepEqual(await A, { err: "pending" });
    assert.equal((await r.mem.hget<LiveBetRecord>(betsKey, stake0))?.status, "cancelled");
    r.setNow(info.lockAt + 120_000);
    assert.ok(await r.arena.settleSlot(game, slot));
    assert.equal(r.bal.get(ADDR), 1_000);
  });

  it("a late back-out (a short balance) can't delete a stake that a retry placed since", async () => {
    const r = await setup(50);
    const open = r.gate("hset", isOpen);
    const back = r.gate("hwriteIf", deletes);
    const A = r.outcome(r.bet("req-short-1"));
    await open.entered;
    r.setNow(r.T + 4_000);
    open.release();
    await back.entered; // A's debit was refused (50 < 100); its back-out went out at T + 4 s and is stuck
    r.setNow(r.T + 10_100); // A's lock has expired
    r.bal.set(ADDR, 1_000); // the wallet is topped up meanwhile
    assert.deepEqual(await r.outcome(r.bet("req-short-1").then((x) => x.bet.status)), { ok: "placed" }, "the retry takes the stake");
    back.release(); // A's delete lands now
    assert.deepEqual(await A, { err: "pending" }, "A doesn't claim the stake failed: it doesn't know any more");
    assert.equal((await r.mem.hget<LiveBetRecord>(betsKey, stake0))?.status, "placed", "the placed stake is still there");
    r.setNow(info.lockAt + 120_000);
    await r.arena.settleSlot(game, slot);
    const s = (await r.mem.hget<LiveBetRecord>(betsKey, stake0))!;
    assert.equal(s.status, "settled");
    assert.equal(r.bal.get(ADDR), 1_000 - 100 + s.win!);
  });

  it("two requests with one id never both create a stake, even after the lock expired under the first", async () => {
    const r = await setup();
    const create = r.gate("hwriteIf", creates);
    const A = r.outcome(r.bet("req-twice-1"));
    await create.entered; // A read no stakes and sent its HSETNX; it's stuck in flight
    r.setNow(r.T + 10_100);
    const B = await r.bet("req-twice-1");
    assert.equal(B.bet.n, 0);
    create.release(); // A's HSETNX lands now
    assert.deepEqual(await A, { err: "busy" }, "A creates nothing (before: it took stake #1, a second stake for one request)");
    const all = (await r.mem.hgetall<LiveBetRecord>(betsKey)) ?? {};
    assert.deepEqual(Object.keys(all), [stake0], "one stake");
    assert.equal(r.bal.get(ADDR), 900, "charged once");
  });

  it("a request releases only its own lock: one that outlived its lock never frees the next holder's", async () => {
    const r = await setup();
    const open = r.gate("hset", isOpen);
    const A = r.outcome(r.bet("req-first-1", 0, 10));
    await open.entered;
    r.setNow(r.T + 10_100); // A's lock expires while it's stuck
    const answer = r.gate("debit-answer");
    const B = r.outcome(r.bet("req-second", 0, 25)); // takes the lock
    await answer.entered; // ...and is mid-way through its stake
    open.release();
    assert.deepEqual(await A, { err: "busy" }, "A, past its budget, writes nothing");
    assert.deepEqual(await r.outcome(r.bet("req-third-1", 0, 50)), { err: "busy" }, "B still holds the lock: a third request waits");
    answer.release();
    assert.equal(((await B) as { ok: { bet: LiveBetRecord } }).ok.bet.status, "placed");
    const all = Object.values((await r.mem.hgetall<LiveBetRecord>(betsKey)) ?? {});
    assert.deepEqual(all.map((b) => [b.req, b.status]), [["req-second", "placed"]]);
  });

  it("a cancel that outlives its lock leaves the refund to settlement, and nothing can undo it", async () => {
    const r = await setup();
    const placed = await r.bet("req-cancel-slow");
    const slow = r.gate("hwriteIf", writesStatus("cancelled"));
    r.setNow(r.T + 1_000);
    const C = r.outcome(r.arena.cancelBet(ADDR, { game, slot, n: placed.bet.n! }));
    await slow.entered; // "cancelling" is down, the refund paid, the last write is stuck
    r.setNow(r.T + 12_000);
    slow.release();
    assert.deepEqual(await C, { err: "pending" });
    assert.equal((await r.mem.hget<LiveBetRecord>(betsKey, stake0))?.status, "cancelling");
    r.setNow(info.lockAt + 120_000);
    await r.arena.settleSlot(game, slot);
    assert.equal((await r.mem.hget<LiveBetRecord>(betsKey, stake0))?.status, "cancelled");
    assert.equal(r.bal.get(ADDR), 1_000, "refunded once, never paid a win");
  });

  it("every show outlasts a bet lock taken before its lock time (settlement waits for both anyway)", async () => {
    const r = await setup();
    for (const g of ["chog-fight", "molandak-race", "moncock-fight"] as const)
      for (let k = 0; k < 40; k++) {
        const s = 2_000 + k * 7;
        const x = await r.arena.round(g, s);
        assert.ok(x.showMs > LIVE_BETS.lockSec * 1_000 + 10_000, `${g} round ${s}: a ${x.showMs} ms show`);
      }
    r.setNow(info.lockAt + LIVE_BETS.lockSec * 1_000 - 1);
    assert.equal(await r.arena.settleSlot(game, slot), null);
  });
});

describe("live arena: the lock's timings", () => {
  it("a request's budget sits well inside the lock, and the bet and cancel routes are stopped before it expires", () => {
    assert.ok(LIVE_BETS.lockBudgetMs <= LIVE_BETS.lockSec * 1_000 - 3_000, "at least 3 s of margin for a write in flight");
    for (const route of ["bet", "cancel"]) {
      const src = readFileSync(join(process.cwd(), "src/app/api/games/arena/live", route, "route.ts"), "utf8");
      const m = /export const maxDuration = (\d+);/.exec(src);
      assert.ok(m, `${route}: maxDuration is set`);
      assert.ok(Number(m![1]) < LIVE_BETS.lockSec, `${route}: maxDuration ${m![1]} s < lockSec ${LIVE_BETS.lockSec} s`);
      assert.ok(Number(m![1]) * 1_000 > LIVE_BETS.lockBudgetMs, `${route}: the function outlives the request's own budget (it answers before it's killed)`);
    }
  });

  it("the in-memory store passes the KV contract, fenced writes and compare-and-delete included", async () => {
    const r = await kvContract(new MemoryKV(), new MemoryKV(), "test:kv:");
    assert.ok(r.ok, JSON.stringify(r.steps.filter((s) => !s.ok)));
  });
});
