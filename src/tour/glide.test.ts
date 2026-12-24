import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HOME, SIGHTS, damp, placeOf, sight, sightOn } from "./glide";
import { STOPS } from "./plan";
import { standOf } from "./stands";
import { MAX_FOV, RAD, lensOf, openAspect, viewOf } from "./view";
import { free, route, turn } from "./walk";

describe("the places", () => {
  it("are thirteen, each once, with words and somewhere to go", () => {
    assert.equal(SIGHTS.length, 13);
    assert.equal(new Set(SIGHTS.map((s) => s.id)).size, 13);
    assert.equal(new Set(SIGHTS.map((s) => s.href)).size, 13);
    for (const s of SIGHTS) assert.ok(s.name && s.title && s.action && s.href.startsWith("/"), s.id);
  });
  it("carry the tour's own names, and tour links that the tour knows", () => {
    for (const s of SIGHTS) {
      const stop = STOPS.find((q) => q.id === s.id);
      if (stop) assert.equal(s.title, stop.title);
      const at = /^\/tour\?at=(.+)$/.exec(s.href)?.[1];
      if (at) assert.ok(STOPS.some((q) => q.id === at), at);
    }
  });
  it("have a number each, starting with the machines", () => {
    assert.equal(sightOn(0).id, HOME);
    for (const [i, s] of SIGHTS.entries()) {
      assert.equal(placeOf(s.id), i);
      assert.equal(sightOn(i - SIGHTS.length), s);
      assert.equal(sightOn(i + 0.3), s);
      assert.equal(sight(s.id), s);
    }
  });
  it("can all be stood at, and walked to from one another", () => {
    for (const a of SIGHTS) {
      for (const aspect of [0.9, 1.4, 2]) {
        const v = viewOf(standOf(a.id), aspect);
        assert.ok(free(v.x, v.z), `${a.id} at ${aspect}`);
        assert.ok(v.fov >= 40 && v.fov <= MAX_FOV);
      }
      for (const b of SIGHTS) assert.ok(route(standOf(a.id), standOf(b.id)), `${a.id} to ${b.id}`);
    }
  });
});

describe("the way round", () => {
  /** the tour's camera for a place, in a wide picture */
  const yaw = (i: number) => viewOf(standOf(SIGHTS[i].id), 1.6).yaw;
  it("turns to the right all the way, once round the room", () => {
    // the machines have their own camera (opening.test.ts has that one); the rest is measured here
    let sum = 0;
    for (let i = 1; i < SIGHTS.length - 1; i++) {
      const by = turn(yaw(i), yaw(i + 1)) / RAD;
      assert.ok(by < 14, `${SIGHTS[i].id} to ${SIGHTS[i + 1].id} turns back ${by} degrees`);
      assert.ok(by > -75, `${SIGHTS[i].id} to ${SIGHTS[i + 1].id} turns ${by} degrees at once`);
      sum += by;
    }
    // and from the last one over the machines to the first
    assert.ok(sum < -250 && sum > -360, String(sum));
  });
});

describe("the spring", () => {
  it("gets there, never past it, and never faster than allowed", () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 20]) {
      let x = 0;
      let v = 0;
      for (let t = 0; t < 8; t += dt) {
        const was = x;
        [x, v] = damp(x, v, 10, 0.5, 4, dt);
        assert.ok(x <= 10 + 1e-9);
        assert.ok(x >= was - 1e-9);
        assert.ok((x - was) / dt <= 4.2, String((x - was) / dt));
      }
      assert.ok(Math.abs(x - 10) < 1e-3, String(x));
    }
  });
  it("carries its speed over a change of mind", () => {
    let x = 0;
    let v = 0;
    const dt = 1 / 120;
    for (let t = 0; t < 0.6; t += dt) [x, v] = damp(x, v, 10, 0.5, 6, dt);
    const before = v;
    [x, v] = damp(x, v, -10, 0.5, 6, dt);
    assert.ok(Math.abs(v - before) < 1.2, `${before} then ${v}`);
  });
  it("standing still costs nothing and moves nothing", () => {
    assert.deepEqual(damp(3, 0, 3, 0.5, 4, 1 / 60), [3, 0]);
    assert.deepEqual(damp(3, 1, 9, 0.5, 4, 0), [3, 1]);
  });
});

describe("the lens", () => {
  it("leaves the picture alone when nothing covers it", () => {
    const l = lensOf({ w: 1280, h: 800, top: 0, bottom: 0 }, 50);
    assert.ok(Math.abs(l.fov - 50) < 1e-9);
    assert.deepEqual([l.aspect, l.x, l.y], [1.6, 0, 0]);
  });
  it("moves the middle to what is left open", () => {
    const f = { w: 1200, h: 800, top: 60, bottom: 160, left: 400, right: 0 };
    const l = lensOf(f, 50);
    // the window onto the picture slides left and down, so the thing moves right and up
    assert.deepEqual([l.x, l.y], [-200, 50]);
    assert.ok(l.fov > 50);
    assert.ok(Math.abs(openAspect(f) - 800 / 580) < 1e-9);
  });
});
