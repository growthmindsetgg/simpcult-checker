import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NORMAL, Rotor, SHORT, W, planBall } from "../../ballPlan";
import { CROUPIER, HAND_REST, HAND_START, PALM, RAIL, READY, croupierAt, handRest, makeCues, makeMoveOut, tableTop, toHerRight, towardHer, type BallAt, type Cues, type Flight, type V3 } from "../croupierMoves";

/**
 * Her hands stay over the table: never behind the padded rail, never sunk into the felt, the bowl's
 * wall or the padding, never off to a side or up in the air. Checked on the path the hands really
 * take: the controller blends rest and goal by the goal's weight, then smooths (casino/character/
 * croupier/controller.ts), so that is done here too, at a fast and at a slow frame rate.
 */
const SMOOTHING = 28;
/** a palm may press this far into what it lies on */
const PRESS = 0.012;

function flight(start: number, from: BallAt, pocket: number, short: boolean, fromHand: boolean): Flight {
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

type Bounds = { cMin: number; cMax: number; sMin: number; sMax: number; yMax: number; gap: number; at: string };

/** run a cue sheet and return how far the hands got */
function run(name: string, c: Cues, to: number, fps: number): Bounds {
  const o = makeMoveOut();
  const b: Bounds = { cMin: 9, cMax: -9, sMin: 9, sMax: -9, yMax: -9, gap: 9, at: "" };
  const rest = { l: handRest("l", { x: 0, y: 0, z: 0 }), r: handRest("r", { x: 0, y: 0, z: 0 }) };
  const pos = { l: { ...rest.l }, r: { ...rest.r } };
  const dt = 1 / fps;
  const k = 1 - Math.exp(-SMOOTHING * dt);
  for (let t = 0; t < to; t += dt) {
    croupierAt(c, t, o);
    for (const side of ["l", "r"] as const) {
      const h = o[side];
      const p: V3 = pos[side];
      p.x += (rest[side].x + (h.x - rest[side].x) * h.w - p.x) * k;
      p.y += (rest[side].y + (h.y - rest[side].y) * h.w - p.y) * k;
      p.z += (rest[side].z + (h.z - rest[side].z) * h.w - p.z) * k;
      const cc = towardHer(p);
      const s = toHerRight(p);
      const gap = p.y - PALM - tableTop(p);
      b.cMin = Math.min(b.cMin, cc);
      b.cMax = Math.max(b.cMax, cc);
      b.sMin = Math.min(b.sMin, s);
      b.sMax = Math.max(b.sMax, s);
      b.yMax = Math.max(b.yMax, p.y);
      if (gap < b.gap) {
        b.gap = gap;
        b.at = `${name}, ${side} hand at ${t.toFixed(2)} s: ${cc.toFixed(3)} out, ${s.toFixed(3)} across, ${p.y.toFixed(3)} up`;
      }
    }
  }
  return b;
}

/** every move she has: idle, the push, the wait, each kind of launch, the result, an error reply */
function moves(): [string, Cues, number][] {
  const list: [string, Cues, number][] = [["idle", makeCues(), 30]];
  for (const reduced of [false, true]) {
    const cue = (f: (c: Cues) => void) => {
      const c = makeCues();
      c.reducedMotion = reduced;
      f(c);
      return c;
    };
    const tag = reduced ? ", reduced motion" : "";
    list.push([
      `an error reply${tag}`,
      cue((c) => {
        c.pushAt = 1;
        c.betAt = 1.6;
      }),
      4,
    ]);
    // the answer comes back at once (a guest), after the ready point, and late
    for (const wait of [0.02, READY + 0.1, 2.5]) {
      for (const won of [false, true]) {
        const f = flight(1 + wait, HAND_START, 17, reduced, true);
        list.push([
          `a launch from her hand, answer after ${wait} s${tag}`,
          cue((c) => {
            c.pushAt = 1;
            c.flight = f;
            c.highlightAt = f.end + 0.1;
            c.won = won;
          }),
          f.end + 4,
        ]);
      }
      // the ball lies in a pocket, anywhere round the wheel
      for (let i = 0; i < 24; i++) {
        const f = flight(1 + wait, { phi: (i / 24) * Math.PI * 2, r: W.restR, y: 0.03 }, 9, reduced, false);
        list.push([
          `a launch with the ball at ${i * 15} degrees, answer after ${wait} s${tag}`,
          cue((c) => {
            c.pushAt = 1;
            c.ballOnWheel = true;
            c.flight = f;
          }),
          f.tOrbit + 2,
        ]);
      }
    }
  }
  return list;
}

describe("roulette croupier: her hands stay on the bar and over the table", () => {
  it("lie on top of the padded rail between moves, one each side of her", () => {
    const l = handRest("l", { x: 0, y: 0, z: 0 });
    const r = handRest("r", { x: 0, y: 0, z: 0 });
    for (const p of [l, r]) {
      assert.ok(Math.abs(towardHer(p) - RAIL.c) < RAIL.halfC, "over the padding");
      const gap = p.y - PALM - tableTop(p);
      assert.ok(gap <= 0.012 && gap >= -PRESS, `lying on it, not in it or above it (${gap.toFixed(4)})`);
    }
    assert.ok(toHerRight(l) < -0.1 && toHerRight(r) > 0.1);
    assert.equal(toHerRight(r).toFixed(6), HAND_REST.s.toFixed(6));
    // her own middle is behind the rail, so her arms come over it, not out of it
    assert.ok(CROUPIER.R > RAIL.c + RAIL.halfC);
  });

  it("never leave the table or sink into it, in any move, at 60 and at 25 frames a second", () => {
    for (const fps of [60, 25]) {
      for (const [name, c, to] of moves()) {
        const b = run(name, c, to, fps);
        assert.ok(b.gap >= -PRESS, `${(b.gap * 1000).toFixed(1)} mm: ${b.at} (${fps} fps)`);
        assert.ok(b.cMax <= RAIL.c + RAIL.halfC, `${name}: never behind the rail (${b.cMax.toFixed(3)})`);
        assert.ok(b.cMin >= 0.2, `${name}: never past the number ring (${b.cMin.toFixed(3)})`);
        assert.ok(b.sMin >= -0.3 && b.sMax <= 0.3, `${name}: in front of her (${b.sMin.toFixed(3)} to ${b.sMax.toFixed(3)})`);
        assert.ok(b.yMax <= 0.24, `${name}: low over the table (${b.yMax.toFixed(3)})`);
      }
    }
  });
});
