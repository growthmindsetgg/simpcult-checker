import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryKV } from "@/lib/server/store";
import { liveBetsKey } from "../core";
import { slotAt, slotInfo, type LiveGame } from "../schedule";
import { scanSharedRounds, sharedRounds } from "../sharedRounds";
import type { LiveBetRecord } from "../types";

/** The weekly count of who met whom in the live rounds: each finished round once, real stakes only. */

const WEEK = "2026-12-21";
const START = Date.parse(`${WEEK}T00:00:00Z`);
const HOUR = 3_600_000;
const [A, B, C] = ["0xa", "0xb", "0xc"].map((x) => x.padEnd(42, "0"));

type Stake = { who: string; pick: number; stake?: number; win?: number; status?: LiveBetRecord["status"]; n?: number };
const put = (kv: MemoryKV, game: LiveGame, slot: number, stakes: Stake[]) =>
  Promise.all(
    stakes.map((s) =>
      kv.hset(liveBetsKey(game, slot), s.n ? `${s.who}#${s.n}` : s.who, {
        slot, game, hash: "h", pick: s.pick, stake: s.stake ?? 100, at: 1, status: s.status ?? "settled", win: s.win ?? 0,
      } as LiveBetRecord),
    ),
  );
/** the game's first slot whose bets close in the week, and the ones after it */
const firstSlot = (game: LiveGame) => firstSlotOf(game, START);
const FIGHT = firstSlot("chog-fight");
const opposite = (win: "a" | "b"): Stake[] => [
  { who: A, pick: 0, win: win === "a" ? 190 : 0 },
  { who: B, pick: 1, win: win === "b" ? 190 : 0 },
];

