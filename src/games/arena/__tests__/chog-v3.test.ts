/**
 * Chog Fight v3 (script v5) in the 3D scene: hand-built fights for each ending and every new move,
 * played through the pure staging (chog/moves.ts poses, chog/v3.ts referee, camera, lights, medal).
 *
 *  - a decision gives nothing away before the raise: the same fight scored the other way (the cards
 *    and the winner swapped) stages identically, frame for frame, until the hand goes up;
 *  - the referee's palm hits the canvas exactly on each number of a pin count, and only `count` times;
 *  - the poses stay finite and continuous, the bodies inside the ropes;
 *  - the medal, the winner card's gate and the spots follow the official end only.
 * (v2 fights and Moncock are pinned by chog-v3-golden.test.ts.)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { PIN_COUNT, fightScript, fightScriptV3, pinBeatMs, type FightEndV3, type FightEventV3, type FightRoundV3, type FightScriptV3 } from "../engine";
import { FIGHT_V3, cardLabel, decisionWinner, eventIndexAt, fightFrame, fightPlan, methodOf } from "../ui/timeline";
import { lookFor } from "../ui/three/looks";
import { Pose } from "../ui/three/chog/pose";
import { showPosesV3, type Place } from "../ui/three/chog/moves";
import { STANCE_X } from "../ui/three/chog/palette";
import type { Body } from "../ui/three/chog/ringside";
import { cornerAt } from "../ui/three/chog/ringside";
import { DECISION, DECISION_MEDAL_AT, PIN_MEDAL_AT, awardV3, breakCountdown, decisionStage, hushOf, lightsV3, refereeV3, shotV3, shown, slapHand, slapTimes, traumaV3 } from "../ui/three/chog/v3";

/* ── fixtures ─────────────────────────────────────────────────────────────────────────────────── */

type Beat = FightEventV3;
/** a round from its beats back to back (the `at`s are filled in); `pad` to a full 25 s round */
function rd(beats: Beat[], pad = false): FightRoundV3 {
  let at = 0;
  const events = beats.map((b) => {
    const e = { ...b, at } as FightEventV3;
    at += b.d;
    return e;
  });
  if (pad && at < FIGHT_V3.roundMs) {
    events.push({ k: "circle", at, d: FIGHT_V3.roundMs - at });
    at = FIGHT_V3.roundMs;
  }
  return { ms: at, events };
}
const circle = (d: number): Beat => ({ k: "circle", at: 0, d });
const jab = (by: number, out: "hit" | "block" | "dodge" | "miss" = "hit", dmg = 5): Beat => ({ k: "strike", at: 0, d: 800, by, kind: "jab", out, dmg });
const hook = (by: number, dmg = 11): Beat => ({ k: "strike", at: 0, d: 1000, by, kind: "hook", out: "hit", dmg });
const td = (by: number, kind: "double-leg" | "suplex" | "slam" | "clothesline" | "spear", out: "hit" | "stuffed" = "hit", dmg = 10): Beat => ({ k: "takedown", at: 0, d: 1800, by, kind, out, dmg: out === "hit" ? dmg : 0 });
const gnp = (by: number, n = 3, dmg = 6): Beat => ({ k: "ground", at: 0, d: 1600, by, dmg, n });
const pin = (by: number, count: 1 | 2 | 3): Beat => ({ k: "pin", at: 0, d: pinBeatMs(count), by, count });
const fly = (by: number, kind: "elbow" | "crossbody" | "knee", out: "hit" | "block" | "dodge" | "miss" = "hit", extra: { down?: true; ko?: true } = {}): Beat => ({ k: "flying", at: 0, d: 2400, by, kind, out, dmg: out === "hit" ? 12 : 0, ...extra });

const script = (rounds: FightRoundV3[], breaks: number[], end: FightEndV3): FightScriptV3 => ({ kind: "fight", v: 5, story: "seesaw", rounds, breaks, end, hp: [70, 40], blows: [] });

