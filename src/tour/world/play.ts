/**
 * The game on the rug: who runs for the ball, who it goes to, who would rather sit down, and
 * nobody ever inside anybody else. Plain maths with nothing drawn, so it can be played for an hour
 * in a test (play.test.ts); mons.ts gives it bodies.
 *
 * It moves in short steps whatever the frame rate, and every step ends by moving apart whatever
 * touches: the three, the ball, the visitor and the edge of the rug.
 */
import { AT } from "../plan";
import { type P, clear, route, step as slide, turn } from "../walk";

export const RUG = AT.rug;
export const BALL_R = 0.17;
const G = 9;
/** the longest step taken at once */
const STEP = 1 / 60;
/** the visitor's own room on the floor, and the ball's away from their feet */
export const GUEST = 0.42;
/** how near the middle of the rug an animal's own middle stays while it plays */
const YARD = RUG.r - 0.36;

/** the floor each one covers: circles so far to its left, so far ahead, so big */
export const TAKES: readonly (readonly (readonly [number, number, number])[])[] = [
  [
    [0, 0.02, 0.27],
    [0.2, 0.03, 0.2],
    [-0.2, 0.03, 0.2],
  ],
  [
    [0, 0.11, 0.26],
    [0, -0.13, 0.3],
  ],
  [
    [0, 0.17, 0.24],
    [0, -0.08, 0.23],
    [0, -0.36, 0.17],
  ],
];
/** as tall as this, for a ball coming down */
const TALL = [0.66, 0.54, 0.52];
/** from its middle to where it meets the ball */
const NOSE = [0.3, 0.37, 0.41];
/** a curled-up roll goes once round in this many metres */
const ROLL = 1.8;

export type Act = "play" | "sit" | "roll" | "flip" | "out";
export type Beast = {
  x: number;
  z: number;
  yaw: number;
  v: number;
  /** how fast it is turning */
  turn: number;
  y: number;
  vy: number;
  act: Act;
  /** how long it has been at it, and how long it means to be */
  t: number;
  until: number;
  /** before it may touch the ball again */
  cool: number;
  /** seconds since it last did */
  kick: number;
  /** gathering itself for a jump: seconds left, and how hard it will go */
  crouch: number;
  leap: number;
  /** how far round it is, in a roll or a flip */
  spin: number;
  /** metres its feet have covered */
  went: number;
  /** how hard it last came down, until someone has used it */
  thud: number;
  /** looking for room to roll: seconds left */
  wish: number;
  /** eyes on the visitor, not the ball: seconds left (below 0, seconds since) */
  eyes: number;
  /** held up on its way */
  stuck: number;
  path: P[];
};
export type Ball = { x: number; z: number; y: number; vx: number; vz: number; vy: number; q: [number, number, number, number]; wx: number; wz: number };

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

/** where a beast's circle k is now */
export function part(m: Beast, i: number, k: number): readonly [number, number, number] {
  const [side, ahead, r] = TAKES[i][k];
  const s = Math.sin(m.yaw);
  const c = Math.cos(m.yaw);
  return [m.x + c * side + s * ahead, m.z - s * side + c * ahead, r];
}

const STROLLS: readonly P[] = [{ x: 0.3, z: -0.4 }, { x: 6.4, z: 5.4 }, { x: -7.2, z: 5.6 }, { x: -7.4, z: -0.4 }, { x: 0.4, z: 5 }];

