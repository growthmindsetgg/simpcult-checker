import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NORMAL, Rotor, SHORT, W, planBall, pocketUnder } from "../../ballPlan";
import { CROUPIER, FLICK, HAND_START, PUSH, READY, croupierAt, makeCues, makeMoveOut, polar, type BallAt, type Cues, type Flight } from "../croupierMoves";

/** a flight exactly as Wheel3D builds it: the wheel's own plan, read-only */
function flightFrom(start: number, from: BallAt, pocket: number, short = false, fromHand = true): Flight {
  const rotor = new Rotor(0.22, 7);
  rotor.push(start - 0.4, 2.4);
  const timing = short ? SHORT : NORMAL;
  const plan = planBall({ start, phi: from.phi, r: from.r, y: from.y, rotor, pocket, timing });
  const s = { phi: 0, r: 0, y: 0, phase: "pickup" as const };
  return {
    start,
    tOrbit: start + timing.pickup,
    end: plan.end,
    fromHand,
    ball(t, out) {
      plan.sample(t, s);
      out.phi = s.phi;
      out.r = s.r;
      out.y = s.y;
      return out;
    },
  };
}
const d3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const finite = (o: ReturnType<typeof makeMoveOut>) =>
  [o.r.x, o.r.y, o.r.z, o.r.w, o.l.x, o.l.y, o.l.z, o.l.w, o.look.x, o.look.y, o.look.z, o.glance].every(Number.isFinite);

