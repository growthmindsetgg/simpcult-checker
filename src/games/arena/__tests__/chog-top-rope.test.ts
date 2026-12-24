/**
 * Chog Fight v0.6 ring work (chog/ropes.ts, chog/moves.ts, chog/entrance.ts, chog/ringside.ts):
 *
 *  - a dive without `top` (every v5 dive) stages exactly as it did before v0.6: a digest of its poses,
 *    placement, camera and shake, pinned before the top-rope work began;
 *  - nobody passes through the ropes: the walk-in's hop and the cornerman's, swept with a ball model
 *    of the body against every rope (chog/ropes.ts), and the hop's own shape;
 *  - a `top` dive (v6) goes to its own corner, up onto the top rope (clear of the ropes and the post),
 *    round to face the ring, a pose, the leap, and meets the same contact as any dive: in the event's
 *    own d (3.4–4.2 s), seamless at the contact, for every kind and outcome, from either corner.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScriptV6, type FightEndV3, type FightEventV3, type FightRoundV3, type FightScriptV3 } from "../engine";
import { TOP_ROPE as ROPE_CLOCK, eventIndexAt, fightFrame, fightPlan } from "../ui/timeline";
import { lookFor } from "../ui/three/looks";
import { Pose } from "../ui/three/chog/pose";
import { SECOND_ROPE, TOP_ROPE, showPosesV3, type Place, type RopeDive } from "../ui/three/chog/moves";
import { shotV3, traumaV3 } from "../ui/three/chog/v3";
import { CHOG_HOP, CREW_HOP, ROPE, chogBalls, crewBalls, pchip, ramp, ropeHop, ropeY, vaultPose, type Ball } from "../ui/three/chog/ropes";
import { STEPS, WALK, walkerAt } from "../ui/three/chog/entrance";
import { cornerAt, crewAt } from "../ui/three/chog/ringside";

/* ── fixtures ─────────────────────────────────────────────────────────────────────────────────── */

type Beat = FightEventV3;
function rd(beats: Beat[]): FightRoundV3 {
  let at = 0;
  const events = beats.map((b) => {
    const e = { ...b, at } as FightEventV3;
    at += b.d;
    return e;
  });
  return { ms: at, events };
}
const circle = (d: number): Beat => ({ k: "circle", at: 0, d });
const jab = (by: number): Beat => ({ k: "strike", at: 0, d: 800, by, kind: "jab", out: "hit", dmg: 5 });
type Fly = "elbow" | "crossbody" | "knee";
type Out = "hit" | "block" | "dodge" | "miss";
const fly = (by: number, kind: Fly, out: Out = "hit", extra: { down?: true; ko?: true; top?: true } = {}, d = 2400): Beat => ({ k: "flying", at: 0, d, by, kind, out, dmg: out === "hit" ? 12 : 0, ...extra });
const td = (by: number): Beat => ({ k: "takedown", at: 0, d: 1800, by, kind: "double-leg", out: "hit", dmg: 10 });
const pin = (by: number, count: 1 | 2 | 3): Beat => ({ k: "pin", at: 0, d: count === 3 ? 2600 : 2200, by, count });
const script = (rounds: FightRoundV3[], breaks: number[], end: FightEndV3): FightScriptV3 => ({ kind: "fight", v: 5, story: "seesaw", rounds, breaks, end, hp: [70, 40], blows: [] });

/** every dive kind and outcome, from either side, after a move and after a strike, and a dive that wins it */
const DIVES = script(
  [
    rd([circle(900), fly(0, "elbow"), circle(800), fly(1, "crossbody", "dodge"), circle(700), fly(0, "knee", "block"), circle(800), fly(1, "elbow", "miss"), circle(900), td(0), fly(0, "crossbody"), pin(0, 2), circle(900)]),
    rd([circle(800), fly(1, "knee", "hit", { down: true }), { k: "down", at: 0, d: 3000, by: 0, count: 4 }, circle(900), jab(1), fly(1, "crossbody", "miss"), circle(800), fly(0, "elbow", "hit", { ko: true })]),
  ],
  [6000],
  { how: "ko", round: 2 },
);

