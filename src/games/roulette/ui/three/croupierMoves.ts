/**
 * The roulette croupier's choreography, as a pure function of the wheel's own clock.
 *
 * Nothing here moves the rotor or the ball. The wheel (Wheel3D) runs the closed-form rotor and ball
 * plans exactly as before; this module only READS when those events happened and where the ball is,
 * and answers "where are her hands, where is she looking" for any time t. So her moves can never
 * delay a spin, change a landing or hold the game up, and a dropped frame changes nothing.
 *
 * Her beats, against the wheel's events (t in seconds, performance.now()/1000 like Wheel3D):
 *
 *   push()            the rotor's boost starts at once (the wheel's contract): her left hand lands
 *                     on the number ring PUSH.contact s later and drags it along with the spin until
 *                     PUSH.release, then lifts off: a croupier's spin of the wheelhead. At the same
 *                     time her right hand goes to HAND_START over the bowl (READY s), ready with
 *                     the ball, and waits there for the result.
 *   land(pocket)      the ball plan's pickup (0.42 s, 0.16 s reduced) is when the croupier puts the
 *                     ball on the track. If the ball starts in her hand (the first spin, no ball on
 *                     the wheel), her palm carries it along the pickup arc and flicks it off along
 *                     the track; if the ball rises out of a pocket she can reach, her hand meets it
 *                     on the track and flicks it on; otherwise she makes the launch flick on her own
 *                     side of the track. In every case the flick peaks at the plan's tOrbit, the
 *                     instant the ball starts its orbit.
 *   flight            she watches the ball (her head tracks it, her hands back on the rail).
 *   highlight         a glance to the player; a grin when they won.
 *   idle              hands on the rail, small looks between the wheel and the board.
 */

export type V3 = { x: number; y: number; z: number };
export type BallAt = { phi: number; r: number; y: number };

/** where she stands: world azimuth on the wheel (0 = front, toward the camera), her floor */
export const CROUPIER = {
  /** her azimuth round the wheel (rad): behind-right of it, three-quarters to the camera */
  phi: (140 * Math.PI) / 180,
  /** her root's distance from the wheel's axis (m) */
  R: 0.72,
  /** her size against the wheel (the toy is built 1.4 m tall; the wheel is 1.04 m across) */
  scale: 0.8,
  /** her floor (m below the felt): the table meets her at the waist */
  floorY: -0.58,
  /** the table's edge (a padded rail) between her and the wheel, as a distance from the axis */
  railC: 0.6,
  railY: 0.034,
} as const;

/** where the ball waits in her hand, over the bowl lip at her azimuth (polar: phi, r, y) */
export const HAND_START: BallAt = { phi: CROUPIER.phi, r: 0.47, y: 0.165 };

export const PUSH = { reach: 0.12, contact: 0.12, release: 0.34, lift: 0.52, back: 0.85, ringR: 0.325, ringY: 0.048, drag: 0.5 } as const;
export const FLICK = { lead: 0.08, follow: 0.14, back: 0.7 } as const;
/** how long her right hand takes from the rail to the ready point over the bowl after a push (s) */
export const READY = 0.22;

export type Flight = {
  start: number;
  /** when the ball leaves the pickup and starts its orbit (start + timing.pickup) */
  tOrbit: number;
  end: number;
  /** the ball began in her hand (no ball on the wheel before this spin) */
  fromHand: boolean;
  /** the ball's position at time t (the wheel's own plan) */
  ball(t: number, out: BallAt): BallAt;
};

export type Cues = {
  pushAt: number;
  flight: Flight | null;
  highlightAt: number;
  won: boolean;
  /** when the table went back to betting (focus "bet") */
  betAt: number;
  /** a ball already sits on the wheel (so her hand waits open, not holding one) */
  ballOnWheel: boolean;
  reducedMotion: boolean;
};

export function makeCues(): Cues {
  return { pushAt: -1e9, flight: null, highlightAt: -1e9, won: false, betAt: -1e9, ballOnWheel: false, reducedMotion: false };
}

export type HandOut = V3 & { w: number; grip: number; palm: number };
export type MoveOut = {
  r: HandOut;
  l: HandOut;
  look: V3;
  lookW: number;
  glance: number;
  lean: number;
  mouth: "smile" | "o" | "grin";
  happy: number;
  browUp: number;
};

