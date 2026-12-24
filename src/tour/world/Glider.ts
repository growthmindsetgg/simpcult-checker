/**
 * The home page's camera in the 3D room. The places stand on a ring (glide.ts, orbit.ts): a drag
 * moves it along the ring, a name or an arrow key sends it straight to a place, the way a visitor
 * could walk, turning to the view it will have there as it goes. Every number in it is a damped
 * spring, so a new wish halfway bends the trip, it never jumps, and it comes to rest by itself.
 */
import type { PerspectiveCamera } from "three";
import { SIGHTS, damp } from "../glide";
import { openingOf } from "../opening";
import { away, slot } from "../orbit";
import { SEAT_X, standOf } from "../stands";
import { EYE, type Frame, type Lens, RAD, type View, clamp, lensOf, openAspect, viewOf } from "../view";
import { type P, along, lengthOf, route, turn } from "../walk";

/** seconds the camera is behind the point that runs ahead of it on the route */
const FOLLOW = 0.34;
/** seconds to come to a stop, and to finish a turn */
const EASE = 0.62;
const TURN = 0.45;
/** the turning follows a direction that sets off and stops softly itself, so it does too */
const LAG = 0.26;
/** the fastest walk and turn (metres and radians a second): a slow pan */
const MAX_WALK = 5;
const MAX_TURN = 50 * RAD;
/** the same with a hand on it: seconds behind the hand, and how much faster it may go to keep up */
const HELD = 0.2;
const HASTE = 1.5;
/** seconds the camera is behind its spot on the ring */
const CLOSE = 0.2;
/** how far a drag up or down tips the picture (it goes with the hand), and how far the camera sinks or rises with it */
const TIP = { pitch: 7 * RAD, up: 0.3, yaw: 5 * RAD };

type Shot = View & { y: number; lens: Lens };
/** from one place on the ring to the next: the shots at both ends, the way between, and how fast it may be made */
type Leg = { a: Shot; b: Shot; pts: P[]; len: number; by: number; rate: number };

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const soft = (k: number) => k * k * (3 - 2 * k);

export class Glider {
  yaw = 0;
  /** where it is going, so the crew keeps out of the way */
  goal: Shot;
  /** where on the ring it is, where it is wanted, and whether a hand is on it */
  u = 0;
  private vu = 0;
  private to = 0;
  private held = false;
  private p: P = { x: 0, z: 0 };
  private v: P = { x: 0, z: 0 };
  private y = EYE;
  private vy = 0;
  private pitch = 0;
  private spin = 0;
  private nod = 0;
  /** the direction ahead of the turn, and its speed (yaw, then pitch) */
  private aim = { yaw: 0, pitch: 0, vy: 0, vp: 0 };
  private lens: Lens = { fov: 60, aspect: 1.6, x: 0, y: 0 };
  private slide = { fov: 0, x: 0, y: 0 };
  /** a straight trip being made: its corners, its length, how far along the point ahead is, and its speed */
  private way: { from: P; pts: P[]; len: number; at: number; v: number; max: number } | null = null;
  private tip = { x: 0, y: 0, vx: 0, vy: 0 };
  private frame: Frame = { w: 1280, h: 800, top: 0, bottom: 0 };
  private shots: (Shot | undefined)[] = [];
  private legs: (Leg | undefined)[] = [];
  private cam: PerspectiveCamera;

  constructor(cam: PerspectiveCamera, frame: Frame) {
    this.cam = cam;
    cam.rotation.order = "YXZ";
    this.frame = frame;
    this.goal = this.shot(0);
    this.rest();
  }

  /** the picture's size and what covers it: a resize re-frames the present place at once */
  size(frame: Frame) {
    this.frame = frame;
    this.shots = [];
    this.legs = [];
    this.goal = this.shot(this.to);
    if (this.way) this.trip();
    else if (Math.abs(this.to - this.u) < 0.02) this.rest();
  }

