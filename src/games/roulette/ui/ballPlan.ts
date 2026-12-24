/**
 * The wheel's motion, in closed form: the rotor's angle at any time, and a ball flight that lands
 * EXACTLY in a given pocket. No physics engine and no per-frame integration, so a phone drawing
 * at 30 fps (or a frame that hitches) samples the same path as a desktop at 120.
 *
 * Pure (no three, no DOM), so the node self-test can fly the ball into all 37 pockets.
 *
 * Angles: radians about +Y; a point at angle φ, radius r sits at (r·sin φ, y, r·cos φ), so a
 * rotor turned by θ (object.rotation.y = θ) carries its local angle α to world angle α + θ.
 * Positive is counter-clockwise seen from above. The rotor turns counter-clockwise, the ball
 * is launched clockwise, as at a real table.
 *
 * Wheel index k (WHEEL_ORDER[k], clockwise from 0) sits at rotor-local angle −k · 2π/37.
 */
import { POCKETS, WHEEL_ORDER, wheelIndexOf } from "../config";

export const TAU = Math.PI * 2;
export const POCKET_ANGLE = TAU / POCKETS;

/** metres. The bowl, track and rotor profiles the 3D wheel is lathed from, and the ball rides on. */
export const W = {
  ballR: 0.0098,
  /** stator: outer wall where the ball track meets it */
  trackWallR: 0.448,
  /** the ball track: inclined band from the wall down to the lower cone */
  trackOuter: { r: 0.446, y: 0.082 },
  trackInner: { r: 0.405, y: 0.067 },
  /** lower cone with the deflectors, down to the rotor gap */
  coneInner: { r: 0.336, y: 0.041 },
  deflectorR: 0.374,
  deflectors: 8,
  /** rotor: number ring top, sloping a little inward */
  rotorOuter: { r: 0.332, y: 0.037 },
  ringInner: { r: 0.274, y: 0.033 },
  /** pockets */
  pocketOuter: 0.27,
  pocketInner: 0.214,
  pocketFloorY: 0.019,
  fretH: 0.013,
  /** the ball's centre radius when it rests in a pocket, and on the track */
  restR: 0.243,
  trackBallR: 0.4355,
} as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => t * t * (3 - 2 * t);
/** wrap to (−π, π] */
export const wrapPi = (a: number) => {
  const x = (((a + Math.PI) % TAU) + TAU) % TAU;
  return x === 0 ? Math.PI : x - Math.PI;
};

/** surface height under the ball centre's radius (ball radius included) */
export function ballY(r: number): number {
  const R = W.ballR;
  if (r >= W.trackInner.r) {
    const t = clamp01((r - W.trackInner.r) / (W.trackOuter.r - W.trackInner.r));
    return lerp(W.trackInner.y, W.trackOuter.y, t) + R;
  }
  if (r >= W.coneInner.r) {
    const t = (r - W.coneInner.r) / (W.trackInner.r - W.coneInner.r);
    return lerp(W.coneInner.y, W.trackInner.y, t) + R;
  }
  if (r >= W.ringInner.r) {
    const t = clamp01((r - W.ringInner.r) / (W.rotorOuter.r - W.ringInner.r));
    return lerp(W.ringInner.y, W.rotorOuter.y, t) + R;
  }
  // over the pocket: drops onto the floor
  const t = clamp01((W.ringInner.r - r) / (W.ringInner.r - W.restR));
  return lerp(W.ringInner.y + R, W.pocketFloorY + R, smooth(t));
}

/** rotor-local angle of a pocket number's centre */
export const pocketAngle = (n: number) => -wheelIndexOf(n) * POCKET_ANGLE;

/** the pocket number under a rotor-local angle */
export function pocketAtLocal(alpha: number): number {
  const k = Math.round(-alpha / POCKET_ANGLE);
  return WHEEL_ORDER[((k % POCKETS) + POCKETS) % POCKETS];
}

// ── rotor ────────────────────────────────────────────────────────────────

/**
 * ω(t) = idle + A·e^(−(t−t₀)/τ): always turning slowly, and a push from the croupier decays
 * smoothly. A new push keeps angle and speed continuous (the leftover push is carried over).
 */
