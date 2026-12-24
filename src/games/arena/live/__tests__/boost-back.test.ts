import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { liveArena, LiveBetError, type LiveDeps } from "../core";
import { BOOST, BOOST_BACK, boostBackOn, boostChance, boostCost, boostRoll, boostView, boostWindow } from "../boost";
import { LIVE, chogV3SlotFor, slotInfo, type LiveGame } from "../schedule";
import type { LiveBetRecord, LiveBoostRecord } from "../types";

/**
 * Boosts that pay back (LIVE.boostBackAt; owner, 2026-12-23): "if the user wins the bet, the boost
 * points are fully refunded; the boost itself only increases winning chance by 5% or less and
 * remains random". Against an in-memory store and a fake ledger with the real one's contract
 * (idempotent per ref, a duplicate answers with the original entry and its time).
 */
const SECRET = "test-live-secret-test-live-secret";
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");
const boostSeedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.boostTag}:${game}:${slot}`).digest("hex");

function rig() {
  let now = 0;
  const mem = new MemoryKV(() => now);
  const bal = new Map<string, number>();
  const refs = new Map<string, number>();
  const moves: { addr: string; amount: number; reason: string; ref: string }[] = [];
  /** refs (or their ends) whose next call throws; "lost" lands first */
  const fault = new Map<string, "fail" | "lost">();
  const hit = (ref: string) => {
    for (const [k, how] of fault) if (ref.endsWith(k)) return fault.delete(k), how;
    return null;
  };
  class Insufficient extends Error {}
  const deps: LiveDeps = {
    kv: mem,
    points: {
      async debit(addr, amount, reason, ref) {
        const f = hit(ref);
        if (f === "fail") throw new Error("simulated timeout");
        const key = `d:${addr}:${ref}`;
        if (refs.has(key) && f === "lost") throw new Error("simulated timeout (landed before)");
        if (refs.has(key)) return { duplicate: true, balance: bal.get(addr) ?? 0, entry: { ts: refs.get(key) } };
        const b = bal.get(addr) ?? 0;
        if (b < amount) throw new Insufficient("insufficient");
        bal.set(addr, b - amount);
        refs.set(key, now);
        moves.push({ addr, amount: -amount, reason, ref });
        if (f === "lost") throw new Error("simulated timeout (landed)");
        return { duplicate: false, balance: b - amount, entry: { ts: now } };
      },
      async credit(addr, amount, reason, ref) {
        const f = hit(ref);
        if (f === "fail") throw new Error("simulated timeout");
        const key = `c:${addr}:${ref}`;
        if (refs.has(key)) return { duplicate: true };
        bal.set(addr, (bal.get(addr) ?? 0) + amount);
        refs.set(key, now);
        moves.push({ addr, amount, reason, ref });
        if (f === "lost") throw new Error("simulated timeout (landed)");
        return { duplicate: false };
      },
      async getBalance(addr) {
        return bal.get(addr) ?? 0;
      },
      isInsufficient: (e) => e instanceof Insufficient,
      async countRound() {},
    },
    seed: async (g, s) => seedOf(g, s),
    boostSeed: async (g, s) => boostSeedOf(g, s),
    now: () => now,
    log: () => {},
  };
  const fresh = () => liveArena(deps);
  return { arena: fresh(), fresh, mem, bal, moves, fault, setNow: (t: number) => (now = t), now: () => now };
}
type Rig = ReturnType<typeof rig>;
const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const A = W(0xaa);
/** the first Chog round whose boosts pay back */
const FIRST = chogV3SlotFor(LIVE.boostBackAt);

/** wallet stakes `stake` on the round's winner or loser, boosts it `n` times, and the clock is left at the show's end */
async function play(r: Rig, game: LiveGame, slot: number, on: "winner" | "loser", n: number, addr = A, stake = 100) {
  const si = slotInfo(game, slot);
  r.setNow(si.openAt + 10_000);
  const pub = await r.arena.publicState(game, { sweep: false });
  const round = await r.arena.round(game, slot);
  const pick = on === "winner" ? round.winner : 1 - round.winner;
  await r.arena.placeBet(addr, { game, slot, pick, stake, serverSeedHash: pub.serverSeedHash, req: `req-bet-${addr.slice(-4)}` });
  const costs: number[] = [];
  for (let k = 0; k < n; k++) {
    r.setNow(si.lockAt + 14_000 + k * 1_000);
    costs.push((await r.arena.boost(addr, { game, slot, pick, requestId: `boost-${addr.slice(-4)}-${k}` })).boost.cost);
  }
  r.setNow(si.lockAt + round.showMs);
  return { round, pick, costs, spent: costs.reduce((a, b) => a + b, 0), price: round.lineup.entrants[pick].multiplier };
}
const myBets = async (r: Rig, addr = A) => (await r.arena.mine(addr)).bets;
/** a wallet whose roll on the round is under / not under `chance` */
async function walletWith(game: LiveGame, slot: number, chance: number, under: boolean): Promise<string> {
  for (let n = 1; ; n++) if ((await boostRoll(boostSeedOf(game, slot), game, slot, W(n))) < chance === under) return W(n);
}

describe("boosts that pay back: the rule", () => {
  it("starts at LIVE.boostBackAt for the two fights, never the Derby", () => {
    for (const g of ["chog-fight", "moncock-fight"] as const) {
      assert.equal(boostBackOn(g, LIVE.boostBackAt), true);
      assert.equal(boostBackOn(g, LIVE.boostBackAt - 1), false);
    }
    assert.equal(boostBackOn("molandak-race", LIVE.boostBackAt + 1e9), false);
  });

  it("the second chance is 3 / 4 / 5% and never above 5%, however many boosts", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 99, -1].map(boostChance), [0, 0.03, 0.04, 0.05, 0.05, 0.05, 0]);
    assert.equal(BOOST_BACK.maxChance, 0.05);
  });

  it("a debit is decided before the round can settle or its boost seed can show", () => {
    assert.ok(BOOST_BACK.lateMs < BOOST.closeBeforeEndMs);
  });

  it("never pays to boost a known loser, nor to boost a known winner, at any price and pot", () => {
    for (const mult of [1.01, 2, 4.29, 10]) // the best price a fight has is ×4.29
      for (const own of [10, 100, 5_000])
        for (const pot of [own, own * 3, own * 50])
          for (const n of [1, 2, 3]) {
            const cost = n * boostCost(pot, own);
            const onLoser = boostChance(n) * (own * mult + cost) - cost;
            assert.ok(onLoser < 0, `×${mult}, ${own} of ${pot}, ${n} boosts: ${onLoser}`);
          }
  });

  it("rolls evenly, per wallet and per round", async () => {
    const seed = boostSeedOf("chog-fight", FIRST);
    let under = 0;
    let sum = 0;
    const N = 20_000;
    for (let n = 0; n < N; n++) {
      const x = await boostRoll(seed, "chog-fight", FIRST, W(n + 1));
      assert.ok(x >= 0 && x < 1);
      sum += x;
      if (x < 0.05) under++;
    }
    assert.ok(Math.abs(sum / N - 0.5) < 0.01, `mean ${sum / N}`);
    assert.ok(Math.abs(under / N - 0.05) < 0.006, `${under} of ${N} under 5%`);
    assert.equal(await boostRoll(seed, "chog-fight", FIRST, A.toUpperCase().replace("0X", "0x")), await boostRoll(seed, "chog-fight", FIRST, A), "address case doesn't matter");
    assert.notEqual(await boostRoll(seed, "chog-fight", FIRST + 1, A), await boostRoll(seed, "chog-fight", FIRST, A));
  });
});

describe("boosts that pay back: settlement", () => {
  for (const game of ["chog-fight", "moncock-fight"] as const)
    it(`${game}: the boosted fighter wins: every boost comes back, the bet pays as always`, async () => {
      const r = rig();
      r.bal.set(A, 10_000);
      const p = await play(r, game, FIRST + 1, "winner", 3);
      assert.equal(r.bal.get(A), 10_000 - 100 - p.spent);
      assert.ok(await r.arena.settleSlot(game, FIRST + 1));
      const [b] = await myBets(r);
      assert.equal(b.status, "settled");
      assert.equal(b.saved, undefined);
      assert.deepEqual(b.boost, { spent: p.spent, back: p.spent });
      assert.equal(r.bal.get(A), 10_000 - 100 + b.win!, "exactly what the bet alone would have left");
      const backs = r.moves.filter((m) => m.ref.endsWith(":back"));
      assert.deepEqual(backs.map((m) => m.amount), p.costs);
      assert.ok(backs.every((m) => m.reason === `game:arena-live:${game}:boost`), "undoes the game spend on the boards");
    });

  it("the boosted fighter loses and the roll misses: the stake and the boosts are gone", async () => {
    const addr = await walletWith("chog-fight", FIRST, 0.05, false);
    const r = rig();
    r.bal.set(addr, 10_000);
    const p = await play(r, "chog-fight", FIRST, "loser", 3, addr);
    assert.ok(await r.arena.settleSlot("chog-fight", FIRST));
    const [b] = await myBets(r, addr);
    assert.equal(b.win, 0);
    assert.deepEqual(b.boost, { spent: p.spent, back: 0 });
    assert.equal(r.bal.get(addr), 10_000 - 100 - p.spent);
  });

  it("it loses and the roll comes in: paid as if it had won, boosts back, marked everywhere; the winner and everyone else are untouched", async () => {
    const addr = await walletWith("chog-fight", FIRST, 0.03, true);
    const other = W(0xdead);
    const r = rig();
    r.bal.set(addr, 10_000);
    r.bal.set(other, 10_000);
    const si = slotInfo("chog-fight", FIRST);
    r.setNow(si.openAt + 5_000);
    const pub = await r.arena.publicState("chog-fight", { sweep: false });
    const w = (await r.arena.round("chog-fight", FIRST)).winner;
    await r.arena.placeBet(other, { game: "chog-fight", slot: FIRST, pick: 1 - w, stake: 100, serverSeedHash: pub.serverSeedHash, req: "req-other-1" });
    const p = await play(r, "chog-fight", FIRST, "loser", 1, addr);
    const done = await r.arena.settleSlot("chog-fight", FIRST);
    assert.ok(done);
    assert.equal(done.winner, p.round.winner, "the fight's result stands");
    const [b] = await myBets(r, addr);
    assert.equal(b.saved, true);
    assert.equal(b.win, Math.floor((100 * Math.round(p.price * 100)) / 100));
    assert.deepEqual(b.boost, { spent: p.spent, back: p.spent });
    assert.equal(r.bal.get(addr), 10_000 - 100 + b.win!);
    assert.deepEqual(done.payouts.filter((x) => !x.bot && x.saved).length, 1);
    const [o] = await myBets(r, other);
    assert.equal(o.win, 0, "someone who backed the same loser without a boost still lost");
    assert.equal(o.boost, undefined);
  });

  it("one boost's chance is 3%, not 5%: a roll between them only counts with three", async () => {
    const seed = boostSeedOf("chog-fight", FIRST);
    let addr = "";
    for (let n = 1; !addr; n++) {
      const x = await boostRoll(seed, "chog-fight", FIRST, W(n));
      if (x >= 0.04 && x < 0.05) addr = W(n);
    }
    for (const [n, won] of [[1, false], [2, false], [3, true]] as const) {
      const r = rig();
      r.bal.set(addr, 10_000);
      await play(r, "chog-fight", FIRST, "loser", n, addr);
      await r.arena.settleSlot("chog-fight", FIRST);
      assert.equal((await myBets(r, addr))[0].saved === true, won, `${n} boosts`);
    }
  });

  it("the round before the switch keeps the old rule: a boost is spent even on the winner", async () => {
    const r = rig();
    r.bal.set(A, 10_000);
    const p = await play(r, "chog-fight", FIRST - 1, "winner", 2);
    await r.arena.settleSlot("chog-fight", FIRST - 1);
    const [b] = await myBets(r);
    assert.equal(b.boost, undefined);
    assert.equal(r.bal.get(A), 10_000 - 100 - p.spent + b.win!);
    const pub = await r.arena.publicState("chog-fight");
    assert.equal(pub.boostSeal, undefined);
  });
});

describe("boosts that pay back: nothing is paid twice or lost", () => {
  for (const [name, ref] of [["the bet's win", `live-chog-fight-${FIRST}`], ["a boost's refund", ":boost:boost-00aa-1:back"]] as const)
    for (const how of ["fail", "lost"] as const)
      it(`${name} ${how === "fail" ? "doesn't land" : "lands but its answer is lost"}: the retry ends the same`, async () => {
        const r = rig();
        r.bal.set(A, 10_000);
        await play(r, "chog-fight", FIRST, "winner", 3);
        r.fault.set(ref, how);
        assert.equal(await r.arena.settleSlot("chog-fight", FIRST), null, "left for a retry");
        r.setNow(r.now() + 31_000);
        const again = r.fresh(); // another instance finishes it
        assert.ok(await again.settleSlot("chog-fight", FIRST));
        const [b] = await myBets(r);
        assert.equal(r.bal.get(A), 10_000 - 100 + b.win!);
        assert.equal(b.boost!.back, b.boost!.spent);
        const settled = r.bal.get(A);
        await r.fresh().settleSlot("chog-fight", FIRST);
        await r.fresh().sweepRecent(2);
        assert.equal(r.bal.get(A), settled);
      });

  it("a boost whose debit landed but never answered counts; one that never landed is charged to nobody", async () => {
    for (const how of ["lost", "fail"] as const) {
      const r = rig();
      r.bal.set(A, 10_000);
      const si = slotInfo("chog-fight", FIRST);
      const p = await play(r, "chog-fight", FIRST, "winner", 0);
      r.setNow(si.lockAt + 14_000);
      // both the debit and its immediate retry go unanswered
      const key = `boosts-${how}`;
      r.fault.set(key, how);
      const orig = r.fault.delete.bind(r.fault);
      let left = 2;
      r.fault.delete = (k) => (--left > 0 ? true : orig(k));
      await assert.rejects(r.arena.boost(A, { game: "chog-fight", slot: FIRST, pick: p.pick, requestId: key }), (e) => e instanceof LiveBetError && e.body.code === "pending");
      r.setNow(si.lockAt + p.round.showMs);
      assert.ok(await r.arena.settleSlot("chog-fight", FIRST));
      const [b] = await myBets(r);
      assert.equal(r.bal.get(A), 10_000 - 100 + b.win!, how);
      const [rec] = Object.values((await r.mem.hgetall<LiveBoostRecord>(`live:chog-fight:boosts:${FIRST}`))!);
      assert.equal(rec.status, how === "lost" ? "back" : "void");
      // the client's late retry of the same request changes nothing
      await r.arena.boost(A, { game: "chog-fight", slot: FIRST, pick: p.pick, requestId: key }).catch(() => {});
      assert.equal(r.bal.get(A), 10_000 - 100 + b.win!, `${how}: after a late retry`);
    }
  });

  it("while a boost can't be decided, nothing of that wallet settles, and others do", async () => {
    const other = W(0xbeef);
    const r = rig();
    r.bal.set(A, 10_000);
    r.bal.set(other, 1_000);
    const si = slotInfo("chog-fight", FIRST);
    r.setNow(si.openAt + 5_000);
    const pub = await r.arena.publicState("chog-fight", { sweep: false });
    const w = (await r.arena.round("chog-fight", FIRST)).winner;
    await r.arena.placeBet(other, { game: "chog-fight", slot: FIRST, pick: w, stake: 100, serverSeedHash: pub.serverSeedHash, req: "req-other-2" });
    const p = await play(r, "chog-fight", FIRST, "winner", 1);
    const key = `live:chog-fight:boosts:${FIRST}`;
    const [[field, rec]] = Object.entries((await r.mem.hgetall<LiveBoostRecord>(key))!);
    await r.mem.hset(key, field, { ...rec, status: "pending" });
    r.fault.set(rec.req, "fail");
    assert.equal(await r.arena.settleSlot("chog-fight", FIRST), null);
    const stored = (await r.mem.hgetall<LiveBetRecord>(`live:chog-fight:bets:${FIRST}`))!;
    assert.equal(stored[`${A}#0`].status, "placed");
    assert.equal(stored[`${other}#0`].status, "settled");
    r.setNow(r.now() + 31_000);
    assert.ok(await r.arena.settleSlot("chog-fight", FIRST));
    const [b] = await myBets(r);
    assert.deepEqual(b.boost, { spent: p.spent, back: p.spent });
    assert.equal(r.bal.get(A), 10_000 - 100 + b.win!);
  });
});

