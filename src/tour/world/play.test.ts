import assert from "node:assert/strict";
import { test } from "node:test";
import { type P, clear, free, route } from "../walk";
import { BALL_R, GUEST, RUG, TAKES, makePlay, part, skirt } from "./play";

type Guest = (t: number) => { x: number; z: number };
const guests: Record<string, Guest> = {
  "far away": () => ({ x: 6, z: 0 }),
  "beside the rug": () => ({ x: RUG.x + 2.5, z: RUG.z + 0.8 }),
  "standing on the rug": () => ({ x: RUG.x + 0.9, z: RUG.z + 0.7 }),
  "walking across it": (t) => ({ x: RUG.x + Math.sin(t * 0.35) * 3.2, z: RUG.z + Math.sin(t * 0.23) * 1.2 }),
};

/** the deepest any two things are inside each other */
function depth(g: ReturnType<typeof makePlay>, guest: { x: number; z: number }) {
  let worst = -1;
  let ball = -1;
  let visitor = -1;
  for (let i = 0; i < 3; i++)
    for (let a = 0; a < TAKES[i].length; a++) {
      const [x, z, r] = part(g.beasts[i], i, a);
      for (let j = i + 1; j < 3; j++)
        for (let b = 0; b < TAKES[j].length; b++) {
          const [u, v, s] = part(g.beasts[j], j, b);
          worst = Math.max(worst, r + s - Math.hypot(x - u, z - v));
        }
      visitor = Math.max(visitor, r + GUEST - Math.hypot(x - guest.x, z - guest.z));
      if (g.ball.y - BALL_R < g.beasts[i].y + 0.5 && g.ball.y + BALL_R > g.beasts[i].y) ball = Math.max(ball, r + BALL_R - Math.hypot(x - g.ball.x, z - g.ball.z));
    }
  return { worst, ball, visitor };
}

for (const [where, at] of Object.entries(guests))
  for (const fps of [60, 24])
    test(`nobody is ever inside anybody, visitor ${where}, ${fps} frames`, () => {
      const g = makePlay();
      const deep = { worst: 0, ball: 0, visitor: 0 };
      for (let t = 0; t < 420; t += 1 / fps) {
        g.step(1 / fps, at(t));
        if (t < 0.5) continue;
        const d = depth(g, at(t));
        for (const k of ["worst", "ball", "visitor"] as const) deep[k] = Math.max(deep[k], d[k]);
        assert.ok(Math.hypot(g.ball.x - RUG.x, g.ball.z - RUG.z) < RUG.r, "the ball left the rug");
        for (const m of g.beasts) {
          assert.ok(Number.isFinite(m.x + m.z + m.yaw + m.y + m.v), "a number went wrong");
          assert.ok(m.act === "out" || Math.hypot(m.x - RUG.x, m.z - RUG.z) < RUG.r - 0.1, "off the rug");
          assert.ok(m.act !== "out" || free(m.x, m.z, 0.28), "walked into the furniture");
        }
      }
      // a hair is not seen; a paw would be
      assert.ok(deep.worst < 0.05, `two of them ${deep.worst.toFixed(3)} deep`);
      assert.ok(deep.ball < 0.06, `the ball ${deep.ball.toFixed(3)} deep`);
      assert.ok(deep.visitor < 0.06, `the visitor ${deep.visitor.toFixed(3)} deep`);
    });

test("the ball rolls without sliding, and bounces lower each time", () => {
  const g = makePlay();
  let rolled = 0;
  let was = [...g.ball.q];
  let [x, z] = [g.ball.x, g.ball.z];
  let floor = 0;
  for (let i = 0; i < 60 * 60; i++) {
    const low = g.ball.y <= BALL_R + 0.002;
    g.step(1 / 60, { x: 6, z: 0 });
    const dot = Math.abs(was.reduce((s, v, k) => s + v * g.ball.q[k], 0));
    const angle = 2 * Math.acos(Math.min(1, dot));
    const d = Math.hypot(g.ball.x - x, g.ball.z - z);
    if (low && g.ball.y <= BALL_R + 0.002 && d > 0.002) {
      assert.ok(Math.abs(angle * BALL_R - d) < d * 0.02 + 1e-4, `${d} of floor, ${angle * BALL_R} of ball`);
      rolled += d;
      floor++;
    }
    was = [...g.ball.q];
    [x, z] = [g.ball.x, g.ball.z];
  }
  assert.ok(rolled > 5 && floor > 200, `${rolled.toFixed(1)} m on the floor`);
});