const QUIRKS = [lookFor("chog-iron").quirk, lookFor("chog-sugar").quirk] as const;
const POSE_KEYS = ["fwd", "back", "lift", "turn", "lean", "tilt", "sq", "hp", "hy", "hr", "look", "lN", "lF", "lNs", "lFs", "legSpread", "fall", "fallYaw", "fallLift", "eyes", "hit"] as const;
const ARM_KEYS = ["pitch", "inward", "spread", "reach"] as const;

/** a digest of what the scene stages from during the dives and the blends out of them (every 23 ms) */
function diveDigest(s: FightScriptV3, winner: number) {
  const plan = fightPlan(s);
  const poses: [Pose, Pose] = [new Pose(), new Pose()];
  const h = createHash("sha256");
  const num = (x: number) => h.update(`${Number.isFinite(x) ? Math.round(x * 1e5) : String(x)},`);
  let frames = 0;
  for (let ms = 0; ms < plan.total + 600; ms += 23) {
    const real = fightFrame(s, ms);
    const poseMs = real.replay ? real.replay.ms : ms;
    const i = eventIndexAt(plan, poseMs);
    const e = plan.events[i];
    const prev = plan.events[i - 1];
    const inDive = (e && e.k === "flying") || (prev && prev.k === "flying" && poseMs < e.start + 900) || real.phase !== "fight";
    if (!inDive) continue;
    frames++;
    const sample = showPosesV3(poses, plan, winner, poseMs, ms / 1000, -1, false, QUIRKS);
    for (const p of poses) {
      for (const k of POSE_KEYS) num(p[k]);
      for (const k of ARM_KEYS) {
        num(p.aN[k]);
        num(p.aF[k]);
      }
      num(p.face);
    }
    const pl = sample.place;
    for (const x of [...pl.shift, ...pl.lift, pl.overlap ? 1 : 0, pl.mount ? pl.mount.by : -1, pl.mount?.k ?? 0, pl.mount?.dx ?? 0, pl.mount?.y ?? 0]) num(x);
    for (const sp of pl.spot) for (const x of sp ? [sp.x, sp.z, sp.yaw, sp.fwd, sp.k] : [-9]) num(x);
    const sh = shotV3(plan, real, ms, winner);
    h.update(sh.kind);
    for (const x of [sh.focus, sh.since, sh.side, sh.key, traumaV3(plan, poseMs)]) num(x);
  }
  return { frames, hex: h.digest("hex").slice(0, 24) };
}

/**
 * The plain (v5) dives as v0.6 stages them. Re-pinned once for v0.6 (it was 1905 frames,
 * "1e04e0ca4629ca17ed177d6e", before): the climb moved from the side ropes (where the body went
 * through the top rope) into the corner, onto the second rope (moves.ts SECOND_ROPE), and the
 * lift off the canvas now blends into the contact's instead of jumping there (and the takedowns,
 * ground-and-pound and pin around them stage harder: moves.ts). The script, the plan
 * and the show clock are untouched; only how a dive looks changed.
 */
const DIVE_GOLDEN = { frames: 1905, hex: "20badde3ee9ed2f484c2d459" };

describe("Chog Fight v0.6: a plain dive (no `top`) is pinned", () => {
  it("stages every v5 dive (each kind and outcome, both sides, a knockdown and a KO) as pinned", () => {
    const got = diveDigest(DIVES, 0);
    if (!DIVE_GOLDEN.hex) console.log("dive golden", JSON.stringify(got));
    assert.deepEqual(got, DIVE_GOLDEN);
  });
});

/* ── the ropes ────────────────────────────────────────────────────────────────────────────────── */