  /** the picture at place `i` of the ring */
  private shot(i: number): Shot {
    const n = slot(Math.round(i));
    const have = this.shots[n];
    if (have) return have;
    const { w, h } = this.frame;
    let made: Shot;
    if (n === 0) {
      const o = openingOf(w / h, SEAT_X);
      made = { ...o, lens: { fov: o.fov, aspect: w / h, x: (-o.slide[0] * w) / 2, y: (o.slide[1] * h) / 2 } };
    } else {
      const v = viewOf(standOf(SIGHTS[n].id), openAspect(this.frame));
      made = { ...v, y: EYE, lens: lensOf(this.frame, v.fov) };
    }
    return (this.shots[n] = made);
  }
  private leg(i: number): Leg {
    const n = slot(i);
    const have = this.legs[n];
    if (have) return have;
    const a = this.shot(n);
    const b = this.shot(n + 1);
    const pts = route(a, b) ?? [{ x: b.x, z: b.z }];
    const len = lengthOf(a, pts);
    const by = turn(a.yaw, b.yaw);
    return (this.legs[n] = { a, b, pts, len, by, rate: Math.min(2, MAX_WALK / Math.max(0.1, len), MAX_TURN / Math.max(0.01, Math.abs(by))) });
  }

  /** at the place, standing still */
  private rest() {
    const g = this.goal;
    this.way = null;
    this.u = this.to;
    this.vu = 0;
    this.p = { x: g.x, z: g.z };
    this.v = { x: 0, z: 0 };
    this.y = g.y;
    this.vy = 0;
    this.yaw = g.yaw;
    this.pitch = g.pitch;
    this.aim = { yaw: this.yaw, pitch: this.pitch, vy: 0, vp: 0 };
    this.lens = { ...g.lens };
    this.slide = { fov: 0, x: 0, y: 0 };
    this.spin = this.nod = 0;
    this.place();
  }

  /** straight to place `u` of the ring, by foot */
  go(u: number) {
    this.to = u;
    this.held = false;
    this.goal = this.shot(u);
    this.trip();
  }
  /** there at once (reduced motion) */
  jump(u: number) {
    this.to = u;
    this.goal = this.shot(u);
    this.rest();
  }
  /** a hand moves the ring to `u` (`held`), or has let go and wants it to come to rest there */
  steer(u: number, held: boolean) {
    if (this.way) {
      // on a trip a hand only tips the picture; letting go somewhere else sends it there
      if (!held && slot(Math.round(u)) !== slot(Math.round(this.to))) this.go(u);
      return;
    }
    this.to = u;
    this.held = held;
    this.goal = this.shot(u);
  }
  /** the number of the place it is at, or on its way to */
  get at() {
    return slot(Math.round(this.held && !this.way ? this.u : this.to));
  }
  /** true while it makes a straight trip */
  get tripping() {
    return this.way !== null;
  }
  /** at rest at a place, nobody holding it */
  get still() {
    return !this.way && !this.held && Math.abs(this.to - this.u) < 0.004 && Math.abs(this.vu) < 0.02 && this.speed.move < 0.03 && Math.abs(this.spin) < 0.006;
  }
  /** how far it is from the machines: 0 there, 1 a place away or more */
  get out() {
    return this.way ? (slot(Math.round(this.to)) === 0 ? 0 : 1) : Math.min(1, away(this.u));
  }

  private trip() {
    const from = { ...this.p };
    const g = this.goal;
    const pts = route(from, g) ?? [{ x: g.x, z: g.z }];
    const len = lengthOf(from, pts);
    // carry on at the speed there is, as far as it points down the new way
    const a = along(from, pts, Math.min(0.3, len));
    const d = Math.hypot(a.x - from.x, a.z - from.z) || 1;
    const v = Math.max(0, (this.v.x * (a.x - from.x) + this.v.z * (a.z - from.z)) / d);
    if (!this.way) this.aim = { yaw: this.yaw, pitch: this.pitch, vy: this.spin, vp: this.nod };
    // a long way is walked faster, up to a brisk glide
    this.way = { from, pts, len, at: Math.min(len, v * FOLLOW), v, max: clamp(len / 2, 1.5, MAX_WALK) };
  }

  /** x, y: how far a hand has pulled the picture aside and up or down, -1 to 1 (0 when it let go) */
  update(dt: number, x: number, y: number) {
    if (this.way) this.walk(dt, this.way);
    else this.ring(dt);
    const t = this.tip;
    [t.x, t.vx] = damp(t.x, t.vx, this.way ? clamp(x, -1, 1) : 0, 0.4, 5, dt);
    [t.y, t.vy] = damp(t.y, t.vy, clamp(y, -1, 1), 0.4, 5, dt);
    this.place();
  }

