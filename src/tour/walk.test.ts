import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AREAS, AT, DESKS, HALL, MUSEUM, OBSTACLES, OFFICE, STOPS, DANCE, roomAt } from "./plan";
import { along, BODY_R, clear, free, lengthOf, nearestFree, route, step, turn, type P } from "./walk";

/** a small seeded generator: the walks below are random but the same every run */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("floor plan", () => {
  it("every stop of the tour is somewhere one can stand", () => {
    for (const s of STOPS) assert.ok(free(s.x, s.z), `${s.id} is blocked`);
    assert.ok(free(DANCE.x, DANCE.z));
  });
  it("stop ids are unique and every stop has words", () => {
    assert.equal(new Set(STOPS.map((s) => s.id)).size, STOPS.length);
    for (const s of STOPS) assert.ok(s.title && s.text.endsWith("."), s.id);
  });
  it("knows which room is which", () => {
    assert.equal(roomAt(0), "hall");
    assert.equal(roomAt(OFFICE.x0 + 1), "office");
    assert.equal(roomAt(MUSEUM.x1 - 1), "museum");
  });
});

describe("free", () => {
  it("walls, tables and the street are not for standing in", () => {
    assert.equal(free(HALL.x1 - 0.1, 3), false);
    assert.equal(free(0, HALL.z1 + 1), false);
    assert.equal(free(AT.roulette.x, AT.roulette.z), false);
    assert.equal(free(AT.arena.x + AT.arena.r + BODY_R - 0.05, AT.arena.z), false);
    assert.equal(free(DESKS[0].x, DESKS[0].z), false);
    assert.equal(free(NaN, 0), false);
    // the wall between hall and office, away from the way through
    assert.equal(free(HALL.x0, 0), false);
  });
  it("the museum's doorway is open, the office's gate is shut", () => {
    assert.ok(free(HALL.x1 + 0.15, -3.7));
    for (const x of [HALL.x0, HALL.x0 - 0.15, HALL.x0 - 0.3]) assert.equal(free(x, -3.9), false);
  });
});

describe("step", () => {
  it("walks freely in the open", () => {
    const p = step({ x: 0, z: 5 }, 0, -1);
    assert.ok(Math.abs(p.z - 4) < 1e-9 && Math.abs(p.x) < 1e-9);
  });
  it("stops at a wall and slides along it", () => {
    let p: P = { x: 9, z: 5 };
    for (let i = 0; i < 100; i++) p = step(p, 0.1, 0.02);
    assert.ok(p.x <= HALL.x1 - BODY_R + 1e-6);
    assert.ok(p.z > 6.5, "kept moving along the wall");
  });
  it("goes round a table instead of through it", () => {
    let p: P = { x: AT.roulette.x + 0.2, z: 0.6 };
    for (let i = 0; i < 120; i++) p = step(p, 0, -0.08);
    assert.ok(p.z < AT.roulette.z, "got past");
    assert.ok(free(p.x, p.z));
  });
  it("nobody ever leaves the rooms, however they push", () => {
    const r = rng(7);
    for (let walk = 0; walk < 40; walk++) {
      let p: P = { x: STOPS[walk % STOPS.length].x, z: STOPS[walk % STOPS.length].z };
      let a = r() * 6.28;
      for (let i = 0; i < 300; i++) {
        a += (r() - 0.5) * 0.9;
        // now and then a very long frame
        const d = r() < 0.03 ? 3 : 0.09;
        p = step(p, Math.cos(a) * d, Math.sin(a) * d);
        assert.ok(free(p.x, p.z), `left the floor at ${p.x},${p.z}`);
      }
    }
  });
  it("ignores a nonsense step", () => {
    const p = { x: 0, z: 5 };
    assert.equal(step(p, NaN, 1), p);
    assert.equal(step(p, 0, 0), p);
  });
});

describe("route", () => {
  it("finds a clear walk between every two stops", () => {
    for (const a of STOPS)
      for (const b of STOPS) {
        if (a === b) continue;
        const pts = route(a, b);
        assert.ok(pts, `${a.id} to ${b.id}`);
        let p: P = a;
        for (const q of pts) {
          assert.ok(clear(p, q), `${a.id} to ${b.id} cuts through something`);
          p = q;
        }
        assert.ok(Math.hypot(p.x - b.x, p.z - b.z) < 1e-6);
      }
  });
  it("a tap on a table leads to its edge", () => {
    const pts = route({ x: 0, z: 5 }, AT.roulette)!;
    const end = pts[pts.length - 1];
    assert.ok(free(end.x, end.z));
    assert.ok(Math.hypot(end.x - AT.roulette.x, end.z - AT.roulette.z) < AT.roulette.r + BODY_R + 0.4);
  });
  it("a tap outside the building leads to the nearest place inside", () => {
    const p = nearestFree({ x: 0, z: 30 })!;
    assert.ok(free(p.x, p.z));
    assert.ok(p.z > HALL.z1 - 1);
  });
  it("works for smaller bodies too", () => {
    const pts = route({ x: 0, z: 5 }, { x: MUSEUM.x0 + 1.2, z: -3.7 }, 0.25)!;
    assert.ok(pts.length >= 1);
  });
});

describe("the closed office", () => {
  it("has no way in for the visitor", () => {
    assert.equal(route({ x: -8.2, z: -3.9 }, { x: -12.6, z: -3.9 }), null);
    for (const s of STOPS) assert.notEqual(roomAt(s.x), "office", s.id);
    let p: P = { x: -9, z: -3.9 };
    for (let i = 0; i < 100; i++) p = step(p, -0.3, 0);
    assert.ok(p.x >= HALL.x0, "a push at the gate stays in the hall");
  });
});

describe("along and turn", () => {
  it("measures and follows a walk", () => {
    const a = { x: 0, z: 0 };
    const pts = [
      { x: 3, z: 0 },
      { x: 3, z: 4 },
    ];
    assert.equal(lengthOf(a, pts), 7);
    assert.deepEqual(along(a, pts, 0), { x: 0, z: 0 });
    assert.deepEqual(along(a, pts, 3), { x: 3, z: 0 });
    assert.deepEqual(along(a, pts, 5), { x: 3, z: 2 });
    assert.deepEqual(along(a, pts, 99), { x: 3, z: 4 });
  });
  it("turns the short way", () => {
    assert.ok(Math.abs(turn(3, -3) - (Math.PI * 2 - 6)) < 1e-9);
    assert.ok(Math.abs(turn(0.1, 0.4) - 0.3) < 1e-9);
    assert.ok(Math.abs(turn(0, Math.PI * 5)) - Math.PI < 1e-9);
  });
});

it("obstacles have unique ids and sit in a room", () => {
  assert.equal(new Set(OBSTACLES.map((o) => o.id)).size, OBSTACLES.length);
  for (const o of OBSTACLES) {
    const x = "r" in o ? o.x : (o.x0 + o.x1) / 2;
    const z = "r" in o ? o.z : (o.z0 + o.z1) / 2;
    assert.ok(AREAS.some((a) => x > a.x0 && x < a.x1 && z > a.z0 && z < a.z1), o.id);
  }
});
