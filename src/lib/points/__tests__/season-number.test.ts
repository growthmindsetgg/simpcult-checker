import test from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "@/lib/server/__tests__/harness";

/** ?season= is a season there is: one of the past, or the one running now */
const { seasonAt } = await import("../config");
const season = await import("@/app/api/points/season/route");
const board = await import("@/app/api/points/leaderboard/route");

const now = Math.max(1, seasonAt());
const ask = async (route: { GET: (req: Request) => Promise<Response> }, query: string) => {
  const res = await route.GET(new Request(`https://simpcult.com/api/points/x?${query}`));
  assert.equal(res.status, 200, query);
  return res.json();
};

test("a season that hasn't started answers with the one running now, and nothing is kept for it", async () => {
  freshStores();
  globalThis.__simpMemo?.clear();
  const [meters, games] = [await ask(season, ""), await ask(board, "")];
  const kept = globalThis.__simpMemo!.size;
  for (const q of [now + 1, 99_999, Number.MAX_SAFE_INTEGER, -1, 0, 1.5, "x"]) {
    assert.deepEqual(await ask(season, `season=${q}`), meters, String(q));
    assert.deepEqual(await ask(board, `season=${q}`), games, String(q));
  }
  assert.equal(globalThis.__simpMemo!.size, kept);
});

test("every season so far can be read", async () => {
  freshStores();
  globalThis.__simpMemo?.clear();
  for (let s = 1; s <= now; s++) {
    await ask(season, `season=${s}`);
    await ask(board, `season=${s}`);
    assert.ok(globalThis.__simpMemo!.has(`season:${s}`) && globalThis.__simpMemo!.has(`board:${s}:games`), String(s));
  }
});