describe("roulette croupier: choreography follows the wheel, never drives it", () => {
  it("is a pure function of the cues and the time", () => {
    const c = makeCues();
    c.pushAt = 10;
    c.flight = flightFrom(10.3, HAND_START, 17);
    for (const t of [9, 10.05, 10.2, 10.5, 10.9, 12, 20]) {
      const a = JSON.stringify(croupierAt(c, t, makeMoveOut()));
      const b = JSON.stringify(croupierAt(c, t, makeMoveOut()));
      assert.equal(a, b);
    }
  });

  it("the push: her left hand is on the number ring while it drags, moving the way the rotor turns", () => {
    const c = makeCues();
    c.pushAt = 5;
    const o = makeMoveOut();
    let prevPhi = -Infinity;
    for (let t = 5 + PUSH.contact; t <= 5 + PUSH.release; t += 0.02) {
      croupierAt(c, t, o);
      assert.ok(o.l.w > 0.95, `left hand committed at ${t}`);
      const r = Math.hypot(o.l.x, o.l.z);
      assert.ok(Math.abs(r - PUSH.ringR) < 0.01, `on the ring (r=${r})`);
      assert.ok(Math.abs(o.l.y - PUSH.ringY) < 0.01, "at the ring's height");
      // she stands at half a turn, where atan2 jumps from +π to −π: count on past it
      let phi = Math.atan2(o.l.x, o.l.z);
      if (phi < 0) phi += Math.PI * 2;
      assert.ok(phi >= prevPhi - 1e-9, "drags toward increasing phi (the rotor's direction)");
      prevPhi = phi;
    }
    croupierAt(c, 5 + PUSH.back + 0.01, o);
    assert.equal(o.l.w, 0, "back on the felt after the push");
  });

  it("a ball that starts in her hand stays in her palm through the pickup, and the flick peaks at tOrbit", () => {
    for (const short of [false, true]) {
      const c = makeCues();
      c.pushAt = 1;
      c.flight = flightFrom(1 + READY + 0.05, HAND_START, 26, short);
      c.reducedMotion = short;
      const f = c.flight;
      const o = makeMoveOut();
      const ball: BallAt = { phi: 0, r: 0, y: 0 };
      const p = { x: 0, y: 0, z: 0 };
      for (let t = f.start; t < f.tOrbit; t += 0.01) {
        croupierAt(c, t, o);
        f.ball(t, ball);
        polar(ball.phi, ball.r, ball.y, p);
        assert.equal(o.r.w, 1);
        assert.ok(d3(o.r, p) < 0.03, `palm on the ball at ${(t - f.start).toFixed(2)} s (${d3(o.r, p).toFixed(3)} m)`);
      }
      // after tOrbit the hand follows along the track (phi falling, as the ball goes) and then lets go
      croupierAt(c, f.tOrbit + FLICK.follow, o);
      const phiF = Math.atan2(o.r.x, o.r.z);
      f.ball(f.tOrbit, ball);
      assert.ok(phiF < ball.phi, "the flick goes the ball's way");
      croupierAt(c, f.tOrbit + FLICK.back + 0.01, o);
      assert.ok(o.r.w < 0.01, "the hand is back by the end of the flick");
    }
  });

  it("the ball's landing is untouched: the plan with her hand as the start still lands in the server's pocket", () => {
    // the same plan Wheel3D builds from HAND_START; planBall solves the landing from any start point
    for (const pocket of [0, 5, 17, 26, 32, 36]) {
      const rotor = new Rotor(0.22, 7);
      const plan = planBall({ start: 3, phi: HAND_START.phi, r: HAND_START.r, y: HAND_START.y, rotor, pocket, timing: NORMAL });
      const rest = plan.sample(plan.end + 0.5);
      assert.equal(rest.phase, "rest");
      assert.equal(pocketUnder(rest.phi, rotor.angle(plan.end + 0.5)), pocket, "lands in the server's pocket");
      assert.ok(plan.scale > 0.8 && plan.scale < 1.25, `launch scale stays natural (${plan.scale})`);
      const dur = NORMAL.pickup + NORMAL.tau * Math.log(NORMAL.w0 / NORMAL.wDrop) + NORMAL.drop + NORMAL.rattle;
      assert.ok(Math.abs(plan.end - 3 - dur) < 1e-9, "the same duration as from any other start");
    }
    // and her hand start sits over the bowl, clear of the rim, so the pickup arc never cuts the wood
    assert.ok(HAND_START.r > W.trackWallR && HAND_START.r < 0.5 && HAND_START.y > 0.13);
  });

  it("every pose is finite and her hands stay within reach of where she stands", () => {
    const c: Cues = makeCues();
    c.pushAt = 2;
    c.flight = flightFrom(2.01, { phi: 0.3, r: W.restR, y: 0.03 }, 9, false, false);
    c.highlightAt = c.flight.end + 0.1;
    c.won = true;
    const o = makeMoveOut();
    const root = { x: CROUPIER.R * Math.sin(CROUPIER.phi), y: CROUPIER.floorY + 0.9 * CROUPIER.scale, z: CROUPIER.R * Math.cos(CROUPIER.phi) };
    for (let t = 0; t < c.flight.end + 5; t += 0.013) {
      croupierAt(c, t, o);
      assert.ok(finite(o), `finite at ${t}`);
      for (const h of [o.l, o.r]) if (h.w > 0.5) assert.ok(d3(h, root) < 0.62, `reachable at ${t.toFixed(2)} (${d3(h, root).toFixed(2)})`);
    }
  });

  it("a win gets a glance and a grin; reduced motion keeps her still (no glance)", () => {
    const c = makeCues();
    c.highlightAt = 50;
    c.won = true;
    const o = croupierAt(c, 51.2, makeMoveOut());
    assert.equal(o.mouth, "grin");
    assert.ok(o.glance > 0.9);
    c.reducedMotion = true;
    croupierAt(c, 51.2, o);
    assert.equal(o.glance, 0);
  });

  it("an error reply (back to betting, no land) puts the ready hand down", () => {
    const c = makeCues();
    c.pushAt = 1;
    const o = croupierAt(c, 1.5, makeMoveOut());
    assert.ok(o.r.w > 0.99, "ready while waiting");
    c.betAt = 1.6;
    croupierAt(c, 1.7, o);
    assert.equal(o.r.w, 0);
  });
});
