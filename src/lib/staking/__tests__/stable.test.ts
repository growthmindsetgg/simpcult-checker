import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import "@/lib/server/__tests__/harness";
import type { Lineup } from "@/games/arena/engine";
import { LIVE_GAMES, slotInfo } from "@/games/arena/live/schedule";

const { MemoryKV } = await import("@/lib/server/store");
const { stable, StableError } = await import("../stable");
const { assign, energyAt, houseStake, isStakedSlot, nextStakedSlot, rewardFor, STABLE } = await import("../rules");

const GAME = "chog-fight" as const;
const A = `0x${"a".repeat(40)}`;
const B = `0x${"b".repeat(40)}`;
const HOUR = 3_600_000;
const START = Date.parse("2027-01-10T00:10:00Z");

let now = START;
let nfts: Record<string, { staker: string; since: number } | null> = {};
let tokens: Record<string, { entries: number; since: number; from: number }> = {};
let winner = 0;
let paid: { wallet: string; amount: number; ref: string }[] = [];
let down = false;
let asked: number[] = [];
let creditFails = false;
let kv = new MemoryKV();
const lineup = { game: GAME, total: 10, entrants: [{ id: "x", name: "Ember", weight: 6 }, { id: "y", name: "Frost", weight: 4 }] } as unknown as Lineup;
const hashOf = (slot: number) => slot.toString(16).padStart(64, "0");

const make = () =>
  stable({
    kv: () => kv,
    now: () => now,
    arena: () => ({
      round: async (game: string, slot: number) => {
        asked.push(slot);
        return { info: slotInfo(game as typeof GAME, slot), hash: hashOf(slot), lineup, winner, showMs: 60_000 } as never;
      },
    }),
    chain: {
      nft: async (_a, id) => {
        if (down) throw new Error("monad is away");
        return nfts[id] ?? null;
      },
      tokens: async (asset, wallet) => {
        if (down) throw new Error("monad is away");
        const t = tokens[`${asset}:${wallet}`] ?? { entries: 0, since: 0, from: now };
        return { entries: t.entries, since: t.since, held: BigInt(t.entries) * BigInt(Math.round((now - t.from) / 1000)), at: now };
      },
    },
    credit: async (wallet, amount, _r, ref) => {
      if (creditFails) throw new Error("points are away");
      if (!paid.some((p) => p.ref === ref)) paid.push({ wallet, amount, ref });
    },
  });

/** to just after the next staked round's show */
const next = (after = now) => {
  let slot = nextStakedSlot(GAME, 0);
  while (slotInfo(GAME, slot).openAt <= after) slot = nextStakedSlot(GAME, slot);
  now = slotInfo(GAME, slot).lockAt + 61_000;
  return slot;
};

beforeEach(() => {
  now = START;
  nfts = { "7": { staker: A, since: START - HOUR }, "8": { staker: B, since: START - HOUR } };
  tokens = {};
  winner = 0;
  paid = [];
  asked = [];
  down = creditFails = false;
  kv = new MemoryKV();
});

test("one staked round every three hours in each game, never two games in the same hour", () => {
  const day = 240; // one round every six minutes
  const seen = LIVE_GAMES.map((g) => Array.from({ length: day }, (_, i) => i + 5 * day).filter((s) => isStakedSlot(g, s)));
  for (const s of seen) assert.equal(s.length, 8);
  assert.equal(new Set(seen.flat().map((s) => Math.floor(s / 10))).size, 24);
  for (const g of LIVE_GAMES) for (let s = 1000; s < 1100; s++) {
    const n = nextStakedSlot(g, s);
    assert.ok(n > s && n <= s + STABLE.everySlots && isStakedSlot(g, n));
  }
});

