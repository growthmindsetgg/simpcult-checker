import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PerspectiveCamera } from "three";
import { SIGHTS } from "./glide";
import { PLACES } from "./orbit";
import { Glider } from "./world/Glider";
import { free } from "./walk";

/** as much of a camera as the glider touches */
const lens = () => {
  const nothing = () => {};
  const at = { x: 0, y: 0, z: 0, set: (x: number, y: number, z: number) => Object.assign(at, { x, y, z }) };
  return { position: at, rotation: { order: "", set: nothing }, setViewOffset: nothing, updateProjectionMatrix: nothing, updateMatrixWorld: nothing } as unknown as PerspectiveCamera;
};
const FRAME = { w: 1280, h: 800, top: 64, bottom: 132, left: 480, right: 0 };
const dt = 1 / 60;
const off = (a: number, b: number) => {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d);
};

describe("a straight trip", () => {
  it("never goes faster than a slow pan, sets off and stops softly, and arrives, between any two places", () => {
    for (let a = 0; a < PLACES; a++)
      for (let b = 0; b < PLACES; b++) {
        if (a === b) continue;
        const g = new Glider(lens(), FRAME);
        g.jump(a);
        g.go(b);
        let was = g.speed;
        let t = 0;
        let turned = 0;
        const what = `${SIGHTS[a].id} to ${SIGHTS[b].id}`;
        for (; t < 12; t += dt) {
          g.update(dt, 0, 0);
          const now = g.speed;
          assert.ok(now.move <= 5.3, `${what} at ${t.toFixed(2)} s: ${now.move} m/s`);
          assert.ok(Math.abs(now.turn) <= 51, `${what} at ${t.toFixed(2)} s: ${now.turn} degrees a second`);
          // no jolt: the turn changes its speed by less than this much in a frame
          assert.ok(Math.abs(now.turn - was.turn) < 2.5, `${what} at ${t.toFixed(2)} s: turn from ${was.turn} to ${now.turn}`);
          was = now;
          turned += Math.abs(now.turn) * dt;
          if (g.still) break;
        }
        assert.ok(t < 9, `${what} takes ${t} s`);
        // the short way round, and never to and fro
        assert.ok(turned < 183, `${what} turns ${turned} degrees`);
        assert.ok(off(g.yaw, g.goal.yaw) < 0.01, `${what} ends ${off(g.yaw, g.goal.yaw)} off`);
      }
  });
});

describe("a drag round the ring", () => {
  /** a hand that goes round at `v` steps a second for `steps`, then lets go at the last place */
  const round = (steps: number, v: number) => {
    const cam = lens();
    const g = new Glider(cam, FRAME);
    let was = g.speed;
    let top = 0;
    let jolt = 0;
    let turned = 0;
    let u = 0;
    let t = 0;
    for (; t < 90; t += dt) {
      u = Math.abs(u) < Math.abs(steps) ? u + Math.sign(steps) * v * dt : steps;
      g.steer(u, u !== steps);
      const from = g.yaw;
      g.update(dt, 0, 0);
      turned += g.yaw - from;
      const now = g.speed;
      top = Math.max(top, now.move, Math.abs(now.turn) / 10);
      jolt = Math.max(jolt, Math.abs(now.turn - was.turn));
      was = now;
      if (u === steps && g.still) break;
      const p = cam.position;
      assert.ok(free(p.x, p.z, 0.1), `in something at ${g.u.toFixed(2)}: ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`);
    }
    return { g, top, jolt, turned: (turned * 180) / Math.PI, t };
  };
  it("goes once round and is back at the start, both ways", () => {
    for (const way of [1, -1]) {
      const r = round(way * PLACES, 0.8);
      assert.ok(r.t < 80, String(r.t));
      assert.equal(r.g.out, 0);
      assert.ok(Math.abs(r.turned + way * 360) < 2, `turned ${r.turned}`);
      assert.ok(off(r.g.yaw, r.g.goal.yaw) < 0.01);
    }
  });
  it("is smooth: no faster than a brisk pan, and no jolts", () => {
    for (const steps of [1, -1, 3, PLACES]) {
      const r = round(steps, 1);
      assert.ok(r.top < 8.6, `${steps}: ${r.top}`);
      assert.ok(r.jolt < 6, `${steps}: ${r.jolt}`);
    }
  });
  it("lets go and comes back when the hand does", () => {
    const g = new Glider(lens(), FRAME);
    const { x, z } = g.goal;
    for (let i = 0; i < 30; i++) {
      g.steer(0.4, true);
      g.update(dt, 0, 0.5);
    }
    assert.ok(g.out > 0.05);
    assert.ok(!g.still);
    for (let i = 0; i < 300; i++) {
      g.steer(0, false);
      g.update(dt, 0, 0);
    }
    assert.ok(g.still);
    assert.equal(g.out, 0);
    assert.ok(Math.hypot(g.goal.x - x, g.goal.z - z) < 1e-9);
  });
  it("a hand on a trip only tips the picture, and letting go elsewhere bends the trip", () => {
    const g = new Glider(lens(), FRAME);
    g.go(4);
    for (let i = 0; i < 30; i++) g.update(dt, 0, 0);
    g.steer(4.6, true);
    assert.ok(g.tripping);
    g.steer(5, false);
    for (let i = 0; i < 600 && !g.still; i++) g.update(dt, 0, 0);
    assert.ok(g.still);
    assert.equal(Math.round(g.u), 5);
  });
});