/** a ball in the world: a body at (x, y, z) facing `yaw` (atan2(x, z)), ball `b` of its frame */
const worldBall = (x: number, y: number, z: number, yaw: number, b: Ball) => ({ x: x + Math.sin(yaw) * b.f, y: y + b.y, z: z + Math.cos(yaw) * b.f, r: b.r });
/** the smallest gap (m) between a world ball and any of the nine ropes (back, left, right; each along its own span) */
function gapToRopes(p: { x: number; y: number; z: number; r: number }): number {
  const L = ROPE.line;
  let g = Infinity;
  for (const i of [0, 1, 2] as const) {
    const along = (a: number) => Math.min(L, Math.max(-L, a));
    // back rope (z = -L, along x), side ropes (x = ±L, along z): the nearest point on each rope's span
    const bx = along(p.x);
    g = Math.min(g, Math.hypot(p.x - bx, p.z + L, p.y - ropeY(i, bx)) - p.r - ROPE.r);
    for (const sx of [-1, 1]) {
      const bz = along(p.z);
      g = Math.min(g, Math.hypot(p.x - sx * L, p.z - bz, p.y - ropeY(i, bz)) - p.r - ROPE.r);
    }
  }
  return g;
}

describe("Chog Fight v0.6: nobody passes through the ropes", () => {
  it("the hop: a ramp and a monotone curve, set behind the rope and landed past it", () => {
    for (const p of [0.2, 0.3, 0.45]) {
      assert.equal(ramp(0, p), 0);
      assert.equal(ramp(1, p), 1);
      let last = 0;
      for (let x = 0; x <= 1; x += 0.01) {
        const v = ramp(x, p);
        assert.ok(v >= last - 1e-12 && v <= 1 + 1e-12);
        last = v;
      }
    }
    // pchip never overshoots its knots and holds a level stretch level
    const xs = [0, 0.2, 0.4, 0.6, 1];
    const ys = [0, 0, 1, 1, 0];
    for (let x = 0; x <= 1; x += 0.005) {
      const v = pchip(xs, ys, x);
      assert.ok(v >= -1e-12 && v <= 1 + 1e-12, `pchip ${x}: ${v}`);
      if (x <= 0.2) assert.ok(Math.abs(v) < 1e-12);
      if (x >= 0.4 && x <= 0.6) assert.ok(Math.abs(v - 1) < 1e-12);
    }
    for (const spec of [CHOG_HOP, CREW_HOP]) {
      const a = ropeHop(0, spec);
      const b = ropeHop(1, spec);
      assert.ok(Math.abs(a.d + spec.from) < 1e-12 && Math.abs(b.d - spec.to) < 1e-12);
      assert.ok(a.h === 0 && b.h === 0 && a.k === 0 && Math.abs(b.k - 1) < 1e-12);
      let top = 0;
      for (let u = 0; u <= 1; u += 0.002) top = Math.max(top, ropeHop(u, spec).h);
      assert.ok(top >= spec.peak * 0.99, "it gets up there");
    }
  });

  it("the ring walk: each fighter hops the back rope from the top step, clear of every rope at every scale", () => {
    for (const s of [0, 1] as const)
      for (const scale of [0.94, 1, 1.06]) {
        let worst = Infinity;
        let lastY: number | null = null;
        for (let t = WALK.climb[0]; t <= WALK.toPose[1]; t += 4) {
          const w = walkerAt(s, t);
          const h = w.vault;
          const y = w.at.y + (h ? h.h : 0);
          const balls = h ? (() => {
            const v = vaultPose(h, y, ropeY(2, w.at.x), scale);
            return chogBalls(scale, { tuck: h.tuck, lean: v.lean, sq: v.sq, legPitch: v.legPitch });
          })() : chogBalls(scale);
          for (const b of balls) worst = Math.min(worst, gapToRopes(worldBall(w.at.x, y, w.at.z, w.yaw, b)));
          // the feet rise and fall smoothly (no pops at the leg's ends)
          if (lastY !== null) assert.ok(Math.abs(y - lastY) / 0.004 < 7, `side ${s} t ${t}: the body jumps ${(Math.abs(y - lastY) / 0.004).toFixed(2)} m/s`);
          lastY = y;
          if (t >= WALK.ropes[0] && t < WALK.ropes[1]) assert.ok(h, "over the rope in the rope leg");
          else assert.equal(h, null);
        }
        assert.ok(worst > 0.004, `side ${s} scale ${scale}: ${worst.toFixed(4)} m from a rope`);
      }
    // the take-off is on the top step (under the canvas: STEPS.top), the landing on the canvas
    for (const s of [0, 1] as const) {
      const a = walkerAt(s, WALK.ropes[0] + 1);
      const b = walkerAt(s, WALK.ropes[1] - 1);
      assert.ok(Math.abs(a.at.y - STEPS.top) < 1e-3 && a.at.z < STEPS.z1 && a.at.z > STEPS.z0 + 2 * (STEPS.z1 - STEPS.z0) / STEPS.n);
      assert.ok(Math.abs(b.at.y) < 1e-3 && b.at.z > -ROPE.line);
    }
  });

  it("the corner: the cornerman hops the side rope in and out between rounds, clear of every rope", () => {
    const plan = fightPlan(DIVES);
    let hopped = 0;
    for (let ms = 0; ms < plan.total; ms += 4) {
      const f = fightFrame(DIVES, ms);
      if (f.phase !== "break") continue;
      for (const side of [0, 1] as const) {
        const c = cornerAt(f, null, side);
        const m = crewAt(side, 0, c, ms / 1000);
        if (m.y > 0.3) hopped++;
        for (const b of crewBalls(m.lean)) {
          const g = gapToRopes(worldBall(m.x, m.y, m.z, m.yaw, b));
          assert.ok(g > 0.004, `side ${side} ms ${ms}: ${g.toFixed(4)} m from a rope (crew ${c.crew.toFixed(3)})`);
        }
      }
    }
    assert.ok(hopped > 0, "it went over the top");
  });
});

