import { test } from "node:test";
import assert from "node:assert/strict";
import { domRows } from "../ui/sound";

/** the DOM reels' motion as the sound follows it (Reels.tsx animates the same numbers) */
test("a DOM reel only ever runs forward, and reaches 20 symbols a second", () => {
  for (const reel of [0, 1, 2]) {
    let before = domRows(reel, 0);
    assert.ok(Math.abs(before + 0.16) < 1e-9, "pulled back a little first");
    for (let t = 0; t < 2; t += 0.01) {
      const rows = domRows(reel, t);
      assert.ok(rows >= before - 1e-9);
      before = rows;
    }
    assert.ok(Math.abs((domRows(reel, 1.5) - domRows(reel, 1.4)) / 0.1 - 20) < 1e-6);
  }
});

test("braking, it slows from full speed and lands 0.12 past a whole symbol", () => {
  for (const rows of [4.12, 4.6, 5.1]) {
    const brake = { at: 1.3, dur: (3 * rows) / 20 };
    const p = (t: number) => domRows(0, t, brake);
    assert.ok(Math.abs(p(1.3 + brake.dur) - 0.12) < 1e-6);
    assert.ok(Math.abs(p(1.3 + brake.dur) - p(1.3) - rows) < 1e-6);
    const v = (p(1.302) - p(1.3)) / 0.002;
    assert.ok(Math.abs(v - 20) < 0.5, `keeps its speed: ${v}`);
    // before it brakes it's the running curve
    assert.equal(domRows(0, 1.2, brake), domRows(0, 1.2));
  }
});