/** a pin in round 2: every takedown, ground-and-pound, kick-outs at 1 and 2, a stuffed shoot, dives */
const PIN_FIGHT = script(
  [
    rd([circle(1000), hook(0), td(0, "suplex"), gnp(0), pin(0, 1), circle(900), td(1, "double-leg", "stuffed"), circle(800), fly(1, "knee"), circle(1000), td(0, "clothesline"), circle(900), td(1, "slam", "stuffed"), circle(700), td(0, "spear", "stuffed"), circle(900)]),
    rd([circle(900), fly(1, "crossbody", "dodge"), circle(900), td(0, "spear"), pin(0, 2), circle(900), fly(0, "elbow", "block"), circle(800), fly(1, "elbow", "miss"), circle(800), td(0, "slam", "hit", 14), pin(0, 3)]),
  ],
  [6200],
  { how: "pin", round: 2 },
);

/** the same fight up to the last pin, but it is a near fall: kicked out at two, and pinned later */
const NEAR_FALL = script(
  [
    PIN_FIGHT.rounds[0],
    rd([circle(900), fly(1, "crossbody", "dodge"), circle(900), td(0, "spear"), pin(0, 2), circle(900), fly(0, "elbow", "block"), circle(800), fly(1, "elbow", "miss"), circle(800), td(0, "slam", "hit", 14), pin(0, 2), circle(1200), td(0, "suplex"), pin(0, 3)]),
  ],
  [6200],
  { how: "pin", round: 2 },
);

/** a split decision for fighter 0 (cards 1 and 3), the final bell in the middle of ground-and-pound */
const CARDS: [number, number][] = [
  [29, 28],
  [28, 29],
  [30, 27],
];
const decision = (cards: [number, number][]) =>
  script(
    [
      rd([circle(1200), jab(0), jab(1, "block"), td(0, "double-leg"), gnp(0, 4), pin(0, 2), circle(1000), fly(1, "crossbody"), pin(1, 1), circle(900), hook(1)], true),
      rd([circle(1000), fly(0, "knee", "hit", { down: true }), { k: "down", at: 0, d: 3600, by: 1, count: 5 }, circle(900), td(1, "suplex"), gnp(1, 2), circle(1000)], true),
      rd([circle(800), jab(0, "dodge"), td(1, "clothesline"), circle(1200), hook(0, 12), circle(15_000), td(0, "double-leg"), gnp(0, 3, 4), circle(400)]),
    ],
    [5000, 8000],
    { how: "decision", cards, split: true },
  );
// round 3 must run its full 25 s for a decision: stretch the long circle to fit
function fitRound3(s: FightScriptV3) {
  const r = s.rounds[2];
  const short = FIGHT_V3.roundMs - r.ms;
  const k = r.events.findIndex((e) => e.k === "circle" && e.d === 15_000);
  r.events[k].d += short;
  for (let j = k + 1; j < r.events.length; j++) r.events[j].at += short;
  r.ms = FIGHT_V3.roundMs;
  return s;
}
const DEC_A = fitRound3(decision(CARDS));
const DEC_B = fitRound3(decision(CARDS.map(([a, b]) => [b, a] as [number, number])));

/** a KO off the top rope in round 2 */
const KO_FIGHT = script([rd([circle(1000), jab(0), td(1, "double-leg"), gnp(1), circle(800), hook(0)], true), rd([circle(1200), jab(1), fly(0, "elbow", "hit", { ko: true })])], [7400], { how: "ko", round: 2 });

/* ── helpers ──────────────────────────────────────────────────────────────────────────────────── */

const QUIRKS = [lookFor("chog-iron").quirk, lookFor("chog-sugar").quirk] as const;
const POSE_KEYS = ["fwd", "back", "lift", "turn", "lean", "tilt", "sq", "hp", "hy", "hr", "look", "lN", "lF", "lNs", "lFs", "legSpread", "fall", "fallYaw", "fallLift", "eyes", "hit"] as const;
const ARM_KEYS = ["pitch", "inward", "spread", "reach"] as const;

/** the torso and the head on the floor plane from a pose and its placement, with the rig's keep-inside slide */
function bodyOf(side: 0 | 1, p: Pose, place: Place): Body {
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
    return { x: home + x * cr + z * sr + sg * place.shift[side], z: -x * sr + z * cr };
  };
  const t = world(0.55);
  const h = world(1.02);
  // the rig slides a falling body in so the head lands inside (rig.ts keepInside, limit 1.02)
  const k = Math.min(1, Math.max(0, p.fall / 0.9));
  const over = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - 1.02);
  const dx = -over(h.x) * k;
  const dz = -over(h.z) * k;
  return { x: t.x + dx, z: t.z + dz, hx: h.x + dx, hz: h.z + dz };
}

