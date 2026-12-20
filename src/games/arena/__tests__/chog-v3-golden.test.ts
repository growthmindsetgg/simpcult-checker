/**
 * Chog Fight v3 must leave every v2 fight (Chog rounds before the cutover, replays) and every
 * Moncock fight exactly as it was. Moncock draws from the shared staging, camera, shake and
 * stamina (ui/three/fight/**); Chog v2 from those plus the Chog poses, the referee, the corners and
 * the medal. This pins a digest of what those pure functions return over whole v2 shows, taken
 * before v3 was built: any change to a v2 show changes the digest.
 *
 * Only the functions' own outputs are hashed (never whole frames), so fields the show clock adds
 * for v3 don't move it. If a v2 change is ever intended, re-pin with the printed value.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript } from "../engine";
import { fightFrame, fightPlan } from "../ui/timeline";
import { shotAt, stagingAt, traumaAt } from "../ui/three/fight/director";
import { staminaAt } from "../ui/three/fight/stamina";
import { lookFor } from "../ui/three/looks";
import { Pose, showPoses } from "../ui/three/chog/pose";
import { STANCE_X } from "../ui/three/chog/palette";
import { awardAt, cornerAt, refereeAt, type Body } from "../ui/three/chog/ringside";

const bytesOf = (tag: string, i: number) => new Uint8Array(createHash("sha256").update(`chog-v3-golden:${tag}:${i}`).digest());

/** the torso and head on the floor plane from a pose (as chog-ringside.test.ts) */
function bodyOf(side: 0 | 1, p: Pose): Body {
  const sg = side === 0 ? 1 : -1;
  const home = side === 0 ? -STANCE_X : STANCE_X;
  const yaw0 = side === 0 ? Math.PI / 2 : -Math.PI / 2;
  const world = (y: number) => {
    let x = sg * p.back;
    let yy = p.lift + y;
    let z = p.fwd;
    const c = Math.cos(-p.fall);
    const s = Math.sin(-p.fall);
    const y1 = yy * c - z * s;
    z = yy * s + z * c;
    yy = y1;
    const cy = Math.cos(sg * p.fallYaw);
    const sy = Math.sin(sg * p.fallYaw);
    const x2 = x * cy + z * sy;
    z = -x * sy + z * cy;
    x = x2;
    const cr = Math.cos(yaw0);
    const sr = Math.sin(yaw0);
    return { x: home + x * cr + z * sr, z: -x * sr + z * cr };
  };
  const t = world(0.55);
  const h = world(1.02);
  return { x: t.x, z: t.z, hx: h.x, hz: h.z };
}

const POSE_KEYS = ["fwd", "back", "lift", "turn", "lean", "tilt", "sq", "hp", "hy", "hr", "look", "lN", "lF", "lNs", "lFs", "legSpread", "fall", "fallYaw", "fallLift", "eyes", "hit"] as const;
const ARM_KEYS = ["pitch", "inward", "spread", "reach"] as const;

/** a digest of the shared staging (Moncock and Chog) and of the Chog-only poses and officials */
function digests(n: number, step: number) {
  const shared = createHash("sha256");
  const chog = createHash("sha256");
  const num = (h: ReturnType<typeof createHash>, x: number) => h.update(`${Number.isFinite(x) ? Math.round(x * 1e5) : String(x)},`);
  const quirks = [lookFor("chog-iron").quirk, lookFor("chog-sugar").quirk] as const;
  for (let i = 0; i < n; i++) {
    const winner = i % 2;
    const s = fightScript(bytesOf("fight", i), winner);
    const plan = fightPlan(s);
    const poses: [Pose, Pose] = [new Pose(), new Pose()];
    for (let ms = 0; ms < plan.total + 1200; ms += step) {
      const f = fightFrame(s, ms);
      const st = stagingAt(plan, f, ms);
      for (const x of [st.ev?.i ?? -1, st.u, st.corner, st.close, ...st.neutral, ...st.down, ...st.rise, ...st.tired]) num(shared, x);
      const sh = shotAt(plan, f, ms, winner);
      shared.update(sh.kind);
      for (const x of [sh.focus, sh.since, sh.side, sh.key, traumaAt(plan, ms), ...staminaAt(plan, ms)]) num(shared, x);

      const poseMs = f.replay ? f.replay.ms : ms;
      const sample = showPoses(poses, plan, winner, poseMs, ms / 1000, i % 3 === 0 ? winner : -1, i % 4 === 1, quirks);
      num(chog, sample.w);
      for (const p of poses) {
        for (const k of POSE_KEYS) num(chog, p[k]);
        for (const k of ARM_KEYS) {
          num(chog, p.aN[k]);
          num(chog, p.aF[k]);
        }
        num(chog, p.face);
      }
      const bodies: [Body, Body] = [bodyOf(0, poses[0]), bodyOf(1, poses[1])];
      const ref = refereeAt(plan, sample.frame, poseMs, winner, bodies);
      for (const v of Object.values(ref)) num(chog, v as number);
      for (const side of [0, 1] as const) {
        for (const v of Object.values(cornerAt(sample.frame, null, side))) num(chog, v);
        num(chog, awardAt(side, winner, f));
      }
    }
  }
  return { shared: shared.digest("hex").slice(0, 24), chog: chog.digest("hex").slice(0, 24) };
}

/** pinned before Chog Fight v3 (20 fights, every 37 ms) */
const GOLDEN = { shared: "0bf9c6cd9c3b464177b75a08", chog: "876768240be3a8d7012b9f4d" };

describe("Chog Fight v3: v2 fights and Moncock are untouched", () => {
  it("the shared staging, camera, shake and stamina, and the Chog v2 poses and officials, match the v2 digest", () => {
    const d = digests(20, 37);
    if (!GOLDEN.shared) console.log("golden", JSON.stringify(d));
    assert.equal(d.shared, GOLDEN.shared, "the shared fight staging changed for a v2 fight (Moncock and Chog v2 read it)");
    assert.equal(d.chog, GOLDEN.chog, "a Chog v2 pose, the referee, the corners or the medal changed");
  });
});
