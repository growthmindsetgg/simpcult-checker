"use client";
/**
 * The six racers: each a Molandak balanced on a lacquered pool ball in its silks' colour,
 * scurrying on top of it as it rolls. Idle fidgets at the gate (rocking, looking round, quill
 * ruffles, blinks), a crouch before the gate, the run (legs and roll driven by distance, a lean
 * and swept-back quills with speed), the coast past the line, and the winner's hop-and-spin.
 *
 * Per racer: ball, body and quills (3 draw calls). Shared across racers: legs, contact shadows,
 * the pick ring and the place medallions (1 each).
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix4,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Group,
  type InstancedMesh,
  type Mesh,
  type Texture,
} from "three";
import type { Contestant } from "../../../config";
import { bodyGeometry, legGeometry, quillGeometry, quillLayout, quillMaterial, bodyMaterial, racerLook, type BodyUniforms, type QuillUniforms } from "./character";
import type { ShowFrame } from "./frame";
import { BALL_R, LANES, RACER_SCALE, START_X, clamp01, easeOutBack, laneZ, markDirty, rng, setValue, smooth } from "./layout";
import { ballTexture, placeAtlas, softDot } from "./textures";

/** the body centre's height above the felt (sitting on the ball) */
const BODY_Y = 2 * BALL_R + 0.158;
const STRIDE = 0.34;

type Tier = { quality: "high" | "mid"; constrained: boolean };

type Racer = {
  body: { material: MeshPhysicalMaterial; uniforms: BodyUniforms };
  quill: { material: MeshPhysicalMaterial; uniforms: QuillUniforms };
  ball: MeshPhysicalMaterial;
};

/** hips in body space: front left, front right, rear left, rear right */
const HIPS = [
  [0.115, -0.105, 0.088],
  [0.115, -0.105, -0.088],
  [-0.11, -0.1, 0.095],
  [-0.11, -0.1, -0.095],
] as const;