/** everything the scene stages from at show ms, as numbers (poses, placement, referee, camera, lights, medal, hush) */
function stageAt(s: FightScriptV3, winner: number, ms: number, poses: [Pose, Pose]) {
  const plan = fightPlan(s);
  const real = fightFrame(s, ms);
  const poseMs = real.replay ? real.replay.ms : ms;
  const sample = showPosesV3(poses, plan, winner, poseMs, ms / 1000, -1, false, QUIRKS);
  const bodies: [Body, Body] = [bodyOf(0, poses[0], sample.place), bodyOf(1, poses[1], sample.place)];
  const ref = refereeV3(plan, sample.frame, poseMs, winner, bodies);
  const shot = shotV3(plan, real, ms, winner);
  const lights = lightsV3(plan, real, winner);
  const nums: number[] = [];
  for (const p of poses) {
    for (const k of POSE_KEYS) nums.push(p[k]);
    for (const k of ARM_KEYS) nums.push(p.aN[k], p.aF[k]);
    nums.push(p.face);
  }
  const pl = sample.place;
  nums.push(...pl.shift, ...pl.lift, pl.overlap ? 1 : 0, pl.mount ? pl.mount.by : -1, pl.mount?.k ?? 0, pl.mount?.dx ?? 0, pl.mount?.y ?? 0);
  nums.push(...(Object.values(ref.pose) as number[]), ...(Object.values(ref.extra) as number[]));
  nums.push(shot.focus, shot.since, shot.side, shot.key);
  if (lights) nums.push(lights.key, lights.house, lights.spot.x, lights.spot.i, ...lights.beams.x, lights.beams.amt, lights.pyro);
  const st = decisionStage(real, winner);
  nums.push(st.centre, st.hold, st.dim, ...st.spots, st.raise, st.winner, st.since, st.celebrate);
  nums.push(hushOf(real), awardV3(0, winner, plan, real), awardV3(1, winner, plan, real), shown(real, winner), traumaV3(plan, poseMs), breakCountdown(real));
  return { nums, kind: shot.kind, plan, real, sample, bodies, ref };
}

const hashOf = (nums: number[], extra: string) => {
  const h = createHash("sha256");
  for (const x of nums) h.update(`${Number.isFinite(x) ? Math.round(x * 1e6) : String(x)},`);
  h.update(extra);
  return h.digest("hex");
};

/**
 * plays a fight at 60 fps: asserts it stays finite and inside the ropes, and returns where the new
 * moves, the blends out of them and the new endings jump (more than 0.75 in a frame)
 */
