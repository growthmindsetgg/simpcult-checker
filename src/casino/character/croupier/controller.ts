/**
 * The croupier's brain: a pose composer evaluated every frame. It knows nothing about any game.
 * A table's choreography (roulette: rouletteMoves.ts, blackjack: dealerMoves.ts) writes `goal` each
 * frame (world-space hand targets with blend weights, where to look, the face) and `update()` turns
 * that into joint rotations:
 *
 *   - both arms are two-bone IK, always: at rest the hands lie on the table edge (`rest`), and a
 *     hand's goal blends it from there toward its target (weight 0..1);
 *   - the spine leans in and turns toward whatever the hands reach for, as far as the reach needs,
 *     so the arms stay inside their length (a little stretch is allowed, as for Keone);
 *   - the head looks at `goal.look` and turns to the camera on `goal.glance`;
 *   - blinks, breathing, a slow weight shift and the ponytail's swing keep her alive between moves
 *     (all but blinks are off with reduced motion);
 *   - when a table celebrates a win (games/shared/bigWinRule.ts) she reacts on top of whatever the table's
 *     choreography asks: a smile and a nod for a small one, and for a big one she claps, her palms
 *     meeting at the very times the clap sounds are booked for. Not with reduced motion.
 *
 * Coordinates: world space for every goal; the root's position and yaw are set by the stage.
 * No allocations in update().
 */
import { Euler, Quaternion, Vector3 } from "three";
import { ARM_REACH, FD, SHOULDER_Y, TAIL_SEGS, type CArm, type CroupierRig } from "./build";
import { solveTwoBone } from "../ik";
import { cheerPose, croupierSeen, getCheer, makeCheerPose } from "@/games/shared/bigWinRule";

export type Mouth = "smile" | "o" | "grin";

export type HandGoal = {
  /** world target for the palm centre */
  pos: Vector3;
  /** 0 = resting on the table edge, 1 = at `pos` */
  w: number;
  /** 0 open, 1 closed (a pinch on a card, a grip on the ball) */
  grip: number;
  /** 0 handshake (thumb up), 1 palm down */
  palm: number;
};

export type CroupierGoal = {
  hands: { l: HandGoal; r: HandGoal };
  /** world point the head looks at, and how much */
  look: Vector3;
  lookW: number;
  /** 0..1: turn to the camera (overrides `look`) */
  glance: number;
  /** extra forward lean on top of what the reach asks for, 0..1 */
  lean: number;
  mouth: Mouth;
  browUp: number;
  /** 0..1 happy (smiling) eyes */
  happy: number;
};

/**
 * Where she claps, in her own space (metres, built size): in front of her chest, a little up toward
 * her chin so her hands clear the table's edge. `touch` is palm centre to palm centre when they meet
 * (the palms are 7 cm thick), `open` how much further apart they swing.
 */
const CLAPS = { y: 1.03, z: 0.235, touch: 0.062, open: 0.26 } as const;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const damp = (a: number, b: number, k: number, dt: number) => lerp(a, b, 1 - Math.exp(-k * dt));

export function makeGoal(): CroupierGoal {
  const hand = (): HandGoal => ({ pos: new Vector3(), w: 0, grip: 0, palm: 1 });
  return { hands: { l: hand(), r: hand() }, look: new Vector3(0, 0, 0), lookW: 0, glance: 0, lean: 0, mouth: "smile", browUp: 0, happy: 0 };
}

export class CroupierController {
  rig: CroupierRig | null = null;
  readonly goal = makeGoal();
  /** where each palm rests (world): on the table edge in front of her; set by the stage */
  readonly rest = { l: new Vector3(), r: new Vector3() };
  /** the camera's world position, fed every frame */
  readonly camPos = new Vector3(0, 1.5, 3);
  reducedMotion = false;
  /** the stage hides her (a frame that can't fit her): skip the work */
  active = true;

  /** last numbers, for the lab's checks */
  readonly debug = { stretchL: 1, stretchR: 1, residualL: 0, residualR: 0, lean: 0 };

  private t = 0;
  private nextBlink = 1.2;
  private blink = -1;
  private lean = 0;
  private turn = 0;
  private headYaw = 0;
  private headPitch = 0;
  private browUp = 0;
  private happy = 0;
  private readonly handPos = { l: new Vector3(), r: new Vector3() };
  private handInit = false;
  private readonly grip = { l: 0, r: 0 };
  private readonly palm = { l: 1, r: 1 };
  // ponytail: per segment angles (x, z) and velocities
  private readonly tailAng = TAIL_SEGS.map(() => ({ x: 0, z: 0, vx: 0, vz: 0 }));
  private readonly tailPrev = new Vector3();
  private readonly tailVel = new Vector3();
  private tailInit = false;
  /** her reaction to a win, this frame */
  readonly cheer = makeCheerPose();
  private readonly armPos = { l: new Vector3(), r: new Vector3() };

