import assert from "node:assert/strict";
import { test } from "node:test";
import { type Body, LEG, legOf, makeGait, stepGait } from "./gait";

/** walks a made-up route: off, round corners, to a stop, a turn on the spot, off again */
function stroll(fps: number, seconds: number, each: (g: ReturnType<typeof makeGait>, b: Body, dt: number, t: number) => void) {
  const b: Body = { x: 0, z: 0, yaw: 0, v: 0 };
  const g = makeGait(b);
  const dt = 1 / fps;
  for (let t = 0; t < seconds; t += dt) {
    const leg = Math.floor(t / 3.1);
    const goal = Math.sin(leg * 2.3) * 2.6;
    const want = leg % 4 === 3 ? 0 : 0.86;
    const off = Math.atan2(Math.sin(goal - b.yaw), Math.cos(goal - b.yaw));
    b.yaw += Math.max(-3 * dt, Math.min(3 * dt, off * Math.min(1, dt * 7)));
    b.v += (want * Math.max(0, Math.cos(off)) ** 2 - b.v) * (1 - Math.exp(-dt * 5));
    b.x += Math.sin(b.yaw) * b.v * dt;
    b.z += Math.cos(b.yaw) * b.v * dt;
    stepGait(g, b, dt);
    each(g, b, dt, t);
  }
}

for (const fps of [60, 30, 20]) {
  test(`a foot on the ground stays where it landed (${fps} frames)`, () => {
    const was = [null, null] as ([number, number] | null)[];
    let steps = 0;
    stroll(fps, 60, (g) => {
      g.feet.forEach((f, k) => {
        if (f.air >= 0) {
          if (was[k]) steps++;
          was[k] = null;
          return;
        }
        if (was[k]) assert.ok(Math.hypot(f.x - was[k][0], f.z - was[k][1]) < 1e-9, "it slid");
        was[k] = [f.x, f.z];
      });
      assert.ok(g.feet[0].air < 0 || g.feet[1].air < 0, "both feet in the air");
    });
    assert.ok(steps > 70, `${steps} steps in a minute`);
  });

  test(`no leg is ever asked for more than it has, and no foot goes under the floor (${fps} frames)`, () => {
    let most = 0;
    stroll(fps, 90, (g, b) => {
      for (const k of [0, 1]) most = Math.max(most, legOf(g, b, k));
      for (const f of g.feet) {
        const [c, s] = [Math.cos(f.pitch), Math.sin(f.pitch)];
        for (const z of [-0.066, 0.082]) assert.ok(f.ay - 0.078 * c - z * s > -1e-3, `under the floor by ${f.ay - 0.078 * c - z * s}`);
      }
      assert.ok(g.hip > 0.56 && g.hip < 0.68, `hips at ${g.hip}`);
    });
    assert.ok(most < LEG, `a leg of ${most.toFixed(3)}`);
  });
}

test("nothing jumps: hips and ankles move like a body does", () => {
  let last: number[] | null = null;
  stroll(60, 60, (g, _b, dt) => {
    const now = [g.hip, g.sway, ...g.feet.flatMap((f) => [f.ax, f.ay, f.az])];
    if (last) {
      assert.ok(Math.abs(now[0] - last[0]) / dt < 0.75, `hips at ${Math.abs(now[0] - last[0]) / dt} m/s`);
      assert.ok(Math.abs(now[1] - last[1]) / dt < 0.4);
      for (let i = 2; i < now.length; i++) assert.ok(Math.abs(now[i] - last[i]) / dt < 5, `an ankle at ${Math.abs(now[i] - last[i]) / dt} m/s`);
    }
    last = now;
  });
});

test("after a stop both feet are side by side, flat, under the body", () => {
  const b: Body = { x: 0, z: 0, yaw: 0.4, v: 0.8 };
  const g = makeGait(b);
  for (let i = 0; i < 400; i++) {
    if (i > 200) b.v *= 0.9;
    if (b.v < 0.01) b.v = 0;
    b.x += Math.sin(b.yaw) * b.v / 60;
    b.z += Math.cos(b.yaw) * b.v / 60;
    stepGait(g, b, 1 / 60);
  }
  for (const f of g.feet) {
    assert.ok(f.air < 0 && Math.abs(f.pitch) < 0.01);
    assert.ok(Math.abs(Math.hypot(f.x - b.x, f.z - b.z) - 0.09) < 0.04);
  }
  assert.ok(g.hip > 0.655);
});

test("somebody set down elsewhere brings their feet along", () => {
  const b: Body = { x: 0, z: 0, yaw: 0, v: 0 };
  const g = makeGait(b);
  b.x = 5;
  b.z = -3;
  stepGait(g, b, 1 / 60);
  for (const k of [0, 1]) assert.ok(legOf(g, b, k) < LEG, `foot ${k} was left behind`);
});
