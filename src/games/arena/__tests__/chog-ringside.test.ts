import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript } from "../engine";
import { ARENA_GAMES } from "../config";
import { FIGHT, fightFrame, fightPlan } from "../ui/timeline";
import { stagingAt } from "../ui/three/fight/director";
import { CHOG_AWARDS, CHOG_GEAR, lookFor } from "../ui/three/looks";
import { Pose, showPoses } from "../ui/three/chog/pose";
import { STANCE_X } from "../ui/three/chog/palette";
import { AWARD, MEDAL_AT, REF, cornerAt, crewAt, awardAt, refClearance, refereeAt, type Body } from "../ui/three/chog/ringside";

const bytesOf = (tag: string, i: number) => new Uint8Array(createHash("sha256").update(`chog-ringside:${tag}:${i}`).digest());

/**
 * Where a fighter's torso and head are on the floor plane, from its pose: the rig's transform tree
 * (root at its stance and facing › fall › base) without the small lean and tilt, and the slide that
 * keeps a falling chog's head inside the ropes (rig.ts keepInside).
 */
function bodyOf(side: 0 | 1, p: Pose): Body {
  const sg = side === 0 ? 1 : -1;
  const home = side === 0 ? -STANCE_X : STANCE_X;
  const yaw0 = side === 0 ? Math.PI / 2 : -Math.PI / 2;
  const fallYaw = sg * p.fallYaw;
  const world = (y: number) => {
    // base frame point on the body's axis
    let x = sg * p.back;
    let yy = p.lift + y;
    let z = p.fwd;
    // fall: Rx(-fall) then Ry(fallYaw)
    const c = Math.cos(-p.fall);
    const s = Math.sin(-p.fall);
    const y1 = yy * c - z * s;
    const z1 = yy * s + z * c;
    yy = y1;
    z = z1;
    const cy = Math.cos(fallYaw);
    const sy = Math.sin(fallYaw);
    const x2 = x * cy + z * sy;
    const z2 = -x * sy + z * cy;
    x = x2;
    z = z2;
    // root facing
    const cr = Math.cos(yaw0);
    const sr = Math.sin(yaw0);
    return { x: home + x * cr + z * sr, z: -x * sr + z * cr };
  };
  const t = world(0.55);
  const h = world(1.02);
  // keepInside: slide in so the head lands inside the ropes
  const k = Math.min(1, Math.max(0, p.fall / 0.9));
  const over = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - 1.02);
  const dx = -over(h.x) * k;
  const dz = -over(h.z) * k;
  return { x: t.x + dx, z: t.z + dz, hx: h.x + dx, hz: h.z + dz };
}

const fights = Array.from({ length: 24 }, (_, i) => ({ s: fightScript(bytesOf("fight", i), i % 2), winner: i % 2 }));

/** the referee through a whole show, sampled like the world draws it (the replay at its earlier clock) */
function* refShow(s: (typeof fights)[number]["s"], winner: number, step: number) {
  const plan = fightPlan(s);
  const poses: [Pose, Pose] = [new Pose(), new Pose()];
  for (let ms = 0; ms < plan.total + 1500; ms += step) {
    const real = fightFrame(s, ms);
    const poseMs = real.replay ? real.replay.ms : ms;
    showPoses(poses, plan, winner, poseMs, ms / 1000, -1);
    const bodies: [Body, Body] = [bodyOf(0, poses[0]), bodyOf(1, poses[1])];
    const f = fightFrame(s, Math.max(0, poseMs));
    yield { ms, poseMs, real, bodies, ref: refereeAt(plan, f, poseMs, winner, bodies) };
  }
}

describe("Chog Fight: the referee", () => {
  it("keeps clear of both fighters (bodies on the canvas included) and stays inside the ropes", () => {
    for (const { s, winner } of fights) {
      for (const { ms, ref, bodies } of refShow(s, winner, 40)) {
        for (const b of bodies) {
          const d = refClearance(ref.x, ref.z, b);
          assert.ok(d >= REF.gap - 1e-6, `ms ${ms}: ref ${d.toFixed(3)} m from a fighter (${ref.x.toFixed(2)}, ${ref.z.toFixed(2)})`);
        }
        assert.ok(Math.abs(ref.x) <= REF.bound + 1e-9 && Math.abs(ref.z) <= REF.bound + 1e-9, `ms ${ms}: outside the ropes`);
        assert.ok(Number.isFinite(ref.yaw));
      }
    }
  });

  it("never teleports: he walks (outside the replay's cut in and out)", () => {
    for (const { s, winner } of fights.slice(0, 12)) {
      let last: { x: number; z: number; poseMs: number } | null = null;
      for (const { ref, poseMs, ms } of refShow(s, winner, 16)) {
        if (last && Math.abs(poseMs - last.poseMs - 16) < 1) {
          const v = Math.hypot(ref.x - last.x, ref.z - last.z) / 0.016;
          assert.ok(v < 3, `ms ${ms}: ${v.toFixed(2)} m/s`);
        }
        last = { x: ref.x, z: ref.z, poseMs };
      }
    }
  });

  it("stands behind the action (the camera's side stays clear) except to raise the winner's hand", () => {
    for (const { s, winner } of fights) {
      const plan = fightPlan(s);
      for (const { ms, ref, real } of refShow(s, winner, 200)) {
        if (real.phase === "ko" && real.koMs >= AWARD.resultMs) continue;
        if (ms < plan.roundStart[0]) continue;
        assert.ok(ref.z < -0.2, `ms ${ms}: ref at z ${ref.z.toFixed(2)}`);
      }
    }
  });

  it("counts over every knockdown and the KO, waves it off, then raises the winner's hand", () => {
    for (const { s, winner } of fights.slice(0, 8)) {
      const plan = fightPlan(s);
      let counted = 0;
      let waved = false;
      let raised = false;
      for (const { ref, real } of refShow(s, winner, 50)) {
        if (ref.beat > 0.8) counted++;
        if (ref.wave > 0.9) waved = true;
        if (real.phase === "ko" && real.koPart === "celebrate" && ref.raise > 0.9) raised = true;
      }
      const downs = plan.events.filter((e) => e.k === "down").length;
      assert.ok(counted >= downs + 1, `counted ${counted} beats for ${downs} knockdowns and the KO`);
      assert.ok(waved && raised);
    }
  });
});

