/**
 * Where the feet go. A foot on the ground is nailed to the place it landed until it lifts, so
 * nobody ever slides: the body moves over it, the foot rolls from heel to toe under them, and it
 * leaves once it trails far enough. The same rule makes the little steps of stopping and of turning
 * on the spot. Plain numbers, no three.js: gait.test.ts walks a few kilometres of it.
 */
export type Foot = {
  /** where it stands, or stood last, and which way it points */
  x: number;
  z: number;
  yaw: number;
  /** -1 on the ground, else 0..1 through the air */
  air: number;
  /** a step's length in seconds, and seconds on the ground since the last one */
  time: number;
  age: number;
  /** how much of a stride the step was: 0 a shuffle, 1 a walk */
  reach: number;
  /** the ankle in the world, the foot's pitch (toes down is more) and the toes' own, the way it points now */
  ax: number;
  ay: number;
  az: number;
  pitch: number;
  toe: number;
  dir: number;
  /** the same, when it left the ground */
  from: { x: number; y: number; z: number; pitch: number; toe: number; yaw: number };
};
export type Body = { x: number; z: number; yaw: number; v: number };
export type Gait = {
  /** left, right */
  feet: readonly [Foot, Foot];
  /** the hips over the ground, and to the side of the standing foot (toward the left) */
  hip: number;
  sway: number;
  /** -1..1: how far the left foot is ahead of the right */
  split: number;
  /** -1..1: the weight, on the left or on the right */
  load: number;
};

/** the figure's leg (figure.ts): the ankle over the sole, the heel and the ball of the foot along it */
const ANKLE = 0.078;
const HEEL = -0.066;
const BALL = 0.082;
const TIP = 0.15;
/** the hip joint is this far to the side and this far under the hips, and the leg this long at most */
const HIP_X = 0.084;
const HIP_Y = 0.015;
export const LEG = 0.58;
/** the hips when standing at ease */
export const STAND = 0.6665;
const STANCE = 0.09;
const DUTY = 0.6;
/** ground covered by two steps, by speed */
export const stride = (v: number) => 0.36 + 0.5 * v;

const TAU = Math.PI * 2;
const near = (a: number, b: number) => {
  const d = (b - a) % TAU;
  return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d;
};
const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** the ankle of a foot planted at x, z and pitched: it turns on its heel, or on its ball */
function rolled(x: number, z: number, yaw: number, pitch: number) {
  const p = pitch > 0 ? BALL : HEEL;
  const [c, s] = [Math.cos(pitch), Math.sin(pitch)];
  const along = p + ANKLE * s - p * c;
  return { x: x + Math.sin(yaw) * along, y: ANKLE * c + p * s, z: z + Math.cos(yaw) * along };
}

const home = (b: Body, k: number) => {
  const s = k ? -1 : 1;
  return { x: b.x + Math.cos(b.yaw) * STANCE * s, z: b.z - Math.sin(b.yaw) * STANCE * s, yaw: b.yaw + 0.13 * s };
};

export function makeGait(b: Body): Gait {
  const foot = (k: number): Foot => {
    const h = home(b, k);
    return { ...h, air: -1, time: 0.3, age: 9, reach: 0, ax: h.x, ay: ANKLE, az: h.z, pitch: 0, toe: 0, dir: h.yaw, from: { x: 0, y: 0, z: 0, pitch: 0, toe: 0, yaw: 0 } };
  };
  return { feet: [foot(0), foot(1)], hip: STAND, sway: 0, split: 0, load: 0 };
}

/** how far ahead of the body a foot is planted, and how far to the side of where it belongs */
function where(b: Body, f: Foot, k: number) {
  const [dx, dz] = [f.x - b.x, f.z - b.z];
  const [s, c] = [Math.sin(b.yaw), Math.cos(b.yaw)];
  return { ahead: dx * s + dz * c, side: dx * c - dz * s - (k ? -STANCE : STANCE) };
}