export class Rotor {
  private t0 = 0;
  private theta0 = 0;
  private boost = 0;
  idle: number;
  tau: number;
  constructor(idle = 0.22, tau = 7) {
    this.idle = idle;
    this.tau = tau;
  }
  angle(t: number): number {
    const dt = Math.max(0, t - this.t0);
    return this.theta0 + this.idle * dt + this.boost * this.tau * (1 - Math.exp(-dt / this.tau));
  }
  speed(t: number): number {
    return this.idle + this.boost * Math.exp(-Math.max(0, t - this.t0) / this.tau);
  }
  push(t: number, amount: number) {
    const theta = this.angle(t);
    const left = this.boost * Math.exp(-Math.max(0, t - this.t0) / this.tau);
    this.t0 = t;
    this.theta0 = theta;
    this.boost = left + amount;
  }
}

// ── the ball ─────────────────────────────────────────────────────────────

export type BallSample = { phi: number; r: number; y: number; phase: "pickup" | "orbit" | "drop" | "rattle" | "rest" };

export type Timing = {
  pickup: number;
  /** launch speed (rad/s), decay constant (s), and the speed at which it leaves the track */
  w0: number;
  tau: number;
  wDrop: number;
  drop: number;
  rattle: number;
  hops: number;
};

/** about eight seconds from the croupier's hand to the pocket, five of them round the track */
export const NORMAL: Timing = { pickup: 0.42, w0: 19, tau: 3.2, wDrop: 3.6, drop: 0.82, rattle: 1.55, hops: 4 };
/** reduced motion: the same story in about a second and a half, one soft hop */
export const SHORT: Timing = { pickup: 0.16, w0: 14, tau: 0.5, wDrop: 5, drop: 0.36, rattle: 0.5, hops: 1 };

export type BallPlan = {
  start: number;
  /** when the ball comes to rest in the pocket */
  end: number;
  pocket: number;
  /** extra-travel scale applied to the launch (≈1; the self-test checks the range) */
  scale: number;
  sample(t: number, out?: BallSample): BallSample;
};

/**
 * Plan a flight from the ball's current spot (world angle `phi`, radius `r`, height `y`) at time
 * `start`, against `rotor`, landing in `pocket`. The landing is solved, not hoped for:
 *
 *  - orbit and drop travel s · D (world angle), with the launch speed scaled by s ≈ 1;
 *  - the rattle eases the ball's angle RELATIVE to the rotor from where the drop leaves it onto
 *    the pocket centre, with its starting rate matched to the drop's, so the velocity is continuous;
 *  - s is chosen (nearest to 1) so that the drop leaves the ball exactly that rattle distance
 *    ahead of the pocket. A difference of up to half a turn is absorbed by a few percent of speed
 *    spread over five revolutions, which no one can see.
 *  - deflector hits and hops only move the ball radially and vertically, so they can be timed
 *    to the nearest deflector after the solve without moving the landing.
 */
