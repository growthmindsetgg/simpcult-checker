import test from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";

const { getState, spin, RouletteSpinError } = await import("@/games/roulette/server");
const points = await import("@/lib/points");

type KV = ReturnType<typeof freshStores>["kv"];

async function unpace(kv: KV, addr: string) {
  await kv.del(`roulette:gap:${addr}`);
  for (const k of await kv.keys("rl:roulette-spin:")) await kv.del(k);
  globalThis.__simpRlBlocked?.clear();
}

test("roulette: a win whose credit fails stays open and is paid by the next state load", async () => {
  const { kv, pts } = freshStores();
  const addr = wallet(21);
  await points.credit(addr, 100_000, "test:fund", "fund");
  let state = await getState(addr);
  pts.failCredits = 1_000;

  const bets = [{ spot: "red", amount: 10 }];
  let hash = state.serverSeedHash!;
  let won: Awaited<ReturnType<typeof spin>> | null = null;
  for (let i = 0; i < 200 && !won; i++) {
    await unpace(kv, addr);
    const r = await spin(addr, { bets, clientSeed: `seed-${i}-abcdef`, serverSeedHash: hash });
    if (r.totalWin > 0) won = r;
    else hash = r.nextServerSeedHash!;
  }
  assert.ok(won, "red came up");
  assert.equal(won.creditPending, true);
  const unpaid = await points.getBalance(addr);
  assert.equal(await kv.get(`roulette:done:${addr}:${won.serverSeedHash}`), null, "not marked done");
  assert.ok(await kv.get(`roulette:run:${addr}`), "run kept");

  await unpace(kv, addr);
  await assert.rejects(
    spin(addr, { bets, clientSeed: "another-seed-1", serverSeedHash: won.nextServerSeedHash! }),
    (e: unknown) => e instanceof RouletteSpinError && (e.status === 409 || e.status === 503),
    "no new spin over an unpaid one",
  );

  pts.failCredits = 0;
  const run = (await kv.get<{ at: number }>(`roulette:run:${addr}`))!;
  await kv.set(`roulette:run:${addr}`, { ...run, at: Date.now() - 60_000 });
  state = await getState(addr);
  assert.equal(state.balance, unpaid + won.totalWin, "paid exactly once");
  assert.equal(await kv.get(`roulette:run:${addr}`), null);
  assert.equal(state.recent[0]?.spinId, won.spinId);
});