test("it never settles into one thing", () => {
  const g = makePlay();
  const seen = new Map<string, number>();
  const who = [0, 0, 0];
  let still = 0;
  let longest = 0;
  let was = g.beasts.map((m) => m.act as string);
  for (let t = 0; t < 600; t += 1 / 60) {
    g.step(1 / 60, { x: 2, z: 5 });
    g.beasts.forEach((m, i) => {
      if (m.kick === 0 || (m.kick < 1 / 60 && m.kick > 0)) who[i]++;
      if (m.act !== was[i]) seen.set(m.act, (seen.get(m.act) ?? 0) + 1);
    });
    was = g.beasts.map((m) => m.act);
    still = Math.hypot(g.ball.vx, g.ball.vz) < 0.05 ? still + 1 / 60 : 0;
    longest = Math.max(longest, still);
  }
  for (const act of ["sit", "roll", "flip", "out"]) assert.ok((seen.get(act) ?? 0) >= 5, `${act}: ${seen.get(act) ?? 0} in ten minutes`);
  for (const [i, n] of who.entries()) assert.ok(n > 60, `number ${i} touched the ball ${n} times`);
  assert.ok(longest < 9, `the ball lay still for ${longest.toFixed(1)} s`);
});

test("a hop is asked for once, and lands", () => {
  const g = makePlay();
  for (let i = 0; i < 30; i++) g.step(1 / 60, { x: 6, z: 0 });
  assert.equal(g.hop(0, 2), true);
  assert.equal(g.hop(0, 2), false, "already on its way up");
  let top = 0;
  for (let i = 0; i < 70; i++) {
    g.step(1 / 60, { x: 6, z: 0 });
    top = Math.max(top, g.beasts[0].y);
  }
  assert.ok(top > 0.15 && top < 0.4, `${top}`);
});

test("a long pause is one short step", () => {
  const g = makePlay();
  for (let i = 0; i < 120; i++) g.step(1 / 60, { x: 6, z: 0 });
  const [x, z] = [g.beasts[0].x, g.beasts[0].z];
  g.step(30, { x: 6, z: 0 });
  assert.ok(Math.hypot(g.beasts[0].x - x, g.beasts[0].z - z) < 0.5);
});

test("people walk round the rug, never over it", () => {
  const places: P[] = [{ x: 1.4, z: 4.6 }, { x: -6.6, z: 1 }, { x: -5.4, z: 6.9 }, { x: -9.2, z: 5.4 }, { x: 1.4, z: -0.2 }, { x: 5.2, z: 6.6 }, { x: -1.4, z: -4.6 }, { x: 8.7, z: 4.9 }];
  let round = 0;
  for (const a of places)
    for (const b of places) {
      if (a === b) continue;
      const way = route(a, b, 0.3);
      if (!way) continue;
      const path = skirt(a, way);
      if (!path) continue;
      round++;
      assert.deepEqual(path[path.length - 1], way[way.length - 1]);
      let p: P = a;
      for (const q of path) {
        assert.ok(clear(p, q, 0.26), "through the furniture");
        for (let k = 0; k <= 20; k++) {
          const d = Math.hypot(p.x + ((q.x - p.x) * k) / 20 - RUG.x, p.z + ((q.z - p.z) * k) / 20 - RUG.z);
          assert.ok(d > RUG.r + 0.3, `${d.toFixed(2)} from the middle of the rug`);
        }
        p = q;
      }
    }
  assert.ok(round > 44, `${round} of 56 ways found`);
});