export function makeMoveOut(): MoveOut {
  const h = (): HandOut => ({ x: 0, y: 0, z: 0, w: 0, grip: 0, palm: 1 });
  return { r: h(), l: h(), look: { x: 0, y: 0, z: 0 }, lookW: 0, glance: 0, lean: 0, mouth: "smile", happy: 0, browUp: 0 };
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};
/** 0 → 1 over [a, b], held, then 1 → 0 over [c, d] */
const envelope = (t: number, a: number, b: number, c: number, d: number) => smooth((t - a) / (b - a)) * (1 - smooth((t - c) / (d - c)));

export function polar(phi: number, r: number, y: number, out: V3): V3 {
  out.x = r * Math.sin(phi);
  out.y = y;
  out.z = r * Math.cos(phi);
  return out;
}

/** her right shoulder (world), standing upright: for reach checks */
export function rightShoulder(out: V3): V3 {
  const { phi, R, floorY, scale } = CROUPIER;
  // she faces the axis; her right is the way the rotor's rim moves past her (increasing phi)
  const sx = R * Math.sin(phi);
  const sz = R * Math.cos(phi);
  out.x = sx + 0.152 * scale * Math.cos(phi);
  out.z = sz - 0.152 * scale * Math.sin(phi);
  out.y = floorY + 0.902 * scale;
  return out;
}

const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** how far her hand can get from her (upright) shoulder, counting the lean and a little stretch */
export const REACH = 0.5 * CROUPIER.scale;

const _ball: BallAt = { phi: 0, r: 0, y: 0 };
const _p: V3 = { x: 0, y: 0, z: 0 };
const _s: V3 = { x: 0, y: 0, z: 0 };

function setHand(h: HandOut, p: V3, w: number, grip: number, palm = 1) {
  h.x = p.x;
  h.y = p.y;
  h.z = p.z;
  h.w = w;
  h.grip = grip;
  h.palm = palm;
}

/**
 * Her goal at time t. Pure: the same cues and t always give the same pose.
 */