describe("Chog Fight: the medal", () => {
  it("is never worn in the ring: no fighter's gear is an award", () => {
    for (const g of CHOG_GEAR) assert.ok(!(CHOG_AWARDS as readonly string[]).includes(g));
    const ids = [...ARENA_GAMES["chog-fight"].roster.map((c) => c.id), ...Array.from({ length: 400 }, (_, i) => `staked-${i}-${(i * 2654435761) >>> 0}`)];
    for (const id of ids) assert.ok(!(CHOG_AWARDS as readonly string[]).includes(lookFor(id).chog), `${id} wears ${lookFor(id).chog}`);
  });

  it("goes on the winner only, after the result is announced, and stays on", () => {
    for (const { s, winner } of fights) {
      const plan = fightPlan(s);
      for (let ms = 0; ms < plan.total + 8000; ms += 25) {
        const real = fightFrame(s, ms);
        const into = ms - plan.koStart;
        assert.equal(awardAt(1 - winner, winner, real), 0, "the loser never gets one");
        const a = awardAt(winner, winner, real);
        if (into < MEDAL_AT) assert.equal(a, 0, `ms ${ms}: medal before the result`);
        // the result card is up (the celebration) before the medal comes
        if (a > 0) assert.equal(real.koPart, "celebrate");
        if (into >= MEDAL_AT + AWARD.dropMs) assert.equal(a, 1);
      }
      assert.equal(awardAt(winner, winner, null), 0, "betting: no round, no medal");
      assert.ok(MEDAL_AT > FIGHT.countMs + FIGHT.replayMs);
    }
  });

  it("leaves Moncock's looks exactly as they were", () => {
    // pinned from the looks before the Chog gear change (hashed ids draw the same values)
    assert.equal(lookFor("cock-baron").cock, "chain");
    assert.equal(lookFor("cock-thunder").cock, "spurBands");
    const a = lookFor("staked-0xabc");
    assert.equal(a.cock, "neckerchief");
    assert.equal(a.comb, 0.9053085918538273);
    assert.equal(a.quirk.bob, 1.2607585609890521);
    assert.equal(a.hue, -16.411262434907258);
    const b = lookFor("cock-new-bird");
    assert.equal(b.cock, "tailFlare");
    assert.equal(b.comb, 1.2436053078388796);
    assert.equal(b.quirk.tilt, 0.025405265507288277);
    assert.equal(b.scale, 0.9550602431874722);
  });
});

describe("Chog Fight: the corners", () => {
  it("bring the stool and the crew in only while the fighter is in the corner, and clear the ring before the bell", () => {
    for (const { s } of fights.slice(0, 6)) {
      const plan = fightPlan(s);
      for (let ms = 0; ms < plan.total; ms += 20) {
        const f = fightFrame(s, ms);
        const c = cornerAt(f, null, 0);
        if (f.phase !== "break") {
          assert.deepEqual([c.stool, c.sit, c.crew], [0, 0, 0], `ms ${ms}`);
          continue;
        }
        const st = stagingAt(plan, f, ms);
        if (c.sit > 0) assert.ok(st.corner > 0.97, `sitting at corner ${st.corner}`);
        if (c.sit > 0) assert.ok(c.stool > 0.99, "a stool under it");
        if (f.breakT >= 0.88) assert.deepEqual([c.stool, c.crew], [0, 0], "out by the bell");
        for (const side of [0, 1] as const)
          for (const i of [0, 1] as const) {
            const m = crewAt(side, i, c, ms / 1000);
            // in the ring the one who comes in stays inside the ropes; the other leans in from the apron
            if (i === 0 && c.crew > 0.99) assert.ok(Math.abs(m.x) < 1.4 && Math.abs(m.z) < 1.4);
            assert.ok(Number.isFinite(m.x + m.y + m.z + m.yaw));
          }
      }
    }
  });
});
