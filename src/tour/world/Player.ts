/**
 * The visitor: where they stand, where they look, and how they get about. Three ways to move, one at
 * a time: carried to a stop of the guided tour, walking to a tapped spot on the floor, or on foot
 * with the keys. All of them go round the furniture (walk.ts), so nobody ends up inside a table.
 */
import type { PerspectiveCamera } from "three";
import { STOPS, type Stop, type StopId } from "../plan";
import { type P, along, free, lengthOf, route, step, turn } from "../walk";

const EYE = 1.62;
const RAD = Math.PI / 180;
const MAX_FOV = 82;
const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

type View = { x: number; z: number; yaw: number; pitch: number; fov: number };

export class Player {
  p: P = { x: 0, z: 6.9 };
  yaw = 0;
  pitch = 0;
  fov = 60;
  /** which way the keys push: x right, z forward */
  push = { x: 0, z: 0, fast: false };
  private cam: PerspectiveCamera;
  private still: boolean;
  private w = 1;
  private h = 1;
  /** what covers the picture: the site's bar on top, the card below (css pixels) */
  private top = 0;
  private bottom = 0;
  private stop: Stop | null = null;
  private ride: { from: View; to: View; path: P[]; len: number; t: number; T: number } | null = null;
  private stroll: { path: P[]; from: P; len: number; d: number; v: number; turn: boolean } | null = null;
  private v = { x: 0, z: 0 };
  private bob = 0;
  private spin = { yaw: 0, pitch: 0 };

  constructor(cam: PerspectiveCamera, still: boolean) {
    this.cam = cam;
    this.still = still;
    cam.rotation.order = "YXZ";
    cam.near = 0.08;
    cam.far = 90;
  }