export function Racers({ frame, entrants, tier, reduced }: { frame: RefObject<ShowFrame>; entrants: Contestant["colors"][]; tier: Tier; reduced: boolean }) {
  const quillCount = tier.quality === "high" ? 720 : tier.constrained ? 320 : 480;
  const quillRadius = tier.quality === "high" ? 0.0115 : tier.constrained ? 0.015 : 0.013;

  const shared = useMemo(() => {
    const layout = quillLayout(quillCount);
    const badge = new PlaneGeometry(1, 1);
    const cell = new InstancedBufferAttribute(new Float32Array(LANES), 1);
    cell.setUsage(DynamicDrawUsage);
    badge.setAttribute("aCell", cell);
    return {
      cell,
      badge,
      body: bodyGeometry(tier.quality),
      quill: quillGeometry(quillRadius),
      layout,
      ball: new SphereGeometry(BALL_R, tier.quality === "high" ? 56 : 40, tier.quality === "high" ? 40 : 28),
      leg: legGeometry(),
      legMat: new MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.62,
        sheen: 1,
        sheenRoughness: 0.5,
        sheenColor: new Color("#f3dcff"),
      }),
      dot: softDot(),
      plane: new PlaneGeometry(1, 1),
      ring: new RingGeometry(0.27, 0.315, 64),
    };
  }, [quillCount, quillRadius, tier.quality]);

  const racers = useMemo<Racer[]>(
    () =>
      Array.from({ length: LANES }, () => ({
        body: bodyMaterial(),
        quill: quillMaterial(),
        ball: new MeshPhysicalMaterial({
          roughness: 0.2,
          clearcoat: 1,
          clearcoatRoughness: 0.03,
        }),
      })),
    [],
  );

  const blobMat = useMemo(
    () =>
      new MeshBasicMaterial({
        map: shared.dot,
        color: "#000000",
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    [shared],
  );
  const ringMat = useMemo(
    () =>
      new MeshBasicMaterial({
        color: new Color(1.0, 0.72, 0.3).multiplyScalar(2.3),
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );
  const ringGlowMat = useMemo(
    () =>
      new MeshBasicMaterial({
        map: shared.dot,
        color: new Color(1.0, 0.68, 0.25).multiplyScalar(0.7),
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    [shared],
  );
  const places = useMemo(() => placeAtlas(LANES), []);
  const badgeMat = useMemo(() => {
    const m = new MeshBasicMaterial({
      map: places.map,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.02,
    });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aCell;")
        .replace("#include <uv_vertex>", `#include <uv_vertex>\nvMapUv.x = (vMapUv.x + aCell) / ${LANES.toFixed(1)};`);
    };
    m.customProgramCacheKey = () => "molandak-badge";
    return m;
  }, [places]);

  // per-quill brightness jitter (instance colours), set once per mesh
  const quillRefs = useRef<(InstancedMesh | null)[]>([]);
  useLayoutEffect(() => {
    const { mats, shade } = shared.layout;
    const c = new Color();
    quillRefs.current.forEach((m) => {
      if (!m) return;
      for (let k = 0; k < mats.length; k++) {
        m.setMatrixAt(k, mats[k]);
        m.setColorAt(k, c.setScalar(shade[k]));
      }
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    });
  }, [shared]);

  // silks and tints follow the lineup
  const ballTex = useRef<{ map: Texture; stop: () => void }[]>([]);
  const legColors = useRef<Color[]>(Array.from({ length: LANES }, () => new Color()));
  useLayoutEffect(() => {
    ballTex.current.forEach((b) => {
      b.stop();
      b.map.dispose();
    });
    ballTex.current = entrants.map((e, i) => ballTexture(e.accent, e.body, i + 1));
    entrants.forEach((e, i) => {
      const r = racers[i];
      const look = racerLook(e.body, e.accent);
      r.body.uniforms.uSkin.value.copy(look.skin);
      r.body.uniforms.uFur.value.copy(look.fur);
      r.body.uniforms.uEar.value.copy(look.ear);
      r.body.uniforms.uAccent.value.copy(look.accent);
      r.quill.material.color.copy(look.quill);
      r.ball.map = ballTex.current[i].map;
      r.ball.needsUpdate = true;
      legColors.current[i].copy(look.leg);
    });
  }, [entrants, racers]);

  useEffect(
    () => () => {
      ballTex.current.forEach((b) => {
        b.stop();
        b.map.dispose();
      });
      ballTex.current = [];
      [shared.body, shared.quill, shared.ball, shared.leg, shared.legMat, shared.dot, shared.plane, shared.badge, shared.ring].forEach((v) => v.dispose());
      racers.forEach((r) => {
        r.body.material.dispose();
        r.quill.material.dispose();
        r.ball.dispose();
      });
      [blobMat, ringMat, ringGlowMat, badgeMat].forEach((m) => m.dispose());
      places.stop();
      places.map.dispose();
    },
    [shared, racers, blobMat, ringMat, ringGlowMat, badgeMat, places],
  );

  const roots = useRef<(Group | null)[]>([]);
  const balls = useRef<(Mesh | null)[]>([]);
  const bodies = useRef<(Group | null)[]>([]);
  const legs = useRef<InstancedMesh>(null);
  const blobs = useRef<InstancedMesh>(null);
  const ring = useRef<Group>(null);
  const badges = useRef<InstancedMesh>(null);
  const cellAttr = shared.cell;

  // per-lane personality: phases for the fidgets
  const seeds = useMemo(() => {
    const r = rng(99);
    return Array.from({ length: LANES }, () => ({
      a: r() * 6.28,
      b: r() * 6.28,
      c: r() * 6.28,
      period: 4.5 + r() * 3,
      blink: 2.6 + r() * 2.2,
    }));
  }, []);

  const tmp = useMemo(
    () => ({
      m: new Matrix4(),
      m2: new Matrix4(),
      q: new Quaternion(),
      p: new Vector3(),
      s: new Vector3(),
      e: new Vector3(),
      one: new Vector3(1, 1, 1),
      c: new Color(),
      zero: new Matrix4().makeScale(0, 0, 0),
    }),
    [],
  );

  useFrame((state) => {
    const f = frame.current;
    const { t } = f;
    const calm = reduced ? 0.4 : 1;
    const camQ = state.camera.quaternion;
    for (let i = 0; i < LANES; i++) {
      const root = roots.current[i];
      const ball = balls.current[i];
      const body = bodies.current[i];
      const r = racers[i];
      if (!root || !ball || !body) continue;
      const sd = seeds[i];
      const z = laneZ(i);

      // idle rocking on the ball (fades out as the intro begins)
      const idleW = f.round ? 1 - smooth(0, 450, f.ms) : 1;
      const rock = 0.034 * calm * Math.sin(t * 1.15 + sd.a) * idleW;
      let x = f.round ? f.x[i] : START_X;
      x += rock;
      const v = f.round ? f.v[i] : 0;
      const speedK = clamp01(v / 2.4);

      root.position.set(x, 0, z);
      root.scale.setScalar(RACER_SCALE);
      ball.rotation.set(0, 0, -(x - START_X) / (BALL_R * RACER_SCALE));

      // body: breathing, bob, lean, look, crouch, celebration
      let by = BODY_Y + 0.006 * Math.sin(t * 2.3 + sd.b);
      let pitch = -rock * 1.6;
      let yaw = 0.26 * calm * Math.sin(t * 0.41 + sd.c) * Math.max(0, Math.sin(t * 0.23 + sd.a)) * idleW;
      let roll = 0;
      let sq = 1;
      let puff = 0;
      let ruffle = 0.22;
      let lean = 0;
      // idle quill ruffle: a puff every few seconds
      const pt = (t + sd.a) % sd.period;
      const pulse = pt < 0.55 ? Math.sin((pt / 0.55) * Math.PI) : 0;
      puff += 0.14 * pulse * idleW * calm;
      ruffle += 1.2 * pulse * idleW;

      const legPhase = ((x - START_X) / (STRIDE * RACER_SCALE)) * Math.PI * 2;
      let legSwing = 0.12 * Math.sin(t * 2.6 + sd.b) * idleW * calm;
      let frontLift = 0;

      if (f.round) {
        // crouch into the gate, then spring
        const crouch = smooth(250, 820, f.ms) * (1 - smooth(820, 1060, f.ms));
        by -= 0.035 * crouch;
        pitch += 0.12 * crouch;
        puff += 0.18 * crouch;
        ruffle += 0.6 * crouch;
        // running
        by += Math.abs(Math.sin(legPhase)) * 0.028 * speedK;
        pitch -= 0.16 * speedK;
        lean = speedK;
        ruffle += 0.9 * speedK;
        legSwing = Math.sin(legPhase) * 0.75 * speedK + legSwing * (1 - speedK);
        // after the line: a little pant
        if (f.place[i] >= 0 && i !== f.winner) {
          const after = (f.ms - f.cross[i]) / 1000;
          by += 0.008 * Math.sin(after * 15) * smooth(0.6, 1.2, after);
          yaw += -0.45 * smooth(1.0, 2.2, after);
        }
        // the winner: hop, spin, puff, wave
        if (i === f.winner && f.celebrate >= 0) {
          const c = f.celebrate;
          const turn = smooth(0.35, 1.3, c);
          yaw += -1.05 * turn;
          puff += 0.26 * smooth(0, 0.4, c);
          ruffle += 0.8;
          const hopT = c - 0.55;
          if (hopT > 0) {
            const period = hopT < 3.2 ? 0.6 : 0.9;
            const amp = (hopT < 3.2 ? 0.17 : 0.08) * calm;
            const ph = (hopT % period) / period;
            const h = Math.sin(ph * Math.PI);
            by += amp * h;
            // squash at the bottom of each hop, stretch going up
            sq = 1 + 0.12 * (h - 0.35) * (reduced ? 0.4 : 1);
            frontLift = h;
            // one full pirouette on the first hop
            if (!reduced) yaw += Math.PI * 2 * smooth(0, 0.6, hopT);
            roll = 0.08 * Math.sin(hopT * 5) * calm;
          }
        }
      }

      body.position.set(0, by, 0);
      body.rotation.set(roll, yaw, pitch, "YXZ");
      body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));

      // blink
      const bt = (t + sd.c) % sd.blink;
      const blink = bt < 0.14 ? Math.abs(bt / 0.07 - 1) : 1;
      setValue(r.body.uniforms.uBlink, Math.max(0.08, blink));
      const picked = f.pick === i;
      const rim = picked ? 0.5 + 0.18 * Math.sin(t * 3.2) : 0;
      setValue(r.body.uniforms.uRim, rim * 0.6);
      const qu = r.quill.uniforms;
      setValue(qu.uTime, t);
      setValue(qu.uRuffle, ruffle * calm);
      setValue(qu.uPuff, puff);
      setValue(qu.uLean, lean);
      setValue(qu.uRim, rim);

      root.updateMatrixWorld();
      // legs (from the body's world matrix)
      if (legs.current) {
        for (let k = 0; k < 4; k++) {
          const front = k < 2;
          const side = k % 2 === 0 ? 1 : -1;
          const h = HIPS[k];
          const ph = front ? 0 : Math.PI;
          const swing = f.round && speedK > 0.05 ? Math.sin(legPhase + ph + (side > 0 ? 0 : Math.PI * 0.5)) * 0.75 * speedK : legSwing * (side > 0 ? 1 : -1);
          let ang = (front ? 0.3 : -0.28) + swing;
          if (front && frontLift > 0) ang += 1.4 * frontLift;
          tmp.p.set(h[0], h[1], h[2]);
          tmp.q.setFromAxisAngle(tmp.e.set(0, 0, 1), ang);
          tmp.m2.makeRotationX(side * 0.12);
          tmp.m.compose(tmp.p, tmp.q, tmp.one).multiply(tmp.m2);
          tmp.m.premultiply(body.matrixWorld);
          legs.current.setMatrixAt(i * 4 + k, tmp.m);
        }
      }
      // contact shadow on the felt
      if (blobs.current) {
        tmp.p.set(x, 0.004, z);
        tmp.q.setFromAxisAngle(tmp.e.set(1, 0, 0), -Math.PI / 2);
        tmp.s.set(0.62 * RACER_SCALE, 0.5 * RACER_SCALE, 1);
        blobs.current.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s));
      }
      // the place medallion above a racer that has crossed
      if (badges.current) {
        const pl = f.place[i];
        if (f.round && pl >= 0) {
          const a = clamp01((f.ms - f.cross[i]) / 420);
          const s = 0.3 * easeOutBack(a) * (pl === 0 ? 1.25 : 1);
          tmp.p.set(x, (BODY_Y + 0.48 + (pl === 0 ? 0.08 : 0)) * RACER_SCALE + 0.02 * Math.sin(t * 2 + i), z);
          tmp.s.set(s, s, s);
          badges.current.setMatrixAt(i, tmp.m.compose(tmp.p, camQ, tmp.s));
          cellAttr.setX(i, pl);
        } else badges.current.setMatrixAt(i, tmp.zero);
      }
    }
    if (legs.current) {
      legs.current.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < LANES; i++) for (let k = 0; k < 4; k++) legs.current.setColorAt(i * 4 + k, legColors.current[i]);
      if (legs.current.instanceColor) legs.current.instanceColor.needsUpdate = true;
    }
    if (blobs.current) blobs.current.instanceMatrix.needsUpdate = true;
    if (badges.current) {
      badges.current.instanceMatrix.needsUpdate = true;
      markDirty(cellAttr);
    }
    // the pick ring
    const g = ring.current;
    if (g) {
      const p = f.pick;
      g.visible = p >= 0 && p < LANES;
      if (g.visible) {
        const px = f.round ? f.x[p] : START_X;
        g.position.set(px, 0.006, laneZ(p));
        const k = (1 + 0.05 * Math.sin(t * 3.2) * calm) * RACER_SCALE;
        g.scale.set(k, k, k);
      }
    }
  }, 0);

  const castShadow = tier.quality === "high";
  return (
    <group>
      {racers.map((r, i) => (
        <group
          key={i}
          ref={(el) => {
            roots.current[i] = el;
          }}
        >
          <mesh
            ref={(el) => {
              balls.current[i] = el;
            }}
            geometry={shared.ball}
            material={r.ball}
            position={[0, BALL_R, 0]}
            castShadow={castShadow}
          />
          <group
            ref={(el) => {
              bodies.current[i] = el;
            }}
          >
            <mesh geometry={shared.body} material={r.body.material} castShadow={castShadow} />
            <instancedMesh
              ref={(el) => {
                quillRefs.current[i] = el;
              }}
              args={[shared.quill, r.quill.material, shared.layout.mats.length]}
              frustumCulled={false}
            />
          </group>
        </group>
      ))}
      <instancedMesh ref={legs} args={[shared.leg, shared.legMat, LANES * 4]} frustumCulled={false} />
      <instancedMesh ref={blobs} args={[shared.plane, blobMat, LANES]} frustumCulled={false} renderOrder={1} />
      <instancedMesh ref={badges} args={[shared.badge, badgeMat, LANES]} frustumCulled={false} renderOrder={3} />
      <group ref={ring} visible={false}>
        <mesh geometry={shared.ring} material={ringMat} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2} />
        <mesh geometry={shared.plane} material={ringGlowMat} rotation={[-Math.PI / 2, 0, 0]} scale={[1.05, 1.05, 1]} renderOrder={2} />
      </group>
    </group>
  );
}
