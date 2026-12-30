import test from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "@/lib/server/__tests__/harness";

const { liveBoard, CHECK_MS, FULL_MS } = await import("@/app/api/points/leaderboard/live");
const { store } = await import("../store");
const { mergeSeason, mergeWeek } = await import("@/app/portal/boardMerge");

test("a live board is built again only when the ranking moved or it has grown old", async () => {
  freshStores();
  globalThis.__simpMemo?.clear();
  let built = 0;
  const ask = (now: number) => liveBoard("board:t", "t:rank", async () => ++built, now);
  const t = Date.UTC(2026, 11, 30, 12);
  await store().zadd("t:rank", 10, "a");
  assert.equal(await ask(t), 1);
  assert.equal(await ask(t + CHECK_MS - 1), 1, "shared until the next look");
  assert.equal(await ask(t + CHECK_MS), 1, "nothing moved: not built again");
  await store().zadd("t:rank", 20, "b");
  assert.equal(await ask(t + CHECK_MS + 1), 1);
  assert.equal(await ask(t + 2 * CHECK_MS), 2, "moved: built at the next look");
  assert.equal(await ask(t + 2 * CHECK_MS + FULL_MS), 3, "and after a minute regardless");
});

test("your own fresh line moves you on a board that is a few seconds behind", () => {
  const rows = [
    { rank: 1, address: "a", points: 100, games: 0, total: 100 },
    { rank: 2, address: "b", points: 50, games: 0, total: 50 },
  ];
  const got = mergeSeason(rows, "games", { address: "b", points: 50, games: 200, rank: 2, gamesRank: 1 });
  assert.deepEqual(got.map((r) => [r.rank, r.address, r.total]), [[1, "b", 250], [2, "a", 100]]);
  const week = [
    { rank: 1, address: "a", net: 100, rounds: 30, qualifies: true, prize: 9 },
    { rank: 2, address: "b", net: 10, rounds: 30, qualifies: true, prize: 5 },
  ];
  assert.deepEqual(
    mergeWeek(week, 20, { address: "b", week: "w", net: 500, rounds: 31 }).map((r) => [r.address, r.net, r.prize]),
    [["b", 500, 9], ["a", 100, 5]],
  );
});
