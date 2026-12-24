import { test } from "node:test";
import assert from "node:assert/strict";
import { NORMAL, Rotor, SHORT, W, ballY, planBall } from "../ui/ballPlan";
import { flatAt, flightScore } from "../ui/sound";

/** what the ball is heard doing must be what it's seen doing */
test("the 3D flight's fret clicks fall where the planned ball touches down, for every kind of pocket", () => {
  for (const short of [false, true])
    for (const pocket of [0, 7, 17, 32]) {
      const T = short ? SHORT : NORMAL;
      const plan = planBall({ start: 0, phi: 0.4, r: W.trackBallR, y: W.trackOuter.y, rotor: new Rotor(), pocket, timing: T });
      const score = flightScore("3d", short);
      assert.ok(Math.abs(score.end - plan.end) < 1e-9);
      assert.equal(score.clicks.length, T.hops);
      for (const c of score.clicks) {
        const lift = (t: number) => {
          const s = plan.sample(t);
          return s.y - ballY(s.r);
        };
        assert.ok(lift(c.at + 1e-6) < 1e-4, `on the wood at ${c.at}`);
        assert.ok(lift(c.at + 0.025) > 5e-5 || c.at + 0.025 >= plan.end, `and up again after ${c.at}`);
      }
    }
});

test("the 3D roll follows the plan's speed: it only slows, and it's silent before the launch and in the pocket", () => {
  for (const short of [false, true]) {
    const s = flightScore("3d", short);
    assert.equal(s.speed(s.from - 0.01), 0);
    assert.equal(s.speed(s.to + 0.01), 0);
    let before = Infinity;
    for (let t = s.from; t < s.to; t += 0.05) {
      const v = s.speed(t);
      assert.ok(v > 0 && v <= 1.0001 && v <= before + 1e-9);
      before = v;
    }
  }
});

test("the flat wheel's clicks come after the ball leaves the rim, in order, as it crosses a fret", () => {
  for (const short of [false, true]) {
    const s = flightScore("flat", short);
    const frets = s.clicks.filter((c) => c.kind === "fret");
    assert.ok(s.clicks.length >= 2 && s.clicks.length <= 6);
    s.clicks.forEach((c, i) => assert.ok(c.at > s.drop && c.at < s.end && (i === 0 || c.at > s.clicks[i - 1].at + 0.05)));
    for (const c of frets) {
      const p = flatAt(short, c.at);
      const pockets = (p.ball + p.rotor) / (360 / 37);
      assert.ok(Math.abs(pockets - Math.floor(pockets) - 0.5) < 0.12, `on a fret at ${c.at}`);
    }
    assert.ok(s.speed(0.05) > s.speed(s.end * 0.5));
  }
});