export function croupierAt(c: Cues, t: number, out: MoveOut): MoveOut {
  const rm = c.reducedMotion;
  const { phi } = CROUPIER;
  out.l.w = 0;
  out.r.w = 0;
  out.r.grip = 0;
  out.l.grip = 0;
  out.lean = 0;
  out.glance = 0;
  out.mouth = "smile";
  out.happy = 0;
  out.browUp = 0;

  // the default look: the wheel's centre, drifting now and then toward the board (the camera side)
  const drift = rm ? 0 : 0.5 + 0.5 * Math.sin(t * 0.31 + Math.sin(t * 0.13) * 2);
  out.look.x = 0.1 * drift;
  out.look.y = 0.05;
  out.look.z = 0.55 * drift;
  out.lookW = 0.75;

  const f = c.flight;
  const sincePush = t - c.pushAt;
  const waitingForBall = c.pushAt > (f?.start ?? -1e9) && c.betAt < c.pushAt;

  // ── the push: her LEFT hand onto the ring, dragging it round with the spin, then off ──
  // (the right hand is kept for the ball: on a guest spin the result is back within a frame, so the
  // launch starts while the push is still going)
  if (sincePush >= 0 && sincePush < PUSH.back) {
    const k = rm ? 0.25 : 1;
    const u = clamp01((sincePush - PUSH.contact) / (PUSH.release - PUSH.contact));
    // from her left toward her azimuth, the way the rim moves past her (increasing phi)
    const a = phi - 0.16 + PUSH.drag * k * (u - 0.5);
    const lift = sincePush > PUSH.release ? smooth((sincePush - PUSH.release) / (PUSH.lift - PUSH.release)) : sincePush < PUSH.contact ? 1 - smooth(sincePush / PUSH.contact) : 0;
    polar(a, PUSH.ringR + 0.03 * lift, PUSH.ringY + 0.06 * lift, _p);
    setHand(out.l, _p, envelope(sincePush, 0, PUSH.reach, PUSH.lift, PUSH.back), 0.2, 1);
    out.look.x = _p.x;
    out.look.y = _p.y;
    out.look.z = _p.z;
    out.lookW = 1;
  }

  // ── waiting for the result: the right hand over the bowl, ready with the ball ──
  if (waitingForBall) {
    polar(HAND_START.phi, HAND_START.r + 0.008, HAND_START.y + 0.022, _p);
    setHand(out.r, _p, smooth(sincePush / READY), c.ballOnWheel ? 0.3 : 0.85, 0.7);
    if (sincePush > PUSH.release) {
      out.look.x = 0;
      out.look.y = 0.08;
      out.look.z = 0;
      out.lookW = 0.9;
    }
  }

  // ── the launch: carry, meet or cue the ball, flick at tOrbit ──
  if (f && t >= f.start && t < f.tOrbit + FLICK.back) {
    const pickup = Math.max(1e-3, f.tOrbit - f.start);
    rightShoulder(_s);
    f.ball(f.start, _ball);
    polar(_ball.phi, 0.4355, 0.082, _p);
    const reachable = f.fromHand || dist(_p, _s) < REACH;
    if (t < f.tOrbit) {
      if (f.fromHand) {
        // the ball is in her palm: the palm follows it exactly (just above it, fingers round it)
        f.ball(t, _ball);
        polar(_ball.phi, _ball.r + 0.008, _ball.y + 0.022, _p);
        setHand(out.r, _p, 1, 0.85, 0.7);
      } else if (reachable) {
        // the ball rises out of the pocket to the track; her hand meets it there
        f.ball(t, _ball);
        polar(_ball.phi, _ball.r + 0.008, _ball.y + 0.024, _p);
        polar(HAND_START.phi, HAND_START.r, HAND_START.y, _s);
        const u = smooth((t - f.start) / (pickup * 0.7));
        _p.x = _s.x + (_p.x - _s.x) * u;
        _p.y = _s.y + (_p.y - _s.y) * u;
        _p.z = _s.z + (_p.z - _s.z) * u;
        setHand(out.r, _p, 1, 0.3 + 0.5 * u, 0.7);
      } else {
        // the ball is across the wheel: she sets her own hand on the track for the launch cue
        polar(HAND_START.phi, HAND_START.r, HAND_START.y, _s);
        polar(phi, 0.44, 0.11, _p);
        const u = smooth((t - f.start) / pickup);
        _p.x = _s.x + (_p.x - _s.x) * u;
        _p.y = _s.y + (_p.y - _s.y) * u;
        _p.z = _s.z + (_p.z - _s.z) * u;
        setHand(out.r, _p, 1, 0.5, 0.7);
      }
    } else {
      // the flick: along the track the way the ball goes (clockwise, phi falling), then away
      const since = t - f.tOrbit;
      f.ball(f.tOrbit, _ball);
      const base = reachable ? _ball.phi : phi;
      const fu = smooth(since / FLICK.follow);
      polar(base - (rm ? 0.05 : 0.32) * fu, 0.44 + 0.03 * fu, 0.1 + 0.05 * fu, _p);
      const w = 1 - smooth((since - FLICK.follow) / (FLICK.back - FLICK.follow));
      setHand(out.r, _p, w, 0.85 * (1 - fu), 0.8);
    }
    out.look.x = out.r.x;
    out.look.y = out.r.y;
    out.look.z = out.r.z;
    out.lookW = 1;
  }

  // ── the flight: she watches the ball ──
  if (f && t >= f.tOrbit && t < f.end + 1.6) {
    f.ball(Math.min(t, f.end), _ball);
    polar(_ball.phi, _ball.r, _ball.y, _p);
    const w = 1 - smooth((t - f.end - 1.1) / 0.5);
    out.look.x += (_p.x - out.look.x) * w;
    out.look.y += (_p.y - out.look.y) * w;
    out.look.z += (_p.z - out.look.z) * w;
    out.lookW = 1;
    if (t > f.end - 0.4 && t < f.end + 0.3) out.browUp = 0.5;
  }

  // ── the result: a glance to the player, a grin for a win ──
  const sinceHi = t - c.highlightAt;
  if (sinceHi >= 0 && sinceHi < 3.2) {
    const g = envelope(sinceHi, 0.35, 0.75, 2.4, 3.2);
    out.glance = rm ? 0 : g;
    if (c.won) {
      out.mouth = sinceHi > 0.3 && sinceHi < 2.8 ? "grin" : "smile";
      out.happy = g;
      out.browUp = 0.4 * g;
    } else out.happy = 0.3 * g;
  }

  // a quiet idle glance at the camera every so often (not with reduced motion, not mid-spin)
  const settled = !f || t > f.end + 3.5;
  if (!rm && settled && !waitingForBall && sincePush > PUSH.back) {
    const cyc = (t + 4) % 13;
    if (cyc < 1.6) out.glance = Math.max(out.glance, envelope(cyc, 0, 0.4, 1.1, 1.6) * 0.9);
  }
  return out;
}