function framesOf(name: string, s: FightScriptV3, winner: number): string[] {
  const plan = fightPlan(s);
  const poses: [Pose, Pose] = [new Pose(), new Pose()];
  let last: number[] | null = null;
  let lastReplay = false;
  let lastPm = -1;
  const jumps: string[] = [];
  for (let ms = 0; ms < plan.total + 500; ms += 16) {
    const st = stageAt(s, winner, ms, poses);
    for (const x of st.nums) assert.ok(Number.isFinite(x), `NaN at ${ms}`);
    // the replay jumps the pose clock (by design): skip its edges
    const replay = !!st.real.replay;
    const n = st.nums.slice(0, 2 * (POSE_KEYS.length + 2 * ARM_KEYS.length + 1));
    // v2's beats (strikes snap by design) are pinned by the golden test: here the new moves,
    // the blends out of them and the new endings
    const i = eventIndexAt(plan, ms);
    const e = plan.events[i];
    const prev = plan.events[i - 1];
    const isMove = (x: typeof e | undefined) => !!x && (x.k === "takedown" || x.k === "ground" || x.k === "pin" || x.k === "flying");
    const v3Beat = st.real.phase === "outro" || (st.real.phase === "fight" && (isMove(e) || (isMove(prev) && ms < e.start + 900)));
    // the contact itself recoils the one hit in a frame (pose.react, as v2's blows do), live or in
    // the replay (a pin's replay shows the move that set it up)
    const pm = st.real.replay ? st.real.replay.ms : ms;
    const pe = plan.events[eventIndexAt(plan, pm)];
    const recoil = pe && "by" in pe && (!("out" in pe) || pe.out === "hit") && lastPm < pe.hit && pm >= pe.hit ? 1 - pe.by : -1;
    if (last && replay === lastReplay && v3Beat) {
      for (let k = 0; k < n.length; k++) {
        if (Math.floor(k / 30) === recoil) continue;
        const key = k % (POSE_KEYS.length + 2 * ARM_KEYS.length + 1);
        // the face, a blink and the hit flash switch by design
        if (key === POSE_KEYS.length + 2 * ARM_KEYS.length || POSE_KEYS[key] === "eyes" || POSE_KEYS[key] === "hit") continue;
        let d = Math.abs(n[k] - last[k]);
        if (POSE_KEYS[key] === "fall") d = Math.min(d, Math.abs(d - 2 * Math.PI));
        if (d >= 0.75) jumps.push(`side ${Math.floor(k / 30)} ${key < POSE_KEYS.length ? POSE_KEYS[key] : `${key % 2 ? "aF" : "aN"}.${ARM_KEYS[(key - POSE_KEYS.length) >> 1]}`} jumps ${d.toFixed(3)} at ${ms} ms (event ${i} ${e?.k}${e && "kind" in e ? ` ${e.kind}` : ""}${e && "out" in e ? ` ${e.out}` : ""}, u ${e ? ((ms - e.start) / (e.end - e.start)).toFixed(3) : "-"})`);
      }
    }
    last = n;
    lastReplay = replay;
    lastPm = pm;
    if (jumps.length > 12) break;
    for (const b of st.bodies) {
      assert.ok(Math.abs(b.x) <= 1.46 && Math.abs(b.z) <= 1.46, `${name}: a body outside the ropes at ${ms} ms (${b.x.toFixed(2)}, ${b.z.toFixed(2)})`);
      assert.ok(Math.abs(b.hx) <= 1.5 && Math.abs(b.hz) <= 1.5, `${name}: a head over the ropes at ${ms} ms (${b.hx.toFixed(2)}, ${b.hz.toFixed(2)})`);
    }
    assert.ok(Math.abs(st.ref.pose.x) <= 1.25 && Math.abs(st.ref.pose.z) <= 1.25, `${name}: the referee outside at ${ms}`);
  }
  return jumps;
}

/* ── tests ────────────────────────────────────────────────────────────────────────────────────── */

describe("Chog Fight v3: the fixtures are what they say", () => {
  it("plays as built: the endings, the break lengths, the method", () => {
    assert.equal(fightPlan(PIN_FIGHT).end.how, "pin");
    assert.deepEqual(fightPlan(PIN_FIGHT).breakMs, [6200]);
    assert.deepEqual(fightPlan(DEC_A).breakMs, [5000, 8000]);
    assert.equal(DEC_A.rounds[2].ms, FIGHT_V3.roundMs);
    assert.equal(decisionWinner(CARDS), 0);
    assert.equal(decisionWinner(DEC_B.end.how === "decision" ? DEC_B.end.cards : []), 1);
    assert.match(methodOf(PIN_FIGHT) ?? "", /^PIN · R2 /);
    assert.match(methodOf(KO_FIGHT) ?? "", /^KO · R2 /);
    assert.equal(methodOf(DEC_A), "RED BY SPLIT DECISION · 29-28 28-29 30-27");
    assert.equal(cardLabel([28, 29]), "28 RED – 29 BLUE");
  });
});

