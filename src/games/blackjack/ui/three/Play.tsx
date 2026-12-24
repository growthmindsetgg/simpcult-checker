"use client";
/**
 * What moves on the table: the cards (a pool, dealt from the shoe with an arc,
 * a turn in the air and a short slide as they land), the chips (tossed in from
 * your edge, paid from the tray, swept away), their contact shadows, and the
 * felt's glow under a winning hand. What the hand does is a pure function of
 * the timed scene (scene.ts) and the clock, so the 3D table can join mid-hand.
 * On top of that, a little life of its own (preview.ts): between hands the
 * chips of your bet stand in the circle and the stack grows or shrinks with
 * it; a card under the pointer, or tapped, lifts toward you; a tap on bare
 * felt answers with a ring.
 */
import { useEffect, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { CARD, CHIP, DISCARD_POS, FELT, SHOE_MOUTH, SPOT_Z, TRAY, handX, slotFor, stackSpot } from "./layout";
import { setCardCell, DENOMS, type Denom, type Kit } from "./kit";
import { BACK_CELL, cellOf } from "./textures";
import { FX_EVENT, T, chipsFor, clamp01, easeInOutCubic, easeOutBack, easeOutCubic, getScene, type SceneCard, type TableFx } from "../scene";
import { getBetPreview, touchTable } from "../preview";

const POOL = 44;
const CHIP_CAP = 48;
const STACK_BLOBS = 10;

type Slot = {
  group: THREE.Group;
  front: THREE.Mesh;
  blob: THREE.Mesh;
  key: string | null;
  cell: number;
  /** last drawn position, for re-layout (a split) and the sweep to the discard */
  pos: THREE.Vector3;
  yaw: number;
  phi: number;
  landed: boolean;
  sweepFrom: THREE.Vector3 | null;
  /** 0..1: raised toward you (the pointer is on it, or it was just tapped) */
  lift: number;
  tappedAt: number;
};

/** a chip of the standing bet: when it dropped in, or when it was taken off again */
type BetChip = { d: Denom; at: number; gone: number | null };
const BET = { drop: 320, stagger: 38, off: 240 } as const;
const TAP_LIFT = 900;
const RIPPLE = 700;

const qYaw = new THREE.Quaternion();
const qLay = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const qFlip = new THREE.Quaternion();
const qTilt = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const Yl = new THREE.Vector3(0, 1, 0);
const Xl = new THREE.Vector3(1, 0, 0);
const mouth = new THREE.Vector3(...SHOE_MOUTH);
const discard = new THREE.Vector3(DISCARD_POS[0], 0.065, DISCARD_POS[2]);

/** the moving parts, as a plain object the frame loop drives (three objects are mutable by nature) */
class TablePlay {
  pool: Slot[] = [];
  chipMeshes = {} as Record<Denom, THREE.InstancedMesh>;
  stackBlobs: THREE.Mesh[] = [];
  glows: THREE.Mesh[] = [];
  fx: { glow: { kind: TableFx["kind"]; at: number }[]; wobble: { hand: number; at: number }[] } = { glow: [], wobble: [] };
  /** the bet between hands, chip by chip, and how many of its chips stood there when the hand took over */
  bet: BetChip[] = [];
  private betFor: number | null = null;
  /** the scene's bet stack that took the standing chips over: it is already down, it only gets pushed in */
  private taken = "";
  private ripple: THREE.Mesh;
  private rippleAt = -Infinity;
  /** where a mouse rests on the felt (metres); null off the table and on touch */
  pointer: { x: number; z: number } | null = null;
  chipScratch = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), e: new THREE.Euler() };
  reducedMotion = false;
  private blobGeo: THREE.PlaneGeometry;
  private ringGeo: THREE.PlaneGeometry;

  constructor(
    kit: Kit,
    private shadows: boolean,
  ) {
    // the card pool: a front (its own UVs), the shared back, a contact shadow
    this.blobGeo = new THREE.PlaneGeometry(1, 1);
    this.blobGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < POOL; i++) {
      const group = new THREE.Group();
      const front = new THREE.Mesh(kit.cardFront(), kit.mat.card);
      const back = new THREE.Mesh(kit.geo.cardBack, kit.mat.card);
      front.castShadow = back.castShadow = shadows;
      group.add(front, back);
      // parked under the floor, visible: the stage compiles every program before the first frame
      group.position.set(0, -5, 0);
      const blob = new THREE.Mesh(this.blobGeo, kit.mat.blob);
      blob.position.set(0, -5, 0);
      blob.renderOrder = 1;
      this.pool.push({ group, front, blob, key: null, cell: BACK_CELL, pos: new THREE.Vector3(), yaw: 0, phi: Math.PI, landed: false, sweepFrom: null, lift: 0, tappedAt: -Infinity });
    }
    // chips: one instanced mesh per denomination, one parked chip each so its program compiles up front
    for (const d of DENOMS) {
      const mesh = new THREE.InstancedMesh(kit.geo.chip, kit.mat.chip[d], CHIP_CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = shadows;
      mesh.frustumCulled = false;
      mesh.setMatrixAt(0, PARK);
      mesh.count = 1;
      this.chipMeshes[d] = mesh;
    }
    for (let i = 0; i < STACK_BLOBS; i++) {
      const b = new THREE.Mesh(this.blobGeo, kit.mat.blob);
      b.position.set(0, -5, 0);
      this.stackBlobs.push(b);
    }
    // the felt's glow under a hand that won
    this.ringGeo = new THREE.PlaneGeometry(0.34, 0.34);
    this.ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(this.ringGeo, kit.mat.glow.clone());
      m.position.set(0, 0.0015, SPOT_Z);
      m.renderOrder = 2;
      this.glows.push(m);
    }
    // the ring a tap leaves on the felt
    this.ripple = new THREE.Mesh(this.ringGeo, kit.mat.glow.clone());
    this.ripple.position.set(0, -5, 0);
    this.ripple.renderOrder = 2;
  }

  get objects(): THREE.Object3D[] {
    return [...this.pool.map((s) => s.group), ...this.pool.map((s) => s.blob), ...DENOMS.map((d) => this.chipMeshes[d]), ...this.stackBlobs, ...this.glows, this.ripple];
  }

  /** the topmost card lying at (x, z) on the felt, or null */
  cardAt(x: number, z: number): Slot | null {
    let best: Slot | null = null;
    for (const s of this.pool) {
      if (!s.landed || !s.key || s.key.startsWith("x") || !s.group.visible) continue;
      const dx = x - s.pos.x;
      const dz = z - s.pos.z;
      const c = Math.cos(s.yaw);
      const n = Math.sin(s.yaw);
      if (Math.abs(dx * c - dz * n) > CARD.w / 2 || Math.abs(dx * n + dz * c) > CARD.h / 2) continue;
      if (!best || s.pos.y > best.pos.y) best = s;
    }
    return best;
  }

  /** a tap or click on the table: a card lifts, bare felt rings (the dealer looks at either) */
  tap(x: number, z: number) {
    const s = this.cardAt(x, z);
    const now = performance.now();
    if (s) s.tappedAt = now;
    else if (!this.reducedMotion) {
      this.rippleAt = now;
      this.ripple.position.set(x, 0.0017, z);
    }
    touchTable(x, z, !s);
  }

  /** keeps the standing chips in step with the bet: the shared bottom of the stack stays put */
  private syncBet(now: number, chips: number[]) {
    const standing = this.bet.filter((c) => c.gone === null);
    let same = 0;
    while (same < chips.length && same < standing.length && standing[same].d === chips[same]) same++;
    standing.slice(same).forEach((c) => (c.gone = now));
    chips.slice(same).forEach((d, i) => this.bet.push({ d: d as Denom, at: now + (this.betFor === null ? 0 : 60) + i * BET.stagger, gone: null }));
    this.bet = this.bet.filter((c) => c.gone === null || now - c.gone < BET.off);
  }

  setReducedMotion(v: boolean) {
    this.reducedMotion = v;
  }

  /** game-feel events: a bust shudders the hand, a win lights the felt */
  onFx(d: TableFx) {
    if (d.hand < 0) return;
    if (d.kind === "bust") this.fx.wobble[d.hand] = { hand: d.hand, at: d.at };
    this.fx.glow[d.hand] = { kind: d.kind, at: d.at };
  }

  dispose() {
    this.glows.forEach((g) => (g.material as THREE.Material).dispose());
    (this.ripple.material as THREE.Material).dispose();
    this.ringGeo.dispose();
    this.blobGeo.dispose();
    DENOMS.forEach((d) => this.chipMeshes[d].dispose());
  }

  update(dtFrame: number) {
    const ease = 1 - Math.exp(-dtFrame / 0.07);
    const scene = getScene();
    const now = performance.now();
    const quick = this.reducedMotion;

    // ── assign this.pool slots to the cards on the table and on their way to the discard ──
    const live = new Map<string, { card: SceneCard; discardAt: number | null }>();
    for (const c of scene.cards) live.set(c.key, { card: c, discardAt: null });
    if (scene.discard && now < scene.discard.at + T.sweep + 50) for (const c of scene.discard.cards) live.set(`x${c.key}`, { card: c, discardAt: scene.discard.at });
    const byKey = new Map<string, Slot>();
    for (const s of this.pool) {
      if (s.key && live.has(s.key)) byKey.set(s.key, s);
      else if (s.key && s.key.startsWith("x") === false && live.has(`x${s.key}`) && !byKey.has(`x${s.key}`)) {
        // a card that just went to the discard keeps its slot (and where it was)
        s.key = `x${s.key}`;
        s.sweepFrom = s.pos.clone();
        byKey.set(s.key, s);
      } else if (s.key) {
        s.key = null;
      }
    }
    for (const [key] of live) {
      if (byKey.has(key)) continue;
      const free = this.pool.find((s) => s.key === null);
      if (!free) break;
      free.key = key;
      free.landed = false;
      free.sweepFrom = null;
      byKey.set(key, free);
    }

    // ── draw each card ──
    const over = this.pointer ? this.cardAt(this.pointer.x, this.pointer.z) : null;
    let blobN = 0;
    for (const s of this.pool) {
      const entry = s.key ? live.get(s.key) : undefined;
      if (!entry) {
        s.group.visible = false;
        s.blob.visible = false;
        continue;
      }
      const { card, discardAt } = entry;
      const cell = card.code ? cellOf(card.code) : BACK_CELL;
      if (cell !== s.cell) {
        setCardCell(s.front.geometry, cell);
        s.cell = cell;
      }
      const slot = slotFor(card.owner, card.index, scene.hands, card.sideways);
      let x = slot.x;
      let y = slot.y;
      let z = slot.z;
      let yaw = slot.yaw;
      let phi = card.code === null ? Math.PI : 0;
      let tilt = 0;
      let visible = true;

      if (discardAt !== null) {
        const from = s.sweepFrom ?? s.pos;
        const t = quick ? 1 : clamp01((now - discardAt) / T.sweep);
        const e = easeInOutCubic(t);
        x = THREE.MathUtils.lerp(from.x, discard.x, e);
        z = THREE.MathUtils.lerp(from.z, discard.z, e);
        y = THREE.MathUtils.lerp(from.y, discard.y, e) + Math.sin(Math.PI * t) * 0.05;
        yaw = THREE.MathUtils.lerp(s.yaw, -0.5, e);
        phi = THREE.MathUtils.lerp(s.phi, Math.PI, e);
        visible = t < 1;
      } else {
        const t = quick ? (now >= card.at ? 1 : -1) : (now - card.at) / T.flight;
        if (t < 0) visible = false;
        else if (t < 1) {
          // in the air: out of the shoe face down, an arc, a turn, a short slide as it lands
          const h = easeOutBack(t, 0.9);
          x = THREE.MathUtils.lerp(mouth.x, slot.x, h);
          z = THREE.MathUtils.lerp(mouth.z, slot.z, h);
          y = THREE.MathUtils.lerp(mouth.y, slot.y, easeOutCubic(t)) + Math.sin(Math.PI * Math.min(1, t * 1.15)) * 0.055;
          yaw = THREE.MathUtils.lerp(0.9, slot.yaw, easeOutCubic(t));
          const turn = easeInOutCubic(clamp01((t - 0.12) / 0.7));
          phi = THREE.MathUtils.lerp(Math.PI, card.code === null ? Math.PI : 0, turn);
          tilt = Math.sin(Math.PI * t) * 0.18;
          s.landed = false;
        } else {
          // resting; a re-layout (a split) glides there with weight
          if (s.landed) {
            const k = 1 - Math.exp(-14 * (1 / 60));
            x = s.pos.x + (slot.x - s.pos.x) * k;
            z = s.pos.z + (slot.z - s.pos.z) * k;
            y = s.pos.y + (slot.y - s.pos.y) * k;
            yaw = s.yaw + (slot.yaw - s.yaw) * k;
          }
          s.landed = true;
          if (card.flipAt !== null) {
            const ft = quick ? (now >= card.flipAt ? 1 : 0) : clamp01((now - card.flipAt) / T.flip);
            const e = easeInOutCubic(ft);
            phi = Math.PI * (1 - e);
            y += Math.sin(Math.PI * ft) * 0.035;
            tilt = Math.sin(Math.PI * ft) * 0.1;
          }
        }
        // a bust: the hand shudders once
        const wob = card.owner !== "dealer" ? this.fx.wobble[card.owner] : undefined;
        if (wob && !quick) {
          const dt = (now - wob.at) / 1000;
          if (dt < 0.5) x += Math.sin(dt * 55) * 0.006 * Math.exp(-dt * 7);
        }
      }

      s.group.visible = visible;
      if (!visible) {
        s.blob.visible = false;
        continue;
      }
      s.pos.set(x, y, z);
      s.yaw = yaw;
      s.phi = phi;
      // raised toward you: only the drawing moves, the card's own place (s.pos) stays
      const raised = s.landed && discardAt === null && (s === over || now - s.tappedAt < TAP_LIFT);
      s.lift = quick ? 0 : s.lift + ((raised ? 1 : 0) - s.lift) * ease;
      if (s.lift > 0.002) {
        y += 0.034 * s.lift;
        z += 0.012 * s.lift;
        tilt += 0.34 * s.lift;
      }
      qYaw.setFromAxisAngle(Y, yaw);
      qFlip.setFromAxisAngle(Yl, phi);
      qTilt.setFromAxisAngle(Xl, tilt);
      s.group.position.set(x, y, z);
      s.group.quaternion.copy(qYaw).multiply(qLay).multiply(qTilt).multiply(qFlip);
      // the shadow stays on the felt, softer and wider as the card rises
      const lift = Math.max(0, y - 0.002);
      s.blob.visible = !this.shadows || lift > 0.01;
      s.blob.position.set(x + lift * 0.15, 0.0006 + blobN * 0.00001, z + lift * 0.1);
      s.blob.rotation.y = yaw;
      const spread = 1 + lift * 9;
      s.blob.scale.set(0.16 * spread, 1, 0.21 * spread);
      blobN++;
    }

    // ── chips ──
    const counts = {} as Record<Denom, number>;
    for (const d of DENOMS) counts[d] = 0;
    const { m, q, p, s: sc, e } = this.chipScratch;
    let blob = 0;

    // the bet standing ready between hands; when the hand starts, its own bet stack takes these over
    const onTable = scene.stacks.find((st) => st.leaveAt === null || now < st.leaveAt + T.sweep);
    if (onTable) {
      if (this.betFor !== null) this.taken = scene.stacks.find((st) => st.kind === "bet" && st.at > now - 1500)?.key ?? "";
      this.bet.length = 0;
      this.betFor = null;
    } else {
      const want = getBetPreview();
      if (want !== this.betFor) {
        this.syncBet(now, want === null ? [] : chipsFor(want));
        this.betFor = want;
      }
      let i = 0;
      for (const c of this.bet) {
        if (counts[c.d] >= CHIP_CAP) continue;
        const t = c.gone !== null ? 1 : quick ? 1 : (now - c.at) / BET.drop;
        if (t < 0) continue;
        const off = c.gone === null ? 0 : quick ? 1 : clamp01((now - c.gone) / BET.off);
        const h = easeOutCubic(clamp01(t));
        const rest = CHIP.h / 2 + i * CHIP.h;
        // in: dropped from just above; off: slid back toward you, sinking out at the rail
        p.set(Math.sin(i * 12.9898) * 0.0008, THREE.MathUtils.lerp(rest + 0.13, rest, h) + (t < 1.25 && t >= 1 ? Math.sin((Math.PI * (t - 1)) / 0.25) * 0.004 : 0), SPOT_Z + Math.cos(i * 78.233) * 0.0008);
        if (off > 0) p.set(p.x, rest + 0.05 * Math.sin(Math.PI * off), SPOT_Z + 0.34 * easeInOutCubic(off));
        e.set((1 - h) * 1.1, i * 1.7, (1 - h) * 0.5);
        const k = off > 0.7 ? Math.max(0.001, 1 - (off - 0.7) / 0.3) : 1;
        sc.setScalar(k);
        m.compose(p, q.setFromEuler(e), sc);
        this.chipMeshes[c.d].setMatrixAt(counts[c.d]++, m);
        if (c.gone === null) i++;
      }
      sc.setScalar(1);
      if (i > 0 && !this.shadows) {
        const b = this.stackBlobs[blob++];
        b.visible = true;
        b.position.set(0.004, 0.0005, SPOT_Z + 0.004);
        b.scale.set(0.1, 1, 0.1);
      }
    }
    for (const st of scene.stacks) {
      const chips = chipsFor(st.amount);
      const [sx, sz] = stackSpot(st.hand, scene.hands, st.kind);
      let leaving = 0;
      if (st.leaveAt !== null && now >= st.leaveAt) leaving = quick ? 1 : clamp01((now - st.leaveAt) / T.sweep);
      if (leaving >= 1) continue;
      const toX = st.leaveTo === "dealer" ? TRAY.x + (sx - TRAY.x) * 0.2 : sx;
      const toZ = st.leaveTo === "dealer" ? TRAY.z + 0.03 : 0.98;
      let topY = 0;
      let visibleChips = 0;
      chips.forEach((dn, i) => {
        const d = dn as Denom;
        if (counts[d] >= CHIP_CAP) return;
        const standing = st.key === this.taken;
        let t = quick ? (now >= st.at ? 1.3 : -1) : (now - st.at - i * T.chipStagger) / T.chipFlight;
        // already down (the bet you built): it stays where it stands, and gives one hop as it's taken
        const hop = standing && !quick ? Math.sin(Math.PI * clamp01((now - st.at) / T.chipFlight)) * 0.018 : 0;
        if (standing) t = 1.3;
        if (t < 0) return;
        // a little hand-stacked wobble, the same every frame
        const jx = Math.sin(i * 12.9898 + st.amount) * 0.0007;
        const jz = Math.cos(i * 78.233 + st.amount) * 0.0007;
        const restY = CHIP.h / 2 + i * CHIP.h;
        const fromX = st.kind === "pay" ? TRAY.x : sx;
        const fromZ = st.kind === "pay" ? TRAY.z : 0.82;
        const fromY = st.kind === "pay" ? 0.03 : 0.16;
        let cx = sx + jx;
        let cz = sz + jz;
        let cy = restY;
        e.set(0, i * 1.7 + st.amount * 0.01, 0);
        if (t < 1) {
          const h = easeOutCubic(t);
          cx = THREE.MathUtils.lerp(fromX, sx + jx, h);
          cz = THREE.MathUtils.lerp(fromZ, sz + jz, h);
          cy = THREE.MathUtils.lerp(fromY, restY, h) + Math.sin(Math.PI * t) * (st.kind === "pay" ? 0.05 : 0.08);
          // a toss tumbles; it lands flat
          e.x = (1 - h) * 2.4;
          e.z = (1 - h) * 0.8;
        } else if (t < 1.3) {
          // the clack: a tiny bounce as it settles
          cy += Math.sin((Math.PI * (t - 1)) / 0.3) * 0.0035;
        }
        cy += hop;
        if (leaving > 0) {
          const k = easeInOutCubic(leaving);
          cx = THREE.MathUtils.lerp(cx, toX + jx, k);
          cz = THREE.MathUtils.lerp(cz, toZ + jz, k);
        }
        q.setFromEuler(e);
        p.set(cx, cy, cz);
        m.compose(p, q, sc);
        this.chipMeshes[d].setMatrixAt(counts[d]++, m);
        topY = Math.max(topY, cy);
        visibleChips++;
      });
      if (visibleChips > 0 && blob < STACK_BLOBS && !this.shadows) {
        const b = this.stackBlobs[blob++];
        const lx = leaving > 0 ? THREE.MathUtils.lerp(sx, toX, easeInOutCubic(leaving)) : sx;
        const lz = leaving > 0 ? THREE.MathUtils.lerp(sz, toZ, easeInOutCubic(leaving)) : sz;
        b.visible = true;
        b.position.set(lx + 0.004, 0.0005, lz + 0.004);
        b.scale.set(0.1, 1, 0.1);
      }
    }
    for (let i = blob; i < STACK_BLOBS; i++) this.stackBlobs[i].visible = false;
    for (const d of DENOMS) {
      const mesh = this.chipMeshes[d];
      if (counts[d] === 0) {
        // keep one parked chip: an instanced mesh with count 0 still draws nothing, but stays compiled
        mesh.setMatrixAt(0, PARK);
        counts[d] = 1;
      }
      mesh.count = counts[d];
      mesh.instanceMatrix.needsUpdate = true;
    }

    // ── a tap's ring ──
    {
      const mat = this.ripple.material as THREE.MeshBasicMaterial;
      const t = (now - this.rippleAt) / RIPPLE;
      this.ripple.visible = t >= 0 && t < 1;
      if (this.ripple.visible) {
        const s = 0.25 + 0.75 * easeOutCubic(t);
        this.ripple.scale.set(s, 1, s);
        mat.opacity = 1 - t * t;
        mat.color.set("#d9d0ff").multiplyScalar(1.5);
      }
    }

    // ── felt glow ──
    this.glows.forEach((g, i) => {
      const f = this.fx.glow[i];
      const mat = g.material as THREE.MeshBasicMaterial;
      g.position.x = handX(i, scene.hands);
      if (!f || scene.outcomeAt === null || f.kind === "lose" || f.kind === "bust") {
        mat.opacity = 0;
        g.visible = false;
        return;
      }
      const dt = (now - f.at) / 1000;
      const a = dt < 0 ? 0 : dt < 0.25 ? dt / 0.25 : dt < 2.3 ? 1 : Math.max(0, 1 - (dt - 2.3) / 0.7);
      const pulse = quick ? 1 : 0.85 + 0.15 * Math.sin(dt * 6);
      mat.opacity = a * pulse * (f.kind === "push" ? 0.5 : 1);
      // the glow's core passes the bloom threshold (an emitter); a push only warms the felt
      mat.color.set(f.kind === "push" ? "#ddd7fe" : f.kind === "blackjack" ? "#f6dc95" : "#ff3fae").multiplyScalar(f.kind === "push" ? 0.6 : f.kind === "blackjack" ? 2.2 : 1.8);
      g.visible = mat.opacity > 0.001;
    });
  }
}