  // scratch
  private readonly v1 = new Vector3();
  private readonly v2 = new Vector3();
  private readonly v3 = new Vector3();
  private readonly pole = new Vector3();
  private readonly qA = new Quaternion();
  private readonly qB = new Quaternion();
  private readonly qInv = new Quaternion();
  private readonly eu = new Euler();

  setReducedMotion(v: boolean) {
    this.reducedMotion = v;
  }

  setActive(v: boolean) {
    this.active = v;
  }

  attach(rig: CroupierRig | null) {
    this.rig = rig;
    this.handInit = false;
    this.tailInit = false;
  }

  /** a palm's world position now (after the last update) */
  palmWorld(side: "l" | "r", out: Vector3) {
    const arm = this.rig?.arms[side];
    if (!arm) return out.set(0, 0, 0);
    return arm.palm.getWorldPosition(out);
  }

  /** the shoulder's world position for the upright pose (for reach checks in choreography) */
  shoulderRest(side: "l" | "r", out: Vector3) {
    const rig = this.rig;
    if (!rig) return out.set(0, 0, 0);
    out.set(side === "l" ? FD.shoulderX : -FD.shoulderX, SHOULDER_Y, 0);
    return rig.root.localToWorld(out);
  }

  update(rawDt: number) {
    const rig = this.rig;
    if (!rig || !this.active) return;
    const dt = Math.min(rawDt, 0.1);
    this.t += dt;
    const t = this.t;
    const g = this.goal;
    const still = this.reducedMotion;
    // a win on this table: wall clock, so her hands keep time with the claps you hear
    const now = performance.now();
    const won = still ? null : getCheer();
    const ch = cheerPose(won ? won.level : null, won ? now - won.at : 0, this.cheer);
    if (!still) croupierSeen(now);

    // ── hand targets: rest → goal, smoothed so a cue never snaps ──
    const want = this.v1;
    for (const side of ["l", "r"] as const) {
      const h = g.hands[side];
      want.lerpVectors(this.rest[side], h.pos, clamp(h.w, 0, 1));
      if (!this.handInit) this.handPos[side].copy(want);
      else this.handPos[side].lerp(want, 1 - Math.exp(-28 * dt));
      this.grip[side] = damp(this.grip[side], h.grip, 22, dt);
      this.palm[side] = damp(this.palm[side], h.palm, 10, dt);
    }
    this.handInit = true;

    // ── lean and turn: as far as the reach asks, plus the choreography's own lean ──
    const root = rig.root;
    root.updateMatrixWorld(true);
    // a stage may scale her (the roulette croupier stands at 0.8 against the wheel): reach in world units
    const size = root.getWorldScale(this.v3).x;
    const reach = ARM_REACH * size;
    // clapping: the hands leave the table's targets for a spot in front of her chest. Laid over the
    // smoothed positions, not fed through them: the smoothing would make every clap late
    for (const side of ["l", "r"] as const) {
      const p = this.armPos[side].copy(this.handPos[side]);
      if (ch.clap <= 0) continue;
      const s = side === "l" ? 1 : -1;
      const half = CLAPS.touch / 2 + (CLAPS.open / 2) * ch.gap;
      // her right hand does a little more of the work, and the hands part slightly up and down
      const x = s * half * (side === "l" ? 0.8 : 1.2);
      this.v3.set(x, CLAPS.y + 0.012 * ch.bounce - s * 0.014 * ch.gap, CLAPS.z - 0.02 * ch.gap);
      p.lerp(root.localToWorld(this.v3), ch.clap);
    }
    let demand = 0;
    let ax = 0;
    let wsum = 0;
    for (const side of ["l", "r"] as const) {
      this.shoulderRest(side, this.v2);
      const d = this.v2.distanceTo(this.armPos[side]);
      demand = Math.max(demand, (d - reach * 0.8) / (reach * 0.4));
      const w = clamp(g.hands[side].w, 0, 1) * (1 - ch.clap);
      // root-local x of the target (her left is +X): the torso turns toward the work
      this.v3.copy(this.handPos[side]);
      root.worldToLocal(this.v3);
      ax += Math.atan2(this.v3.x, Math.max(0.15, this.v3.z)) * w;
      wsum += w;
    }
    const leanT = clamp(Math.max(0, demand) + g.lean, 0, 1);
    this.lean = damp(this.lean, leanT, 7, dt);
    this.turn = damp(this.turn, wsum > 0.01 ? clamp((ax / Math.max(1, wsum)) * 0.4, -0.42, 0.42) : 0, 6, dt);
    this.debug.lean = this.lean;

    const breath = still ? 0 : Math.sin(t * 1.6);
    const sway = still ? 0 : Math.sin(t * 0.45);
    rig.hips.position.set(0.008 * sway, FD.hipsY + 0.002 * breath + 0.006 * ch.bounce, -0.025 * this.lean);
    rig.hips.rotation.set(-0.03 * this.lean, 0.2 * this.turn, -0.02 * sway);
    rig.spine.rotation.set(0.2 * this.lean, 0.35 * this.turn, 0.012 * sway);
    rig.chest.rotation.set(0.12 * this.lean + 0.015 * breath, 0.3 * this.turn, 0);
    const bs = 1 + 0.01 * breath;
    rig.chest.scale.set(bs, 1, bs);

    // ── head: look at the goal, or turn to the camera ──
    rig.neck.updateMatrixWorld(true);
    const lookTarget = this.v2.copy(g.look);
    let lw = clamp(g.lookW, 0, 1);
    const gl = still ? 0 : clamp(Math.max(g.glance, 0.9 * ch.face), 0, 1);
    if (gl > 0) {
      lookTarget.lerp(this.camPos, gl);
      lw = lerp(lw, 1, gl);
    }
    // the target in the neck's parent (chest) space
    rig.chest.getWorldQuaternion(this.qInv).invert();
    rig.neck.getWorldPosition(this.v3);
    lookTarget.sub(this.v3).applyQuaternion(this.qInv);
    const yawT = clamp(Math.atan2(lookTarget.x, Math.max(0.05, lookTarget.z)), -0.9, 0.9) * lw;
    const pitchT = clamp(-Math.atan2(lookTarget.y + 0.15, Math.hypot(lookTarget.x, lookTarget.z)), -0.5, 0.65) * lw;
    this.headYaw = damp(this.headYaw, yawT, 9, dt);
    this.headPitch = damp(this.headPitch, pitchT, 9, dt);
    const tilt = still ? 0 : 0.05 * Math.sin(t * 0.37);
    rig.neck.rotation.set(this.headPitch * 0.45 + 0.4 * ch.nod, this.headYaw * 0.4, tilt * 0.5);
    rig.head.rotation.set(this.headPitch * 0.55 + 0.6 * ch.nod, this.headYaw * 0.6, tilt - 0.06 * this.headYaw);

    root.updateMatrixWorld(true);

    // ── arms ──
    this.armIK(rig.arms.l, 1, this.armPos.l, "l");
    this.armIK(rig.arms.r, -1, this.armPos.r, "r");

    // ── legs: planted, straight-ish, following the hips' sway ──
    for (const [leg, s] of [
      [rig.legs.l, 1],
      [rig.legs.r, -1],
    ] as const) {
      leg.thigh.rotation.set(0.02 + 0.03 * this.lean, 0, -0.02 * s - 0.01 * sway);
      leg.shin.rotation.set(-0.03, 0, 0);
      leg.foot.rotation.set(0.01, s * 0.08, 0.02 * s + 0.01 * sway);
    }

    this.updateTail(rig, dt);
    this.updateFace(rig, dt);
  }

