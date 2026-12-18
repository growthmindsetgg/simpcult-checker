/**
 * The contract every game's pointsAdapter relies on, run against the in-memory store: debits and
 * credits are idempotent per (address, direction, refId), a debit never takes a balance below 0,
 * and bad input is refused before anything moves.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { MemoryStore } from "../store";
import { PointsError, credit, debit, getBalance, ledger } from "../ledger";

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