/** how far from the middle of the rug people walk past it */
const PAST = RUG.r + 0.5;
/** a way across the floor that goes round the rug instead of through the game; null if it can't */
export function skirt(from: P, path: readonly P[]): P[] | null {
  const out: P[] = [];
  let a = from;
  // (a corner on the rug itself is no use)
  for (const b of path.filter((p, i) => i === path.length - 1 || Math.hypot(p.x - RUG.x, p.z - RUG.z) > PAST - 0.12)) {
    const [ax, az, bx, bz] = [a.x - RUG.x, a.z - RUG.z, b.x - RUG.x, b.z - RUG.z];
    const [dx, dz] = [bx - ax, bz - az];
    const k = clamp(-(ax * dx + az * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if (Math.hypot(ax + dx * k, az + dz * k) < PAST - 0.12) {
      const start = Math.atan2(ax, az);
      const swing = turn(start, Math.atan2(bx, bz));
      // the short way round, or else the long one
      const way = [swing, swing - Math.sign(swing || 1) * Math.PI * 2].map((s) => {
        const n = Math.max(1, Math.ceil(Math.abs(s) / 0.4));
        const pts = Array.from({ length: n + 1 }, (_, i) => ({ x: RUG.x + Math.sin(start + (s * i) / n) * PAST, z: RUG.z + Math.cos(start + (s * i) / n) * PAST }));
        // leave out the corners it needn't go to
        const past = (p: P, q: P) => {
          const [ux, uz, vx, vz] = [p.x - RUG.x, p.z - RUG.z, q.x - p.x, q.z - p.z];
          const j = clamp(-(ux * vx + uz * vz) / (vx * vx + vz * vz || 1), 0, 1);
          return Math.hypot(ux + vx * j, uz + vz * j) > PAST - 0.12 && clear(p, q, 0.3);
        };
        while (pts.length > 1 && past(a, pts[1])) pts.shift();
        while (pts.length > 1 && past(pts[pts.length - 2], b)) pts.pop();
        const all = [a, ...pts, b];
        return all.every((p, i) => !i || clear(all[i - 1], p, 0.28)) ? pts : null;
      });
      const pts = way[0] ?? way[1];
      if (!pts) return null;
      out.push(...pts);
    } else if (!clear(a, b, 0.28)) return null;
    out.push(b);
    a = b;
  }
  return out;
}

export function makePlay(seed = 11) {
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const some = (a: number, b: number) => a + rand() * (b - a);

  const beasts: Beast[] = [
    [0.25, 0.95, 2.6],
    [-1.05, -0.35, 1.1],
    [1.05, -0.65, -0.9],
  ].map(([x, z, yaw], i) => ({ x: RUG.x + x, z: RUG.z + z, yaw, v: 0, turn: 0, y: 0, vy: 0, act: "play", t: 0, until: 0, cool: 0.4 + i * 0.4, kick: 9, crouch: 0, leap: 0, spin: 0, went: i * 0.2, thud: 0, wish: 0, eyes: -i * 2, stuck: 0, path: [] }));
  const ball: Ball = { x: RUG.x + 0.05, z: RUG.z + 0.05, y: BALL_R, vx: 0, vz: 0, vy: 0, q: [0, 0, 0, 1], wx: 0, wz: 0 };

  /** whose ball it is, and for how long it has been */
  let lead = -1;
  let since = 0;
  /** everyone after it at once: seconds left */
  let race = 0;
  let wander = 16;
  let whim = 5;

  const up = (m: Beast, hard: number, wait = 0.12) => {
    if (m.y > 0 || m.crouch > 0) return false;
    m.crouch = wait;
    m.leap = hard;
    return true;
  };
  const begin = (m: Beast, act: Act, until = 0) => {
    m.act = act;
    m.t = 0;
    m.until = until;
    m.spin = 0;
  };
  /** in the game and on its feet */
  const ready = (m: Beast) => m.act === "play" && !m.crouch;

  /** is there room to go `l` metres straight ahead? */
  const open = (m: Beast, l: number, guest: P, room = 0.85) => {
    const s = Math.sin(m.yaw);
    const c = Math.cos(m.yaw);
    for (let d = 0; d <= l + 0.01; d += l / 4) {
      const x = m.x + s * d;
      const z = m.z + c * d;
      if (d && Math.hypot(x - RUG.x, z - RUG.z) > YARD) return false;
      if (Math.hypot(x - guest.x, z - guest.z) < 1.1) return false;
      if (beasts.some((q) => q !== m && Math.hypot(x - q.x, z - q.z) < room)) return false;
    }
    return true;
  };

  /** toward a place at a pace, always the way it faces; standing, it turns to look at (fx, fz) */
  const go = (m: Beast, i: number, h: number, tx: number, tz: number, want: number, near: number, fx: number, fz: number) => {
    const left = Math.hypot(tx - m.x, tz - m.z);
    const moving = want > 0 && left > near;
    const off = turn(m.yaw, moving ? Math.atan2(tx - m.x, tz - m.z) : Math.atan2(fx - m.x, fz - m.z));
    const rate = m.y > 0 || (!moving && Math.abs(off) < 0.16) ? 0 : clamp(off * 8, -5, 5);
    m.turn += (rate - m.turn) * (1 - Math.exp(-h * 14));
    m.yaw += m.turn * h;
    if (m.y <= 0) {
      const pace = moving ? want * Math.max(0, Math.cos(off)) * Math.min(1, 0.3 + left / 0.6) : 0;
      m.v += (pace - m.v) * (1 - Math.exp(-h * (pace > m.v ? 6 : 9)));
    }
    const dx = Math.sin(m.yaw) * m.v * h;
    const dz = Math.cos(m.yaw) * m.v * h;
    if (m.act === "out") {
      const p = slide(m, dx, dz, 0.3);
      m.x = p.x;
      m.z = p.z;
    } else {
      m.x += dx;
      m.z += dz;
    }
    m.went += (m.v + Math.abs(m.turn) * 0.13) * h;
    return left;
  };

  const touch = (m: Beast, i: number) => {
    const mates = beasts.map((_, k) => k).filter((k) => k !== i && ready(beasts[k]));
    const dice = rand();
    m.kick = 0;
    const send = (x: number, z: number, p: number, vy: number) => {
      const l = Math.hypot(x, z) || 1;
      ball.vx = (x / l) * p;
      ball.vz = (z / l) * p;
      ball.vy = vy;
    };
    const s = Math.sin(m.yaw);
    const c = Math.cos(m.yaw);
    const inward = Math.hypot(ball.x + s * 0.8 - RUG.x, ball.z + c * 0.8 - RUG.z) < RUG.r - 0.4;
    since = 0;
    if (dice < 0.2 && inward) {
      // on ahead of itself
      send(s, c, 1.25, 0.5);
      m.cool = 0.45;
      lead = i;
    } else if (dice < 0.36) {
      // straight up, and wait for it
      send(s, c, 0.22, 3);
      m.cool = 0.95;
      lead = i;
      m.vy = Math.max(m.vy, 1.1);
    } else if (dice < 0.58 || !mates.length) {
      // right across the rug, and everyone after it
      send(RUG.x - ball.x + some(-0.8, 0.8), RUG.z - ball.z + some(-0.8, 0.8), some(2, 2.5), some(1.6, 2.3));
      m.cool = 0.9;
      race = 1.9;
      lead = -1;
    } else {
      // to a friend
      const k = mates[Math.floor(rand() * mates.length)];
      const to = beasts[k];
      const x = to.x + some(-0.15, 0.15) - ball.x;
      const z = to.z + some(-0.15, 0.15) - ball.z;
      send(x, z, clamp(Math.hypot(x, z) * 0.8 + 0.75, 1.3, 2.4), some(1, 1.9));
      m.cool = 1.2;
      lead = k;
    }
    if (!m.y) m.vy = Math.max(m.vy, 1.25);
  };

  const think = (h: number, guest: P, others: readonly P[]) => {
    race -= h;
    since += h;
    wander -= h;
    whim -= h;
    const away = beasts.some((m) => m.act === "out");
    if (wander < 0) {
      wander = some(22, 34);
      const m = beasts[Math.floor(rand() * 3)];
      const to = STROLLS[Math.floor(rand() * STROLLS.length)];
      if (!away && ready(m) && Math.hypot(to.x - guest.x, to.z - guest.z) > 1.6) {
        const there = route(m, to, 0.32);
        const home = route(to, { x: RUG.x, z: RUG.z + 0.9 }, 0.32);
        if (there && home) {
          m.path = [...there, ...home];
          begin(m, "out");
        }
      }
    }
    if (whim < 0) {
      // one of those with nothing to do sits down, or shows off
      const idle = beasts.filter((m, i) => i !== lead && ready(m) && m.y <= 0);
      if (!away && beasts.every((m) => m.act === "play") && idle.length) {
        const m = idle[Math.floor(rand() * idle.length)];
        const i = beasts.indexOf(m);
        if (rand() < 0.36) {
          begin(m, "sit", some(3.4, 5.6));
          m.eyes = 1.6;
          whim = m.until + some(0.5, 2);
        } else if (i === 1) {
          m.wish = 6;
          whim = some(6, 9);
        } else if (open(m, 0.45, guest)) {
          begin(m, "flip");
          m.v = 0.6;
          up(m, 3, 0.16);
          whim = some(3, 6);
        } else whim = 0.25; // not from here: ask again in a moment
      } else whim = 0.4;
    }

    // whose ball is it?
    if (lead >= 0 && (!ready(beasts[lead]) || since > 3.5)) lead = -1;
    if (lead < 0) {
      let least = Infinity;
      beasts.forEach((m, i) => {
        const d = Math.hypot(m.x - ball.x, m.z - ball.z);
        if (!ready(m) || m.cool > 0 || d >= least) return;
        least = d;
        lead = i;
        since = 0;
      });
    }

    beasts.forEach((m, i) => {
      m.t += h;
      m.cool -= h;
      m.kick += h;
      m.eyes -= h;
      m.wish -= h;
      if (m.eyes < -some(3, 9)) m.eyes = some(1.1, 2.2);
      // up and down
      if (m.crouch > 0) {
        m.crouch -= h;
        if (m.crouch <= 0) {
          m.crouch = 0;
          m.vy = m.leap;
        }
      }
      if (m.y > 0 || m.vy > 0) {
        m.vy -= G * h;
        m.y += m.vy * h;
        if (m.y <= 0) {
          m.thud = Math.max(m.thud, -m.vy);
          m.y = m.vy = 0;
        }
      }
      const near = Math.hypot(guest.x - m.x, guest.z - m.z);
      if (m.act === "out") {
        const to = m.path[0];
        // someone in the way: wait for them, but not for ever
        const blocked = [guest, ...others].some((q) => {
          const dx = q.x - m.x;
          const dz = q.z - m.z;
          const l = Math.hypot(dx, dz) || 1;
          return l < 1 && (dx * Math.sin(m.yaw) + dz * Math.cos(m.yaw)) / l > 0.4;
        });
        m.stuck = blocked ? m.stuck + h : Math.max(0, m.stuck - h);
        const left = go(m, i, h, to.x, to.z, blocked && m.stuck < 3 ? 0 : 0.95, 0.02, to.x, to.z);
        if (left < 0.22) m.path.shift();
        const home = Math.hypot(m.x - RUG.x, m.z - RUG.z) < YARD;
        if (!m.path.length || (m.path.length === 1 && home)) {
          m.path = [];
          m.stuck = 0;
          begin(m, "play");
        }
        return;
      }
      if (m.act === "sit") {
        const at = near < 6.5 ? guest : ball;
        go(m, i, h, m.x, m.z, 0, 0, m.t < 0.7 ? at.x : m.x + Math.sin(m.yaw), m.t < 0.7 ? at.z : m.z + Math.cos(m.yaw));
        if (m.t > m.until) begin(m, "play");
        return;
      }
      if (m.act === "roll") {
        // curl, go, uncurl: as far along as it has turned
        const T = 1.25;
        const u = clamp((m.t - 0.22) / T, 0, 1);
        const at = ROLL * u * u * (3 - 2 * u);
        const d = at - (m.spin / (Math.PI * 2)) * ROLL;
        m.v = d / h;
        m.turn = 0;
        m.x += Math.sin(m.yaw) * d;
        m.z += Math.cos(m.yaw) * d;
        m.spin = (at / ROLL) * Math.PI * 2;
        if (m.t > T + 0.42) {
          m.v = 0;
          begin(m, "sit", 1.5);
        }
        return;
      }
      if (m.act === "flip") {
        go(m, i, h, m.x, m.z, 0, 0, m.x + Math.sin(m.yaw), m.z + Math.cos(m.yaw));
        const T = (2 * m.leap) / G;
        const u = m.y > 0 ? clamp((1 - m.vy / m.leap) / 2, 0, 1) : m.t > 0.4 ? 1 : 0;
        // it starts turning as it leaves the floor and is upright again just before it lands
        const k = clamp((u - 0.06) / 0.84, 0, 1);
        m.spin = k * k * (3 - 2 * k) * Math.PI * 2;
        if (m.t > T + 0.4 && m.y <= 0) begin(m, "play");
        return;
      }
      // playing
      let tx: number;
      let tz: number;
      let pace: number;
      let stop = 0.02;
      if (i === lead) {
        // where it will be, not where it is
        const soon = clamp(Math.hypot(m.x - ball.x, m.z - ball.z) * 0.35, 0, 0.45);
        tx = ball.x + ball.vx * soon;
        tz = ball.z + ball.vz * soon;
        pace = m.cool > 0 ? 0.5 : 1.7;
        stop = m.cool > 0 ? 0.62 : 0.02;
      } else if (m.wish > 0) {
        // to the edge of the rug, facing back across it, and off
        const a = Math.atan2(m.x - RUG.x, m.z - RUG.z);
        tx = RUG.x + Math.sin(a) * (YARD - 0.1);
        tz = RUG.z + Math.cos(a) * (YARD - 0.1);
        pace = 1.1;
        stop = 0.14;
        if (Math.hypot(tx - m.x, tz - m.z) < 0.3 && open(m, ROLL, guest, 0.62)) {
          m.wish = 0;
          begin(m, "roll");
          return;
        }
      } else if (race > 0 && m.cool <= 0.4) {
        // shoulder to shoulder with whoever has it
        const q = lead >= 0 ? beasts[lead] : m;
        const dx = ball.x - q.x;
        const dz = ball.z - q.z;
        const l = Math.hypot(dx, dz) || 1;
        const k = (m.x - ball.x) * (dz / l) - (m.z - ball.z) * (dx / l) > 0 ? 1 : -1;
        tx = ball.x + (dz / l) * k * 0.75;
        tz = ball.z - (dx / l) * k * 0.75;
        pace = 1.55;
        stop = 0.2;
      } else {
        // round the other side, ready for it
        const a = Math.atan2(ball.x - RUG.x, ball.z - RUG.z) + (i % 2 ? 2.15 : i ? -2.15 : beasts[1].act === "out" ? 2.15 : -2.15) + Math.sin(m.t * 0.4 + i) * 0.25;
        tx = RUG.x + Math.sin(a) * 1.15;
        tz = RUG.z + Math.cos(a) * 1.15;
        pace = 0.85;
        stop = m.v > 0.1 ? 0.12 : 0.42;
      }
      if (i !== lead) {
        // it isn't theirs: leave it room
        const bx = m.x - ball.x;
        const bz = m.z - ball.z;
        const l = Math.hypot(bx, bz) || 1;
        if (l < 0.72 && ball.y < 0.8) {
          tx = m.x + (bx / l) * 0.6;
          tz = m.z + (bz / l) * 0.6;
          pace = Math.max(pace, 0.9);
          stop = 0.02;
        }
      }
      // not on the visitor's toes, and not off the rug
      const gx = tx - guest.x;
      const gz = tz - guest.z;
      const gl = Math.hypot(gx, gz);
      if (gl < 1.05 && i !== lead) {
        tx = guest.x + (gx / (gl || 1)) * 1.05;
        tz = guest.z + (gz / (gl || 1)) * 1.05;
      }
      const rl = Math.hypot(tx - RUG.x, tz - RUG.z);
      if (rl > YARD && i !== lead) {
        tx = RUG.x + ((tx - RUG.x) / rl) * YARD;
        tz = RUG.z + ((tz - RUG.z) / rl) * YARD;
      }
      const look = m.wish > 0 ? RUG : m.eyes > 0 && near < 5 && i !== lead ? guest : ball;
      go(m, i, h, tx, tz, m.crouch > 0 ? 0 : pace, stop, look.x, look.z);
      if (i === lead && m.cool <= 0 && !m.crouch && ball.y < 0.46 && m.y < 0.05) {
        const dx = ball.x - (m.x + Math.sin(m.yaw) * NOSE[i]);
        const dz = ball.z - (m.z + Math.cos(m.yaw) * NOSE[i]);
        if (Math.hypot(dx, dz) < BALL_R + 0.09) touch(m, i);
      }
    });
  };

  const roll = (dx: number, dz: number) => {
    // about the axis across the way it goes, one radius of floor to a radian
    const d = Math.hypot(dx, dz);
    if (d < 1e-7) return;
    const a = d / BALL_R / 2;
    const s = Math.sin(a) / d;
    const [ax, az, w] = [dz * s, -dx * s, Math.cos(a)];
    const [x, y, z, q] = ball.q;
    const n: Ball["q"] = [w * x + ax * q - az * y, w * y + az * x - ax * z, w * z + az * q + ax * y, w * q - ax * x - az * z];
    const l = Math.hypot(...n);
    for (let k = 0; k < 4; k++) ball.q[k] = n[k] / l;
  };

  const fly = (h: number) => {
    ball.x += ball.vx * h;
    ball.z += ball.vz * h;
    ball.vy -= G * h;
    ball.y += ball.vy * h;
    if (ball.y < BALL_R) {
      ball.y = BALL_R;
      ball.vy = ball.vy < -0.7 ? -ball.vy * 0.58 : 0;
    }
    const drag = Math.exp(-h * (ball.y > BALL_R + 0.01 ? 0.25 : 0.8));
    ball.vx *= drag;
    ball.vz *= drag;
  };

  /** sends the ball off something it met, facing (nx, nz), itself moving at (ux, uz) */
  const off = (nx: number, nz: number, ux: number, uz: number, spring: number) => {
    const into = (ball.vx - ux) * nx + (ball.vz - uz) * nz;
    if (into >= 0) return;
    ball.vx -= (1 + spring) * into * nx;
    ball.vz -= (1 + spring) * into * nz;
  };
  const fence = () => {
    const dx = ball.x - RUG.x;
    const dz = ball.z - RUG.z;
    const d = Math.hypot(dx, dz);
    const most = RUG.r - 0.12;
    if (d <= most) return;
    // the rug's thick edge sends it back
    off(-dx / d, -dz / d, 0, 0, 0.65);
    ball.x = RUG.x + (dx / d) * most;
    ball.z = RUG.z + (dz / d) * most;
  };

  /** nobody inside anybody */
  const settle = (guest: P, others: readonly P[]) => {
    const shove = (m: Beast, x: number, z: number) => {
      if (m.act === "out") {
        const p = slide(m, x, z, 0.3);
        m.x = p.x;
        m.z = p.z;
      } else {
        m.x += x;
        m.z += z;
      }
    };
    for (let pass = 0; pass < 30; pass++) {
      let calm = true;
      for (const m of beasts) {
        if (m.act === "out") continue;
        const dx = m.x - RUG.x;
        const dz = m.z - RUG.z;
        const d = Math.hypot(dx, dz);
        if (d > YARD) {
          m.x = RUG.x + (dx / d) * YARD;
          m.z = RUG.z + (dz / d) * YARD;
        }
      }
      for (let i = 0; i < 3; i++) {
        const m = beasts[i];
        for (let j = i + 1; j < 3; j++) {
          const q = beasts[j];
          // whoever is busy stands its ground
          const heavy = (b: Beast) => (b.act === "sit" || b.act === "roll" ? 0.25 : 1);
          const w = heavy(m) / (heavy(m) + heavy(q));
          for (let a = 0; a < TAKES[i].length; a++)
            for (let b = 0; b < TAKES[j].length; b++) {
              const [ax, az, ar] = part(m, i, a);
              const [bx, bz, br] = part(q, j, b);
              const d = Math.hypot(ax - bx, az - bz) || 1e-3;
              const over = ar + br + 0.012 - d;
              if (over <= 0) continue;
              calm = false;
              const [nx, nz] = [(ax - bx) / d, (az - bz) / d];
              shove(m, nx * over * w, nz * over * w);
              shove(q, -nx * over * (1 - w), -nz * over * (1 - w));
            }
        }
        for (const [k, g] of [guest, ...others].entries()) {
          if (k && m.act !== "out") break;
          for (let a = 0; a < TAKES[i].length; a++) {
            const [ax, az, ar] = part(m, i, a);
            const d = Math.hypot(ax - g.x, az - g.z) || 1e-3;
            const over = ar + (k ? 0.3 : GUEST) - d;
            if (over <= 0) continue;
            calm = false;
            shove(m, ((ax - g.x) / d) * over, ((az - g.z) / d) * over);
          }
        }
      }
      const gd = Math.hypot(ball.x - guest.x, ball.z - guest.z) || 1e-3;
      if (gd < BALL_R + 0.24) {
        const [nx, nz] = [(ball.x - guest.x) / gd, (ball.z - guest.z) / gd];
        off(nx, nz, 0, 0, 0.5);
        ball.x = guest.x + nx * (BALL_R + 0.24);
        ball.z = guest.z + nz * (BALL_R + 0.24);
      }
      for (let i = 0; i < 3; i++) {
        const m = beasts[i];
        for (let a = 0; a < TAKES[i].length; a++) {
          const [ax, az, ar] = part(m, i, a);
          const d = Math.hypot(ball.x - ax, ball.z - az) || 1e-3;
          const top = m.y + TALL[i];
          // (nor under one in the air: it is about to come down)
          if (d >= ar + BALL_R || ball.y - BALL_R >= top) continue;
          const [nx, nz] = [(ball.x - ax) / d, (ball.z - az) / d];
          calm = false;
          if (ball.y > top - 0.02 && ball.vy < 0) {
            // on the head: up it goes again
            ball.y = top + BALL_R;
            ball.vy = Math.max(0.9, -ball.vy * 0.6);
            ball.vx += nx * 0.5;
            ball.vz += nz * 0.5;
            m.thud = Math.max(m.thud, 1.2);
            continue;
          }
          const over = ar + BALL_R - d;
          off(nx, nz, Math.sin(m.yaw) * m.v, Math.cos(m.yaw) * m.v, 0.25);
          if (pass > 4) {
            // boxed in: they step back from it instead
            shove(m, -nx * over * 0.7, -nz * over * 0.7);
            continue;
          }
          ball.x += nx * over;
          ball.z += nz * over;
          const bx = ball.x;
          const bz = ball.z;
          fence();
          // no way out for the ball: the animal steps back instead
          const back = Math.hypot(bx - ball.x, bz - ball.z);
          if (back > 1e-6) shove(m, ball.x - bx, ball.z - bz);
        }
      }
      fence();
      if (calm) break;
    }
  };

  return {
    beasts,
    ball,
    /** whose ball it is now, -1 for nobody's */
    get lead() {
      return lead;
    },
    /** `guest` is where the visitor stands, `others` whoever else is walking the floor */
    step(dt: number, guest: P, others: readonly P[] = []) {
      const n = Math.max(1, Math.ceil(Math.min(dt, 0.1) / STEP - 1e-6));
      const h = Math.min(dt, 0.1) / n;
      if (!(h > 0)) return;
      for (let i = 0; i < n; i++) {
        const [x, z] = [ball.x, ball.z];
        fly(h);
        think(h, guest, others);
        settle(guest, others);
        const [dx, dz] = [ball.x - x, ball.z - z];
        if (ball.y <= BALL_R + 0.002) {
          ball.wx = dx / h;
          ball.wz = dz / h;
          roll(dx, dz);
        } else roll(ball.wx * h, ball.wz * h); // in the air it keeps the turn it left with
      }
    },
    /** a jump for joy; true if its feet were on the floor */
    hop(i: number, hard: number) {
      const m = beasts[i];
      if (m.act === "roll" || m.act === "flip") return false;
      if (m.act === "sit") begin(m, "play");
      return up(m, hard);
    },
    /** down on the rug for a while */
    rest(i: number, seconds: number) {
      const m = beasts[i];
      if (m.act === "play" || m.act === "sit") begin(m, "sit", seconds);
    },
  };
}
export type Play = ReturnType<typeof makePlay>;
