"use client";
/**
 * Effects, all pure functions of the show clock (so they are right on any frame rate):
 *   dust    soft lavender puffs kicked up behind each rolling ball, by speed
 *   glitter gold twinkles around the winner when the player backed it (they cross the bloom)
 *   confetti gold leaf fired from the finish arch over the winner when the player won: it
 *           flutters down, glints as it turns, and stays on the felt for the result
 * Mounted from the start (hidden by alpha 0 or scale 0), so nothing compiles at the finish.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Euler,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type InstancedMesh,
  type PerspectiveCamera,
} from "three";
import type { ShowFrame } from "./frame";
import { BALL_R, RACER_SCALE, FINISH_X, GATE_OPEN_MS, LANES, TRACK_HALF_W, clamp01, laneZ, lanesAt, rng, setValue, speedsAt } from "./layout";
import { softDot } from "./textures";

type Tier = { quality: "high" | "mid"; constrained: boolean };

const DUST_PERIOD = 520;
const GLITTER = 48;

/** a cheap hash → 0..1 */
const hash = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

export function Fx({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const perLane = tier.quality === "high" ? 12 : tier.constrained ? 6 : 9;
  const confettiN = tier.quality === "high" ? 240 : tier.constrained ? 80 : 140;
  const dustN = perLane * LANES;
  const pointsN = dustN + GLITTER;

  const res = useMemo(() => {
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array(pointsN * 3), 3));
    geo.setAttribute("aColor", new BufferAttribute(new Float32Array(pointsN * 3), 3));
    geo.setAttribute("aSize", new BufferAttribute(new Float32Array(pointsN), 1));
    const dot = softDot();
    const mat = new ShaderMaterial({
      uniforms: { uMap: { value: dot }, uScale: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute vec3 aColor; varying vec3 vColor; uniform float uScale;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; varying vec3 vColor;
        void main() { float a = texture2D(uMap, gl_PointCoord).r; gl_FragColor = vec4(vColor * a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    // confetti: per-piece launch parameters (seeded)
    const r = rng(2024);
    const pieces = Array.from({ length: confettiN }, (_, k) => {
      const side = k % 2 ? 1 : -1;
      const origin = new Vector3(FINISH_X, 2.5, side * (TRACK_HALF_W + 0.24));
      const aim = new Vector3(FINISH_X + 1.4 + (r() - 0.3) * 2.2, 2.2 + r() * 1.6, side * (0.4 + r() * 1.6) * -0.4).sub(origin).normalize();
      const speed = 4.2 + r() * 3.4;
      const tone = r();
      const color = tone < 0.65 ? new Color(1.0, 0.74, 0.3) : tone < 0.85 ? new Color(1.0, 0.56, 0.42) : new Color(1.0, 0.94, 0.8);
      return {
        origin,
        vel: aim.multiplyScalar(speed),
        delay: r() * 0.35,
        axis: new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: 7 + r() * 9,
        phase: r() * 6.28,
        yaw: r() * 6.28,
        sway: 0.08 + r() * 0.12,
        color,
      };
    });
    const leaf = new PlaneGeometry(0.034, 0.054);
    const leafMat = new MeshBasicMaterial({
      side: DoubleSide,
      toneMapped: false,
    });
    return { geo, dot, mat, pieces, leaf, leafMat };
  }, [pointsN, confettiN]);

  useEffect(
    () => () => {
      res.geo.dispose();
      res.dot.dispose();
      res.mat.dispose();
      res.leaf.dispose();
      res.leafMat.dispose();
    },
    [res],
  );

  const confetti = useRef<InstancedMesh>(null);
  const tmp = useMemo(
    () => ({
      xb: new Array<number>(LANES).fill(0),
      vb: new Array<number>(LANES).fill(0),
      m: new Matrix4(),
      q: new Quaternion(),
      q2: new Quaternion(),
      p: new Vector3(),
      s: new Vector3(1, 1, 1),
      zero: new Vector3(0, 0, 0),
      c: new Color(),
      flat: new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0)),
      up: new Vector3(0, 1, 0),
    }),
    [],
  );

  useFrame((state) => {
    const f = frame.current;
    const cam = state.camera as PerspectiveCamera;
    setValue(res.mat.uniforms.uScale, state.size.height * state.viewport.dpr * 0.5 * cam.projectionMatrix.elements[5]);
    const pos = res.geo.getAttribute("position") as BufferAttribute;
    const col = res.geo.getAttribute("aColor") as BufferAttribute;
    const size = res.geo.getAttribute("aSize") as BufferAttribute;
    const s = f.script;

    /* dust */
    for (let j = 0; j < perLane; j++) {
      const o = (j / perLane) * DUST_PERIOD;
      let ok = false;
      let age = 0;
      let cycle = 0;
      if (s && f.round) {
        const since = (((f.ms - o) % DUST_PERIOD) + DUST_PERIOD) % DUST_PERIOD;
        const b = f.ms - since;
        cycle = Math.floor((f.ms - o) / DUST_PERIOD);
        age = since / DUST_PERIOD;
        if (b > GATE_OPEN_MS + 120) {
          lanesAt(s, b, tmp.xb);
          speedsAt(s, b, tmp.vb);
          ok = true;
        }
      }
      for (let i = 0; i < LANES; i++) {
        const k = i * perLane + j;
        if (!ok) {
          col.setXYZ(k, 0, 0, 0);
          size.setX(k, 0);
          continue;
        }
        const h1 = hash(i, j, cycle);
        const h2 = hash(j, cycle, i + 3);
        const a = Math.pow(1 - age, 1.8) * clamp01(tmp.vb[i] / 2.2) * 0.2;
        pos.setXYZ(k, tmp.xb[i] - BALL_R * RACER_SCALE * 0.7 - age * (0.2 + h1 * 0.25), 0.035 + age * (0.12 + h2 * 0.1), laneZ(i) + (h1 - 0.5) * 0.2 + (h2 - 0.5) * age * 0.3);
        col.setXYZ(k, 0.72 * a, 0.5 * a, 1.0 * a);
        size.setX(k, 0.1 + age * 0.28);
      }
    }

    /* glitter around the winner (only when the player won) */
    const w = f.winner;
    const glitterOn = f.round && f.won && w >= 0 && f.celebrate > 0.25;
    for (let g = 0; g < GLITTER; g++) {
      const k = dustN + g;
      if (!glitterOn) {
        col.setXYZ(k, 0, 0, 0);
        size.setX(k, 0);
        continue;
      }
      const period = 0.9 + hash(g, 1, 2) * 0.6;
      const tt = f.celebrate + hash(g, 5, 9) * period;
      const cyc = Math.floor(tt / period);
      const age = (tt % period) / period;
      const th = hash(g, cyc, 1) * Math.PI * 2;
      const rr = 0.25 + hash(cyc, g, 2) * 0.45;
      const yy = 0.35 + hash(g, cyc, 3) * 0.75 + age * 0.25;
      pos.setXYZ(k, f.x[w] + Math.cos(th) * rr, yy, laneZ(w) + Math.sin(th) * rr);
      const b = Math.pow(Math.sin(age * Math.PI), 3) * (reduced ? 2.2 : 5.0);
      col.setXYZ(k, 1.0 * b, 0.78 * b, 0.4 * b);
      size.setX(k, 0.02 + 0.035 * Math.sin(age * Math.PI));
    }
    pos.needsUpdate = col.needsUpdate = size.needsUpdate = true;

    /* confetti */
    const m = confetti.current;
    if (m) {
      const on = f.round && f.won && w >= 0 && f.celebrate >= 0;
      const T = f.celebrate - 0.12;
      const drag = 0.42;
      const g = 2.3;
      for (let k = 0; k < res.pieces.length; k++) {
        const pc = res.pieces[k];
        const t = T - pc.delay;
        if (!on || t <= 0) {
          m.setMatrixAt(k, tmp.m.compose(tmp.p.set(0, -5, 0), tmp.q.identity(), tmp.zero));
          continue;
        }
        const e = 1 - Math.exp(-t / drag);
        let x = pc.origin.x + pc.vel.x * drag * e;
        let y = pc.origin.y + (pc.vel.y + g * drag) * drag * e - g * drag * t;
        let z = pc.origin.z + pc.vel.z * drag * e;
        const sw = Math.min(1, t) * pc.sway;
        x += Math.sin(t * 3.1 + pc.phase) * sw;
        z += Math.cos(t * 2.7 + pc.phase) * sw;
        let bright: number;
        if (y <= 0.006) {
          y = 0.006;
          tmp.q.copy(tmp.flat).premultiply(tmp.q2.setFromAxisAngle(tmp.up, pc.yaw));
          bright = 0.5 + 0.25 * Math.max(0, Math.sin(f.t * 2 + pc.phase));
        } else {
          tmp.q.setFromAxisAngle(pc.axis, pc.spin * t + pc.phase);
          bright = 0.6 + (reduced ? 1.6 : 3.8) * Math.pow(Math.abs(Math.sin(pc.spin * t * 0.5 + pc.phase)), 10);
        }
        x = Math.max(FINISH_X - 2.5, x);
        m.setMatrixAt(k, tmp.m.compose(tmp.p.set(x, y, z), tmp.q, tmp.s));
        m.setColorAt(k, tmp.c.copy(pc.color).multiplyScalar(bright));
      }
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  });

  useLayoutEffect(() => {
    // give the confetti its colour buffer up front (compiled with instance colours)
    const m = confetti.current;
    if (!m) return;
    for (let k = 0; k < res.pieces.length; k++) {
      m.setColorAt(k, res.pieces[k].color);
      m.setMatrixAt(k, new Matrix4().makeScale(0, 0, 0));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [res]);

  return (
    <group>
      <points geometry={res.geo} material={res.mat} frustumCulled={false} renderOrder={6} />
      <instancedMesh ref={confetti} args={[res.leaf, res.leafMat, res.pieces.length]} frustumCulled={false} />
    </group>
  );
}
