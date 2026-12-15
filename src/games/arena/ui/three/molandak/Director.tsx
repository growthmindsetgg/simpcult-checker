"use client";
/**
 * Camera and lights. The camera is a pure function of the show clock during a round:
 *   gate shot   three-quarter front of the gate, faces toward us (betting and the intro)
 *   tracking    side-on from the near rail, dollying with the leaders (smoothed by averaging
 *               the race over the last half second), the lens easing longer as the pack bunches
 *   finish shot past the line, looking back at the winner as it coasts in and celebrates
 * Shots blend by time windows, so there are no cuts and nothing integrates frame to frame.
 * Distance is fitted to the stage's aspect (16:8 desktop, about 4:3.4 on a phone).
 *
 * Lights stay the same count all show (no recompiles): a warm key that follows the action and
 * (high tier) casts the one soft shadow, a cool rim from behind for the quills' silhouettes, a
 * hemisphere fill, and on high a gold spot on the picked racer and the finish arch's pink spill.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { MathUtils, Object3D, Vector3, type DirectionalLight, type PerspectiveCamera, type SpotLight } from "three";
import { RACE } from "../../timeline";
import type { ShowFrame } from "./frame";
import { FINISH_X, GATE_OPEN_MS, START_X, focusX, laneZ, lerp, smooth } from "./layout";

type Tier = { quality: "high" | "mid"; constrained: boolean };

export function Director({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const high = tier.quality === "high";
  const key = useRef<SpotLight>(null);
  const fill = useRef<DirectionalLight>(null);
  const rim = useRef<DirectionalLight>(null);
  const spot = useRef<SpotLight>(null);
  const targets = useMemo(() => ({ key: new Object3D(), fill: new Object3D(), rim: new Object3D(), spot: new Object3D() }), []);
  const view = useRef({
    pos: new Vector3(),
    look: new Vector3(),
    a: new Vector3(),
    b: new Vector3(),
    la: new Vector3(),
    lb: new Vector3(),
    curPos: new Vector3(),
    curLook: new Vector3(),
    init: false,
    fov: 30,
  });

  useEffect(() => {
    if (key.current) key.current.target = targets.key;
    if (rim.current) rim.current.target = targets.rim;
    if (fill.current) fill.current.target = targets.fill;
    if (spot.current) spot.current.target = targets.spot;
  }, [targets]);

  useFrame((state) => {
    const v = view.current;
    const f = frame.current;
    const cam = state.camera as PerspectiveCamera;
    const aspect = state.size.width / Math.max(1, state.size.height);
    // how much narrower than the 16:8 desktop stage this is
    const fit = MathUtils.clamp(Math.pow(2.0 / aspect, 0.9), 1, 1.9);

    // gate shot
    // on a narrow stage, aim further along the gate (toward the far lanes) so all six stay in frame
    const gLook = v.la.set(START_X + 0.2 - (fit - 1) * 0.3, 0.46, 0.3 - (fit - 1) * 1.1);
    const gOff = v.a.set(3.7, 1.65, 4.7).multiplyScalar(1 + (fit - 1) * 0.8);
    let fov = 30;
    let focus = START_X + 1.2;

    if (!f.round || !f.script) {
      // betting: the gate shot, breathing slowly; eased in from wherever the camera was
      const drift = reduced ? 0 : 1;
      gLook.x += 0.12 * Math.sin(f.t * 0.21) * drift;
      gOff.x += 0.35 * Math.sin(f.t * 0.17) * drift;
      gOff.y += 0.12 * Math.sin(f.t * 0.13 + 1) * drift;
      v.pos.copy(gLook).add(gOff);
      v.look.copy(gLook);
      if (!v.init) {
        v.curPos.copy(v.pos);
        v.curLook.copy(v.look);
        v.init = true;
      }
      const k = 1 - Math.exp(-2.4 * f.dt);
      v.curPos.lerp(v.pos, k);
      v.curLook.lerp(v.look, k);
      v.fov = lerp(v.fov, fov, k);
    } else {
      const s = f.script;
      const ms = f.ms;
      const wc = f.cross[f.winner];
      // tracking
      const fx = ms < RACE.introMs ? START_X : focusX(s, ms);
      const tLook = v.lb.set(fx + 0.9, 0.34, 0.05);
      const tOff = v.b.set(-1.0, 3.8, 7.3).multiplyScalar(1 + (fit - 1) * 0.45);
      const tFov = reduced ? 30 : 31.5 - 4 * smooth(RACE.introMs, RACE.introMs + 4200, ms);
      const wT = smooth(200, RACE.introMs + 1100, ms);
      v.look.copy(gLook).lerp(tLook, wT);
      v.pos.copy(gLook).add(gOff).lerp(tLook.clone().add(tOff), wT);
      fov = lerp(30, tFov, wT);
      focus = lerp(START_X + 1.2, fx, wT);
      // finish shot
      const wF = smooth(wc - 500, wc + 1400, ms);
      if (wF > 0) {
        const wx = Math.max(f.x[f.winner], FINISH_X);
        const wz = laneZ(f.winner);
        const fLook = new Vector3(wx + 0.15, 0.55, wz * 0.55 + 0.15);
        const dolly = 1 - (reduced ? 0 : 0.12) * smooth(1, 6, f.celebrate);
        const fOff = new Vector3(2.6, 1.4, 3.8).multiplyScalar((1 + (fit - 1) * 0.8) * dolly);
        v.look.lerp(fLook, wF);
        v.pos.lerp(fLook.add(fOff), wF);
        fov = lerp(fov, 29, wF);
        focus = lerp(focus, wx, wF);
      }
      // a small jolt as the gate bangs open
      if (!reduced && ms > GATE_OPEN_MS) {
        const tr = Math.max(0, 0.32 * (1 - (ms - GATE_OPEN_MS) / 520));
        const sh = tr * tr * 0.09;
        v.pos.x += sh * Math.sin(ms * 0.047);
        v.pos.y += sh * Math.sin(ms * 0.061 + 1);
      }
      v.curPos.copy(v.pos);
      v.curLook.copy(v.look);
      v.fov = fov;
      v.init = true;
    }

    cam.position.copy(v.curPos);
    cam.lookAt(v.curLook);
    if (Math.abs(cam.fov - v.fov) > 1e-3) {
      cam.fov = v.fov;
      cam.updateProjectionMatrix();
    }

    // the key light (and its shadow box) follows the action, snapped to stop the shadow swimming
    const fxs = Math.round(focus * 8) / 8;
    if (key.current) {
      key.current.position.set(fxs - 1.6, 9.5, 3.6);
      targets.key.position.set(fxs + 0.5, 0, 0);
      targets.key.updateMatrixWorld();
    }
    if (fill.current) {
      fill.current.position.set(fxs + 2, 3, 9);
      targets.fill.position.set(fxs, 0.4, 0);
      targets.fill.updateMatrixWorld();
    }
    if (rim.current) {
      rim.current.position.set(fxs + 3, 3.2, -6.5);
      targets.rim.position.set(fxs, 0.4, 0);
      targets.rim.updateMatrixWorld();
    }
    if (spot.current) {
      const p = f.pick;
      const on = p >= 0 && p < 6;
      const px = f.round ? (f.x[p] ?? START_X) : START_X;
      const pz = on ? laneZ(p) : 0;
      spot.current.position.set(px - 0.4, 3.6, pz + 1.3);
      targets.spot.position.set(px, 0.4, pz);
      targets.spot.updateMatrixWorld();
      spot.current.intensity = on ? 26 : 0;
    }
  }, -0.5);

  return (
    <>
      <primitive object={targets.key} />
      <primitive object={targets.rim} />
      <primitive object={targets.fill} />
      <primitive object={targets.spot} />
      <hemisphereLight args={["#a993ff", "#1a0714", 0.16]} />
      {/* the key: a soft pool of light from high above that follows the action */}
      <spotLight
        ref={key}
        color="#fff0e2"
        intensity={520}
        angle={0.44}
        penumbra={1}
        decay={2}
        distance={24}
        castShadow={high}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={5}
        shadow-camera-far={16}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-radius={4}
      />
      <directionalLight ref={fill} color="#ffd9c2" intensity={0.42} />
      <directionalLight ref={rim} color="#8fd6ff" intensity={2.6} />
      {high && <spotLight ref={spot} color="#ffcf7a" intensity={0} angle={0.3} penumbra={0.75} decay={2} distance={9} />}
      {high && <pointLight position={[FINISH_X - 0.2, 2.1, 0]} color="#ff4fb4" intensity={7} distance={7} decay={2} />}
    </>
  );
}