describe("Chog Fight v3: before the raise only the judges' cards say who is ahead", () => {
  it("the same fight scored the other way stages identically until the hand goes up, then differently", () => {
    const pa: [Pose, Pose] = [new Pose(), new Pose()];
    const pb: [Pose, Pose] = [new Pose(), new Pose()];
    const plan = fightPlan(DEC_A);
    const raise = plan.koStart + FIGHT_V3.decision.raiseAt;
    assert.equal(fightPlan(DEC_B).koStart, plan.koStart);
    let frames = 0;
    for (let ms = 0; ms < raise; ms += 16) {
      const a = stageAt(DEC_A, 0, ms, pa);
      const b = stageAt(DEC_B, 1, ms, pb);
      // the cards themselves name the corners (owner, 2026-12-23: "28 RED – 29 BLUE"); everything else on
      // stage (poses, camera, lights, crowd) must still not lean to a side, so compare them high–low
      const cards = (s: FightScriptV3, f: typeof a.real) => (s.end.how === "decision" && f.outro ? s.end.cards.slice(0, f.outro.cardsShown).map(([x, y]) => `${Math.max(x, y)}-${Math.min(x, y)}`).join("|") + (f.outro.split ? "S" : "") : "");
      const ha = hashOf(a.nums, `${a.kind}${cards(DEC_A, a.real)}${a.real.end ? "E" : ""}`);
      const hb = hashOf(b.nums, `${b.kind}${cards(DEC_B, b.real)}${b.real.end ? "E" : ""}`);
      if (ha !== hb) {
        const at = a.nums.findIndex((x, k) => x !== b.nums[k]);
        assert.fail(`the decision leaks at ${ms} ms (outro ${a.real.koMs} ms, ${a.real.outro?.phase ?? a.real.phase}): value #${at} ${a.nums[at]} vs ${b.nums[at]}`);
      }
      assert.equal(shown(a.real, 0), -1, "the winner is gated until the raise");
      frames++;
    }
    assert.ok(frames > 5000);
    // and the raise itself does pick the winner out
    const a = stageAt(DEC_A, 0, raise + 700, pa);
    const b = stageAt(DEC_B, 1, raise + 700, pb);
    assert.notEqual(hashOf(a.nums, ""), hashOf(b.nums, ""));
    assert.equal(shown(a.real, 0), 0);
    assert.equal(shown(b.real, 1), 1);
  });

  it("stages the ceremony: centre ring, a wrist of each, the suspense's dim and crossing spots, the snap to the winner, the medal last", () => {
    const plan = fightPlan(DEC_A);
    const D = FIGHT_V3.decision;
    const at = (om: number) => fightFrame(DEC_A, plan.koStart + om);
    const cards = decisionStage(at(D.cardsAt + 500), 0);
    assert.equal(cards.centre, 1);
    assert.equal(cards.hold, 1);
    assert.equal(cards.dim, 0);
    for (let om = D.suspenseAt + 600; om < D.raiseAt - 100; om += 50) {
      const st = decisionStage(at(om), 0);
      assert.ok(st.dim > 0.99, `dim at ${om}`);
      assert.equal(st.spots[0], -st.spots[1], "the spots are mirror images");
      assert.equal(st.winner, -1);
      assert.ok(hushOf(at(om)) > 0.95, `hush at ${om}`);
      const L = lightsV3(plan, at(om), 0)!;
      assert.ok(L.key < 0.4 && L.pyro === -1);
    }
    // the spots cross between the fighters, not just sit
    const xs = Array.from({ length: 40 }, (_, k) => decisionStage(at(D.suspenseAt + k * 55), 0).spots[0]);
    assert.ok(Math.max(...xs) > 0.5 && Math.min(...xs) < -0.5);
    // the raise: both spots on the winner, the pyro, the referee's hand toward the winner, the hush lifted
    const r = decisionStage(at(D.raiseAt + DECISION.snapMs + 10), 0);
    assert.deepEqual(r.spots, [-DECISION.x, -DECISION.x]);
    assert.equal(r.winner, 0);
    assert.ok(lightsV3(plan, at(D.raiseAt + 200), 0)!.pyro >= 0);
    assert.equal(hushOf(at(D.raiseAt + 100)), 0);
    // no medal before the celebration, and only the winner's
    assert.equal(awardV3(0, 0, plan, at(D.raiseAt + 900)), 0);
    assert.equal(awardV3(0, 0, plan, at(DECISION_MEDAL_AT + 1000)), 1);
    assert.equal(awardV3(1, 0, plan, at(DECISION_MEDAL_AT + 1000)), 0);
    // the camera stays square on and on nobody until the raise
    for (let om = 0; om < D.raiseAt; om += 100) assert.equal(shotV3(plan, at(om), plan.koStart + om, 0).focus, -1);
    assert.equal(shotV3(plan, at(D.raiseAt + 50), plan.koStart + D.raiseAt + 50, 0).kind, "raise");
  });
});