  private armIK(arm: CArm, side: 1 | -1, target: Vector3, key: "l" | "r") {
    const rig = this.rig!;
    // reaching: the clavicle rolls the shoulder a little forward
    arm.shoulder.position.set(side * FD.shoulderX, FD.shoulderUp, 0.02 * this.lean);
    arm.shoulder.updateMatrixWorld(true);
    // elbow out to the side, down and back
    arm.shoulder.getWorldPosition(this.pole);
    this.v3.set(side * 0.28, -0.5, -0.28).applyQuaternion(rig.root.getWorldQuaternion(this.qA));
    this.pole.add(this.v3);
    const a = FD.upperArm;
    const b = FD.forearm + FD.handReach;
    const res = solveTwoBone(arm.shoulder, arm.upper, a, b, target, this.pole, -1, 1.12, this.qA, this.qB);
    arm.upper.quaternion.copy(this.qA);
    arm.fore.quaternion.copy(this.qB);
    const s = res.stretch;
    arm.upperMesh.scale.y = s;
    arm.upperMesh.position.y = (-FD.upperArm / 2) * s;
    arm.fore.position.y = -FD.upperArm * s;
    arm.foreMesh.scale.y = s;
    arm.foreMesh.position.y = (-FD.forearm / 2) * s;
    arm.hand.position.y = -FD.forearm * s;
    // wrist: palm down (a twist about the forearm) or a relaxed handshake
    const p = lerp(this.palm[key], 0, this.cheer.clap);
    arm.hand.rotation.set(0.25 + 0.15 * p, -side * 1.35 * p, 0);
    const gr = lerp(this.grip[key], 0, this.cheer.clap);
    arm.palm.scale.set(0.036 + 0.005 * gr, 0.052 - 0.012 * gr, 0.045 + 0.003 * gr);
    arm.thumb.rotation.set(0.5 + 0.55 * gr, 0, side * (0.55 - 0.35 * gr));
    if (key === "l") this.debug.stretchL = s;
    else this.debug.stretchR = s;
  }

