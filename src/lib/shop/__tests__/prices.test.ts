import test from "node:test";
import assert from "node:assert/strict";
import { discountFor, isPackSize, NO_PERKS, OFFER, offerOn, PACKS, priceOf, SALE, saleOn, toMon, worth, type Perks } from "@/lib/shop/prices";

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
  assert.deepEqual(worth(100n * MON, both, during), { base: 11_000, sale: 5_500, holder: 2_750, card: 1_650, total: 20_900, points: 20_900 });
  assert.equal(total(100, both, after), 15_400);
});

test("the Christmas double runs from 25 December 2026, 06:00 UTC, to the last moment of the sale", () => {
  assert.equal(new Date(OFFER.from).toISOString(), "2026-12-25T06:00:00.000Z");
  assert.equal(new Date(OFFER.until).toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(OFFER.until, SALE.until);
  for (const on of [OFFER.from, OFFER.from + 1, OFFER.until - 1]) assert.ok(offerOn(on), new Date(on).toISOString());
  for (const off of [0, OFFER.from - 1, OFFER.until, OFFER.until + 1]) assert.ok(!offerOn(off), new Date(off).toISOString());
});

test("while it runs, every payment brings as many Points as sPoints, extras included", () => {
  const everyone: Perks[] = [NO_PERKS, { ...NO_PERKS, holder: true }, { ...NO_PERKS, card: true }, { holder: true, card: true, off: 15, offFor: "r3tards" }, { ...NO_PERKS, off: 5, offFor: "Chog" }];
  for (const at of [OFFER.from, OFFER.until - 1])
    for (const perks of everyone)
      for (const mon of [...PACKS.map((p) => p.mon), 11, 99, 4_999, 50_000]) {
        const { total, points } = worth(priceOf(mon, perks), perks, at);
        assert.ok(total > 0 && Number.isSafeInteger(total + points));
        assert.equal(points, total, `${mon} MON`);
      }
  assert.deepEqual(PACKS.map((p) => worth(priceOf(p.mon, NO_PERKS), NO_PERKS, during).points), [750, 7_500, 16_500, 90_000, 195_000, 1_050_000]);
});

test("a millisecond before it and from its end on there are no Points, and the sPoints stay as they were", () => {
  const perks: Perks = { ...NO_PERKS, holder: true, card: true };
  for (const p of PACKS) {
    const paid = priceOf(p.mon, perks);
    const inside = worth(paid, perks, OFFER.from);
    // the sale already ran before the double: only the Points are new
    assert.deepEqual(worth(paid, perks, OFFER.from - 1), { ...inside, points: 0 });
    for (const at of [OFFER.until, OFFER.until + 1, OFFER.until + 86_400_000]) assert.deepEqual(worth(paid, perks, at), { ...inside, sale: 0, total: inside.total - inside.sale, points: 0 });
  }
});

test("a payment too small for an sPoint brings no Points either", () => {
  for (const dust of [0n, 1n, MON / 100n]) {
    const got = worth(dust, NO_PERKS, during);
    assert.deepEqual([got.total, got.points], [0, 0], `${dust} wei`);
  }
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