describe("Chog Fight v3: the pin count", () => {
  it("the referee's palm is on the canvas exactly on each number, `count` times, up in between", () => {
    for (const count of [1, 2, 3] as const) {
      const ts = slapTimes(count);
      assert.deepEqual(
        ts,
        Array.from({ length: count }, (_, k) => PIN_COUNT.firstMs + k * PIN_COUNT.stepMs),
      );
      for (const t of ts) assert.equal(slapHand(t, count), 0, `slap at ${t}`);
      // between the slaps the hand is up
      for (let k = 0; k + 1 < ts.length; k++) assert.ok(slapHand((ts[k] + ts[k + 1]) / 2, count) > 0.9);
      // touches: the hand reaches the canvas only at the slaps
      let touches = 0;
      for (let ms = 0; ms <= pinBeatMs(count); ms++) if (slapHand(ms, count) === 0 && slapHand(ms - 1, count) > 0) touches++;
      assert.equal(touches, count);
      // the hand never moves faster than a slap can (no teleport)
      for (let ms = 1; ms <= pinBeatMs(count); ms++) assert.ok(Math.abs(slapHand(ms, count) - slapHand(ms - 1, count)) < 0.05, `${count} at ${ms}`);
    }
  });

  it("is in time with the show clock's count, and the referee is on his knees for it", () => {
    for (const s of [PIN_FIGHT, DEC_A]) {
      const plan = fightPlan(s);
      const poses: [Pose, Pose] = [new Pose(), new Pose()];
      for (const e of plan.events) {
        if (e.k !== "pin") continue;
        for (const [k, t] of slapTimes(e.count).entries()) {
          const ms: number = e.start + t;
          assert.equal(fightFrame(s, ms - 1).pin?.count, k, "the count before the slap");
          assert.equal(fightFrame(s, ms).pin?.count, k + 1, "the count at the slap");
          const st = stageAt(s, 0, ms, poses);
          assert.equal(st.ref.extra.hand, 0);
          assert.ok(st.ref.extra.kneel > 0.99, `kneeling at the slap (${ms})`);
        }
      }
    }
  });
});

describe("Chog Fight v3: a pin gives nothing away before the kick-out or the three", () => {
  it("a near fall and the winning pin stage identically until the kick-out starts", () => {
    const pw = fightPlan(PIN_FIGHT);
    const pn = fightPlan(NEAR_FALL);
    const win = pw.events[pw.events.length - 1];
    const near = pn.events[win.i];
    assert.ok(win.k === "pin" && win.count === 3 && near.k === "pin" && near.count === 2 && near.start === win.start);
    // the kick-out's burst starts 80 ms before the kick (moves.ts pin): the first difference allowed
    const until = near.hit - 80;
    assert.equal(until, win.start + slapTimes(2)[1] + PIN_COUNT.kickMs - 80);
    const pa: [Pose, Pose] = [new Pose(), new Pose()];
    const pb: [Pose, Pose] = [new Pose(), new Pose()];
    for (let ms = 0; ms < until; ms += 8) {
      const a = stageAt(PIN_FIGHT, 0, ms, pa);
      const b = stageAt(NEAR_FALL, 0, ms, pb);
      if (hashOf(a.nums, a.kind) !== hashOf(b.nums, b.kind)) {
        const at = a.nums.findIndex((x, k) => x !== b.nums[k]);
        assert.fail(`the pin's result leaks at ${ms} ms (${ms - win.start} ms into the pin): value #${at} ${a.nums[at]} vs ${b.nums[at]}, shots ${a.kind}/${b.kind}`);
      }
    }
  });
});