  private updateTail(rig: CroupierRig, dt: number) {
    const tail = rig.tail;
    if (!tail.length) return;
    tail[0].getWorldPosition(this.v1);
    if (!this.tailInit) {
      this.tailPrev.copy(this.v1);
      this.tailVel.set(0, 0, 0);
      this.tailInit = true;
    }
    const still = this.reducedMotion;
    // the anchor's acceleration, in the head's frame: the tail lags it
    this.v2.subVectors(this.v1, this.tailPrev).divideScalar(Math.max(dt, 1e-3));
    this.v3.subVectors(this.v2, this.tailVel).divideScalar(Math.max(dt, 1e-3));
    this.tailVel.copy(this.v2);
    this.tailPrev.copy(this.v1);
    rig.headMesh.getWorldQuaternion(this.qInv).invert();
    this.v3.applyQuaternion(this.qInv);
    // gravity in the head's frame keeps it hanging as she leans
    this.v2.set(0, -1, 0).applyQuaternion(this.qInv);
    const gravX = Math.atan2(-this.v2.z, -this.v2.y);
    const gravZ = Math.atan2(this.v2.x, -this.v2.y);
    for (let i = 0; i < tail.length; i++) {
      const s = this.tailAng[i];
      const restX = (i === 0 ? 0.62 : 0.12) + (i === 0 ? gravX * 0.6 : 0);
      const restZ = i === 0 ? gravZ * 0.6 : 0;
      const k = 70 - i * 15;
      const c = 9 - i * 1.5;
      const ax = still ? 0 : clamp(this.v3.z * 0.012, -0.6, 0.6);
      const az = still ? 0 : clamp(-this.v3.x * 0.012, -0.6, 0.6);
      s.vx += (k * (restX + ax - s.x) - c * s.vx) * dt;
      s.vz += (k * (restZ + az - s.z) - c * s.vz) * dt;
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      if (still) {
        s.x = restX;
        s.z = restZ;
      }
      tail[i].rotation.set(s.x, 0, s.z);
    }
  }

  private updateFace(rig: CroupierRig, dt: number) {
    const g = this.goal;
    const f = rig.face;
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blink < 0) {
      this.blink = 0;
      this.nextBlink = 2.4 + Math.random() * 3;
      if (Math.random() < 0.15) this.nextBlink = 0.25;
    }
    let lid = 1;
    if (this.blink >= 0) {
      this.blink += dt / 0.14;
      lid = 1 - Math.sin(Math.min(1, this.blink) * Math.PI) * 0.9;
      if (this.blink >= 1) this.blink = -1;
    }
    const face = this.cheer.face;
    this.browUp = damp(this.browUp, Math.max(g.browUp, 0.4 * face), 10, dt);
    this.happy = damp(this.happy, Math.max(g.happy, face), 8, dt);
    const happy = 1 - 0.45 * this.happy;
    for (let i = 0; i < 2; i++) {
      f.eyes[i].scale.set(1, lid * happy, 1);
      f.brows[i].position.y = 0.002 + 0.012 * this.browUp;
    }
    const mouth: Mouth = face > 0.4 ? "grin" : g.mouth;
    f.smile.visible = mouth === "smile";
    f.o.visible = mouth === "o";
    f.grin.visible = mouth === "grin";
    this.eu.set(0, 0, 0);
  }
}
