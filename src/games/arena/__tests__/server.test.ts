import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

const { arenaFor, ArenaPlayError } = await import("@/games/arena/server");
const points = await import("@/lib/points");

type KV = ReturnType<typeof freshStores>["kv"];

/** clear the pacing so a test can play back to back */
async function unpace(kv: KV, addr: string) {
  await kv.del(`arena:gap:${addr}`);
  for (const k of await kv.keys("rl:arena-play:")) await kv.del(k);
  globalThis.__simpRlBlocked?.clear();
}

test("solo arena: a win whose credit fails stays open and is paid by the next state load", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(11);
  const arena = arenaFor("chog-fight");
  await points.credit(addr, 100_000, "test:fund", "fund");
  let state = await arena.getState(addr);
  pts.failCredits = 1_000;

  let hash = state.serverSeedHash!;
  let won: Awaited<ReturnType<typeof arena.play>> | null = null;
  for (let i = 0; i < 200 && !won; i++) {
    await unpace(kv, addr);
    const r = await arena.play(addr, { pick: 0, stake: 10, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash });
    if (r.win > 0) won = r;
    else hash = r.nextServerSeedHash!;
  }
  assert.ok(won, "a fight was won");
  assert.equal(won.creditPending, true);
  const unpaid = await points.getBalance(addr);
  assert.equal(await kv.get(`arena:chog-fight:done:${addr}:${won.serverSeedHash}`), null, "not marked done");
  assert.ok(await kv.get(`arena:chog-fight:run:${addr}`), "run kept");

  await unpace(kv, addr);
  await assert.rejects(
    arena.play(addr, { pick: 0, stake: 10, clientSeed: "another-seed-1", serverSeedHash: won.nextServerSeedHash! }),
    (e: unknown) => e instanceof ArenaPlayError && (e.status === 409 || e.status === 503),
    "no new round over an unpaid one",
  );

  pts.failCredits = 0;
  const run = (await kv.get<{ at: number }>(`arena:chog-fight:run:${addr}`))!;
  await kv.set(`arena:chog-fight:run:${addr}`, { ...run, at: Date.now() - 60_000 });
  state = await arena.getState(addr);
  assert.equal(state.balance, unpaid + won.win, "paid exactly once");
  assert.equal(await kv.get(`arena:chog-fight:run:${addr}`), null);
  assert.equal(state.recent[0]?.roundId, won.roundId);
  assert.ok(state.lineup && state.serverSeedHash, "the next round's commitment and lineup are offered");
});
