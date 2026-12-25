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
  /** her azimuth round the wheel (rad): straight behind it, so the table edge runs level across the wide picture */
  phi: Math.PI,
  /** her root's distance from the wheel's axis (m) */
  R: 0.72,
  /** her size against the wheel (the toy is built 1.4 m tall; the wheel is 1.04 m across) */
  scale: 0.8,
  /** her floor (m below the felt): the table meets her at the waist, her forearms come down over the rail */
  floorY: -0.54,
  /** the table's edge (a padded rail) between her and the wheel, as a distance from the axis */
  railC: 0.6,
  railY: 0.034,
} as const;

/** the padded rail's cross-section as Wheel3D builds it: its middle (from the axis, and up), its half width and half height */
export const RAIL = { c: CROUPIER.railC + 0.012, y: CROUPIER.railY - 0.01, halfC: 0.03, halfY: 0.024 } as const;

/** half her palm's thickness at the wheel's scale: a hand lying on something has its middle this far above it */
export const PALM = 0.03;

/**
 * Where her hands lie between moves: palms down on top of the padded rail, a shoulder's width and a
 * bit apart. (They used to lie at the felt's height just inside the rail. Her elbows hang behind it,
 * so both forearms ran straight through the padding and the hands came out of its inner side.)
 * The palm hangs about a centimetre under the point her arm reaches for: that is the 0.01.
 */
export const HAND_REST = { c: RAIL.c - 0.004, s: 0.165, y: RAIL.y + RAIL.halfY + PALM + 0.01 } as const;

/**
 * Between the rail and the wheel her hands travel in an arc: the bowl's wall stands 11 cm over the
 * felt right in front of her, and a straight line to the number ring goes through it. The extra
 * height at either end of the way, on top of the straight blend (m).
 */
export const ARC = { push: 0.5, ball: 0.2 } as const;

/** where the ball waits in her hand, over the bowl lip at her azimuth (polar: phi, r, y) */
export const HAND_START: BallAt = { phi: CROUPIER.phi, r: 0.47, y: 0.165 };

export const PUSH = { reach: 0.12, contact: 0.12, release: 0.34, lift: 0.52, back: 0.85, ringR: 0.325, ringY: 0.064, drag: 0.5 } as const;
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

/** her side of the table: a point `c` out from the axis toward her and `s` to her right, at height y */
export function atRail(c: number, s: number, y: number, out: V3): V3 {
  const sin = Math.sin(CROUPIER.phi);
  const cos = Math.cos(CROUPIER.phi);
  out.x = c * sin + s * cos;
  out.y = y;
  out.z = c * cos - s * sin;
  return out;
}

/** the same, the other way round: how far toward her, and how far to her right, a point lies */
export const towardHer = (p: V3) => p.x * Math.sin(CROUPIER.phi) + p.z * Math.cos(CROUPIER.phi);
export const toHerRight = (p: V3) => p.x * Math.cos(CROUPIER.phi) - p.z * Math.sin(CROUPIER.phi);

/** where a hand lies between moves (her right is +s) */
export const handRest = (side: "l" | "r", out: V3): V3 => atRail(HAND_REST.c, side === "l" ? -HAND_REST.s : HAND_REST.s, HAND_REST.y, out);

/** the wheel's outside and inside as heights by radius (Wheel3D's bowl, track, cone, ring and pockets) */
const WHEEL_TOP: readonly (readonly [r: number, y: number])[] = [
  [0, 0.19],
  [0.05, 0.19],
  [0.2, 0.05],
  [0.274, 0.033],
  [0.332, 0.037],
  [0.336, 0.041],
  [0.405, 0.067],
  [0.446, 0.082],
  [0.451, 0.097],
  [0.457, 0.106],
  [0.47, 0.111],
  [0.49, 0.109],
  [0.503, 0.1],
  [0.508, 0.085],
  [0.512, 0.04],
  [0.518, 0.008],
  [0.522, 0],
];

/** the top of whatever is under a point: the wheel, the felt or the rail. Her hands stay above it */
export function tableTop(p: V3): number {
  const r = Math.hypot(p.x, p.z);
  let top = 0;
  for (let i = 1; i < WHEEL_TOP.length; i++) {
    const [r1, y1] = WHEEL_TOP[i];
    if (r > r1) continue;
    const [r0, y0] = WHEEL_TOP[i - 1];
    top = y0 + ((y1 - y0) * (r - r0)) / (r1 - r0);
    break;
  }
  const d = (towardHer(p) - RAIL.c) / RAIL.halfC;
  if (Math.abs(d) < 1) top = Math.max(top, RAIL.y + RAIL.halfY * Math.sqrt(1 - d * d));
  return top;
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
    out.look.x = _p.x;
    out.look.y = _p.y;
    out.look.z = _p.z;
    const w = envelope(sincePush, 0, PUSH.reach, PUSH.lift, PUSH.back);
    _p.y += ARC.push * (1 - w);
    setHand(out.l, _p, w, 0.2, 1);
    out.lookW = 1;
  }

  // ── waiting for the result: the right hand over the bowl, ready with the ball ──
  if (waitingForBall) {
    polar(HAND_START.phi, HAND_START.r + 0.008, HAND_START.y + 0.022, _p);
    const w = smooth(sincePush / READY);
    _p.y += ARC.ball * (1 - w);
    setHand(out.r, _p, w, c.ballOnWheel ? 0.3 : 0.85, 0.7);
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
        polar(_ball.phi, _ball.r - 0.006, _ball.y + 0.028, _p);
        setHand(out.r, _p, 1, 0.85, 0.7);
      } else if (reachable) {
        // the ball rises out of the pocket to the track; her hand meets it there
        f.ball(t, _ball);
        polar(_ball.phi, _ball.r - 0.006, _ball.y + 0.028, _p);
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
      const w = 1 - smooth((since - FLICK.follow) / (FLICK.back - FLICK.follow));
      polar(base - (rm ? 0.05 : 0.32) * fu, 0.44 + 0.03 * fu, 0.11 + 0.05 * fu + ARC.ball * (1 - w), _p);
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
