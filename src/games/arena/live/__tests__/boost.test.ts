import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { LiveBetError, liveArena, type LiveDeps } from "../core";
import { BOOST, boostCost, boostView, boostWindow, mergeBoosts, potAndOwn, publicBoosts, quoteFor } from "../boost";
import { LIVE, LIVE_BETS, slotInfo, type LiveGame } from "../schedule";
import type { LiveBetRecord, LiveBoostRecord } from "../types";

/**
 * The fight power boost (v0.6) on the live core, against an in-memory store, a fake ledger (with
 * the real one's contract: debits refuse a short balance, debits and credits are idempotent per
 * ref, a duplicate answers with the original entry and its time) and a hand-driven clock.
 * The real ledger and the boards: boost-ledger.test.ts.
 */

const SECRET = "test-live-secret-test-live-secret";
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${game}:${slot}`).digest("hex");

type Debit = { addr: string; amount: number; reason: string; ref: string; countRound: boolean | undefined; ts: number };

function rig(start: number) {
  let now = start;
  const mem = new MemoryKV(() => now);
  /** every store call, by method (the Redis budget) */
  const calls: string[] = [];
  const kv = new Proxy(mem, {
    get(t, p) {
      const v = Reflect.get(t, p);
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        calls.push(String(p));
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  });
  const bal = new Map<string, number>();
  /** ref → the entry's time (a duplicate answers with it) */
  const refs = new Map<string, number>();
  const debits: Debit[] = [];
  const credits: { addr: string; amount: number; reason: string; ref: string }[] = [];
  /** what the next debit calls do: "fail" times out (nothing taken), "lost" lands but its answer never comes back; then ok */
  const fault: { plan: ("fail" | "lost")[] } = { plan: [] };
  class Insufficient extends Error {}
  const deps: LiveDeps = {
    kv,
    points: {
      async debit(addr, amount, reason, ref, opts) {
        const step = fault.plan.shift();
        if (step === "fail") throw new Error("simulated redis timeout");
        const key = `d:${addr}:${ref}`;
        if (refs.has(key)) return { duplicate: true, balance: bal.get(addr) ?? 0, entry: { ts: refs.get(key) } };
        const b = bal.get(addr) ?? 0;
        if (b < amount) throw new Insufficient("insufficient");
        bal.set(addr, b - amount);
        refs.set(key, now);
        debits.push({ addr, amount, reason, ref, countRound: opts?.countRound, ts: now });
        if (step === "lost") throw new Error("simulated redis timeout (landed)");
        return { duplicate: false, balance: b - amount, entry: { ts: now } };
      },
      async credit(addr, amount, reason, ref) {
        const key = `c:${addr}:${ref}`;
        if (refs.has(key)) return { duplicate: true };
        bal.set(addr, (bal.get(addr) ?? 0) + amount);
        refs.set(key, now);
        credits.push({ addr, amount, reason, ref });
        return { duplicate: false };
      },
      async getBalance(addr) {
        return bal.get(addr) ?? 0;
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
  return { arena: liveArena(deps), deps, mem, kv, calls, bal, debits, credits, fault, setNow: (t: number) => (now = t), getNow: () => now };
}
type Rig = ReturnType<typeof rig>;

const A = "0x00000000000000000000000000000000000000aa";
const B = "0x00000000000000000000000000000000000000bb";
const C = "0x00000000000000000000000000000000000000cc";
const GAME: LiveGame = "chog-fight";
const SLOT = 800;
const info = slotInfo(GAME, SLOT);

/** stakes placed while betting is open (each [wallet, pick, stake]), then the clock moves into the show */
async function staked(r: Rig, stakes: [string, number, number][], at = 15_000, game: LiveGame = GAME, slot = SLOT) {
  const si = slotInfo(game, slot);
  r.setNow(si.openAt + 10_000);
  const pub = await r.arena.publicState(game, { sweep: false });
  let i = 0;
  for (const [addr, pick, stake] of stakes) await r.arena.placeBet(addr, { game, slot, pick, stake, serverSeedHash: pub.serverSeedHash, req: `req-${addr.slice(-2)}-${i++}` });
  const round = await r.arena.round(game, slot);
  r.setNow(si.lockAt + at);
  return round;
}
const code = (c: string) => (e: unknown) => e instanceof LiveBetError && e.body.code === c;

describe("boost pricing and window (live/boost.ts)", () => {
  it("costs the higher of half the real pot (rounded up) and twice your stake on that fighter", () => {
    assert.equal(boostCost(0, 10), 20);
    assert.equal(boostCost(1_000, 100), 500);
    assert.equal(boostCost(1_001, 100), 501, "half the pot rounds up");
    assert.equal(boostCost(300, 200), 400, "twice your stake wins when you're most of the pot");
    assert.equal(boostCost(0, 0), 1, "never free");
    assert.equal(BOOST.potShare, 0.5);
    assert.equal(BOOST.stakeMultiple, 2);
    assert.equal(BOOST.maxPerRound, 3);
  });

  it("prices the same from the stored stakes (server) and from the public bettors list (client)", () => {
    const bets: Record<string, LiveBetRecord> = {
      [`${A}#0`]: { slot: 1, game: GAME, hash: "h", n: 0, pick: 0, stake: 250, at: 1, status: "placed" },
      [`${A}#1`]: { slot: 1, game: GAME, hash: "h", n: 1, pick: 0, stake: 100, at: 2, status: "placed" },
      [`${A}#2`]: { slot: 1, game: GAME, hash: "h", n: 2, pick: 1, stake: 50, at: 3, status: "cancelled" },
      [`${B}#0`]: { slot: 1, game: GAME, hash: "h", n: 0, pick: 1, stake: 1_000, at: 4, status: "placed" },
      [`${C}#0`]: { slot: 1, game: GAME, hash: "h", n: 0, pick: 1, stake: 500, at: 5, status: "void" },
      [`${C}#1`]: { slot: 1, game: GAME, hash: "h", n: 1, pick: 0, stake: 25, at: 6, status: "placing" },
    };
    const srv = potAndOwn(bets, A, 0);
    assert.deepEqual(srv, { pot: 1_350, own: 350 }, "cancelled, voided and unconfirmed stakes don't count");
    // the public list: one row per wallet and fighter, confirmed stakes only (the house crowd isn't in it)
    const bettors = [
      { name: "a", pick: 0, stake: 350, at: 1 },
      { name: "b", pick: 1, stake: 1_000, at: 4 },
    ];
    const mine = [bets[`${A}#0`], bets[`${A}#1`], bets[`${A}#2`]];
    const q = quoteFor(bettors, mine, 0);
    assert.deepEqual({ pot: q.pot, own: q.own }, srv);
    assert.equal(q.cost, boostCost(srv.pot, srv.own));
    assert.equal(q.cost, 700);
  });

  it("is open from the bell until 5 s before the show ends", () => {
    const w = boostWindow(1_000_000, 60_000);
    assert.deepEqual(w, { from: 1_000_000, to: 1_055_000 });
    assert.equal(BOOST.closeBeforeEndMs, 5_000);
  });

  it("tells each viewer why they can or can't boost (red is entrant 0, blue entrant 1)", () => {
    const base = { game: GAME, names: ["Spike", "Brick"], lockAt: 1_000_000, showMs: 60_000, signedIn: true as boolean | null, guest: false, demo: false, balance: 5_000, bettors: [{ name: "a", pick: 0, stake: 100, at: 1 }], mine: 0 };
    const placed: LiveBetRecord = { slot: 1, game: GAME, hash: "h", n: 0, pick: 0, stake: 100, at: 1, status: "placed" };
    assert.equal(boostView({ ...base, now: 999_000, myBets: [placed] }).state, "hidden", "not before the bell");
    assert.equal(boostView({ ...base, now: 1_056_000, myBets: [placed] }).state, "closed");
    assert.equal(boostView({ ...base, now: 1_061_000, myBets: [placed] }).state, "hidden", "nothing after the show");
    assert.equal(boostView({ ...base, game: "molandak-race", now: 1_010_000, myBets: [placed] }).state, "hidden", "never the Derby");
    assert.equal(boostView({ ...base, now: 1_010_000, myBets: [placed], guest: true }).state, "guest");
    assert.equal(boostView({ ...base, now: 1_010_000, myBets: [], signedIn: false }).state, "signed-out");
    assert.equal(boostView({ ...base, now: 1_010_000, myBets: [] }).state, "no-stake");
    assert.equal(boostView({ ...base, now: 1_010_000, myBets: [{ ...placed, status: "cancelled" }] }).state, "no-stake", "a cancelled bet doesn't count");
    assert.equal(boostView({ ...base, now: 1_010_000, myBets: [placed], mine: 3 }).state, "limit");
    const v = boostView({ ...base, now: 1_010_000, myBets: [placed] });
    assert.equal(v.state, "open");
    assert.deepEqual(
      v.options.map((o) => [o.corner, o.name, o.cost, o.why === null]),
      [
        ["RED", "Spike", 200, true],
        ["BLUE", "Brick", 50, false],
      ],
    );
    assert.match(v.options[1].why!, /no bet on Brick \(BLUE\)/);
    const poor = boostView({ ...base, now: 1_010_000, myBets: [placed], balance: 150 });
    assert.match(poor.options[0].why!, /costs 200: you have 150/);
    const floored = boostView({ ...base, now: 1_010_000, myBets: [placed], floor: { 0: 900 } });
    assert.equal(floored.options[0].cost, 900, "a price the server quoted is never undercut");
  });
});

