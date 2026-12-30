"use client";
/**
 * Camera and lights. During a round the camera follows the story's shot plan (story.ts), a pure
 * function of the show clock: each shot moves smoothly on its own, and shots change by clean cuts
 * (never a swoop across the infield):
 *   gate     three-quarter front of the stalls (betting, the load, the break)
 *   stand    from the apron in front of the grandstand, tracking along the home straight
 *   bend1/2  a high camera outside each bend, panning with the field
 *   back     low on the outside rail of the back straight, tracking alongside the leaders
 *            (a camera car), the stand lit beyond
 *   wide     the whole oval from high over the stand (lap 2, and the whole run of a short race)
 *   headon   low and long-lens down the home straight as the field comes at us on the last lap
 *   photo    side-on at the post: the line crossing the frame, the photo-finish moment (a close
 *            finish freezes on the line, see frame.ts), then panning on with the winner
 *   winner   a slow orbit round the winner as the roses go on, turned so no rival stands in the way (winnerCam.ts)
 * Distances are fitted to the stage's aspect (16:8 desktop, about 4:3.4 on a phone), and from the
 * home straight on the lens widens if it must so the winner is never out of frame. The trackside
 * cameras' lenses are set from the distance (`lens`), so the runners are as big in the picture
 * however far out the oval puts the camera. The gate shot fits however many stalls the
 * field has. A photo finish (photo.ts) holds the finish camera, long-lensed on the first few home,
 * from the line to its cut, whatever the story's shot plan says.
 *
 * Lights keep the same count all show (no recompiles): a floodlight key that follows the field
 * and (high tier) casts the one soft shadow, a cool rim from across the track, a hemisphere fill,
 * and on high a gold spot on the picked racer.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Fog, MathUtils, Object3D, Vector3, Matrix4, type DirectionalLight, type PerspectiveCamera, type SpotLight } from "three";
import type { ShowFrame } from "./frame";
import { BEND_R, HOME_RUN, assign, FINISH_X, STRAIGHT, S_END, S_START, TRACK_W, focusS, lerp, makePoint, pathAt, planOf, smooth, stallEdge } from "./layout";
import { shotAt, type ShotKind } from "./story";
import { STAND } from "./Track";
import { WINNER_CAM, winnerAngle, winnerDist, winnerDrift, winnerTurn } from "./winnerCam";

type Tier = { quality: "high" | "mid"; constrained: boolean };

const H = STRAIGHT / 2;
const pA = makePoint();
const basis = new Matrix4();
const ax = { x: new Vector3(), y: new Vector3(), z: new Vector3(), p: new Vector3() };

/**
 * the vertical field of view (deg) that keeps the given world point inside the frame (with a
 * margin) for a camera at `pos` looking at `look`; `fov` back if it already fits
 */
function fovToFit(pos: Vector3, look: Vector3, px: number, py: number, pz: number, aspect: number, fov: number, margin = 0.82): number {
  basis.lookAt(pos, look, ax.y.set(0, 1, 0));
  basis.extractBasis(ax.x, ax.y, ax.z);
  ax.p.set(px, py, pz).sub(pos);
  const depth = -ax.p.dot(ax.z);
  if (depth < 0.3) return fov;
  const need = Math.max(Math.abs(ax.p.dot(ax.y)) / depth, Math.abs(ax.p.dot(ax.x)) / (depth * aspect)) / margin;
  const have = Math.tan(MathUtils.degToRad(fov / 2));
  return need > have ? Math.min(75, MathUtils.radToDeg(2 * Math.atan(need))) : fov;
}

/** the vertical field of view (deg) that shows `viewH` metres at the look point */
const lens = (pos: Vector3, look: Vector3, viewH: number) => MathUtils.radToDeg(2 * Math.atan(viewH / 2 / Math.max(0.5, pos.distanceTo(look))));