export function planBall(o: { start: number; phi: number; r: number; y: number; rotor: Rotor; pocket: number; timing?: Timing }): BallPlan {
  const T = o.timing ?? NORMAL;
  const tOrbit = o.start + T.pickup;
  const orbitLen = T.tau * Math.log(T.w0 / T.wDrop);
  const tDrop = tOrbit + orbitLen;
  const tRattle = tDrop + T.drop;
  const end = tRattle + T.rattle;
  const alpha = pocketAngle(o.pocket);

  // pickup: the croupier lifts the ball out to the track (a short arc, no world-angle travel)
  const phi0 = o.phi;
  const dA = T.w0 * T.tau * (1 - T.wDrop / T.w0);
  const dB = T.wDrop * T.drop * 0.8; // ∫ (1 − 0.4u) du = 0.8
  const D = dA + dB;

  const thetaC = o.rotor.angle(tRattle);
  const wRotorC = o.rotor.speed(tRattle);
  let s = 1;
  let delta = 0;
  for (let i = 0; i < 3; i++) {
    const vRel = -0.6 * s * T.wDrop - wRotorC; // < 0: the ball runs clockwise, the rotor the other way
    delta = (-vRel * T.rattle) / 3; // cubic ease-out (1−u)³ starts at rate 3Δ/T
    const need = phi0 - thetaC - alpha - delta; // s·D must equal this, mod 2π
    const m = Math.round((D - need) / TAU);
    s = (need + m * TAU) / D;
  }

  // the deflector the ball meets on its way down the cone: the one it passes nearest mid-drop
  const phiAEnd = phi0 - s * dA;
  const phiB = (u: number) => phiAEnd - s * T.wDrop * T.drop * (u - 0.2 * u * u);
  const defStep = TAU / W.deflectors;
  let uHit = 0.5;
  {
    let best = Infinity;
    for (let i = 0; i <= 60; i++) {
      const u = 0.3 + (0.45 * i) / 60;
      const d = Math.abs(wrapPi(phiB(u) - Math.round(phiB(u) / defStep) * defStep));
      const score = d + Math.abs(u - 0.52) * 0.05;
      if (score < best) {
        best = score;
        uHit = u;
      }
    }
  }
  const short = T.hops <= 1;

  const sample = (t: number, out: BallSample = { phi: 0, r: 0, y: 0, phase: "rest" }): BallSample => {
    if (t <= tOrbit) {
      const u = clamp01((t - o.start) / T.pickup);
      const e = smooth(u);
      out.phase = "pickup";
      out.phi = phi0;
      out.r = lerp(o.r, W.trackBallR, e);
      out.y = lerp(o.y, ballY(W.trackBallR), e) + Math.sin(Math.PI * u) * 0.05;
      return out;
    }
    if (t <= tDrop) {
      const tt = t - tOrbit;
      out.phase = "orbit";
      out.phi = phi0 - s * T.w0 * T.tau * (1 - Math.exp(-tt / T.tau));
      // as it slows it starts to float off the wall, a hair
      const k = tt / orbitLen;
      out.r = W.trackBallR - 0.004 * k * k * k * k;
      out.y = ballY(out.r);
      return out;
    }
    if (t <= tRattle) {
      const u = (t - tDrop) / T.drop;
      out.phase = "drop";
      out.phi = phiB(u);
      const rStart = W.trackBallR - 0.004;
      const rEntry = W.rotorOuter.r - 0.004;
      const rHit = W.deflectorR + 0.012;
      let r: number;
      if (u < uHit) r = lerp(rStart, rHit, Math.pow(u / uHit, 1.6));
      else r = lerp(rHit, rEntry, smooth((u - uHit) / (1 - uHit)));
      let hop = 0;
      const w = 0.22;
      if (u > uHit && u < uHit + w) {
        const k = (u - uHit) / w;
        hop = Math.sin(Math.PI * k);
        r += 0.012 * hop; // knocked back up the cone a little
      }
      out.r = r;
      out.y = ballY(r) + (short ? 0.006 : 0.016) * hop;
      return out;
    }
    if (t < end) {
      const u = (t - tRattle) / T.rattle;
      out.phase = "rattle";
      const g = (1 - u) * (1 - u) * (1 - u);
      // clatter over the frets: a little back-and-forth that is zero at both ends
      const rattle = short ? 0 : 0.28 * POCKET_ANGLE * Math.sin(5 * Math.PI * u) * Math.pow(1 - u, 1.5);
      out.phi = o.rotor.angle(t) + alpha + delta * g - rattle;
      const ru = 1 - Math.pow(1 - u, 2.2);
      out.r = lerp(W.rotorOuter.r - 0.004, W.restR, ru) + (short ? 0 : 0.006 * Math.sin(7 * Math.PI * u) * (1 - u) * (1 - u));
      const hopH = short ? 0.004 : 0.017;
      const hops = Math.abs(Math.sin(Math.PI * T.hops * Math.pow(u, 0.75))) * (1 - u) * (1 - u);
      out.y = ballY(out.r) + hopH * hops;
      return out;
    }
    out.phase = "rest";
    out.phi = o.rotor.angle(t) + alpha;
    out.r = W.restR;
    out.y = ballY(W.restR);
    return out;
  };

  return { start: o.start, end, pocket: o.pocket, scale: s, sample };
}

/** the pocket number under a ball at world angle `phi`, given the rotor angle */
export const pocketUnder = (phi: number, rotorAngle: number) => pocketAtLocal(phi - rotorAngle);
