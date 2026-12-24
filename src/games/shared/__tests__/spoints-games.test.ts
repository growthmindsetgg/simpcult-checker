import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

/**
 * Playing with sPoints, against the real game servers and the real ledger (in memory): the stake
 * leaves sPoints only, a win is paid in points, and no board moves whatever happens.
 */
const slot = await import("@/games/slot/server");
const roulette = await import("@/games/roulette/server");
const blackjack = await import("@/games/blackjack/server");
const { arenaFor } = await import("@/games/arena/server");
const points = await import("@/lib/points");
const { K } = await import("@/lib/points/keys");
const { gameWeekId } = await import("@/lib/points/ledger");
const { seasonAt } = await import("@/lib/points/config");
const { store } = await import("@/lib/points/store");

type KV = ReturnType<typeof freshStores>["kv"];

/** clear every pacing key, so a test can play back to back */
async function unpace(kv: KV, addr: string) {
  for (const k of [`slot:last:${addr}`, `roulette:gap:${addr}`, `arena:gap:${addr}`]) await kv.del(k);
  for (const p of ["rl:", `slot:rl:${addr}:`]) for (const k of await kv.keys(p)) await kv.del(k);
  globalThis.__simpRlBlocked?.clear();
}

async function noBoards(addr: string) {
  const s = store();
  const season = seasonAt(Date.now());
  const week = gameWeekId(Date.now());
  for (const [name, key] of Object.entries({ season: K.lb(season), games: K.gameNet(season), total: K.lbTotal(season), week: K.gameWeek(week), rounds: K.gameWeekRounds(week) }))
    assert.equal((await s.zscore(key, addr)) ?? 0, 0, `the ${name} board didn't move`);
}

/** play until one win and one loss have been seen; checks both balances after every round */
async function playBoth(addr: string, kv: KV, hash: string, stake: number, round: (hash: string, i: number) => Promise<{ balance: number | null; sPoints?: number | null; next: string; win: number; sp?: boolean }>) {
  let purse = await points.getPurse(addr);
  const seen = { win: false, loss: false };
  for (let i = 0; i < 400 && !(seen.win && seen.loss); i++) {
    await unpace(kv, addr);
    const r = await round(hash, i);
    const now = await points.getPurse(addr);
    assert.equal(now.sPoints, purse.sPoints - stake, "the stake left sPoints");
    assert.equal(now.balance, purse.balance + r.win, "the whole win was paid in points");
    assert.deepEqual({ balance: r.balance, sPoints: r.sPoints }, now, "the answer carries both balances");
    assert.equal(r.sp, true);
    seen[r.win > 0 ? "win" : "loss"] = true;
    purse = now;
    hash = r.next;
  }
  assert.deepEqual(seen, { win: true, loss: true });
  await noBoards(addr);
}

test("slot on sPoints", async () => {
  const { kv } = freshStores();
  const a = wallet(0x5b01);
  await points.creditSPoints(a, 50_000, "shop:1");
  const st = await slot.getState(a);
  assert.deepEqual([st.balance, st.sPoints], [0, 50_000]);
  await playBoth(a, kv, st.serverSeedHash!, 10, async (hash, i) => {
    const r = await slot.spin(a, { bet: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash, sp: true });
    return { balance: r.balance, sPoints: r.sPoints, next: r.nextServerSeedHash!, win: r.totalWin, sp: r.sp };
  });
});

test("roulette on sPoints", async () => {
  const { kv } = freshStores();
  const a = wallet(0x5b02);
  await points.creditSPoints(a, 50_000, "shop:1");
  const st = await roulette.getState(a);
  await playBoth(a, kv, st.serverSeedHash!, 10, async (hash, i) => {
    const r = await roulette.spin(a, { bets: [{ spot: "red", amount: 10 }], clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash, sp: true });
    return { balance: r.balance, sPoints: r.sPoints, next: r.nextServerSeedHash!, win: r.totalWin, sp: r.sp };
  });
});

test("solo arena on sPoints", async () => {
  const { kv } = freshStores();
  const a = wallet(0x5b03);
  await points.creditSPoints(a, 50_000, "shop:1");
  const arena = arenaFor("chog-fight");
  const st = await arena.getState(a);
  await playBoth(a, kv, st.serverSeedHash!, 10, async (hash, i) => {
    const r = await arena.play(a, { pick: 0, stake: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash, sp: true });
    return { balance: r.balance, sPoints: r.sPoints, next: r.nextServerSeedHash!, win: r.win, sp: r.sp };
  });
});

test("blackjack on sPoints: wins in points, a push back to sPoints", async () => {
  const { kv } = freshStores();
  const a = wallet(0x5b04);
  await points.creditSPoints(a, 50_000, "shop:1");
  const st = await blackjack.getState(a);
  let hash = st.serverSeedHash!;
  let nonce = st.nonce!;
  const seen = { win: false, loss: false, push: false };
  for (let i = 0; i < 400 && !(seen.win && seen.loss && seen.push); i++) {
    await unpace(kv, a);
    const before = await points.getPurse(a);
    let h = await blackjack.dealHand(a, { bet: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash, nonce, sp: true });
    while (h.table.phase !== "done") h = await blackjack.takeAction(a, { handId: h.handId, seq: h.table.seq, action: "stand" });
    const after = await points.getPurse(a);
    const paid = h.table.hands.reduce((n, x) => n + (x.payout ?? 0), 0);
    if (paid === 10) {
      assert.deepEqual(after, before, "a push changes nothing: the stake is back in sPoints");
      seen.push = true;
    } else {
      assert.deepEqual(after, { balance: before.balance + paid, sPoints: before.sPoints - 10 });
      seen[paid > 0 ? "win" : "loss"] = true;
    }
    hash = h.nextServerSeedHash!;
    nonce = h.nextNonce!;
  }
  assert.deepEqual(seen, { win: true, loss: true, push: true });
  await noBoards(a);
});

test("each balance stands alone: no sPoints means no sPoints round, whatever the points say, and the other way round", async () => {
  const { kv } = freshStores();
  const a = wallet(0x5b05);
  await points.credit(a, 5_000, "test:fund", "fund");
  let st = await slot.getState(a);
  await assert.rejects(slot.spin(a, { bet: 10, clientSeed: "seed-0-abcdef", serverSeedHash: st.serverSeedHash!, sp: true }), /not enough sPoints/);
  const b = wallet(0x5b06);
  await points.creditSPoints(b, 5_000, "shop:1");
  await unpace(kv, b);
  st = await slot.getState(b);
  await assert.rejects(slot.spin(b, { bet: 10, clientSeed: "seed-0-abcdef", serverSeedHash: st.serverSeedHash! }), /not enough points/);
  // only a plain `true` picks sPoints
  await unpace(kv, b);
  await assert.rejects(slot.spin(b, { bet: 10, clientSeed: "seed-1-abcdef", serverSeedHash: st.serverSeedHash!, sp: "true" }), /not enough points/);
  assert.deepEqual([await points.getPurse(a), await points.getPurse(b)], [{ balance: 5_000, sPoints: 0 }, { balance: 0, sPoints: 5_000 }]);
});
