/**
 * The contract every game's pointsAdapter relies on, run against the in-memory store: debits and
 * credits are idempotent per (address, direction, refId), a debit never takes a balance below 0,
 * and bad input is refused before anything moves.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { MemoryStore, store } from "../store";
import { K } from "../keys";
import { PointsError, countGameRound, credit, debit, gameWeekId, getBalance, ledger } from "../ledger";
import { liveRoundsPlayed, roundsPlayed, type RoundEntry } from "../rounds";

let n = 0;
/** a fresh, valid address per test (the store is shared within this file) */
const addr = () => `0x${createHash("sha256").update(`ledger-test-${n++}`).digest("hex").slice(0, 40)}`;
const code = (e: unknown) => (e instanceof PointsError ? e.code : String(e));

beforeEach(() => {
  globalThis.__simpPointsStore = new MemoryStore();
});

describe("points ledger: house transfers", () => {
  it("credit then debit moves the balance and writes signed ledger entries, newest first", async () => {
    const a = addr();
    assert.equal(await getBalance(a), 0);
    const c = await credit(a, 500, "game:slot:win", "spin-1");
    assert.equal(c.balance, 500);
    assert.equal(c.duplicate, false);
    const d = await debit(a, 120, "game:slot:bet", "spin-2");
    assert.equal(d.balance, 380);
    assert.equal(await getBalance(a), 380);
    const l = await ledger(a, 10);
    assert.deepEqual(l.map((e) => [e.id, e.amount]), [["d:spin-2", -120], ["c:spin-1", 500]]);
    assert.ok(l.every((e) => e.pool === null), "house transfers come from no pool");
  });

  it("a repeated refId changes nothing and returns the original entry", async () => {
    const a = addr();
    await credit(a, 300, "game:roulette:win", "r-1");
    const again = await credit(a, 300, "game:roulette:win", "r-1");
    assert.equal(again.duplicate, true);
    assert.equal(again.balance, 300);
    const d1 = await debit(a, 100, "game:roulette:bet", "r-2");
    const d2 = await debit(a, 100, "game:roulette:bet", "r-2");
    assert.equal(d2.duplicate, true);
    assert.deepEqual(d2.entry, d1.entry);
    assert.equal(await getBalance(a), 200);
    assert.equal((await ledger(a)).length, 2);
  });

  it("credits and debits have separate refId namespaces (one spin id for the bet and the win)", async () => {
    const a = addr();
    await credit(a, 100, "seed", "seed-1");
    await debit(a, 50, "game:slot:bet", "spin-x");
    const win = await credit(a, 125, "game:slot:win", "spin-x");
    assert.equal(win.duplicate, false);
    assert.equal(await getBalance(a), 175);
  });

  it("a debit the balance can't cover throws insufficient_balance and takes nothing", async () => {
    const a = addr();
    await credit(a, 40, "seed", "seed-2");
    await assert.rejects(debit(a, 41, "game:blackjack:bet", "h-1"), (e) => {
      assert.equal(code(e), "insufficient_balance");
      assert.equal((e as PointsError).balance, 40);
      return true;
    });
    assert.equal(await getBalance(a), 40);
    assert.equal((await debit(a, 40, "game:blackjack:bet", "h-1")).balance, 0, "the refId was not burned by the refusal");
    await assert.rejects(debit(a, 1, "game:blackjack:bet", "h-2"), (e) => code(e) === "insufficient_balance");
  });

  it("concurrent debits can never overdraw, and concurrent retries of one refId apply once", async () => {
    const a = addr();
    await credit(a, 100, "seed", "seed-3");
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => debit(a, 30, "game:arena:bet", `c-${i}`)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
    assert.equal(await getBalance(a), 10);
    const b = addr();
    await credit(b, 100, "seed", "seed-4");
    const same = await Promise.all(Array.from({ length: 5 }, () => debit(b, 60, "game:arena:bet", "same-ref")));
    assert.equal(same.filter((r) => !r.duplicate).length, 1);
    assert.equal(await getBalance(b), 40);
  });

  it("addresses are case-insensitive", async () => {
    const a = addr();
    await credit(a.toUpperCase().replace("0X", "0x"), 10, "seed", "case-1");
    assert.equal(await getBalance(a), 10);
  });

  it("refuses bad amounts, addresses, reasons and refIds before anything moves", async () => {
    const a = addr();
    for (const amt of [0, -5, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2]) {
      await assert.rejects(credit(a, amt, "x", "bad-amt"), (e) => code(e) === "invalid_amount", `credit ${amt}`);
      await assert.rejects(debit(a, amt, "x", "bad-amt"), (e) => code(e) === "invalid_amount", `debit ${amt}`);
    }
    for (const bad of ["", "0x123", "not-an-address", "0xZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"])
      await assert.rejects(credit(bad, 10, "x", "bad-addr"), (e) => code(e) === "invalid_address", bad);
    await assert.rejects(credit(a, 10, "x", ""), (e) => code(e) === "invalid_ref");
    await assert.rejects(credit(a, 10, "x", "r".repeat(201)), (e) => code(e) === "invalid_ref");
    await assert.rejects(credit(a, 10, "", "ok-ref"), (e) => code(e) === "invalid_ref");
    assert.equal(await getBalance(a), 0);
    assert.equal((await ledger(a)).length, 0);
  });
});

