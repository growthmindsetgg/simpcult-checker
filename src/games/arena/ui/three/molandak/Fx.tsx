"use client";
/**
 * Effects, all pure functions of the show clock (so they are right on any frame rate):
 *   dust    puffs of warm track dirt kicked up behind each runner, by speed and effort
 *   clods   dark crumbs of dirt flicked up and back off the hind paws, arcing down onto the track
 *   flashes camera flashes popping in the grandstand, a storm of them at the finish
 *   glitter gold twinkles around the winner when the player backed it (they cross the bloom)
 *   confetti gold leaf fired over the winner when the player won: it flutters down, glints as it
 *           turns, and stays on the track for the result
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
import { MAX_FIELD, RACER_SCALE, clamp01, distancesAt, makePoint, pathAt, planOf, rng, setValue, speedsAt } from "./layout";
import { lateralAt, makeLatFrame } from "./lateral";
import { STAND } from "./Track";
import { softDot } from "./textures";

type Tier = { quality: "high" | "mid"; constrained: boolean };

const DUST_PERIOD = 620;
const CLOD_PERIOD = 420;
const GLITTER = 48;
const FLASHES = 40;
/** a photo finish's confetti: this long (s) after the judge's call (the winner's card comes out on the call) */
const CONFETTI_AFTER_CALL = 0.2;
const pt = makePoint();