describe("boost on the live core", () => {
  it("refuses before the bell, after the window, without a confirmed stake on that fighter, and on the Derby", async () => {
    const r = rig(info.openAt);
    for (const w of [A, B, C]) r.bal.set(w, 10_000);
    const round = await staked(r, [
      [A, 0, 100],
      [B, 1, 50],
    ]);
    // B cancels nothing; C never bet
    const go = (addr: string, pick: number, id: string, extra: Record<string, unknown> = {}) => r.arena.boost(addr, { game: GAME, slot: SLOT, pick, requestId: id, ...extra });
    r.setNow(info.lockAt - 1);
    await assert.rejects(go(A, 0, "before-1"), code("closed"), "betting is still open");
    r.setNow(info.lockAt + 15_000);
    await assert.rejects(go(C, 0, "nostake-1"), code("no-stake"), "no bet at all");
    await assert.rejects(go(A, 1, "other-1"), code("no-stake"), "a bet on the other fighter only");
    await assert.rejects(r.arena.boost(A, { game: "molandak-race", slot: SLOT, pick: 0, requestId: "derby-1" }), code("bad-request"));
    await assert.rejects(go(A, 2, "pick-1"), code("bad-request"));
    await assert.rejects(go(A, 0, "x"), code("bad-request"), "a request id is required");
    await assert.rejects(go(A, 0, "slot-1", { slot: SLOT - 5 }), code("closed"));
    const win = boostWindow(info.lockAt, round.showMs);
    r.setNow(win.to);
    await assert.rejects(go(A, 0, "late-1"), code("closed"), "the last 5 s");
    assert.equal(r.debits.filter((d) => d.ref.includes(":boost:")).length, 0, "nothing charged");
    assert.equal(await r.mem.hgetall(`live:${GAME}:boosts:${SLOT}`), null, "nothing written");
  });

  it("shows public names beside the short address, and a failed name read changes nothing else", async () => {
    const r = rig(info.openAt);
    for (const w of [A, B]) r.bal.set(w, 10_000);
    let down = false;
    const asked: string[][] = [];
    const arena = liveArena({
      ...r.deps,
      names: async (list) => {
        asked.push(list);
        if (down) throw new Error("simulated redis timeout");
        return list.map((w) => (w === A ? { name: "teller", verified: true, via: "telegram" as const } : null));
      },
    });
    const named = { ...r, arena };
    await staked(named, [[A, 0, 100], [B, 1, 50], [A, 1, 25]]);
    await arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "named-boost-1" });
    asked.length = 0;
    const pub = await arena.publicState(GAME, { sweep: false });
    assert.equal(asked.length, 1, "one read for the whole room");
    assert.deepEqual([...asked[0]].sort(), [A, B], "each wallet once");
    assert.deepEqual(pub.bettors.map((b) => [b.name, b.user?.name ?? null]), [["0x0000…00aa", "teller"], ["0x0000…00bb", null], ["0x0000…00aa", "teller"]]);
    assert.deepEqual(pub.boosts?.map((b) => [b.name, b.user?.name]), [["0x0000…00aa", "teller"]]);
    // the answer to a purchase has no @name; merged with the round's list, the name stays
    const bare = pub.boosts!.map(({ name, pick, at }) => ({ name, pick, at }));
    assert.equal(mergeBoosts(pub.boosts, bare)[0].user?.name, "teller");
    down = true;
    const dark = await arena.publicState(GAME, { sweep: false });
    assert.deepEqual(dark.bettors.map((b) => b.name), pub.bettors.map((b) => b.name));
    assert.ok(dark.bettors.every((b) => !b.user));
    r.setNow(info.lockAt + (await arena.round(GAME, SLOT)).showMs + 1_000);
    assert.ok(await arena.settleSlot(GAME, SLOT), "the round settles without the names");
    assert.equal((await arena.publicState(GAME, { sweep: false })).results?.filter((p) => !p.bot).length, 3);
  });

  it("refuses a stake that was cancelled before the lock", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    r.setNow(info.openAt + 10_000);
    const pub = await r.arena.publicState(GAME, { sweep: false });
    const placed = await r.arena.placeBet(A, { game: GAME, slot: SLOT, pick: 0, stake: 100, serverSeedHash: pub.serverSeedHash, req: "req-cancel-1" });
    await r.arena.cancelBet(A, { game: GAME, slot: SLOT, n: placed.bet.n });
    r.setNow(info.lockAt + 15_000);
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "after-cancel" }), code("no-stake"));
  });

  it("prices at max(ceil(pot/2), 2 × own) over every wallet's confirmed stakes, and refuses a stale quote without charging", async () => {
    const r = rig(info.openAt);
    for (const w of [A, B, C]) r.bal.set(w, 10_000);
    await staked(r, [
      [A, 0, 100],
      [A, 0, 250],
      [B, 1, 1_000],
      [C, 0, 25],
    ]);
    // pot 1,375 → half 688; A's 350 on red → 700; the house crowd's bets never count
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "quote-1", cost: 699 }), (e: unknown) => code("price")(e) && (e as LiveBetError).body.cost === 700);
    assert.equal(r.bal.get(A), 10_000 - 350, "a refused quote charges nothing");
    const ok = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "quote-2", cost: 700 });
    assert.equal(ok.boost.cost, 700);
    assert.equal(r.bal.get(A), 10_000 - 350 - 700);
    assert.equal(ok.balance, r.bal.get(A), "the balance from the ledger's receipt");
    // C is most of nothing: half the pot wins
    const c = await r.arena.boost(C, { game: GAME, slot: SLOT, pick: 0, requestId: "quote-3" });
    assert.equal(c.boost.cost, 688);
    const d = r.debits.find((x) => x.ref.endsWith(":boost:quote-2"))!;
    assert.equal(d.reason, "game:arena-live:chog-fight:boost");
    assert.equal(d.ref, `live-chog-fight-${SLOT}:boost:quote-2`);
    assert.equal(d.countRound, false, "a boost never counts a played round");
    assert.ok(!d.reason.endsWith(":bet"));
  });

  it("is idempotent on the request id: a retry answers the same boost and never charges twice", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    await staked(r, [[A, 1, 100]]);
    const first = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 1, requestId: "same-id-1" });
    const again = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 1, requestId: "same-id-1" });
    assert.deepEqual(again.boost, first.boost);
    assert.equal(r.debits.filter((x) => x.ref.includes(":boost:")).length, 1);
    assert.equal(r.bal.get(A), 10_000 - 100 - 200);
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "same-id-1" }), code("already"), "the id was used for the other fighter");
    const stored = (await r.mem.hgetall<LiveBoostRecord>(`live:${GAME}:boosts:${SLOT}`))!;
    assert.equal(Object.keys(stored).length, 1);
    assert.equal(Object.values(stored)[0].status, "on");
  });

  it("allows at most 3 boosts a wallet a round, even when the requests race", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 100_000);
    await staked(r, [
      [A, 0, 100],
      [A, 1, 100],
    ]);
    let n = 0;
    let refused = 0;
    for (let wave = 0; wave < 4; wave++) {
      const all = await Promise.allSettled([0, 1, 2, 3].map((k) => r.arena.boost(A, { game: GAME, slot: SLOT, pick: k % 2, requestId: `race-${wave}-${k}` })));
      for (const x of all) {
        if (x.status === "fulfilled") n++;
        else {
          assert.ok(code("busy")(x.reason) || code("limit")(x.reason), String(x.reason));
          refused++;
        }
      }
    }
    assert.equal(n, BOOST.maxPerRound);
    assert.ok(refused > 0);
    const stored = (await r.mem.hgetall<LiveBoostRecord>(`live:${GAME}:boosts:${SLOT}`))!;
    assert.equal(Object.keys(stored).length, 3);
    assert.equal(r.debits.filter((x) => x.ref.includes(":boost:")).length, 3, "three charges, never more");
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "race-last" }), code("limit"));
  });

  it("a short balance leaves no boost and no charge", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 150);
    await staked(r, [[A, 0, 100]]);
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "poor-1" }), (e: unknown) => code("insufficient")(e) && (e as LiveBetError).status === 402 && (e as LiveBetError).body.cost === 200);
    assert.equal(r.bal.get(A), 50);
    assert.equal(await r.mem.hgetall(`live:${GAME}:boosts:${SLOT}`), null);
    assert.deepEqual((await r.arena.publicState(GAME, { sweep: false })).boosts, []);
  });

  it("a debit that doesn't answer leaves the boost pending (and shown); a retry with the same id finishes it with one charge", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    await staked(r, [[A, 0, 100]]);
    r.fault.plan = ["fail", "fail"]; // the debit and its one immediate retry both time out
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "flaky-1" }), (e: unknown) => code("pending")(e) && (e as LiveBetError).status === 503);
    const pend = Object.values((await r.mem.hgetall<LiveBoostRecord>(`live:${GAME}:boosts:${SLOT}`))!);
    assert.deepEqual(pend.map((b) => b.status), ["pending"]);
    assert.equal((await r.arena.publicState(GAME, { sweep: false })).boosts?.length, 0, "not shown while its request could still decide it");
    r.setNow(r.getNow() + BOOST.pendingQuietMs);
    assert.equal((await r.arena.publicState(GAME, { sweep: false })).boosts?.length, 1, "then shown: a boost that was (probably) paid for must never go unseen");
    const done = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "flaky-1" });
    assert.equal(done.boost.cost, 200);
    assert.equal(r.bal.get(A), 10_000 - 100 - 200);
    // the debit landed but its answer was lost (and the immediate retry timed out): the next retry
    // finds the ledger's entry, no second charge
    r.fault.plan = ["lost", "fail"];
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "lost-1" }), code("pending"));
    const twice = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "lost-1" });
    assert.equal(twice.boost.cost, 200);
    assert.equal(r.bal.get(A), 10_000 - 100 - 400, "two boosts, two charges, never three");
    assert.equal(r.debits.filter((x) => x.ref.includes(":boost:")).length, 2);
  });

  it("a retry after the window keeps a debit taken in time and hands a fresh one straight back", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    const round = await staked(r, [[A, 0, 100]]);
    const win = boostWindow(info.lockAt, round.showMs);
    // in time, but the answer was lost
    r.fault.plan = ["lost", "fail"];
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "intime-1" }), code("pending"));
    // nothing landed at all
    r.fault.plan = ["fail", "fail"];
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "never-1" }), code("pending"));
    r.setNow(win.to + LIVE_BETS.lockBudgetMs + 1_000);
    const kept = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "intime-1" });
    assert.equal(kept.boost.cost, 200, "the debit taken in time stands");
    await assert.rejects(r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "never-1" }), code("closed"));
    assert.equal(r.bal.get(A), 10_000 - 100 - 200, "the late debit came straight back");
    assert.deepEqual(
      r.credits.filter((c) => c.ref.includes(":boost:")).map((c) => [c.ref, c.amount, c.reason]),
      [[`live-chog-fight-${SLOT}:boost:never-1:void`, 200, "game:arena-live:chog-fight:boost"]],
    );
    const left = Object.values((await r.mem.hgetall<LiveBoostRecord>(`live:${GAME}:boosts:${SLOT}`))!);
    assert.deepEqual(left.map((b) => [b.req, b.status]), [["intime-1", "on"]]);
  });

  it("puts the boosts in the public round (name, pick, at: never the cost or request id), only while a fight with real stakes is on", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    r.bal.set(B, 10_000);
    await staked(r, [
      [A, 0, 100],
      [B, 1, 100],
    ]);
    r.setNow(info.lockAt - 30_000);
    let pub = await r.arena.publicState(GAME, { sweep: false });
    assert.deepEqual(pub.boosts, [], "no boosts before the bell");
    r.setNow(info.lockAt + 15_000);
    const a = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "pub-aa" });
    r.setNow(info.lockAt + 16_000);
    const b = await r.arena.boost(B, { game: GAME, slot: SLOT, pick: 1, requestId: "pub-bb" });
    pub = await r.arena.publicState(GAME, { sweep: false });
    assert.deepEqual(pub.boosts, [
      { name: "0x0000…00aa", pick: 0, at: info.lockAt + 15_000 },
      { name: "0x0000…00bb", pick: 1, at: info.lockAt + 16_000 },
    ]);
    assert.deepEqual(b.boosts, pub.boosts, "the answer carries the round's boosts so far");
    assert.deepEqual(a.boosts, pub.boosts!.slice(0, 1));
    for (const x of pub.boosts!) assert.deepEqual(Object.keys(x).sort(), ["at", "name", "pick"]);
    // a quiet fight (no real stakes): no boosts read at all
    const q = rig(slotInfo(GAME, SLOT + 1).lockAt + 15_000);
    await q.arena.publicState(GAME, { sweep: false });
    q.calls.length = 0;
    const qp = await q.arena.publicState(GAME, { sweep: false });
    assert.deepEqual(qp.boosts, []);
    assert.deepEqual(q.calls, [], "the frozen stakes read is shared, and no boosts read: a quiet fight's polls cost nothing more");
    // the Derby never reads boosts
    const dr = rig(info.openAt);
    const race = await dr.arena.publicState("molandak-race", { sweep: false });
    assert.deepEqual(race.boosts, []);
    assert.deepEqual(
      publicBoosts({ x: { name: "n", pick: 0, at: 5, cost: 9, req: "r", status: "on" } }),
      [{ name: "n", pick: 0, at: 5 }],
    );
  });

  it("hides a boost still being paid for, so a refused one never plays", async () => {
    assert.equal(BOOST.pendingQuietMs, LIVE_BETS.lockBudgetMs, "as long as a request can still decide it");
    const at = 1_000;
    const recs: Record<string, LiveBoostRecord> = {
      a: { name: "a", pick: 0, at, cost: 9, req: "r1", status: "pending" },
      b: { name: "b", pick: 1, at, cost: 9, req: "r2", status: "on" },
    };
    assert.deepEqual(publicBoosts(recs, at + 100).map((x) => x.name), ["b"]);
    assert.deepEqual(publicBoosts(recs, at + BOOST.pendingQuietMs).map((x) => x.name), ["a", "b"]);
  });

  it("reads the stakes fresh until they're frozen: a stake confirmed in the bet lock's tail can boost on a warm instance", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    r.bal.set(B, 10_000);
    await staked(r, [[A, 0, 100]], 1_000);
    // a warm instance reads the round in the lock's tail (lockAt + 1 s … + 10 s)
    await r.arena.publicState(GAME, { sweep: false });
    // B's stake request held its lock from before the bell: its fenced write lands at lockAt + 9 s
    r.setNow(info.lockAt + 9_000);
    const field = `${B}#0`;
    await r.mem.hset(`live:${GAME}:bets:${SLOT}`, field, { slot: SLOT, game: GAME, hash: "h", n: 0, pick: 1, stake: 300, at: info.lockAt - 2_000, status: "placed" } satisfies LiveBetRecord);
    r.setNow(info.lockAt + 9_500);
    const early = await r.arena.boost(B, { game: GAME, slot: SLOT, pick: 1, requestId: "tail-b-1" });
    assert.equal(early.boost.cost, 600, "max(ceil(400 / 2), 2 × 300)");
    // frozen from lockAt + 10 s + 2 s: one shared read, which has B's stake
    r.setNow(info.lockAt + 13_000);
    const pub = await r.arena.publicState(GAME, { sweep: false });
    assert.equal(pub.bettors.length, 2);
    const later = await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "tail-a-1" });
    assert.equal(later.boost.cost, 200, "max(ceil(400 / 2), 2 × 100)");
  });

  it("works the same on Moncock Fight", async () => {
    const g: LiveGame = "moncock-fight";
    const slot = 800;
    const r = rig(slotInfo(g, slot).openAt);
    r.bal.set(A, 10_000);
    await staked(r, [[A, 1, 250]], 20_000, g, slot);
    const x = await r.arena.boost(A, { game: g, slot, pick: 1, requestId: "moncock-1" });
    assert.equal(x.boost.cost, 500);
    assert.equal(r.debits.at(-1)!.reason, "game:arena-live:moncock-fight:boost");
  });

  it("leaves settlement, payouts, results and the stakes byte-identical (only the boost debits differ)", async () => {
    const run = async (boosts: boolean) => {
      const r = rig(info.openAt);
      for (const w of [A, B, C]) r.bal.set(w, 10_000);
      const round = await staked(r, [
        [A, 0, 100],
        [A, 1, 50],
        [B, 1, 1_000],
        [C, 0, 25],
      ]);
      let spent = 0;
      if (boosts) {
        spent += (await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "same-1" })).boost.cost;
        r.setNow(info.lockAt + 17_000);
        spent += (await r.arena.boost(B, { game: GAME, slot: SLOT, pick: 1, requestId: "same-2" })).boost.cost;
        spent += (await r.arena.boost(A, { game: GAME, slot: SLOT, pick: 1, requestId: "same-3" })).boost.cost;
      }
      r.setNow(info.lockAt + 18_000);
      const during = await r.arena.publicState(GAME, { sweep: false });
      r.setNow(info.lockAt + round.showMs + 1_000);
      const done = await r.arena.settleSlot(GAME, SLOT);
      const after = await r.arena.publicState(GAME);
      return {
        spent,
        done: JSON.stringify(done),
        doneStored: JSON.stringify(await r.mem.get(`live:${GAME}:done:${SLOT}`)),
        bets: JSON.stringify(await r.mem.hgetall(`live:${GAME}:bets:${SLOT}`)),
        bettors: JSON.stringify(during.bettors),
        reveal: JSON.stringify(during.reveal),
        results: JSON.stringify(after.results),
        balances: [A, B, C].map((w) => r.bal.get(w)!),
        stakeAndWinRefs: [...r.debits.filter((d) => !d.ref.includes(":boost:")).map((d) => `${d.addr}:${d.ref}:${d.amount}`), ...r.credits.map((c) => `${c.addr}:${c.ref}:${c.amount}`)],
      };
    };
    const plain = await run(false);
    const boosted = await run(true);
    assert.ok(boosted.spent > 0);
    assert.equal(boosted.done, plain.done, "the round's summary (winner, paid, payouts)");
    assert.equal(boosted.doneStored, plain.doneStored);
    assert.equal(boosted.bets, plain.bets, "every stake, its status and its win");
    assert.equal(boosted.bettors, plain.bettors);
    assert.equal(boosted.reveal, plain.reveal, "the fight itself");
    assert.equal(boosted.results, plain.results);
    assert.deepEqual(boosted.stakeAndWinRefs, plain.stakeAndWinRefs, "the same stake debits and payouts");
    const spentBy = [plain.balances[0] - boosted.balances[0], plain.balances[1] - boosted.balances[1], plain.balances[2] - boosted.balances[2]];
    assert.equal(spentBy[0] + spentBy[1] + spentBy[2], boosted.spent, "balances differ by exactly the boosts bought");
    assert.equal(spentBy[2], 0);
  });

  it("costs a handful of Redis commands per boost, and a show-time poll one", async () => {
    const r = rig(info.openAt);
    r.bal.set(A, 10_000);
    r.bal.set(B, 10_000);
    await staked(r, [
      [A, 0, 100],
      [B, 1, 100],
    ]);
    // a cold instance: the round's first boost (it sets the hash's TTL, reads the stakes once)
    const cold = liveArena({ ...r.deps });
    r.calls.length = 0;
    await cold.boost(A, { game: GAME, slot: SLOT, pick: 0, requestId: "cost-1" });
    const first = [...r.calls];
    // the same instance: the stakes read is shared while they're frozen
    r.calls.length = 0;
    await cold.boost(B, { game: GAME, slot: SLOT, pick: 1, requestId: "cost-2" });
    const warm = [...r.calls];
    r.calls.length = 0;
    await cold.publicState(GAME, { sweep: false });
    const poll = [...r.calls];
    console.log(`  boost cost: first ${first.length} store cmds (${first.join(", ")}) + 1 ledger; later ${warm.length} (${warm.join(", ")}) + 1 ledger; a show-time poll ${poll.length} (${poll.join(", ")})`);
    assert.deepEqual(first, ["setnx", "hgetall", "hgetall", "hwriteIf", "expire", "hwriteIf", "delIf"]);
    assert.deepEqual(warm, ["setnx", "hgetall", "hwriteIf", "hwriteIf", "delIf"]);
    assert.deepEqual(poll, ["hgetall"], "the stakes from the frozen read; the boosts one read");
  });
});