describe("boosts that pay back: the roll can be checked", () => {
  it("the boost seed's hash is out from the open, the seed only once the show is over, and it matches", async () => {
    const r = rig();
    const si = slotInfo("chog-fight", FIRST);
    const { showMs } = await r.arena.round("chog-fight", FIRST);
    for (const at of [si.openAt + 1, si.lockAt + 1, si.lockAt + showMs - 1]) {
      r.setNow(at);
      const pub = await r.arena.publicState("chog-fight");
      assert.match(pub.boostSeal!.hash, /^[0-9a-f]{64}$/);
      assert.equal(pub.boostSeal!.seed, null);
      assert.ok(!JSON.stringify(pub).includes(boostSeedOf("chog-fight", FIRST)), "not anywhere in the round");
    }
    r.setNow(si.lockAt + showMs);
    const pub = await r.arena.publicState("chog-fight");
    assert.equal(pub.boostSeal!.seed, boostSeedOf("chog-fight", FIRST));
    assert.equal(createHash("sha256").update(pub.boostSeal!.seed!).digest("hex"), pub.boostSeal!.hash);
    assert.notEqual(pub.boostSeal!.seed, pub.reveal!.serverSeed, "never the fight's seed");
    r.setNow(slotInfo("chog-fight", FIRST + 1).openAt + 1);
    assert.equal((await r.arena.publicState("chog-fight")).previous!.boostSeal!.seed, boostSeedOf("chog-fight", FIRST));
  });

  it("the panel knows which rule the round is on", () => {
    const base = { game: "chog-fight" as const, names: ["a", "b"], showMs: 60_000, signedIn: true, guest: false, demo: false, balance: 1, bettors: [], myBets: [], mine: 0 };
    const at = (lockAt: number) => boostView({ ...base, lockAt, now: lockAt + 1_000 }).back;
    assert.equal(at(LIVE.boostBackAt), true);
    assert.equal(at(LIVE.boostBackAt - 300_000), false);
    assert.equal(boostWindow(0, 60_000).to, 55_000);
  });
});