/** a cheap hash → 0..1 */
const hash = (a: number, b: number, c: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

export function Fx({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const perLane = tier.quality === "high" ? 16 : tier.constrained ? 7 : 11;
  const clodsPer = tier.quality === "high" ? 14 : tier.constrained ? 5 : 9;
  const clodN = clodsPer * MAX_FIELD;
  const confettiN = tier.quality === "high" ? 240 : tier.constrained ? 80 : 140;
  const dustN = perLane * MAX_FIELD;
  const pointsN = dustN + GLITTER + FLASHES;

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
      // two cannons either side of the winner, firing up and inward (offsets from the winner)
      const side = k % 2 ? 1 : -1;
      const origin = new Vector3((r() - 0.5) * 0.6, 0.3, side * 1.6);
      const aim = new Vector3((r() - 0.5) * 1.6, 3.2 + r() * 1.4, -side * (0.6 + r() * 0.9)).normalize();
      const speed = 3.6 + r() * 2.8;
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
    // clods: opaque-ish dark crumbs (normal blending, so they read as dirt, not glow)
    const clodGeo = new BufferGeometry();
    clodGeo.setAttribute("position", new BufferAttribute(new Float32Array(clodN * 3), 3));
    clodGeo.setAttribute("aAlpha", new BufferAttribute(new Float32Array(clodN), 1));
    clodGeo.setAttribute("aSize", new BufferAttribute(new Float32Array(clodN), 1));
    const clodMat = new ShaderMaterial({
      uniforms: { uMap: { value: dot }, uScale: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float uScale;
        void main() {
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; varying float vAlpha;
        void main() { float a = smoothstep(0.25, 0.6, texture2D(uMap, gl_PointCoord).r); gl_FragColor = vec4(0.27, 0.17, 0.11, a * vAlpha); }`,
      transparent: true,
      depthWrite: false,
    });
    return { geo, dot, mat, pieces, leaf, leafMat, clodGeo, clodMat };
  }, [pointsN, confettiN, clodN]);

  useEffect(
    () => () => {
      res.geo.dispose();
      res.dot.dispose();
      res.mat.dispose();
      res.leaf.dispose();
      res.leafMat.dispose();
      res.clodGeo.dispose();
      res.clodMat.dispose();
    },
    [res],
  );

  const confetti = useRef<InstancedMesh>(null);
  const tmp = useMemo(
    () => ({
      xb: new Array<number>(MAX_FIELD).fill(0),
      lat: makeLatFrame(),
      vb: new Array<number>(MAX_FIELD).fill(0),
      fwd: new Vector3(),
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
    const pScale = state.size.height * state.viewport.dpr * 0.5 * cam.projectionMatrix.elements[5];
    setValue(res.mat.uniforms.uScale, pScale);
    setValue(res.clodMat.uniforms.uScale, pScale);
    // the pictures' clock (frozen on a photo finish), so the dirt hangs in the air with the field
    const vms = f.vms;
    const pos = res.geo.getAttribute("position") as BufferAttribute;
    const col = res.geo.getAttribute("aColor") as BufferAttribute;
    const size = res.geo.getAttribute("aSize") as BufferAttribute;
    const s = f.script;

    /* dust (lanes past the field stay dark) */
    const n = f.n;
    const runStart = s ? planOf(s).runStart : Infinity;
    for (let j = 0; j < perLane; j++) {
      const o = (j / perLane) * DUST_PERIOD;
      let ok = false;
      let age = 0;
      let cycle = 0;
      if (s && f.round) {
        const since = (((vms - o) % DUST_PERIOD) + DUST_PERIOD) % DUST_PERIOD;
        const b = vms - since;
        cycle = Math.floor((vms - o) / DUST_PERIOD);
        age = since / DUST_PERIOD;
        if (b > runStart + 80) {
          distancesAt(s, b, tmp.xb);
          speedsAt(s, b, tmp.vb);
          lateralAt(s, b, tmp.lat);
          ok = true;
        }
      }
      for (let i = 0; i < MAX_FIELD; i++) {
        const k = i * perLane + j;
        if (!ok || i >= n) {
          col.setXYZ(k, 0, 0, 0);
          size.setX(k, 0);
          continue;
        }
        const h1 = hash(i, j, cycle);
        const h2 = hash(j, cycle, i + 3);
        // the break throws up the most; a racer driving kicks up more than one easing off
        const kick = 1 + 0.5 * Math.max(0, tmp.lat.effort[i]) + 0.8 * clamp01(1 - (cycle * DUST_PERIOD + o - runStart) / 1800);
        const a = Math.pow(1 - age, 1.8) * clamp01(tmp.vb[i] / 2.4) * 0.15 * kick;
        // kicked up at the hind paws where the runner was, drifting back, up and out
        const back = 0.32 * RACER_SCALE + age * (0.3 + h1 * 0.4);
        pathAt(tmp.xb[i] - back, tmp.lat.d[i] + (h1 - 0.5) * 0.3 + (h2 - 0.5) * age * 0.45, pt);
        pos.setXYZ(k, pt.x, 0.04 + age * (0.18 + h2 * 0.16), pt.z);
        col.setXYZ(k, 0.95 * a, 0.68 * a, 0.48 * a);
        size.setX(k, 0.12 + age * 0.42);
      }
    }

    /* clods: flicked up and back off the hind paws on a footfall, falling under gravity */
    {
      const cp = res.clodGeo.getAttribute("position") as BufferAttribute;
      const ca = res.clodGeo.getAttribute("aAlpha") as BufferAttribute;
      const cs = res.clodGeo.getAttribute("aSize") as BufferAttribute;
      for (let j = 0; j < clodsPer; j++) {
        const o = (j / clodsPer) * CLOD_PERIOD;
        let ok = false;
        let since = 0;
        let cycle = 0;
        if (s && f.round) {
          since = (((vms - o) % CLOD_PERIOD) + CLOD_PERIOD) % CLOD_PERIOD;
          const b = vms - since;
          cycle = Math.floor((vms - o) / CLOD_PERIOD);
          if (b > runStart + 60) {
            distancesAt(s, b, tmp.xb);
            speedsAt(s, b, tmp.vb);
            lateralAt(s, b, tmp.lat);
            ok = true;
          }
        }
        for (let i = 0; i < MAX_FIELD; i++) {
          const k = i * clodsPer + j;
          const h1 = hash(i + 11, j, cycle);
          const h2 = hash(j + 5, cycle, i);
          const spd = ok && i < n ? clamp01((tmp.vb[i] - 1.2) / 3) : 0;
          if (!ok || spd <= 0 || h2 < 0.25) {
            ca.setX(k, 0);
            cs.setX(k, 0);
            continue;
          }
          const tt = since / 1000;
          // thrown back (against the run) and up; lands and lies there for the rest of its life
          const vy = 1.3 + h1 * 1.5;
          const vb = 0.6 + h2 * 1.4;
          const tl = (vy + Math.sqrt(vy * vy + 2 * 9.8 * 0.05)) / 9.8;
          const ta = Math.min(tt, tl);
          const y = Math.max(0.012, 0.05 + vy * ta - 4.9 * ta * ta);
          pathAt(tmp.xb[i] - 0.3 * RACER_SCALE - vb * ta, tmp.lat.d[i] + (h1 - 0.5) * 0.28 + (h2 - 0.5) * 0.25 * ta, pt);
          cp.setXYZ(k, pt.x, y, pt.z);
          ca.setX(k, spd * (1 - Math.pow(since / CLOD_PERIOD, 3)) * (0.75 + 0.25 * Math.max(0, tmp.lat.effort[i])));
          cs.setX(k, 0.03 + h1 * 0.035);
        }
      }
      cp.needsUpdate = ca.needsUpdate = cs.needsUpdate = true;
    }

    /* glitter around the winner (only when the player won; a photo: from the judge's call, never on the line) */
    const w = f.winner;
    const glitterOn = f.round && f.won && w >= 0 && f.fete > 0.25;
    for (let g = 0; g < GLITTER; g++) {
      const k = dustN + g;
      if (!glitterOn) {
        col.setXYZ(k, 0, 0, 0);
        size.setX(k, 0);
        continue;
      }
      const period = 0.9 + hash(g, 1, 2) * 0.6;
      const tt = f.fete + hash(g, 5, 9) * period;
      const cyc = Math.floor(tt / period);
      const age = (tt % period) / period;
      const th = hash(g, cyc, 1) * Math.PI * 2;
      const rr = 0.25 + hash(cyc, g, 2) * 0.45;
      const yy = 0.35 + hash(g, cyc, 3) * 0.75 + age * 0.25;
      pos.setXYZ(k, f.px[w] + Math.cos(th) * rr, yy, f.pz[w] + Math.sin(th) * rr);
      const b = Math.pow(Math.sin(age * Math.PI), 3) * (reduced ? 2.2 : 5.0);
      col.setXYZ(k, 1.0 * b, 0.78 * b, 0.4 * b);
      size.setX(k, 0.02 + 0.035 * Math.sin(age * Math.PI));
    }
    /* camera flashes in the stand: a few while they run, a storm at the finish */
    const rate = !f.round ? 0.06 : f.celebrate >= 0 ? (f.celebrate < 4 ? 0.9 : 0.3) : f.started ? 0.22 : 0.1;
    for (let q = 0; q < FLASHES; q++) {
      const k = dustN + GLITTER + q;
      const period = 0.7 + hash(q, 3, 3) * 1.3;
      const tt = f.t + hash(q, 7, 1) * period;
      const cyc = Math.floor(tt / period);
      const age = (tt % period) / period;
      const live = hash(q, cyc, 4) < rate && !reduced;
      if (!live || age > 0.12) {
        col.setXYZ(k, 0, 0, 0);
        size.setX(k, 0);
        continue;
      }
      const row = Math.floor(hash(cyc, q, 5) * STAND.rows);
      pos.setXYZ(k, (hash(q, cyc, 6) - 0.5) * STAND.halfLen * 1.9, STAND.rise * (row + 1) + 0.45, STAND.z0 + (row + 0.4) * STAND.step);
      const b = 6 * (1 - age / 0.12);
      col.setXYZ(k, b, b, b * 1.05);
      size.setX(k, 0.16);
    }
    pos.needsUpdate = col.needsUpdate = size.needsUpdate = true;

    /* confetti */
    const m = confetti.current;
    if (m) {
      // fired just before the winner's card: 1.15 s after the line, or (a photo) just after the call
      const on = f.round && f.won && w >= 0 && f.fete >= 0;
      const T = f.fete - (f.photo ? CONFETTI_AFTER_CALL : 1.15);
      // fired where the winner comes to rest
      let ax = 0;
      let az = 0;
      if (on && s) {
        distancesAt(s, f.cross[w] + 8000, tmp.xb);
        lateralAt(s, f.cross[w] + 8000, tmp.lat);
        pathAt(tmp.xb[w], tmp.lat.d[w], pt);
        ax = pt.x;
        az = pt.z;
      }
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
        m.setMatrixAt(k, tmp.m.compose(tmp.p.set(ax + x, y, az + z), tmp.q, tmp.s));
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
      <points geometry={res.clodGeo} material={res.clodMat} frustumCulled={false} renderOrder={5} />
      <points geometry={res.geo} material={res.mat} frustumCulled={false} renderOrder={6} />
      <instancedMesh ref={confetti} args={[res.leaf, res.leafMat, res.pieces.length]} frustumCulled={false} />
    </group>
  );
}