test("the house puts up 10,000 to 25,000 and a win pays 5,000 to 20,000, less for a tired animal", () => {
  for (let i = 0; i < 400; i++) {
    const h = houseStake(hashOf(i * 7919));
    assert.ok(h >= 10_000 && h <= 25_000 && h % 500 === 0);
    for (const e of [0, 40, 100]) {
      const r = rewardFor(h, e, 0);
      assert.ok(r >= 5_000 && r <= 20_000 && r <= h);
    }
  }
  assert.equal(rewardFor(25_000, 100, 0), 20_000);
  assert.equal(rewardFor(25_000, 0, 0), 10_000);
  assert.equal(rewardFor(25_000, 100, 93_000), 7_000, "what's left of the day");
  assert.equal(rewardFor(25_000, 100, 96_000), 0, "less than the smallest reward left: the day is over");
});

test("those who waited longest run, and the fresher one gets the better runner", () => {
  const r = (id: string, lastRun: number, energy: number) => ({ id, lastRun, energy });
  assert.deepEqual([...assign(lineup, hashOf(1), [r("a", 5, 100), r("b", 3, 20), r("c", 1, 90)])].sort(), [[0, "c"], [1, "b"]]);
  assert.deepEqual([...assign(lineup, hashOf(1), [r("a", 1, 100)])], [[0, "a"]]);
  assert.deepEqual([...assign(lineup, hashOf(1), [r("a", 1, 0)])], [[1, "a"]]);
  const many = Array.from({ length: 9 }, (_, i) => r(`n${i}`, -1, 100));
  assert.deepEqual([...assign(lineup, hashOf(3), many)], [...assign(lineup, hashOf(3), [...many].reverse())], "the order they are kept in doesn't matter");
});

test("an animal sent in plays by itself; a win is paid once, whoever looks and however often", async () => {
  await make().set(GAME, A, "chog", "7", true);
  const slot = next();
  const s = await make().view(GAME);
  assert.equal(paid.length, 1);
  assert.deepEqual([paid[0].wallet, paid[0].ref, paid[0].amount], [A, `stake:win:${GAME}:${slot}`, rewardFor(houseStake(hashOf(slot)), 100, 0)]);
  assert.equal(s.recent[0].runs[0].won, true);
  assert.equal(energyAt(s.animals["chog:7"], slotInfo(GAME, slot).openAt), 75);
  await Promise.all([make().view(GAME), make().view(GAME)]);
  assert.equal(paid.length, 1);
});

test("a losing run pays nothing, and an animal that keeps playing wears out", async () => {
  winner = 1;
  await make().set(GAME, A, "chog", "7", true);
  const seen: number[] = [];
  for (let i = 0; i < 8; i++) {
    const slot = next();
    const s = await make().view(GAME);
    seen.push(energyAt(s.animals["chog:7"], slotInfo(GAME, slot).openAt));
  }
  assert.ok(seen[0] === 75 && seen[7] < 30, String(seen));
  assert.ok(paid.length < 8);
});

test("nothing is told or decided while the round is still being shown", async () => {
  await make().set(GAME, A, "chog", "7", true);
  next();
  now -= 30_000;
  const s = await make().view(GAME);
  assert.deepEqual([s.recent.length, paid.length, s.late], [0, 0, true]);
  now += 31_000;
  assert.equal((await make().view(GAME)).recent.length, 1);
});

test("sent in after the betting opened: it waits for the next staked round", async () => {
  const slot = next();
  now = slotInfo(GAME, slot).openAt + 1_000;
  await make().set(GAME, A, "chog", "7", true);
  now = slotInfo(GAME, slot).lockAt + 61_000;
  await make().view(GAME);
  assert.equal(paid.length, 0);
  next();
  await make().view(GAME);
  assert.equal(paid.length, 1);
});

test("while a round it's in is on, an animal can't be pulled out to dodge being tired", async () => {
  await make().set(GAME, A, "chog", "7", true);
  const slot = next();
  now = slotInfo(GAME, slot).openAt + 1_000;
  await assert.rejects(make().set(GAME, A, "chog", "7", false), (e) => e instanceof StableError && e.code === "busy");
});