export function Director({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const high = tier.quality === "high";
  const key = useRef<SpotLight>(null);
  const fill = useRef<DirectionalLight>(null);
  const rim = useRef<DirectionalLight>(null);
  const spot = useRef<SpotLight>(null);
  const targets = useMemo(() => ({ key: new Object3D(), fill: new Object3D(), rim: new Object3D(), spot: new Object3D() }), []);
  const v = useRef({ pos: new Vector3(), look: new Vector3(), tmp: new Vector3(), curPos: new Vector3(), curLook: new Vector3(), init: false, fov: 30, focus: new Vector3() });

  /** the winner shot's turn, worked out once per race and stage shape */
  const turn = useRef<{ script: ShowFrame["script"]; k: number; turn: number }>({ script: null, k: 0, turn: 0 });

  // an outdoor night: a longer view and a thinner haze than the back-room stage default
  const { scene, camera } = useThree();
  useEffect(() => {
    const prevFog = scene.fog;
    const cam = camera as PerspectiveCamera;
    const prevFar = cam.far;
    assign(scene, { fog: new Fog("#1a0b26", 90, 250) });
    assign(cam, { far: 400 });
    cam.updateProjectionMatrix();
    return () => {
      assign(scene, { fog: prevFog });
      assign(cam, { far: prevFar });
      cam.updateProjectionMatrix();
    };
  }, [scene, camera]);

  useEffect(() => {
    if (key.current) key.current.target = targets.key;
    if (rim.current) rim.current.target = targets.rim;
    if (fill.current) fill.current.target = targets.fill;
    if (spot.current) spot.current.target = targets.spot;
  }, [targets]);

  useFrame((state) => {
    const c = v.current;
    const f = frame.current;
    const cam = state.camera as PerspectiveCamera;
    const aspect = state.size.width / Math.max(1, state.size.height);
    // how much narrower than the 16:8 desktop stage this is
    const fit = MathUtils.clamp(Math.pow(2.0 / aspect, 0.9), 1, 1.9);
    const back = (k: number) => 1 + (fit - 1) * k;
    const pos = c.pos;
    const look = c.look;
    let fov = 30;

    // a phone's picture is too narrow for the pack and a leader ahead of it: aim more than half way
    // to the leader, and a little higher, so there's less empty track below the runners
    const slim = aspect < 1.5;
    const aimY = slim ? 0.95 : 0.45;

    // where the field is: a point mid-pack on the focus distance
    let fs = f.round && f.script && f.started ? focusS(f.script, f.vms) : S_START + 1.2;
    if (slim && f.round && f.started) fs = lerp(fs, f.s[f.order[0]], 0.6);
    pathAt(fs, 1.7, pA);
    // a runaway leader (lengths clear of the rest) pulls the cameras with it, so the picture
    // isn't empty track between the leader and the pack
    const runaway = f.round && f.started ? smooth(4, 10, f.s[f.order[0]] - f.s[f.order[1]]) * 0.65 : 0;
    const fx = lerp(pA.x, f.px[f.order[0]], runaway);
    const fz = lerp(pA.z, f.pz[f.order[0]], runaway);
    c.focus.set(fx, 0.45, fz);

    const gateShot = (drift: number) => {
      // in front of the stalls, three-quarter, the whole gate in frame: as close as a six-stall
      // gate was framed, further back for a bigger field, in closer on a match race
      const z0 = BEND_R + stallEdge(0);
      const z1 = BEND_R + stallEdge(f.n);
      const k = Math.max(0.72, (z1 - z0 + 1.6) / 5.92);
      look.set(FINISH_X - 0.6, 0.55, (z0 + z1) / 2);
      pos.set(look.x + 5.2 * k, 0.55 + 1.75 * k, look.z + 3.1 * k);
      pos.x += 0.4 * Math.sin(f.t * 0.17) * drift;
      pos.y += 0.15 * Math.sin(f.t * 0.13 + 1) * drift;
      pos.sub(look).multiplyScalar(back(0.85)).add(look);
      fov = 32;
      // both ends of the gate, the top of it included
      for (const z of [z0 - 0.3, z1 + 0.3]) for (const x of [FINISH_X + 0.1, FINISH_X - 1.3]) fov = fovToFit(pos, look, x, 2.6, z, aspect, fov, 0.9);
    };

    if (!f.round || !f.script || !f.story) {
      gateShot(reduced ? 0 : 1);
      if (!c.init) {
        c.curPos.copy(pos);
        c.curLook.copy(look);
        c.init = true;
      }
      const k = 1 - Math.exp(-2.4 * f.dt);
      c.curPos.lerp(pos, k);
      c.curLook.lerp(look, k);
      c.fov = lerp(c.fov, fov, k);
    } else {
      const ms = f.ms;
      // a photo holds the finish camera from the line to its cut
      const ph = f.photo && f.photoNow?.live ? f.photo : null;
      const cut: { kind: ShotKind; from: number } = ph ? { kind: "photo", from: ph.from } : shotAt(f.story, ms);
      // from high up the runners are a few pixels on a phone: the bend camera takes that turn
      // (reduced motion keeps its one steady shot)
      const shot = slim && !reduced && cut.kind === "wide" ? { kind: "bend1" as const, from: cut.from } : cut;
      const tIn = (ms - Math.max(0, shot.from)) / 1000;
      const w = f.winner;
      switch (shot.kind) {
        case "gate": {
          gateShot(0);
          // push in on the break, then pan after the field
          const go = smooth(-200, 1600, ms - planOf(f.script).runStart);
          look.lerp(c.focus, smooth(0.3, 1.0, go) * 0.5);
          break;
        }
        case "stand": {
          look.copy(c.focus).setY(aimY);
          const x = MathUtils.clamp(fx - 2.2, -H - 3, H + 3);
          pos.set(x, 2.6, BEND_R + TRACK_W + 1.9);
          pos.sub(look).multiplyScalar(back(0.7)).add(look);
          fov = lens(pos, look, 3.0 * back(0.3));
          break;
        }
        case "bend1":
        case "bend2": {
          const sgn = shot.kind === "bend1" ? 1 : -1;
          look.copy(c.focus).setY(aimY);
          pos.set(sgn * (H + BEND_R + TRACK_W + 7), 7.4, sgn * -2);
          pos.sub(look).multiplyScalar(back(0.5)).add(look);
          fov = lens(pos, look, 6.4 - 1.0 * smooth(0, 3, tIn));
          break;
        }
        case "back": {
          // the camera car: low on the outside rail, running alongside just ahead of the leader,
          // the lens opening up as needed to hold the leader and the one chasing it; aimed over their
          // heads, so the whole of the big LED board behind them is in the picture (higher on a
          // narrow stage, where the lens is wider)
          const l0 = f.order[0];
          const l1 = f.order[1];
          look.set(lerp(f.px[l0], fx, 0.35), 1.1 + 0.2 * smooth(1, 1.5, fit), lerp(f.pz[l0], fz, 0.35));
          const x = MathUtils.clamp(look.x - 1.9, -H - 4, H + 4);
          pos.set(x, 1.5 + 0.04 * Math.sin(ms * 0.0061), -(BEND_R + TRACK_W + 1.3));
          pos.sub(look).multiplyScalar(back(0.7)).add(look);
          fov = lens(pos, look, 4.0);
          fov = Math.min(56, fovToFit(pos, look, f.px[l0], 0.5, f.pz[l0], aspect, fov, 0.75));
          // the chaser only while it's in touch: a runaway (metres clear) keeps the leader big
          const both = Math.min(56, fovToFit(pos, look, f.px[l1], 0.5, f.pz[l1], aspect, fov, 0.75));
          fov = lerp(both, fov, smooth(4, 8, Math.hypot(f.px[l1] - f.px[l0], f.pz[l1] - f.pz[l0])));
          break;
        }
        case "wide": {
          // the whole oval from high beyond the back straight, the lit grandstand across it
          look.set(lerp(0, fx, 0.35), 0, lerp(3.2, fz, 0.25));
          pos.set(lerp(-12, 12, smooth(0, 16, tIn)), 29, -(BEND_R + TRACK_W + 28));
          pos.sub(look).multiplyScalar(back(0.55)).add(look);
          fov = 42;
          break;
        }
        case "headon": {
          // past the post on the rail side, long lens, looking back down the straight
          look.copy(c.focus);
          look.y = 0.55;
          pos.set(FINISH_X + 9.5, 1.2, BEND_R + 1.3);
          fov = MathUtils.clamp(lens(pos, look, 3.6), 9, 26) * back(0.6);
          break;
        }
        case "photo": {
          // the finish camera: high and square-on to the line from the stand side, looking down
          // over the outside rail; a narrow stage widens the lens rather than backing into the stand
          if (ph) {
            // a photo: long lens on the first few home, the line down the middle of the picture
            const lanes = ph.lanes;
            let zl = Infinity;
            let zh = -Infinity;
            for (const l of lanes) {
              zl = Math.min(zl, f.pz[l]);
              zh = Math.max(zh, f.pz[l]);
            }
            const lz = MathUtils.clamp((zl + zh) / 2, BEND_R + 0.8, BEND_R + TRACK_W - 0.8);
            const wx = FINISH_X + 0.1 + 0.5 * Math.max(0, f.px[w] - FINISH_X - 0.6);
            look.set(wx, 0.42, lz);
            pos.set(wx, 3.3, BEND_R + TRACK_W + 1.0);
            fov = lens(pos, look, (2.3 + 0.55 * (zh - zl)) * (1 + (fit - 1) * 0.5));
            for (const l of lanes) {
              fov = fovToFit(pos, look, f.px[l] - 0.6, 0.05, f.pz[l], aspect, fov, 0.8);
              fov = fovToFit(pos, look, f.px[l] + 0.4, 0.95, f.pz[l], aspect, fov, 0.8);
            }
            break;
          }
          // once the winner is past the post it pans on with it (a clear winner coasts metres on)
          const wx = Math.max(FINISH_X + 0.25, f.vcelebrate >= 0 ? f.px[w] - 0.5 : FINISH_X + 0.25);
          const lz = MathUtils.clamp(lerp(BEND_R + 1.9, f.pz[w], 0.5), BEND_R + 1.2, BEND_R + TRACK_W - 1.0);
          look.set(wx, 0.4, lz);
          pos.set(wx, 3.4, BEND_R + TRACK_W + 1.2);
          fov = lens(pos, look, 3.6) * (1 + (fit - 1) * 0.68);
          break;
        }
        case "winner": {
          // a slow drift round the winner (swinging, so it never wanders out past the rails)
          const k = back(0.45);
          const t = turn.current;
          if (t.script !== f.script || t.k !== k) {
            const from = Math.max(shot.from, f.photo?.end ?? 0);
            Object.assign(t, { script: f.script, k, turn: winnerTurn(f.script, w, from, planOf(f.script).total, k, reduced) });
          }
          const wx = f.px[w];
          const wz = f.pz[w];
          look.set(wx, 0.58, wz);
          const a = winnerAngle(f.s[w], f.d[w], t.turn) + winnerDrift(tIn, reduced);
          const r = winnerDist(tIn, k);
          pos.set(wx + Math.cos(a) * r, WINNER_CAM.y, wz + Math.sin(a) * r);
          fov = 30;
          break;
        }
      }
      // a small jolt as the doors bang open
      if (!reduced && f.gate > 0 && f.gate < 1 && shot.kind === "gate") {
        const sh = (1 - f.gate) * 0.03;
        pos.x += sh * Math.sin(ms * 0.047);
        pos.y += sh * Math.sin(ms * 0.061 + 1);
      }
      // never back into the grandstand's columns
      if (Math.abs(pos.x) < STAND.halfLen + 1 && pos.y < 7.6) pos.z = Math.min(pos.z, STAND.z0 - 1.6);
      // the race's leader stays in the tracking shots, however strung out the field is
      if (f.started && (shot.kind === "stand" || shot.kind === "bend1" || shot.kind === "bend2" || shot.kind === "headon")) {
        const l0 = f.order[0];
        fov = Math.max(fov, Math.min(60, fovToFit(pos, look, f.px[l0], 0.5, f.pz[l0], aspect, fov, slim ? 0.5 : 0.8)));
      }
      // from the run-in on, the winner is never out of frame (feet to cap)
      if (w >= 0 && (shot.kind === "photo" || shot.kind === "winner" || shot.kind === "headon" || f.s[w] > S_END - HOME_RUN)) {
        fov = fovToFit(pos, look, f.px[w], 0.05, f.pz[w], aspect, fov);
        fov = fovToFit(pos, look, f.px[w], 0.95, f.pz[w], aspect, fov);
      }
      c.curPos.copy(pos);
      c.curLook.copy(look);
      c.fov = fov;
      c.init = true;
    }

    if (process.env.NODE_ENV !== "production") {
      const wd = window as unknown as { __molandak?: { cam?: PerspectiveCamera; shot?: string } };
      if (wd.__molandak) {
        wd.__molandak.cam = cam;
        wd.__molandak.shot = f.round && f.story ? (f.photo && f.photoNow?.live ? "photo" : shotAt(f.story, f.ms).kind) : "betting";
      }
    }
    cam.position.copy(c.curPos);
    cam.lookAt(c.curLook);
    if (Math.abs(cam.fov - c.fov) > 1e-3) {
      cam.fov = c.fov;
      cam.updateProjectionMatrix();
    }

    // the key light (and its shadow box) follows the field, snapped to stop the shadow swimming
    const kx = Math.round(fx * 4) / 4;
    const kz = Math.round(fz * 4) / 4;
    if (key.current) {
      key.current.position.set(kx - 2.5, 13, kz + 6);
      targets.key.position.set(kx, 0, kz);
      targets.key.updateMatrixWorld();
    }
    if (fill.current) {
      fill.current.position.set(kx + 4, 6, kz + 12);
      targets.fill.position.set(kx, 0.4, kz);
      targets.fill.updateMatrixWorld();
    }
    if (rim.current) {
      rim.current.position.set(kx + 3, 4.5, kz - 10);
      targets.rim.position.set(kx, 0.4, kz);
      targets.rim.updateMatrixWorld();
    }
    if (spot.current) {
      const p = f.pick;
      const on = p >= 0 && p < f.n;
      const px = on ? f.px[p] : 0;
      const pz = on ? f.pz[p] : 0;
      spot.current.position.set(px - 0.4, 4.2, pz + 1.6);
      targets.spot.position.set(px, 0.4, pz);
      targets.spot.updateMatrixWorld();
      spot.current.intensity = on ? 30 : 0;
    }
  }, -0.5);

  return (
    <>
      <primitive object={targets.key} />
      <primitive object={targets.rim} />
      <primitive object={targets.fill} />
      <primitive object={targets.spot} />
      <hemisphereLight args={["#c4b4ff", "#2c3a24", 0.85]} />
      {/* the floodlight key: a broad pool of warm white that follows the field */}
      <spotLight
        ref={key}
        color="#fff3e4"
        intensity={2600}
        angle={0.66}
        penumbra={0.85}
        decay={2}
        distance={55}
        castShadow={high}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={6}
        shadow-camera-far={30}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-radius={4}
      />
      <directionalLight ref={fill} color="#ffd9c2" intensity={1.25} />
      <directionalLight ref={rim} color="#8fd6ff" intensity={3.2} />
      {/* a broad wash over the whole oval from the floodlight towers, so wide shots aren't a black hole */}
      <directionalLight position={[-10, 18, 14]} color="#f3e8ff" intensity={1.5} />
      {high && <spotLight ref={spot} color="#ffcf7a" intensity={0} angle={0.3} penumbra={0.75} decay={2} distance={10} />}
    </>
  );
}