export function Play({ kit, shadows, reducedMotion }: { kit: Kit; shadows: boolean; reducedMotion: boolean }) {
  const [play] = useState(() => new TablePlay(kit, shadows));
  useEffect(() => {
    play.setReducedMotion(reducedMotion);
  }, [play, reducedMotion]);
  useEffect(() => {
    const on = (e: Event) => play.onFx((e as CustomEvent<TableFx>).detail);
    window.addEventListener(FX_EVENT, on);
    return () => {
      window.removeEventListener(FX_EVENT, on);
      play.dispose();
    };
  }, [play]);
  // the table answers the pointer: hover (mouse) and tap, read off the felt's plane
  const get = useThree((s) => s.get);
  useEffect(() => {
    const el = get().gl.domElement;
    const ray = new THREE.Raycaster();
    const felt = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const at = (e: PointerEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      ray.setFromCamera(ndc, get().camera);
      const p = ray.ray.intersectPlane(felt, hit);
      if (!p || p.z < FELT.z0) return null;
      const u = p.x / FELT.a;
      const v = (p.z - FELT.z0) / FELT.b;
      return u * u + v * v <= 1 ? { x: p.x, z: p.z } : null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "touch") play.pointer = at(e);
    };
    const leave = () => {
      play.pointer = null;
    };
    const click = (e: MouseEvent) => {
      const p = at(e);
      if (p) play.tap(p.x, p.z);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("click", click);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("click", click);
    };
  }, [get, play]);
  useFrame((_, dt) => play.update(Math.min(dt, 0.1)));
  return (
    <group>
      {play.objects.map((o) => (
        <primitive key={o.uuid} object={o} />
      ))}
    </group>
  );
}

const PARK = new THREE.Matrix4().makeTranslation(0, -5, 0);