/* ── off the top rope ─────────────────────────────────────────────────────────────────────────── */

describe("Chog Fight v0.6: off the top rope (`top`)", () => {
  const KINDS: Fly[] = ["elbow", "crossbody", "knee"];
  const OUTS: Out[] = ["hit", "block", "dodge", "miss"];
  const DEC: FightEndV3 = { how: "decision", cards: [[10, 9], [10, 9], [9, 10]], split: true };
  const topScript = (by: number, kind: Fly, out: Out, d: number) => script([rd([circle(900), fly(by, kind, out, { top: true }, d), circle(2400)])], [], DEC);
  const sample = (s: FightScriptV3, ms: number) => {
    const poses: [Pose, Pose] = [new Pose(), new Pose()];
    const sm = showPosesV3(poses, fightPlan(s), 0, ms, ms / 1000, -1, false, QUIRKS);
    return { poses, place: sm.place as Place };
  };
  const posture = (p: Pose) => [...POSE_KEYS.map((k) => p[k]), ...ARM_KEYS.flatMap((k) => [p.aN[k], p.aF[k]])];

  it("fits the climb, the perch and the leap inside the event's own beat, for every d, kind, outcome and corner", () => {
    for (const d of [3400, 3800, 4200])
      for (const by of [0, 1])
        for (const kind of KINDS)
          for (const out of OUTS) {
            const s = topScript(by, kind, out, d);
            const e = fightPlan(s).events[1];
            assert.ok(e.k === "flying" && e.top);
            const pre = e.hit - e.start;
            const at = (f: number) => e.start + Math.round(pre * f);
            const sg = by === 0 ? 1 : -1;
            // perched (through the turn and the pose): on its own corner's top rope, its spot fully in charge
            for (const f of [TOP_ROPE.turn[0] + 0.01, (TOP_ROPE.turn[1] + TOP_ROPE.pose[0]) / 2, TOP_ROPE.pose[1] - 0.01]) {
              const { place } = sample(s, at(f));
              const sp = place.spot[by];
              assert.ok(sp && sp.k > 0.999, `${d} ${by} ${kind} ${out} ${f}: on the spot`);
              assert.ok(Math.abs(sp.x - -sg * (ROPE.line - TOP_ROPE.perch)) < 1e-9 && Math.abs(sp.z - -(ROPE.line - TOP_ROPE.perch)) < 1e-9);
              assert.ok(Math.abs(place.lift[by] - TOP_ROPE.perchY) < 0.11, `up on the rope: ${place.lift[by]}`);
              assert.equal(place.spot[1 - by], null);
            }
            // seamless into the contact: the last frames before it run into the contact's own pose and place
            const a = sample(s, e.hit - 1);
            const b = sample(s, e.hit);
            const pa = posture(a.poses[by]);
            const pb = posture(b.poses[by]);
            for (let i = 0; i < pa.length; i++) assert.ok(Math.abs(pa[i] - pb[i]) < 0.03, `${d} ${by} ${kind} ${out}: pose key ${i} jumps ${pa[i]} → ${pb[i]}`);
            assert.ok(Math.abs(a.place.lift[by] - b.place.lift[by]) < 0.02);
            assert.ok(!a.place.spot[by] || a.place.spot[by]!.k < 0.01, "the spot has handed back by the contact");
            // and after it, exactly the plain dive's landing
            const plain = script([rd([circle(900), fly(by, kind, out, {}, d), circle(2400)])], [], DEC);
            for (const ms of [e.hit, e.hit + 300, e.hit + 900, e.end - 1]) {
              const x = sample(s, ms);
              const y = sample(plain, ms);
              assert.deepEqual(posture(x.poses[by]), posture(y.poses[by]), `${d} ${by} ${kind} ${out} +${ms - e.hit}: the landing is the plain dive's`);
              assert.deepEqual([x.place.lift, x.place.shift, x.place.mount], [y.place.lift, y.place.shift, y.place.mount]);
            }
          }
  });

  it("climbs clear of the ropes and the post: a ball model swept through the run, the spring and the perch (the top rope and the second)", () => {
    const L = ROPE.line;
    const cases: [RopeDive, (by: number) => FightScriptV3][] = [
      [TOP_ROPE, (by) => topScript(by, "elbow", "hit", 3400)],
      [SECOND_ROPE, (by) => script([rd([circle(900), fly(by, "elbow", "hit", {}, 2200), circle(2400)])], [], DEC)],
    ];
    for (const [T, make] of cases)
    for (const by of [0, 1])
      for (const scale of [0.94, 1, 1.06]) {
        const s = make(by);
        const e = fightPlan(s).events[1];
        const sg = by === 0 ? 1 : -1;
        let worst = Infinity;
        let worstPost = Infinity;
        for (let ms = e.start; ms < e.start + (e.hit - e.start) * T.leap[0]; ms += 5) {
          const { poses, place } = sample(s, ms);
          const sp = place.spot[by];
          if (!sp || sp.k < 0.999) continue;
          const p = poses[by];
          const y = place.lift[by];
          // the legs out to the sides are out of the way of the ropes ahead and behind (the straddle: tuck)
          const balls = chogBalls(scale, { tuck: Math.min(1, p.legSpread / T.straddle), lean: p.lean, sq: p.sq });
          for (const b of balls) {
            const w = worldBall(sp.x, y, sp.z, sp.yaw, b);
            worst = Math.min(worst, gapToRopes(w));
            worstPost = Math.min(worstPost, Math.hypot(w.x - -sg * L, w.y - ROPE.finialY, w.z + L) - w.r - ROPE.finialR);
          }
        }
        assert.ok(worst > 0.004, `${T === TOP_ROPE ? "top" : "second"} rope, corner ${by} scale ${scale}: ${worst.toFixed(4)} m from a rope`);
        assert.ok(worstPost > 0.004, `${T === TOP_ROPE ? "top" : "second"} rope, corner ${by} scale ${scale}: ${worstPost.toFixed(4)} m from the post`);
      }
  });

  it("a plain dive climbs its own corner onto the second rope, stands there, and runs into its contact without a jump", () => {
    for (const d of [2200, 2400, 2600])
      for (const by of [0, 1])
        for (const kind of KINDS)
          for (const out of OUTS) {
            const s = script([rd([circle(900), fly(by, kind, out, {}, d), circle(2400)])], [], DEC);
            const e = fightPlan(s).events[1];
            assert.ok(e.k === "flying" && !e.top);
            const pre = e.hit - e.start;
            const sg = by === 0 ? 1 : -1;
            const { place } = sample(s, e.start + Math.round(pre * (SECOND_ROPE.pose[0] + SECOND_ROPE.pose[1]) / 2));
            const sp = place.spot[by];
            assert.ok(sp && sp.k > 0.999, `${d} ${by} ${kind} ${out}: perched`);
            assert.ok(Math.abs(sp.x - -sg * (ROPE.line - SECOND_ROPE.perch)) < 1e-9 && Math.abs(sp.z - -(ROPE.line - SECOND_ROPE.perch)) < 1e-9);
            assert.ok(Math.abs(place.lift[by] - SECOND_ROPE.perchY) < 0.11, `up on the second rope: ${place.lift[by]}`);
            // seamless into the contact (the lift off the canvas included: it used to jump there)
            const a = sample(s, e.hit - 1);
            const b = sample(s, e.hit);
            const pa = posture(a.poses[by]);
            const pb = posture(b.poses[by]);
            for (let i = 0; i < pa.length; i++) assert.ok(Math.abs(pa[i] - pb[i]) < 0.03, `${d} ${by} ${kind} ${out}: pose key ${i} jumps ${pa[i]} → ${pb[i]}`);
            assert.ok(Math.abs(a.place.lift[by] - b.place.lift[by]) < 0.02);
            assert.ok(!a.place.spot[by] || a.place.spot[by]!.k < 0.01, "the spot has handed back by the contact");
          }
  });
  it("springs at the clock's `corner` and leaps at its `perch` (the rope-climb and top-leap sounds, the flat show)", () => {
    assert.equal(TOP_ROPE.spring[0], ROPE_CLOCK.corner);
    assert.equal(TOP_ROPE.leap[0], ROPE_CLOCK.perch);
    for (const k of ["run", "set", "spring", "turn", "pose", "leap"] as const) assert.ok(TOP_ROPE[k][0] < TOP_ROPE[k][1], k);
    assert.equal(TOP_ROPE.run[1], TOP_ROPE.set[0]);
    assert.equal(TOP_ROPE.set[1], TOP_ROPE.spring[0]);
    assert.equal(TOP_ROPE.spring[1], TOP_ROPE.turn[0]);
    assert.equal(TOP_ROPE.turn[1], TOP_ROPE.pose[0]);
    assert.equal(TOP_ROPE.pose[1], TOP_ROPE.leap[0]);
  });

  it("stages the engine's own v6 fights: every top-rope move perches on its own corner and hands back to the fight line at the contact", () => {
    const bytes = (t: string) => new Uint8Array(createHash("sha256").update(t).digest());
    let seen = 0;
    for (let i = 0; i < 60 && seen < 12; i++) {
      const s = fightScriptV6(bytes(`chog-top-rope:v6:${i}`), i % 2, ["high-flyer", "high-flyer"]);
      const plan = fightPlan(s);
      assert.ok(plan.v3, "a v6 plan stages through the v3 path");
      const winner = i % 2;
      for (const e of plan.events) {
        if (e.k !== "flying" || !e.top) continue;
        seen++;
        const by = e.by;
        const sg = by === 0 ? 1 : -1;
        const mid = e.start + Math.round((e.hit - e.start) * ((TOP_ROPE.turn[1] + TOP_ROPE.pose[0]) / 2));
        const poses: [Pose, Pose] = [new Pose(), new Pose()];
        const sm = showPosesV3(poses, plan, winner, mid, mid / 1000, -1, false, QUIRKS);
        const sp = (sm.place as Place).spot[by];
        assert.ok(sp && sp.k > 0.999, `fight ${i}: perched`);
        assert.ok(Math.abs(sp.x - -sg * (ROPE.line - TOP_ROPE.perch)) < 1e-9 && Math.abs(sp.z - -(ROPE.line - TOP_ROPE.perch)) < 1e-9, `fight ${i}: on its own corner`);
        const after = showPosesV3([new Pose(), new Pose()], plan, winner, e.hit + 1, (e.hit + 1) / 1000, -1, false, QUIRKS);
        assert.equal((after.place as Place).spot[by], null, `fight ${i}: back on the fight line after the contact`);
      }
    }
    assert.ok(seen >= 12, `only ${seen} top-rope moves in 60 high-flyer fights`);
  });
});
