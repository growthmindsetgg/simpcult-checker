"use client";
/**
 * What moves on the table: the cards (a pool, dealt from the shoe with an arc,
 * a turn in the air and a short slide as they land), the chips (tossed in from
 * your edge, paid from the tray, swept away), their contact shadows, and the
 * felt's glow under a winning hand. Every frame is a pure function of the
 * timed scene (scene.ts) and the clock, so the 3D table can join mid-hand.
 */
import { useEffect, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { CHIP, DISCARD_POS, SHOE_MOUTH, SPOT_Z, TRAY, handX, slotFor, stackSpot } from "./layout";
import { setCardCell, DENOMS, type Denom, type Kit } from "./kit";
import { BACK_CELL, cellOf } from "./textures";
import { FX_EVENT, T, chipsFor, clamp01, easeInOutCubic, easeOutBack, easeOutCubic, getScene, type SceneCard, type TableFx } from "../scene";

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
};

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
      this.pool.push({ group, front, blob, key: null, cell: BACK_CELL, pos: new THREE.Vector3(), yaw: 0, phi: Math.PI, landed: false, sweepFrom: null });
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
  }

  get objects(): THREE.Object3D[] {
    return [...this.pool.map((s) => s.group), ...this.pool.map((s) => s.blob), ...DENOMS.map((d) => this.chipMeshes[d]), ...this.stackBlobs, ...this.glows];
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
    this.ringGeo.dispose();
    this.blobGeo.dispose();
    DENOMS.forEach((d) => this.chipMeshes[d].dispose());
  }

  update() {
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
        const t = quick ? (now >= st.at ? 1.3 : -1) : (now - st.at - i * T.chipStagger) / T.chipFlight;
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
  useFrame(() => play.update());
  return (
    <group>
      {play.objects.map((o) => (
        <primitive key={o.uuid} object={o} />
      ))}
    </group>
  );
}

const PARK = new THREE.Matrix4().makeTranslation(0, -5, 0);