describe("points ledger: rounds played on the weekly game board", () => {
  const rounds = async (a: string, at = Date.now()) => (await store().zscore(K.gameWeekRounds(gameWeekId(at)), a)) ?? 0;

  it("a game's bet debit counts a round, unless the game counts its rounds itself (countRound: false)", async () => {
    const a = addr();
    await credit(a, 1_000, "seed", "seed-r1");
    await debit(a, 10, "game:slot:bet", "spin-r1");
    assert.equal(await rounds(a), 1);
    await debit(a, 10, "game:arena:bet", "live-chog-fight-900", { countRound: false });
    assert.equal(await rounds(a), 1, "the live arena counts at settlement instead");
    await debit(a, 10, "game:arena:add", "live-chog-fight-900:1");
    assert.equal(await rounds(a), 1, "a top-up never counts");
    await credit(a, 10, "game:arena:cancel", "live-chog-fight-900:cancel");
    assert.equal(await rounds(a), 1, "a credit never counts");
  });

  it("countGameRound counts once per (wallet, round), in the UTC week of `at`", async (t) => {
    // an hour into a week: the one before still takes its last rounds
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-28T01:00:00Z") });
    const a = addr();
    assert.equal(await countGameRound(a, "live-chog-fight-901"), true);
    assert.equal(await countGameRound(a, "live-chog-fight-901"), false, "a settlement retry counts nothing more");
    assert.equal(await countGameRound(a.toUpperCase().replace("0X", "0x"), "live-chog-fight-901"), false, "case-insensitive");
    assert.equal(await rounds(a), 1);
    assert.equal(await countGameRound(a, "live-moncock-fight-901"), true);
    assert.equal(await rounds(a), 2);
    const lastWeek = Date.now() - 2 * 3_600_000;
    assert.equal(await countGameRound(a, "live-chog-fight-1", lastWeek), true);
    assert.equal(await rounds(a, lastWeek), 1, "counted in its own week");
    assert.equal(await rounds(a), 2, "not this one");
    assert.equal(await getBalance(a), 0, "no points move");
    await assert.rejects(countGameRound(a, ""), (e) => code(e) === "invalid_ref");
    await assert.rejects(countGameRound("0x123", "live-chog-fight-2"), (e) => code(e) === "invalid_address");
  });
});

describe("rounds played, read back from a ledger (the backfill's rule)", () => {
  let t = 1_000;
  const e = (refId: string, amount: number, reason: string, ts = t++): RoundEntry => ({ refId, amount, reason, ts });
  const R = "live-chog-fight-950";

  it("a live round counts once if any of its stakes stood; bet then cancel, void or refund counts nothing", () => {
    assert.deepEqual(liveRoundsPlayed([e(R, -100, "game:chog-fight:bet"), e(`${R}:cancel`, 100, "game:chog-fight:cancel")], 0), [], "bet then cancel");
    assert.deepEqual(liveRoundsPlayed([e(R, -100, "game:chog-fight:bet"), e(`${R}:void`, 100, "game:chog-fight:void")], 0), []);
    assert.deepEqual(liveRoundsPlayed([e(R, -100, "game:chog-fight:bet"), e(`${R}:refund`, 100, "game:chog-fight:refund")], 0), []);
    assert.deepEqual(liveRoundsPlayed([e(R, -100, "game:chog-fight:bet")], 0), [R], "settled (or still waiting): counts");
    assert.deepEqual(liveRoundsPlayed([e(R, -100, "game:chog-fight:bet"), e(R, 180, "game:chog-fight:win")], 0), [R], "a win credit is no hand-back");
    const two = [e(R, -100, "game:chog-fight:bet"), e(`${R}:cancel`, 100, "game:chog-fight:cancel"), e(`${R}:1`, -50, "game:chog-fight:add"), e(`${R}:2`, -50, "game:chog-fight:add")];
    assert.deepEqual(liveRoundsPlayed(two, 0), [R], "stake 0 cancelled, stake 1 stood: one round");
    assert.equal(roundsPlayed(two, 0), 1, "never one per stake");
    assert.deepEqual(liveRoundsPlayed([...two, e(`${R}:1:cancel`, 50, "game:chog-fight:cancel"), e(`${R}:2:refund`, 50, "game:chog-fight:refund")], 0), [], "all handed back");
  });

  it("solo games count each bet debit; `since` keeps rounds whose first stake came at or after it", () => {
    const entries = [e("spin-1", -10, "game:slot:bet", 100), e("spin-1", 25, "game:slot:win", 101), e("spin-2", -10, "game:slot:bet", 200), e(R, -100, "game:chog-fight:bet", 150), e(`${R}:1`, -50, "game:chog-fight:add", 250), e("x", 500, "checkin", 300)];
    assert.equal(roundsPlayed(entries, 0), 3);
    assert.equal(roundsPlayed(entries, 151), 1, "spin-2 only: the live round began before `since`");
    assert.deepEqual(liveRoundsPlayed(entries, 150), [R]);
  });

  it("a line that carries its own week counts there, not where it was booked", () => {
    const monday = Date.UTC(2026, 11, 28);
    const late = { ...e("spin-9", -10, "game:slot:bet", monday + 60_000), week: "2026-12-21" };
    const none = { ...e("spin-10", -10, "game:slot:bet", monday + 60_000), week: "" };
    assert.equal(roundsPlayed([late, none], monday), 0);
    assert.equal(roundsPlayed([late, none], monday - 7 * 86_400_000), 1);
  });
});