describe("Chog Fight v3: the corner breaks (5 to 8 s)", () => {
  it("on the stools mid-break, up and the stools out by the bell, no jump at the bell", () => {
    const plan = fightPlan(DEC_A);
    const poses: [Pose, Pose] = [new Pose(), new Pose()];
    for (const r of [0, 1]) {
      const b = plan.breakMs[r];
      const end = plan.roundEnd[r];
      const mid = fightFrame(DEC_A, end + b / 2);
      assert.equal(mid.phase, "break");
      assert.ok(cornerAt(mid, null, 0).sit > 0.99 && cornerAt(mid, null, 1).sit > 0.99, `sitting mid-break (${b} ms)`);
      const bell = fightFrame(DEC_A, end + b - 1);
      for (const s of [0, 1] as const) {
        const c = cornerAt(bell, null, s);
        assert.equal(c.sit, 0);
        assert.equal(c.stool, 0);
        assert.equal(c.crew, 0);
      }
      // the bell: from the corner into the round without a jump
      let last: number[] | null = null;
      for (let ms = end + b - 500; ms < end + b + 500; ms += 16) {
        const n = stageAt(DEC_A, 0, ms, poses).nums.slice(0, 60);
        if (last) {
          for (let k = 0; k < n.length; k++) {
            const key = k % 30;
            if (key === 29 || POSE_KEYS[key] === "eyes" || POSE_KEYS[key] === "hit") continue;
            assert.ok(Math.abs(n[k] - last[k]) < 0.75, `break ${r + 1}: value #${k} jumps at ${ms - end - b} ms from the bell`);
          }
        }
        last = n;
      }
    }
  });
});

describe("Chog Fight v3: the moves, frame by frame", () => {
  for (const [name, s, winner] of [
    ["pin", PIN_FIGHT, 0],
    ["decision", DEC_A, 0],
    ["KO", KO_FIGHT, 0],
  ] as const) {
    it(`${name}: finite, continuous, inside the ropes`, () => {
      assert.deepEqual(framesOf(name, s, winner), [], `${name}: the poses jump`);
    });
  }

  it("cuts tight on takedowns, low on the dives, low over the canvas for a pin", () => {
    const plan = fightPlan(PIN_FIGHT);
    const kinds = new Set<string>();
    for (const e of plan.events) {
      const sh = shotV3(plan, fightFrame(PIN_FIGHT, e.hit), e.hit, 0);
      if (e.k === "takedown" || e.k === "flying" || e.k === "pin") kinds.add(`${e.k}:${sh.kind}`);
    }
    assert.ok(kinds.has("takedown:takedown"));
    assert.ok(kinds.has("flying:flying"));
    assert.ok([...kinds].some((k) => k === "pin:mat"));
  });

  it("shakes on the slams and the dives, not on a quiet beat", () => {
    const plan = fightPlan(PIN_FIGHT);
    const slam = plan.events.find((e) => e.k === "takedown" && e.out === "hit")!;
    assert.ok(traumaV3(plan, slam.hit + 30) > 0.4);
    const dive = plan.events.find((e) => e.k === "flying" && e.out === "hit")!;
    assert.ok(traumaV3(plan, dive.hit + 30) > 0.4);
    const quiet = plan.events.find((e) => e.k === "circle" && e.d >= 900 && e.i > 3)!;
    assert.ok(traumaV3(plan, quiet.start + 850) < 0.05);
  });
});

describe("Chog Fight v3: the endings follow the official end only", () => {
  it("a pin: no medal, no spot, no winner before the third slap; the medal after the result card", () => {
    const plan = fightPlan(PIN_FIGHT);
    for (let ms = 0; ms < plan.koHit; ms += 50) {
      const f = fightFrame(PIN_FIGHT, ms);
      assert.equal(shown(f, 0), -1);
      assert.equal(awardV3(0, 0, plan, f), 0);
      assert.equal(lightsV3(plan, f, 0), null);
    }
    const at = (om: number) => fightFrame(PIN_FIGHT, plan.koStart + om);
    assert.equal(shown(fightFrame(PIN_FIGHT, plan.koHit), 0), 0);
    assert.equal(awardV3(0, 0, plan, at(PIN_MEDAL_AT - 10)), 0);
    assert.equal(awardV3(0, 0, plan, at(PIN_MEDAL_AT + 1000)), 1);
    assert.equal(awardV3(1, 0, plan, at(PIN_MEDAL_AT + 1000)), 0);
    assert.ok(lightsV3(plan, at(400), 0)!.spot.i > 0);
  });

  it("the break counts down to the bell, whole seconds, then the next round's card", () => {
    const plan = fightPlan(DEC_A);
    for (const r of [0, 1]) {
      const b = plan.breakMs[r];
      const end = plan.roundEnd[r];
      assert.equal(breakCountdown(fightFrame(DEC_A, end + 1)), Math.ceil((b - 1) / 1000));
      assert.equal(breakCountdown(fightFrame(DEC_A, end + b - 1)), 1);
      assert.equal(breakCountdown(fightFrame(DEC_A, end + b)), 0, "the bell");
      assert.equal(fightFrame(DEC_A, end + b - FIGHT_V3.cardMs - 10).cardT, 0);
      assert.ok(fightFrame(DEC_A, end + b - 100).cardT > 0, "the next round's card in the last 1.6 s");
    }
  });

  it("leaves a v2 fight alone: no v3 lights, hush or medal path for it", () => {
    for (let i = 0; i < 6; i++) {
      const s = fightScript(new Uint8Array(createHash("sha256").update(`v2:${i}`).digest()), i % 2);
      const plan = fightPlan(s);
      assert.equal(plan.v3, false);
      for (let ms = 0; ms < plan.total; ms += 250) {
        const f = fightFrame(s, ms);
        assert.equal(lightsV3(plan, f, i % 2), null);
        assert.equal(hushOf(f), 0);
        assert.equal(breakCountdown(f) > 0, f.phase === "break");
      }
    }
  });
});