  /** the picture's size, and how much of it the bar above and the card below cover */
  size(w: number, h: number, top: number, bottom: number) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    // never squeeze the view into less than half the picture
    const k = Math.min(1, (this.h * 0.5) / Math.max(1, top + bottom));
    this.top = top * k;
    this.bottom = bottom * k;
    if (this.stop && !this.ride) this.apply(this.view(this.stop));
    this.place();
  }

  get aspect() {
    return this.w / (this.h - this.top - this.bottom);
  }
  /** free walking's own lens */
  private wide() {
    return this.aspect > 1 ? 56 : 70;
  }

  /** where to stand for a stop: back a little on a narrow screen, until the thing fits across it */
  private view(s: Stop): View {
    const dx = s.look[0] - s.x;
    const dz = s.look[2] - s.z;
    const flat = Math.hypot(dx, dz);
    const half = Math.tan((MAX_FOV / 2) * RAD) * this.aspect;
    let back = 0;
    const need = s.fit / 2 / half;
    while (back < 5 && flat + back < need && free(s.x - (dx / flat) * (back + 0.2), s.z - (dz / flat) * (back + 0.2))) back += 0.2;
    const x = s.x - (dx / flat) * back;
    const z = s.z - (dz / flat) * back;
    const d = Math.hypot(flat + back, s.look[1] - EYE);
    const fov = clamp((2 * Math.atan(s.fit / 2 / d / this.aspect)) / RAD, 40, MAX_FOV);
    return { x, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(s.look[1] - EYE, flat + back), fov };
  }
  private apply(v: View) {
    this.p = { x: v.x, z: v.z };
    this.yaw = v.yaw;
    this.pitch = v.pitch;
    this.fov = v.fov;
  }
  private now(): View {
    return { ...this.p, yaw: this.yaw, pitch: this.pitch, fov: this.fov };
  }

  go(id: StopId, instant = false) {
    const s = STOPS.find((q) => q.id === id);
    if (!s) return;
    this.stop = s;
    this.stroll = null;
    this.v = { x: 0, z: 0 };
    this.spin = { yaw: 0, pitch: 0 };
    const to = this.view(s);
    if (instant || this.still) {
      this.ride = null;
      this.apply(to);
      return;
    }
    const path = route(this.p, to) ?? [{ x: to.x, z: to.z }];
    const len = lengthOf(this.p, path);
    const spin = Math.abs(turn(this.yaw, to.yaw));
    this.ride = { from: this.now(), to, path, len, t: 0, T: clamp(0.7 + len / 5 + spin * 0.35, 1.1, 3.8) };
  }

  /** walk to a spot on the floor; false when there is no way there */
  walkTo(p: P): P | null {
    const path = route(this.p, p);
    if (!path) return null;
    const len = lengthOf(this.p, path);
    if (len < 0.25) return null;
    this.release();
    if (this.still) {
      this.p = path[path.length - 1];
      return this.p;
    }
    this.stroll = { path, from: this.p, len, d: 0, v: 0, turn: true };
    return path[path.length - 1];
  }

  look(dyaw: number, dpitch: number) {
    this.release(true);
    this.yaw += dyaw;
    this.pitch = clamp(this.pitch + dpitch, -1.1, 1);
    this.spin = { yaw: dyaw, pitch: dpitch };
    if (this.stroll) this.stroll.turn = false;
  }
  /** let go of a drag: the view coasts a little */
  coast(on: boolean) {
    if (!on || this.still) this.spin = { yaw: 0, pitch: 0 };
    this.coasting = on && !this.still;
  }
  private coasting = false;

  /** leave the guided tour's rails (a drag only leaves them; it doesn't stop a walk) */
  private release(keepWalk = false) {
    this.stop = null;
    this.ride = null;
    if (!keepWalk) this.stroll = null;
  }
  get busy() {
    return Boolean(this.ride || this.stroll || this.v.x || this.v.z || this.push.x || this.push.z);
  }

  /** where this is going: the end of the ride or the walk, or right here */
  get goal(): P & { yaw: number } {
    if (this.ride) return this.ride.to;
    const w = this.stroll;
    return w ? { ...w.path[w.path.length - 1], yaw: this.yaw } : { ...this.p, yaw: this.yaw };
  }

  update(dt: number) {
    const r = this.ride;
    if (r) {
      r.t = Math.min(1, r.t + dt / r.T);
      const k = smooth(r.t);
      const q = along(r.from, r.path, r.len * k);
      this.p = { x: q.x, z: q.z };
      this.yaw = r.from.yaw + turn(r.from.yaw, r.to.yaw) * k;
      this.pitch = r.from.pitch + (r.to.pitch - r.from.pitch) * k;
      this.fov = r.from.fov + (r.to.fov - r.from.fov) * k;
      if (r.t >= 1) {
        this.ride = null;
        this.apply(r.to);
      }
      this.place();
      return;
    }

    const { x: px, z: pz, fast } = this.push;
    if (px || pz) this.release();
    // on foot: a short run-up and a short stop
    const l = Math.hypot(px, pz) || 1;
    const top = fast ? 4.6 : 2.7;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const wx = ((px * c - pz * s) / l) * (px || pz ? top : 0);
    const wz = ((-px * s - pz * c) / l) * (px || pz ? top : 0);
    const e = 1 - Math.exp(-dt * 9);
    this.v.x += (wx - this.v.x) * e;
    this.v.z += (wz - this.v.z) * e;
    if (Math.hypot(this.v.x, this.v.z) < 0.02) this.v = { x: 0, z: 0 };
    let speed = Math.hypot(this.v.x, this.v.z);
    if (speed) this.p = step(this.p, this.v.x * dt, this.v.z * dt);

    const w = this.stroll;
    if (w) {
      const left = w.len - w.d;
      const want = Math.min(3.1, 0.35 + left * 2.4);
      w.v += (want - w.v) * (1 - Math.exp(-dt * 6));
      w.d = Math.min(w.len, w.d + w.v * dt);
      speed = w.v;
      const q = along(w.from, w.path, w.d);
      if (w.turn && left > 0.6) {
        const ahead = along(w.from, w.path, Math.min(w.len, w.d + 0.9));
        const want = Math.atan2(-(ahead.x - q.x), -(ahead.z - q.z));
        this.yaw += turn(this.yaw, want) * (1 - Math.exp(-dt * 2.4));
        this.pitch += (-0.04 - this.pitch) * (1 - Math.exp(-dt * 1.5));
      }
      this.p = { x: q.x, z: q.z };
      if (w.d >= w.len) this.stroll = null;
    }

    if (this.coasting) {
      const k = Math.exp(-dt * 7);
      this.spin.yaw *= k;
      this.spin.pitch *= k;
      this.yaw += this.spin.yaw;
      this.pitch = clamp(this.pitch + this.spin.pitch, -1.1, 1);
      if (Math.abs(this.spin.yaw) + Math.abs(this.spin.pitch) < 1e-4) this.coasting = false;
    }
    if (!this.stop) this.fov += (this.wide() - this.fov) * (1 - Math.exp(-dt * 3));
    this.bob = this.still ? 0 : this.bob + speed * dt * 4.6;
    this.place(speed);
  }

  private place(speed = 0) {
    const c = this.cam;
    c.position.set(this.p.x, EYE + Math.sin(this.bob) * 0.012 * Math.min(1, speed / 2), this.p.z);
    c.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    // bar and card cover some of the picture: centre the view in what is left, by sliding the lens
    const full = this.h;
    const open = this.h - this.top - this.bottom;
    c.fov = (2 * Math.atan(Math.tan((this.fov / 2) * RAD) * (full / open))) / RAD;
    c.aspect = this.w / full;
    c.setViewOffset(this.w, full, 0, (this.bottom - this.top) / 2, this.w, full);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }
}
