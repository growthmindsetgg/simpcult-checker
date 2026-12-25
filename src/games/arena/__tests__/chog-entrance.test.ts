import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AISLE, CORNER_SPOT, ENTRANCE, FLOOR_Y, STEPS, cornerYaw, entranceMood, preShowAt, walkerAt } from "../ui/three/chog/entrance";
import { refereePre } from "../ui/three/chog/ringside";

const W = ENTRANCE.windowMs;

describe("Chog Fight: the ring walks before the bell", () => {
  it("is the calm room when the bell is unknown, far off or stale", () => {
    for (const toBell of [null, W + 1, 120_000, -ENTRANCE.staleMs - 1, Number.NaN]) {
      const f = preShowAt(toBell);
      assert.equal(f.on, false, `toBell ${toBell}`);
      assert.equal(f.ring, 1);
      assert.equal(f.walkers[0].shown || f.walkers[1].shown, false);
      assert.equal(f.shot.kind, "betting");
    }
  });

  it("is a pure function of the time to the bell", () => {
    for (let toBell = W + 500; toBell > -3000; toBell -= 137) assert.deepEqual(preShowAt(toBell), preShowAt(toBell));
  });

  it("ends on the bell's first frame: both in their corners, turned out, the robes handed over, the intro's framing", () => {
    for (const toBell of [0, -1, -5000]) {
      const f = preShowAt(toBell);
      for (const s of [0, 1] as const) {
        const w = f.walkers[s];
        assert.ok(w.shown);
        assert.equal(w.ring, 1);
        assert.equal(w.robe, 0);
        assert.ok(Math.abs(w.at.x - (s === 0 ? -1 : 1) * CORNER_SPOT.x) < 1e-9 && Math.abs(w.at.z - CORNER_SPOT.z) < 1e-9 && w.at.y === 0);
        assert.ok(Math.abs(w.yaw - cornerYaw(s)) < 1e-9);
      }
      assert.equal(f.ring, 1);
      assert.equal(f.shot.key, 0, "the intro's opening shot: no cut at the bell");
      assert.ok(Math.abs(refereePre(f, 3).z - -0.42) < 1e-9 && Math.abs(refereePre(f, 3).x) < 1e-9, "the ref on the intro's first spot");
    }
  });

  it("walks: no teleports while a fighter is out, red first, never on top of each other", () => {
    for (const s of [0, 1] as const) {
      let last: { x: number; y: number; z: number } | null = null;
      for (let t = 0; t < ENTRANCE.walkMs + 3000; t += 16) {
        const w = walkerAt(s, t);
        assert.ok(w.shown);
        if (last) {
          const v = Math.hypot(w.at.x - last.x, w.at.z - last.z, w.at.y - last.y) / 0.016;
          assert.ok(v < 1.7, `side ${s} t ${t}: ${v.toFixed(2)} m/s`);
        }
        last = { ...w.at };
        // on the hall's floor it is outside the ring's apron; up at canvas height it is inside it
        if (w.at.y <= FLOOR_Y + 1e-9) assert.ok(Math.abs(w.at.z) > 1.6 || Math.abs(w.at.x) > 1.6, `side ${s} t ${t}: inside the apron at floor level`);
        if (w.at.y >= -1e-9) assert.ok(Math.abs(w.at.x) <= 1.45 && w.at.z >= STEPS.z1 - 0.1, `side ${s} t ${t}: off the ring`);
        // in the aisle it keeps to the walkway
        if (w.at.z < AISLE.endZ - 0.3 && w.at.z > AISLE.mouthZ) assert.ok(Math.abs(w.at.x) <= AISLE.halfWidth);
      }
    }
    for (let toBell = W; toBell >= 0; toBell -= 40) {
      const f = preShowAt(toBell);
      const [a, b] = f.walkers;
      if (f.u >= ENTRANCE.walkAt[0] && f.u < ENTRANCE.walkAt[1]) assert.ok(a.shown && !b.shown, "red corner walks first");
      if (a.shown && b.shown) assert.ok(Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z) > 0.9, `toBell ${toBell}: too close`);
    }
  });

  it("keeps the referee out of the fighters' way on their walks, and walking (never jumping)", () => {
    // he waits on the side away from whoever is on the steps: that walk's camera looks over the near corner
    for (const [s, side] of [[0, 1], [1, -1]] as const) {
      const climb = Array.from({ length: W / 50 }, (_, i) => preShowAt(W - i * 50)).filter((f) => f.shot.kind === "steps" && f.focus === s);
      assert.ok(climb.length > 5);
      for (const f of climb) assert.equal(Math.sign(refereePre(f, 0).x), side, `side ${s} u ${f.u}`);
    }
    let last: { x: number; z: number } | null = null;
    for (let toBell = W + 400; toBell >= -1000; toBell -= 16) {
      const f = preShowAt(toBell);
      const r = refereePre(f, 0);
      for (const w of f.walkers) if (w.shown && w.at.y > -0.01) assert.ok(Math.hypot(r.x - w.at.x, r.z - w.at.z) > 0.6, `toBell ${toBell}`);
      if (last) assert.ok(Math.hypot(r.x - last.x, r.z - last.z) / 0.016 < 2.2, `toBell ${toBell}: the ref jumps`);
      last = { x: r.x, z: r.z };
    }
  });

  it("dims the ring for the walks and brings it back up for the face-off; the crowd is up for them", () => {
    const mid = preShowAt(W - ENTRANCE.walkAt[0] - 3000);
    assert.ok(mid.ring < 0.4 && mid.beams > 0.9 && mid.follow > 0.9 && mid.focus === 0);
    const m = entranceMood(mid);
    assert.ok(m.phones > 0.8 && m.stand > 0.4);
    const calm = entranceMood(preShowAt(null));
    assert.ok(calm.phones === 0 && calm.energy < 0.25);
    for (let toBell = W; toBell >= -2000; toBell -= 97) {
      const k = entranceMood(preShowAt(toBell));
      for (const v of Object.values(k)) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1.45);
    }
  });
});