test("only the wallet that staked it can send it in or call it back", async () => {
  await assert.rejects(make().set(GAME, B, "chog", "7", true), (e) => e instanceof StableError && e.code === "not-staked");
  await make().set(GAME, A, "chog", "7", true);
  const s = await make().set(GAME, B, "chog", "7", false);
  assert.notEqual(s.animals["chog:7"].playing, null);
  await assert.rejects(make().set(GAME, A, "molandak", "0", true), (e) => e instanceof StableError && e.code === "wrong-game");
  await assert.rejects(make().set(GAME, A, "r3tards", "1", true), (e) => e instanceof StableError && e.code === "wrong-game");
});

test("taken out of the contract, or taken out and put back: the round doesn't count", async () => {
  await make().set(GAME, A, "chog", "7", true);
  await make().set(GAME, B, "chog", "8", true);
  const slot = next();
  nfts["7"] = null;
  nfts["8"] = { staker: B, since: slotInfo(GAME, slot).lockAt };
  const s = await make().view(GAME);
  assert.equal(paid.length, 0);
  assert.equal(s.animals["chog:7"], undefined);
  assert.notEqual(s.animals["chog:8"].playing, null, "it plays on from the next one");
});

test("a million borrowed for a moment doesn't count, one held all along does", async () => {
  const key = `chogToken:${A}`;
  tokens[key] = { entries: 2, since: START - HOUR, from: START - HOUR };
  await make().set(GAME, A, "chogToken", "0", true);
  await make().set(GAME, A, "chogToken", "1", true);
  await assert.rejects(make().set(GAME, A, "chogToken", "2", true), (e) => e instanceof StableError && e.code === "not-staked");
  next();
  let s = await make().view(GAME);
  assert.equal(s.recent[0].runs.length, 2);
  // one of the two was away for most of the time and is back for the look
  const slot = next();
  tokens[key] = { entries: 2, since: START - HOUR, from: now - 1_000 };
  const before = BigInt(s.held[key].held);
  const real = tokens[key];
  tokens[key] = { ...real, from: now - Number(before) * 500 - Math.round((now - s.held[key].at) / 2) };
  s = await make().view(GAME);
  assert.equal(s.recent[0].slot, slot);
  assert.equal(s.recent[0].runs.length, 1);
});

test("Monad away: the round waits and is counted later", async () => {
  await make().set(GAME, A, "chog", "7", true);
  next();
  down = true;
  const s = await make().view(GAME);
  assert.deepEqual([s.late, s.recent.length, paid.length], [true, 0, 0]);
  down = false;
  await make().view(GAME);
  assert.equal(paid.length, 1);
});

test("the points store away: the win is kept and paid with the next look", async () => {
  await make().set(GAME, A, "chog", "7", true);
  next();
  creditFails = true;
  await make().view(GAME);
  assert.equal(paid.length, 0);
  creditFails = false;
  const s = await make().view(GAME);
  assert.deepEqual([paid.length, s.owed.length], [1, 0]);
});

test("a day's wins never pass the ceiling", async () => {
  nfts = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i), { staker: A, since: START - HOUR }]));
  for (let i = 0; i < 10; i++) await make().set(GAME, A, "chog", String(i), true);
  await assert.rejects(make().set(GAME, B, "chog", "3", true), (e) => e instanceof StableError && e.code === "not-staked");
  nfts["99"] = { staker: A, since: START - HOUR };
  await assert.rejects(make().set(GAME, A, "chog", "99", true), (e) => e instanceof StableError && e.code === "too-many");
  // nobody looks for three days
  now = START + 72 * HOUR;
  const s = await make().view(GAME);
  const days = new Map<number, number>();
  for (const p of paid) {
    const d = Math.floor(slotInfo(GAME, Number(p.ref.split(":").pop())).openAt / (24 * HOUR));
    days.set(d, (days.get(d) ?? 0) + p.amount);
  }
  assert.ok(paid.length > 15 && [...days.values()].every((v) => v <= STABLE.dayCeiling), String([...days.values()]));
  assert.equal(s.late, false);
});

test("an empty stable asks for no round at all", async () => {
  now = START + 30 * 24 * HOUR;
  await make().view(GAME);
  assert.deepEqual(asked, []);
});
