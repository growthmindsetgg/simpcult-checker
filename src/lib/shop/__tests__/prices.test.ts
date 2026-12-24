import test from "node:test";
import assert from "node:assert/strict";
import { discountFor, isPackSize, NO_PERKS, PACKS, priceOf, SALE, saleOn, toMon, worth, type Perks } from "@/lib/shop/prices";

const MON = 10n ** 18n;
const during = SALE.until - 1;
const after = SALE.until;
const total = (mon: number, perks: Perks = NO_PERKS, at = after) => worth(priceOf(mon, perks), perks, at).total;

test("the packs, with no sale and nothing held", () => {
  assert.deepEqual(PACKS.map((p) => total(p.mon)), [500, 5_000, 11_000, 60_000, 130_000, 700_000]);
});

test("a bigger payment never buys less, and never at a worse rate", () => {
  let last = 0;
  let rate = 0;
  for (let mon = 10; mon <= 6_000; mon += 5) {
    const got = total(mon);
    assert.ok(got > last, `${mon} MON buys ${got}, less than ${last}`);
    assert.ok(got / mon >= rate, `${mon} MON has a worse rate`);
    last = got;
    rate = got / mon;
  }
});

test("the Christmas sale adds half again, up to the last moment of 2026 UTC", () => {
  assert.equal(new Date(SALE.until).toISOString(), "2027-01-01T00:00:00.000Z");
  assert.ok(saleOn(during));
  assert.ok(!saleOn(after));
  assert.deepEqual(PACKS.map((p) => total(p.mon, NO_PERKS, during)), [750, 7_500, 16_500, 90_000, 195_000, 1_050_000]);
});

test("holder and Monad Card extras add up with the sale", () => {
  const both: Perks = { ...NO_PERKS, holder: true, card: true };
  assert.deepEqual(worth(100n * MON, both, during), { base: 11_000, sale: 5_500, holder: 2_750, card: 1_650, total: 20_900 });
  assert.equal(total(100, both, after), 15_400);
});

test("a discount lowers the price and buys the same pack", () => {
  const friend: Perks = { ...NO_PERKS, ...discountFor(["Skrumpeys"]) };
  assert.equal(toMon(priceOf(100, friend)), 85);
  assert.equal(total(100, friend), 11_000);
  for (const p of PACKS) for (const off of [0, 5, 15]) assert.equal(total(p.mon, { ...NO_PERKS, off, offFor: null }), total(p.mon), `${p.mon} MON at ${off}% off`);
});

test("the best discount counts, once", () => {
  assert.deepEqual(discountFor([]), { off: 0, offFor: null });
  assert.deepEqual(discountFor(["Chog"]), { off: 5, offFor: "Chog" });
  assert.deepEqual(discountFor(["Chog", "r3tards", "Skrumpeys"]), { off: 15, offFor: "r3tards" });
});

test("any amount of wei gives whole sPoints, and dust gives none", () => {
  assert.equal(worth(1n, NO_PERKS, after).total, 0);
  assert.equal(worth(10n * MON + 1n, NO_PERKS, after).total, 500);
  assert.equal(worth(MON / 100n, NO_PERKS, after).total, 0);
  assert.ok(Number.isSafeInteger(worth(50_000n * MON, { holder: true, card: true, off: 15, offFor: null }, during).total));
});

test("whole amounts from 10 to 50,000 MON", () => {
  for (const ok of [10, 11, 50_000]) assert.ok(isPackSize(ok));
  for (const no of [9, 50_001, 10.5, "10", null, NaN, Infinity, -10]) assert.ok(!isPackSize(no));
});