describe("Chog Fight v3: generated fights (engine.fightScriptV3)", () => {
  const seeds = Array.from({ length: 30 }, (_, i) => new Uint8Array(createHash("sha256").update(`chog-v3:${i}`).digest()));
  it("every ending: finite, inside the ropes, no winner, medal or spot before the official end", () => {
    const ends = new Set<string>();
    seeds.forEach((b, i) => {
      const winner = i % 2;
      const s = fightScriptV3(b, winner);
      const plan = fightPlan(s);
      assert.equal(plan.v3, true);
      ends.add(plan.end.how);
      for (const ms of plan.breakMs) assert.ok(ms >= 5000 && ms <= 8000, `a break of ${ms} ms`);
      const poses: [Pose, Pose] = [new Pose(), new Pose()];
      for (let ms = 0; ms < plan.total + 300; ms += 33) {
        const st = stageAt(s, winner, ms, poses);
        for (const x of st.nums) assert.ok(Number.isFinite(x), `fight ${i}: NaN at ${ms}`);
        for (const body of st.bodies) assert.ok(Math.abs(body.x) <= 1.46 && Math.abs(body.z) <= 1.46, `fight ${i} (${plan.end.how}): a body outside the ropes at ${ms} ms`);
        if (!st.real.end) {
          assert.equal(shown(st.real, winner), -1);
          assert.equal(awardV3(winner, winner, plan, st.real), 0);
          assert.equal(awardV3(1 - winner, winner, plan, st.real), 0);
        }
        assert.equal(awardV3(1 - winner, winner, plan, st.real), 0, "never the loser's medal");
      }
    });
    assert.deepEqual([...ends].sort(), ["decision", "ko", "pin"]);
  });

  it("every ending: the new moves and endings play without a jump", () => {
    const jumps = seeds.flatMap((b, i) => framesOf(`fight ${i}`, fightScriptV3(b, i % 2), i % 2).map((j) => `fight ${i}: ${j}`));
    assert.deepEqual(jumps.slice(0, 20), []);
  });

  it("a decision stages the same whoever the cards gave it to, until the raise", () => {
    let n = 0;
    seeds.forEach((b, i) => {
      const s = fightScriptV3(b, i % 2);
      const plan = fightPlan(s);
      if (plan.end.how !== "decision") return;
      n++;
      const raise = plan.koStart + FIGHT_V3.decision.raiseAt;
      const pa: [Pose, Pose] = [new Pose(), new Pose()];
      const pb: [Pose, Pose] = [new Pose(), new Pose()];
      // the outro (and the last 2 s of the fight) as staged for each possible winner
      for (let ms = plan.koStart - 2000; ms < raise; ms += 16) {
        const a = stageAt(s, 0, ms, pa);
        const c = stageAt(s, 1, ms, pb);
        assert.equal(hashOf(a.nums, a.kind), hashOf(c.nums, c.kind), `fight ${i}: the staging depends on the winner at ${ms} ms (${a.real.outro?.phase ?? a.real.phase})`);
      }
    });
    assert.ok(n >= 3, `${n} decisions`);
  });
});
