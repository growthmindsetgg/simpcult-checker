import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SIGHTS } from "./glide";
import { PLACES, STICKS, away, type Drag, grab, nearest, pull, rest, sideways, slot, span } from "./orbit";

/** a hand that goes from 0 to `to` css pixels in `ms`, then waits `wait` */
const hand = (to: number, ms: number, from = 0, step = 300) => {
  let d: Drag = grab(from, 0, 0);
  const n = Math.max(2, Math.round(ms / 8));
  for (let i = 1; i <= n; i++) d = pull(d, (to * i) / n, (ms * i) / n, step);
  return d;
};

describe("the ring", () => {
  it("has a step for every place", () => assert.equal(PLACES, SIGHTS.length));
  it("goes round and round, the short way", () => {
    assert.equal(slot(-1), PLACES - 1);
    assert.equal(slot(PLACES + 2), 2);
    assert.equal(nearest(0, PLACES - 0.4), PLACES);
    assert.equal(nearest(PLACES - 1, 0), -1);
    assert.equal(nearest(3, 3), 3);
    assert.equal(away(PLACES * 2), 0);
    assert.ok(Math.abs(away(-0.25) - 0.25) < 1e-9);
    assert.equal(away(PLACES + 3), 3);
  });
});

describe("a drag", () => {
  it("to the left is on, to the right is back, one place for a step", () => {
    assert.ok(Math.abs(hand(-300, 600).u - 1) < 1e-9);
    assert.ok(Math.abs(hand(150, 600).u + 0.5) < 1e-9);
    assert.ok(Math.abs(hand(-150, 600, 4).u - 4.5) < 1e-9);
  });
  it("knows its speed, however the moves are bundled", () => {
    const d = hand(-300, 500);
    assert.ok(Math.abs(d.v - 2) < 0.2, String(d.v));
    const same = pull(d, -302, d.t, 300);
    assert.ok(Number.isFinite(same.v) && same.v === d.v);
  });
  it("needs a hand's width for a place on every screen", () => {
    assert.equal(span(320), 190);
    assert.equal(span(1280), 384);
    assert.equal(span(3840), 420);
  });
});

describe("letting go", () => {
  it("a tug goes back to where it was", () => {
    const d = hand(-50, 900);
    assert.ok(Math.abs(d.u) < STICKS);
    assert.equal(rest(d, d.t + 200, 0), 0);
    assert.equal(rest(grab(5, 0, 0), 10, 5), 5);
  });
  it("a short flick is one place, a long pull as many as it went", () => {
    const flick = hand(-60, 90);
    assert.equal(rest(flick, flick.t, 0), 1);
    const back = hand(80, 100, 2);
    assert.equal(rest(back, back.t, 2), 1);
    const long = hand(-900, 2000);
    assert.equal(rest(long, long.t + 300, 0), 3);
  });
  it("a hand that rested first throws nothing", () => {
    const d = hand(-60, 90);
    assert.equal(rest(d, d.t + 200, 0), 0);
  });
  it("no throw goes further than it should", () => {
    const d = hand(-200, 20);
    assert.ok(rest(d, d.t, 0) <= 2);
  });
  it("always rests at a place", () => {
    for (let px = -1500; px <= 1500; px += 37)
      for (const ms of [60, 300, 1500]) {
        const d = hand(px, ms, 7);
        assert.ok(Number.isInteger(rest(d, d.t, 7)));
      }
  });
});

describe("a finger", () => {
  it("sideways turns the room, up and down is the page's, and a tap is neither", () => {
    assert.equal(sideways(-30, 10), true);
    assert.equal(sideways(20, -30), false);
    assert.equal(sideways(12, 11), false);
    assert.equal(sideways(3, 4), null);
  });
});