  private walk(dt: number, w: NonNullable<Glider["way"]>) {
    const g = this.goal;
    [w.at, w.v] = damp(w.at, w.v, w.len, EASE, w.max, dt);
    const ahead = along(w.from, w.pts, w.at);
    [this.p.x, this.v.x] = damp(this.p.x, this.v.x, ahead.x, FOLLOW, 14, dt);
    [this.p.z, this.v.z] = damp(this.p.z, this.v.z, ahead.z, FOLLOW, 14, dt);
    [this.y, this.vy] = damp(this.y, this.vy, g.y, EASE, 1, dt);
    // it turns while it goes, the short way round to the view it will have there: the least turning
    // there is, and arriving is one motion, not a walk and then a turn
    const a = this.aim;
    let by: number;
    [by, a.vy] = damp(0, a.vy, turn(a.yaw, g.yaw), TURN, MAX_TURN, dt, true);
    a.yaw += by;
    [a.pitch, a.vp] = damp(a.pitch, a.vp, g.pitch, TURN, 0.6, dt, true);
    [this.yaw, this.spin] = damp(this.yaw, this.spin, a.yaw, LAG, 9, dt, true);
    [this.pitch, this.nod] = damp(this.pitch, this.nod, a.pitch, LAG, 9, dt, true);
    this.zoom(dt, g.lens, EASE);
    const near = w.len - w.at < 2e-3 && Math.hypot(g.x - this.p.x, g.z - this.p.z) < 2e-3 && Math.abs(turn(this.yaw, g.yaw)) < 2e-3 && Math.abs(this.lens.fov - g.lens.fov) < 0.05;
    if (!near) return;
    // there: back on the ring, at this place
    this.way = null;
    this.u = this.to = Math.round(this.to);
    this.vu = 0;
  }

  private ring(dt: number) {
    const leg = this.leg(Math.floor(this.u + (this.to < this.u ? -1e-6 : 1e-6)));
    [this.u, this.vu] = damp(this.u, this.vu, this.to, this.held ? HELD : EASE, leg.rate * (this.held ? HASTE : 1), dt);
    if (!this.held && Math.abs(this.to - this.u) < 1e-3 && Math.abs(this.vu) < 0.01) {
      this.u = this.to;
      this.vu = 0;
    }
    const i = Math.floor(this.u);
    const l = this.leg(i);
    const k = this.u - i;
    const s = soft(k);
    const at = along(l.a, l.pts, l.len * k);
    [this.p.x, this.v.x] = damp(this.p.x, this.v.x, at.x, CLOSE, 14, dt, true);
    [this.p.z, this.v.z] = damp(this.p.z, this.v.z, at.z, CLOSE, 14, dt, true);
    [this.y, this.vy] = damp(this.y, this.vy, mix(l.a.y, l.b.y, s), CLOSE, 3, dt, true);
    let by: number;
    [by, this.spin] = damp(0, this.spin, turn(this.yaw, l.a.yaw + l.by * k), CLOSE, 9, dt, true);
    this.yaw += by;
    [this.pitch, this.nod] = damp(this.pitch, this.nod, mix(l.a.pitch, l.b.pitch, s), CLOSE, 9, dt, true);
    const [a, b] = [l.a.lens, l.b.lens];
    this.zoom(dt, { fov: mix(a.fov, b.fov, s), aspect: a.aspect, x: mix(a.x, b.x, s), y: mix(a.y, b.y, s) }, CLOSE);
  }

  private zoom(dt: number, want: Lens, time: number) {
    const s = this.slide;
    [this.lens.fov, s.fov] = damp(this.lens.fov, s.fov, want.fov, time, 60, dt);
    [this.lens.x, s.x] = damp(this.lens.x, s.x, want.x, time, 900, dt);
    [this.lens.y, s.y] = damp(this.lens.y, s.y, want.y, time, 900, dt);
    this.lens.aspect = want.aspect;
  }

  /** how fast it goes and turns (metres and degrees a second), for the checks */
  get speed() {
    return { move: Math.hypot(this.v.x, this.v.z), turn: this.spin / RAD };
  }

  private place() {
    const c = this.cam;
    const { x, y } = this.tip;
    c.position.set(this.p.x, this.y - y * TIP.up, this.p.z);
    c.rotation.set(this.pitch + y * TIP.pitch, this.yaw + x * TIP.yaw, 0, "YXZ");
    const f = this.frame;
    c.fov = this.lens.fov;
    c.aspect = this.lens.aspect;
    c.setViewOffset(f.w, f.h, this.lens.x, this.lens.y, f.w, f.h);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }
}
