import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { amountIn, answered, moved, purseOf, spent, unitOf } from "../purse";

/** the two balances on screen: what a stake, an answer and a missing balance do to them */
describe("purse", () => {
  const p = { balance: 1_000, sPoints: 500 };

  it("a server without sPoints in its answer means none", () => {
    assert.deepEqual(purseOf({ balance: 7 }), { balance: 7, sPoints: 0 });
    assert.deepEqual(purseOf({ balance: 7, sPoints: null }), { balance: 7, sPoints: 0 });
  });

  it("a stake leaves only the balance it's paid from, never under zero", () => {
    assert.deepEqual(spent(p, 100, false), { balance: 900, sPoints: 500 });
    assert.deepEqual(spent(p, 100, true), { balance: 1_000, sPoints: 400 });
    assert.deepEqual(spent(p, 900, true), { balance: 1_000, sPoints: 0 });
    assert.equal(amountIn(p, true), 500);
    assert.equal(amountIn(p, false), 1_000);
  });

  it("an answer replaces the balances it carries and leaves the others", () => {
    assert.deepEqual(answered(p, { balance: 1_200, sPoints: 400 }), { balance: 1_200, sPoints: 400 });
    assert.deepEqual(answered(p, { balance: null, sPoints: 400 }), { balance: 1_000, sPoints: 400 });
    assert.deepEqual(answered(p, { balance: 0 }), { balance: 0, sPoints: 500 });
  });

  it("the live room moves the balance the bet is on when the answer leaves it out", () => {
    const m = { ...p, now: 1 };
    assert.deepEqual(moved(m, { balance: null, sPoints: null }, true, -100), { balance: 1_000, sPoints: 400, now: 1 });
    assert.deepEqual(moved(m, { balance: null }, false, -100), { balance: 900, sPoints: 500, now: 1 });
    // a boost on sPoints answers only the sPoints it left: the points stay as they were
    assert.deepEqual(moved(m, { balance: null, sPoints: 390 }, true, -100), { balance: 1_000, sPoints: 390, now: 1 });
    assert.deepEqual(moved({ balance: 5 }, { balance: 9 }, false, 4), { balance: 9 });
  });

  it("names what a round's stakes are counted in", () => {
    assert.equal(unitOf([]), "points");
    assert.equal(unitOf([{}, {}]), "points");
    assert.equal(unitOf([{ sp: true }]), "sPoints");
    assert.equal(unitOf([{ sp: true }, {}]), "points and sPoints");
  });
});
