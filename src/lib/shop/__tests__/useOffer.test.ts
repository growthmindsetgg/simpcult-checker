import test from "node:test";
import assert from "node:assert/strict";
import { OFFER, offerOn, priceTime, saleOn } from "../prices";
import { longTime, shortTime, timePlace } from "../useOffer";

const HOUR = 3_600_000;

test("the empty place in the bar is exactly as long as the time that fills it", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: OFFER.until });
  for (const left of [6 * 24 * HOUR, 18 * HOUR + 19 * 60_000 + 42_000, HOUR - 1_000, 5_000]) {
    t.mock.timers.setTime(OFFER.until - left);
    for (const write of [longTime, shortTime]) assert.equal(timePlace(write), write(left / 1_000).replace(/\d/g, "0"));
  }
  t.mock.timers.setTime(OFFER.until - 18 * HOUR);
  assert.equal(timePlace(longTime), "00h 00m 00s");
});

test("the price time says the same about every price as the time itself", () => {
  for (const edge of [OFFER.from, OFFER.until])
    for (const at of [edge - 1, edge, edge + 1, edge + HOUR]) {
      assert.ok(priceTime(at) <= at);
      assert.deepEqual([offerOn(priceTime(at)), saleOn(priceTime(at))], [offerOn(at), saleOn(at)], new Date(at).toISOString());
    }
});