export function stepGait(g: Gait, b: Body, dt: number) {
  const L = stride(b.v);
  const walking = b.v > 0.08;
  // put down somewhere else altogether: the feet come along
  g.feet.forEach((f, k) => {
    const h = home(b, k);
    if (Math.hypot(f.ax - h.x, f.az - h.z) > 1.2) Object.assign(f, h, { air: -1, age: 9, ax: h.x, ay: ANKLE, az: h.z, pitch: 0, toe: 0, dir: h.yaw });
  });
  const [l, r] = [where(b, g.feet[0], 0), where(b, g.feet[1], 1)];

  // who leaves the ground next, if nobody is in the air
  if (g.feet[0].air < 0 && g.feet[1].air < 0) {
    let go = -1;
    let most = 0;
    [l, r].forEach((w, k) => {
      const other = k ? l : r;
      const f = g.feet[k];
      const twist = Math.abs(near(f.yaw, home(b, k).yaw));
      let need = 0;
      if (walking) {
        if (w.ahead < (-DUTY / 2) * L) need = 2 - w.ahead;
        // off from standing: one foot has to be first
        else if (other.ahead < 0.06 && w.ahead <= other.ahead) need = 1 - w.ahead;
      }
      const far = Math.hypot(w.ahead, w.side);
      if (!walking && far > 0.035) need = Math.max(need, 1 + far);
      if (twist > 0.42 || (!walking && twist > 0.16)) need = Math.max(need, 0.8 + twist);
      if (need > most && f.age > 0.03) {
        most = need;
        go = k;
      }
    });
    if (go >= 0) {
      const f = g.feet[go];
      f.air = 0;
      f.reach = walking ? ease(0.05, 0.6, b.v) : 0;
      f.time = walking ? Math.min(0.42, Math.max(0.27, ((1 - DUTY) * L) / b.v)) : 0.3;
      f.from = { x: f.ax, y: f.ay, z: f.az, pitch: f.pitch, toe: f.toe, yaw: f.dir };
    }
  }

  g.feet.forEach((f, k) => {
    const s = k ? -1 : 1;
    if (f.air >= 0) {
      f.air = Math.min(1, f.air + dt / f.time);
      // it lands where the body will want it by then
      const left = (1 - f.air) * f.time;
      const lead = b.v * left + (walking ? (DUTY / 2) * L : 0);
      const h = home(b, k);
      f.x = h.x + Math.sin(b.yaw) * lead;
      f.z = h.z + Math.cos(b.yaw) * lead;
      f.yaw = walking ? b.yaw + 0.07 * s : h.yaw;
      const down = -0.3 * f.reach;
      const to = rolled(f.x, f.z, f.yaw, down);
      const e = ease(0, 1, f.air);
      const o = f.from;
      f.dir = o.yaw + near(o.yaw, f.yaw) * e;
      f.pitch = o.pitch + (down - o.pitch) * ease(0.05, 0.85, f.air);
      f.toe = o.toe * (1 - ease(0, 0.4, f.air));
      f.ax = o.x + (to.x - o.x) * e;
      f.az = o.z + (to.z - o.z) * e;
      const up = (0.026 + 0.022 * f.reach) * Math.sin(Math.PI * f.air);
      // the lowest of heel, ball and tip stays off the floor
      const [c, n] = [Math.cos(f.pitch), Math.sin(f.pitch)];
      const ball = ANKLE * c + BALL * n;
      const low = Math.max(ANKLE * c + HEEL * n, ball, ball + (TIP - BALL) * Math.sin(f.pitch + f.toe));
      f.ay = Math.max(o.y + (to.y - o.y) * e + up, low + 0.006 * Math.sin(Math.PI * f.air));
      if (f.air >= 1) {
        f.air = -1;
        f.age = 0;
        f.yaw = f.dir;
      }
    } else {
      f.age += dt;
      f.dir = f.yaw;
      // heel first, then flat, then up on the toes as the body leaves it behind
      const back = -(k ? r : l).ahead / ((DUTY / 2) * L);
      const heel = 0.66 * ease(0.3, 1.1, back) * ease(0.05, 0.5, b.v);
      const strike = -0.3 * f.reach * (1 - ease(0, 0.13, f.age));
      const want = strike < -0.001 ? strike : heel;
      f.pitch = strike < -0.001 ? want : f.pitch + (want - f.pitch) * (1 - Math.exp(-dt * 30));
      f.toe = f.pitch > 0 ? -f.pitch : 0;
      const at = rolled(f.x, f.z, f.yaw, f.pitch);
      f.ax = at.x;
      f.ay = at.y;
      f.az = at.z;
    }
  });

  /* ── what the body makes of it ── */
  const [a, c] = g.feet;
  const load = a.air >= 0 ? -Math.sin(Math.PI * a.air) : c.air >= 0 ? Math.sin(Math.PI * c.air) : 0;
  g.load += (load - g.load) * (1 - Math.exp(-dt * 14));
  g.sway = 0.02 * g.load;
  const [s, co] = [Math.sin(b.yaw), Math.cos(b.yaw)];
  const ahead = (f: Foot) => (f.ax - b.x) * s + (f.az - b.z) * co;
  const split = Math.max(-1, Math.min(1, (ahead(a) - ahead(c)) / 0.44));
  g.split += (split - g.split) * (1 - Math.exp(-dt * 22));
  // as tall as the legs allow: the longer one never quite straightens
  let top = STAND;
  g.feet.forEach((f, k) => {
    const side = (k ? -HIP_X : HIP_X) + g.sway;
    const dx = f.ax - (b.x + co * side);
    const dz = f.az - (b.z - s * side);
    const flat = Math.min(0.5, Math.hypot(dx, dz));
    top = Math.min(top, f.ay + Math.sqrt(0.574 ** 2 - flat * flat) + HIP_Y);
  });
  // down at once, up again gently
  g.hip = top < g.hip ? Math.max(top, g.hip - Math.max(0.35 * dt, (g.hip - top) * (1 - Math.exp(-dt * 40)))) : g.hip + (top - g.hip) * (1 - Math.exp(-dt * 16));
}

/** how much leg a foot asks for: over LEG it would have to be dragged */
export function legOf(g: Gait, b: Body, k: number) {
  const f = g.feet[k];
  const side = (k ? -HIP_X : HIP_X) + g.sway;
  return Math.hypot(f.ax - (b.x + Math.cos(b.yaw) * side), f.az - (b.z - Math.sin(b.yaw) * side), g.hip - HIP_Y - f.ay);
}