describe("shared live rounds of a week", () => {
  it("counts fights on opposite sides and what each side made; marks it from 10 fights and 3 in 4", async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 9; i++) await put(kv, "chog-fight", FIGHT + i, opposite("a"));
    let r = await sharedRounds(kv, WEEK, [A, B, C], { now: START + HOUR });
    assert.deepEqual(r.wallets[A], { rounds: 9, with: [{ address: B, fights: 9, against: 9, net: 810, otherNet: -900, races: 0, racesApart: 0, often: false }] });
    assert.deepEqual(r.wallets[C], { rounds: 0, with: [] });
    await put(kv, "chog-fight", FIGHT + 5, [{ who: A, pick: 0 }, { who: C, pick: 1 }]);
    r = await sharedRounds(kv, WEEK, [A, B], { now: START + 2 * HOUR });
    assert.deepEqual([r.wallets[A].with.length, r.wallets[A].with[0].against], [1, 9], "a round already counted isn't read again");
    await put(kv, "chog-fight", FIGHT + 40, opposite("b"));
    r = await sharedRounds(kv, WEEK, [A, B], { now: START + 5 * HOUR });
    assert.deepEqual(r.wallets[B].with[0], { address: A, fights: 10, against: 10, net: -810, otherNet: 710, races: 0, racesApart: 0, often: true });
    assert.equal(r.upToDate, true);
  });

  it("same side is no opposite bet; the Derby is counted apart", async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 12; i++) await put(kv, "chog-fight", FIGHT + i, [{ who: A, pick: 1 }, { who: B, pick: 1 }]);
    const race = firstSlot("molandak-race");
    for (let i = 0; i < 12; i++) await put(kv, "molandak-race", race + i, [{ who: A, pick: 0 }, { who: B, pick: 3 }]);
    const [met] = (await sharedRounds(kv, WEEK, [A], { now: START + 3 * HOUR })).wallets[A].with;
    assert.deepEqual([met.fights, met.against, met.races, met.racesApart, met.often], [12, 0, 12, 12, false]);
  });

  it("ignores cancelled and void stakes; a wallet with several stakes counts by its biggest side", async () => {
    const kv = new MemoryKV();
    await put(kv, "chog-fight", FIGHT, [{ who: A, pick: 0 }, { who: B, pick: 1, status: "cancelled" }]);
    await put(kv, "chog-fight", FIGHT + 1, [{ who: A, pick: 0 }, { who: B, pick: 1, status: "void" }]);
    await put(kv, "chog-fight", FIGHT + 2, [{ who: A, pick: 0, stake: 500, win: 950 }, { who: A, n: 1, pick: 1, stake: 20 }, { who: B, pick: 1, stake: 400 }]);
    const r = await sharedRounds(kv, WEEK, [A, B], { now: START + HOUR });
    assert.deepEqual([r.wallets[A].rounds, r.wallets[B].rounds], [3, 1]);
    assert.deepEqual(r.wallets[A].with[0], { address: B, fights: 1, against: 1, net: 430, otherNet: -400, races: 0, racesApart: 0, often: false });
  });

  it("waits for a round that isn't settled, then counts it once; gives up on it after a day", async () => {
    const kv = new MemoryKV();
    await put(kv, "chog-fight", FIGHT, opposite("a"));
    await put(kv, "chog-fight", FIGHT + 1, [{ who: A, pick: 0, status: "placed" }, { who: B, pick: 1, status: "placed" }]);
    await put(kv, "chog-fight", FIGHT + 2, opposite("a"));
    let r = await sharedRounds(kv, WEEK, [A], { now: START + HOUR });
    assert.deepEqual([r.upToDate, r.wallets[A].rounds], [false, 1]);
    await put(kv, "chog-fight", FIGHT + 1, opposite("b"));
    for (let i = 0; i < 3; i++) r = await sharedRounds(kv, WEEK, [A], { now: START + HOUR });
    assert.deepEqual([r.upToDate, r.wallets[A].rounds, r.wallets[A].with[0].against], [true, 3, 3]);

    const stuck = new MemoryKV();
    await put(stuck, "chog-fight", FIGHT, [{ who: A, pick: 0, status: "placed" }]);
    await put(stuck, "chog-fight", FIGHT + 1, opposite("a"));
    r = await sharedRounds(stuck, WEEK, [A], { now: START + 30 * HOUR });
    assert.deepEqual([r.upToDate, r.wallets[A].rounds], [true, 1]);
  });

  it("stops at its time budget and goes on from there", async () => {
    const kv = new MemoryKV();
    const slots = 1 + slotAt("chog-fight", START + 5 * 24 * HOUR) - FIGHT;
    for (let i = 0; i < slots - 5; i += 7) await put(kv, "chog-fight", FIGHT + i, opposite("a"));
    const now = START + 5 * 24 * HOUR;
    let r = await scanSharedRounds(kv, WEEK, { now, budgetMs: -1 });
    assert.equal(r.upToDate, false);
    let turns = 1;
    // a budget already used up still moves one chunk only when nothing is on record; later calls need time
    while (!r.upToDate && turns++ < 200) r = await scanSharedRounds(kv, WEEK, { now, budgetMs: 5 });
    assert.equal(r.upToDate, true);
    assert.equal((await sharedRounds(kv, WEEK, [A], { now })).wallets[A].rounds, Math.ceil((slots - 5) / 7));
  });

  it("keeps to the week: rounds that close before Monday or after the next one aren't in it", async () => {
    const kv = new MemoryKV();
    const next = firstSlotOf("chog-fight", START + 7 * 24 * HOUR);
    for (const slot of [FIGHT - 1, FIGHT, next - 1, next]) await put(kv, "chog-fight", slot, opposite("a"));
    assert.equal((await sharedRounds(kv, WEEK, [A], { now: START + 8 * 24 * HOUR })).wallets[A].rounds, 2);
  });
});

function firstSlotOf(game: LiveGame, t: number) {
  let k = slotAt(game, t) - 2;
  while (slotInfo(game, k).lockAt < t) k++;
  return k;
}
