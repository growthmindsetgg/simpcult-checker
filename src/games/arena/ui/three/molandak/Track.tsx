"use client";
/**
 * The velvet back room's race track: six lanes of purple felt ruled in brass, a brass starting
 * gate under a neon plaque, a checkered line under a neon arch, furlong poles with lit caps, a
 * tufted velvet wall with a cyan neon edge, and the room beyond (lacquer floor, pleated velvet,
 * a marquee of bulbs that chase while they run).
 *
 * Draw calls are kept low by merging: every static brass piece is one mesh, every neon tube one
 * mesh (colour and gain in its vertex colours), the velvet rails one mesh.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Quaternion,
  RepeatWrapping,
  SphereGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { brassMaterial } from "@/casino/scene/brass";
import { tuftedNormalMap } from "@/casino/scene/textures";
import type { ShowFrame } from "./frame";
import { FINISH_X, GATE_X, LANES, LANE_W, RUNOUT, START_X, TRACK_BACK, TRACK_HALF_W, TRACK_L, clamp01, easeOutBack, laneZ } from "./layout";
import { bannerTexture, checkerTexture, feltTextures, laneNumberTexture, neonText } from "./textures";

type Tier = { quality: "high" | "mid"; constrained: boolean };

const TRACK_END = FINISH_X + RUNOUT;
const TRACK_LEN = TRACK_END - TRACK_BACK;
const TRACK_MID = (TRACK_END + TRACK_BACK) / 2;
const FAR_WALL_Z = -(TRACK_HALF_W + 0.14);
const NEAR_CURB_Z = TRACK_HALF_W + 0.1;
const ARCH_Z = TRACK_HALF_W + 0.24;
/** the finish gantry's beam: from the far post out to the near edge of the felt */
const BEAM_LEN = ARCH_Z + TRACK_HALF_W;
const BEAM_MID = (TRACK_HALF_W - ARCH_Z) / 2;
const BACK_Z = -4.6;
const BULBS = 72;
const BULB_X0 = -15;
const BULB_STEP = 0.5;

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** bake a transform into a geometry (and an optional flat vertex colour) */
function bake(g: BufferGeometry, p: Vector3, r: Euler = new Euler(), color?: Color): BufferGeometry {
  g.applyMatrix4(new Matrix4().compose(p, new Quaternion().setFromEuler(r), v3(1, 1, 1)));
  if (color) {
    const n = g.getAttribute("position").count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute("color", new BufferAttribute(c, 3));
  }
  return g;
}
/** a cylinder lying along x */
const rodX = (r: number, len: number, seg = 12) => new CylinderGeometry(r, r, len, seg, 1).rotateZ(Math.PI / 2);
/** a cylinder lying along z */
const rodZ = (r: number, len: number, seg = 12) => new CylinderGeometry(r, r, len, seg, 1).rotateX(Math.PI / 2);

/** soft vertical pleats for the room's velvet (normal map) */
function pleatNormals() {
  const W = 256;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = 4;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(W, 4);
  for (let x = 0; x < W; x++) {
    const a = (x / W) * Math.PI * 2 * 3;
    const slope = Math.cos(a) * 0.55 + Math.cos(a * 2.3) * 0.18;
    const n = new Vector3(-slope, 0, 1).normalize();
    for (let y = 0; y < 4; y++) {
      const i = (y * W + x) * 4;
      img.data[i] = (n.x * 0.5 + 0.5) * 255;
      img.data[i + 1] = 128;
      img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

export function Track({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const high = tier.quality === "high";

  const res = useMemo(() => {
    /* felt */
    const felt = feltTextures(LANES);
    const laneSpan = LANES * LANE_W;
    for (const t of [felt.map, felt.bump]) {
      t.repeat.set(TRACK_LEN / 2, (2 * TRACK_HALF_W) / laneSpan);
      t.offset.set(0, -(TRACK_HALF_W - laneSpan / 2) / laneSpan);
    }
    const feltMat = high
      ? new MeshPhysicalMaterial({
          map: felt.map,
          bumpMap: felt.bump,
          bumpScale: 0.35,
          roughness: 0.88,
          sheen: 0.45,
          sheenRoughness: 0.55,
          sheenColor: new Color("#9a5cff"),
        })
      : new MeshStandardMaterial({ map: felt.map, roughness: 0.9 });

    /* static brass: lane rules, rails, gate posts and trims, arch, furlong poles, marquee rail */
    const brass: BufferGeometry[] = [];
    const ruleLen = TRACK_END - 0.25 - (START_X - 1.1);
    const ruleMid = (TRACK_END - 0.25 + START_X - 1.1) / 2;
    for (let k = 0; k <= LANES; k++) brass.push(bake(new BoxGeometry(ruleLen, 0.006, 0.024), v3(ruleMid, 0.003, (k - LANES / 2) * LANE_W)));
    brass.push(bake(rodX(0.022, TRACK_LEN), v3(TRACK_MID, 0.135, NEAR_CURB_Z)));
    brass.push(bake(rodX(0.03, TRACK_LEN), v3(TRACK_MID, 0.565, FAR_WALL_Z + 0.02)));
    for (let k = 0; k <= LANES; k++) brass.push(bake(new CylinderGeometry(0.028, 0.032, 1.66, 16), v3(GATE_X, 0.83, (k - LANES / 2) * LANE_W)));
    for (const y of [1.17, 1.67]) brass.push(bake(new BoxGeometry(0.2, 0.026, 2 * TRACK_HALF_W + 0.12), v3(GATE_X, y, 0)));
    // the finish gantry: one post behind the far rail, its beam reaching out over all six lanes
    brass.push(bake(new CylinderGeometry(0.05, 0.058, 2.6, 20), v3(FINISH_X, 1.3, -ARCH_Z)));
    brass.push(bake(new CylinderGeometry(0.1, 0.12, 0.09, 24), v3(FINISH_X, 0.045, -ARCH_Z)));
    brass.push(bake(new SphereGeometry(0.075, 20, 14), v3(FINISH_X, 2.66, -ARCH_Z)));
    brass.push(bake(new BoxGeometry(0.1, 0.09, BEAM_LEN), v3(FINISH_X, 2.47, BEAM_MID)));
    brass.push(bake(new SphereGeometry(0.06, 20, 14), v3(FINISH_X, 2.47, TRACK_HALF_W)));
    {
      const a = v3(FINISH_X, 1.55, -ARCH_Z);
      const b = v3(FINISH_X, 2.43, -ARCH_Z + 1.5);
      const brace = new CylinderGeometry(0.018, 0.018, a.distanceTo(b), 10);
      brace.applyMatrix4(new Matrix4().makeRotationX(Math.atan2(b.z - a.z, b.y - a.y)));
      brass.push(bake(brace, a.clone().add(b).multiplyScalar(0.5)));
    }
    for (let k = 1; k < 8; k++) brass.push(bake(new CylinderGeometry(0.016, 0.02, 0.8, 10), v3(START_X + (k * TRACK_L) / 8, 0.4, FAR_WALL_Z + 0.13)));
    brass.push(bake(rodX(0.02, BULBS * BULB_STEP + 1), v3(BULB_X0 + (BULBS * BULB_STEP) / 2, 1.97, BACK_Z + 0.12)));
    const brassGeo = mergeGeometries(
      brass.map((g) => g.toNonIndexed()),
      false,
    )!;
    brass.forEach((g) => g.dispose());
    const brassMat = brassMaterial(0.2);

    /* velvet rails: the low near curb and the tufted far wall */
    const velvetGeo = mergeGeometries(
      [bake(new BoxGeometry(TRACK_LEN, 0.12, 0.13), v3(TRACK_MID, 0.06, NEAR_CURB_Z)), bake(new BoxGeometry(TRACK_LEN, 0.54, 0.2), v3(TRACK_MID, 0.27, FAR_WALL_Z))].map((g) =>
        g.toNonIndexed(),
      ),
      false,
    )!;
    const tuft = tuftedNormalMap().clone();
    tuft.repeat.set(TRACK_LEN / 0.42, 1.3);
    tuft.needsUpdate = true;
    const velvetMat = new MeshPhysicalMaterial({
      color: "#3a0f3c",
      roughness: 0.78,
      normalMap: tuft,
      normalScale: new Vector2(0.9, 0.9),
      sheen: high ? 1 : 0,
      sheenRoughness: 0.4,
      sheenColor: new Color("#ff9ad8"),
    });

    /* neon: cyan along the far wall, pink up the arch and across the back wall (gain in the colour) */
    const cyan = new Color(0.32, 0.86, 1.0).multiplyScalar(3.4);
    const pink = new Color(1.0, 0.24, 0.66).multiplyScalar(3.8);
    const pinkSoft = new Color(1.0, 0.3, 0.7).multiplyScalar(3.0);
    const neon: BufferGeometry[] = [];
    neon.push(bake(rodX(0.011, TRACK_LEN, 8), v3(TRACK_MID, 0.46, FAR_WALL_Z + 0.105), undefined, cyan));
    neon.push(bake(rodX(0.011, TRACK_LEN, 8), v3(TRACK_MID, 0.1, NEAR_CURB_Z + 0.07), undefined, cyan.clone().multiplyScalar(0.8)));
    for (const dx of [-0.07, 0.07]) neon.push(bake(new CylinderGeometry(0.016, 0.016, 2.3, 8), v3(FINISH_X + dx, 1.3, -ARCH_Z + 0.06), undefined, pink));
    for (const dx of [-0.065, 0.065]) neon.push(bake(rodZ(0.014, BEAM_LEN - 0.12, 8), v3(FINISH_X + dx, 2.41, BEAM_MID), undefined, pink));
    neon.push(bake(rodX(0.02, 40, 8), v3(3, 2.48, BACK_Z + 0.08), undefined, pinkSoft));
    neon.push(bake(rodX(0.014, 40, 8), v3(3, 0.32, BACK_Z + 0.08), undefined, cyan.clone().multiplyScalar(0.7)));
    const neonGeo = mergeGeometries(
      neon.map((g) => {
        g.deleteAttribute("uv");
        g.deleteAttribute("normal");
        return g.toNonIndexed();
      }),
      false,
    )!;
    neon.forEach((g) => g.dispose());
    const neonMat = new MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
      fog: false,
    });

    /* the room */
    // the room's carpet: deep plum, matte, so the track is the lit thing in the room
    const floorMat = new MeshStandardMaterial({ color: "#100510", roughness: 0.95, metalness: 0 });
    const pleats = pleatNormals();
    pleats.repeat.set(16, 1);
    const curtainMat = new MeshStandardMaterial({
      color: "#2b0a26",
      roughness: 0.82,
      normalMap: pleats,
      normalScale: new Vector2(1.4, 1.4),
    });
    const lacquer = new MeshPhysicalMaterial({
      color: "#240a33",
      roughness: 0.38,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });

    /* lines, numbers, banner */
    const checker = checkerTexture(Math.round((2 * TRACK_HALF_W) / 0.16));
    const checkerMat = new MeshStandardMaterial({
      map: checker,
      roughness: 0.6,
    });
    const banner = bannerTexture(36, 2);
    const bannerMat = new MeshStandardMaterial({
      map: banner,
      roughness: 0.7,
      side: DoubleSide,
    });
    const numbers = laneNumberTexture(LANES);
    const numbersMat = new MeshStandardMaterial({
      map: numbers.map,
      transparent: true,
      roughness: 0.35,
      metalness: 0.6,
      depthWrite: false,
    });
    const plaque = neonText("Molandak Derby", "#ffb347");
    const plaqueCore = new MeshBasicMaterial({
      map: plaque.core,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      color: new Color(1, 1, 1).multiplyScalar(3.2),
    });
    const plaqueHalo = new MeshBasicMaterial({
      map: plaque.halo,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      fog: false,
      color: new Color(1, 1, 1).multiplyScalar(0.9),
    });

    /* moving parts: gate bars, marquee bulbs, furlong caps */
    const bar = rodZ(0.021, LANE_W - 0.07, 14).translate(0, 0, -(LANE_W - 0.07) / 2);
    const barMat = brassMaterial(0.16);
    const bulb = new SphereGeometry(0.045, 12, 8);
    const bulbMat = new MeshBasicMaterial({ toneMapped: false });
    const cap = new SphereGeometry(0.036, 14, 10);
    const capMat = new MeshBasicMaterial({
      color: new Color(1.0, 0.72, 0.34).multiplyScalar(3.1),
      toneMapped: false,
    });

    return {
      felt,
      feltMat,
      brassGeo,
      brassMat,
      velvetGeo,
      tuft,
      velvetMat,
      neonGeo,
      neonMat,
      floorMat,
      pleats,
      curtainMat,
      lacquer,
      checker,
      checkerMat,
      banner,
      bannerMat,
      numbers,
      numbersMat,
      plaque,
      plaqueCore,
      plaqueHalo,
      bar,
      barMat,
      bulb,
      bulbMat,
      cap,
      capMat,
    };
  }, [high]);

  useEffect(
    () => () => {
      res.felt.map.dispose();
      res.felt.bump.dispose();
      res.numbers.stop();
      res.numbers.map.dispose();
      res.plaque.stop();
      res.plaque.core.dispose();
      res.plaque.halo.dispose();
      for (const d of [
        res.feltMat,
        res.brassGeo,
        res.brassMat,
        res.velvetGeo,
        res.tuft,
        res.velvetMat,
        res.neonGeo,
        res.neonMat,
        res.floorMat,
        res.pleats,
        res.curtainMat,
        res.lacquer,
        res.checker,
        res.checkerMat,
        res.banner,
        res.bannerMat,
        res.numbersMat,
        res.plaqueCore,
        res.plaqueHalo,
        res.bar,
        res.barMat,
        res.bulb,
        res.bulbMat,
        res.cap,
        res.capMat,
      ])
        d.dispose();
    },
    [res],
  );

  const bars = useRef<InstancedMesh>(null);
  const bulbs = useRef<InstancedMesh>(null);
  const caps = useRef<InstancedMesh>(null);
  const tmp = useMemo(
    () => ({
      m: new Matrix4(),
      q: new Quaternion(),
      p: new Vector3(),
      s: new Vector3(1, 1, 1),
      x: new Vector3(1, 0, 0),
      c: new Color(),
    }),
    [],
  );

  useLayoutEffect(() => {
    // the furlong caps never move
    const m = caps.current;
    if (!m) return;
    for (let k = 1; k < 8; k++) m.setMatrixAt(k - 1, tmp.m.makeTranslation(START_X + (k * TRACK_L) / 8, 0.82, FAR_WALL_Z + 0.13));
    m.instanceMatrix.needsUpdate = true;
  }, [tmp]);

  useFrame(() => {
    const f = frame.current;
    // gate bars swing up, lane by lane
    const b = bars.current;
    if (b) {
      for (let i = 0; i < LANES; i++) {
        const g = f.round ? clamp01(f.gate * 1.25 - i * 0.04) : 0;
        const ang = 1.42 * easeOutBack(g, 2.2);
        tmp.q.setFromAxisAngle(tmp.x, ang);
        tmp.p.set(GATE_X, 0.3, laneZ(i) + LANE_W / 2 - 0.035);
        b.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s));
      }
      b.instanceMatrix.needsUpdate = true;
    }
    // marquee: a soft breathing while betting; a chase that runs with the leaders during the race
    const bl = bulbs.current;
    if (bl) {
      const t = f.t;
      const running = f.round && f.ms > 0;
      for (let k = 0; k < BULBS; k++) {
        let g = 1.7 + 0.25 * Math.sin(t * 1.4 + k * 0.5);
        if (running && !reduced) {
          const chase = (k - f.ms * 0.012) % 6;
          g = (chase + 6) % 6 < 1.2 ? 4.2 : 1.5;
        }
        if (f.celebrate >= 0) g = (k + Math.floor(f.celebrate * (reduced ? 3 : 8))) % 2 ? 4.0 : 1.4;
        bl.setColorAt(k, tmp.c.setRGB(1.0 * g, 0.66 * g, 0.32 * g));
      }
      if (bl.instanceColor) bl.instanceColor.needsUpdate = true;
    }
  });

  useLayoutEffect(() => {
    const bl = bulbs.current;
    if (!bl) return;
    for (let k = 0; k < BULBS; k++) {
      bl.setMatrixAt(k, tmp.m.makeTranslation(BULB_X0 + k * BULB_STEP, 2.06, BACK_Z + 0.14));
      bl.setColorAt(k, tmp.c.setRGB(1.7, 1.1, 0.5));
    }
    bl.instanceMatrix.needsUpdate = true;
    if (bl.instanceColor) bl.instanceColor.needsUpdate = true;
  }, [tmp]);

  const plaqueW = 2.5;
  return (
    <group>
      {/* floor and room */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[3, -0.004, -2]} material={res.floorMat}>
        <planeGeometry args={[70, 50]} />
      </mesh>
      <mesh position={[3, 3.4, BACK_Z]} material={res.curtainMat}>
        <planeGeometry args={[60, 7]} />
      </mesh>
      <mesh position={[-13.5, 3.4, -2]} rotation={[0, Math.PI / 2, 0]} material={res.curtainMat}>
        <planeGeometry args={[30, 7]} />
      </mesh>
      {/* the track */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[TRACK_MID, 0, 0]} material={res.feltMat} receiveShadow>
        <planeGeometry args={[TRACK_LEN, 2 * TRACK_HALF_W]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[FINISH_X, 0.0035, 0]} material={res.checkerMat} receiveShadow>
        <planeGeometry args={[0.32, 2 * TRACK_HALF_W]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[GATE_X + 0.62, 0.004, 0]} material={res.numbersMat}>
        <planeGeometry args={[LANE_W * 0.62, LANES * LANE_W]} />
      </mesh>
      <mesh geometry={res.brassGeo} material={res.brassMat} castShadow={high} />
      <mesh geometry={res.velvetGeo} material={res.velvetMat} receiveShadow={high} />
      <mesh geometry={res.neonGeo} material={res.neonMat} />
      {/* gate: lacquered sign beam, neon plaque, swinging bars */}
      <mesh position={[GATE_X, 1.42, 0]} material={res.lacquer} castShadow={high}>
        <boxGeometry args={[0.16, 0.48, 2 * TRACK_HALF_W + 0.1]} />
      </mesh>
      <mesh position={[GATE_X + 0.095, 1.42, 0]} rotation={[0, Math.PI / 2, 0]} material={res.plaqueHalo} renderOrder={4}>
        <planeGeometry args={[plaqueW * 1.08, (plaqueW * 1.08) / res.plaque.aspect]} />
      </mesh>
      <mesh position={[GATE_X + 0.1, 1.42, 0]} rotation={[0, Math.PI / 2, 0]} material={res.plaqueCore} renderOrder={5}>
        <planeGeometry args={[plaqueW, plaqueW / res.plaque.aspect]} />
      </mesh>
      <instancedMesh ref={bars} args={[res.bar, res.barMat, LANES]} frustumCulled={false} castShadow={high} />
      {/* finish arch banner */}
      <mesh position={[FINISH_X, 2.27, BEAM_MID + 0.06]} rotation={[0, Math.PI / 2, 0]} material={res.bannerMat}>
        <planeGeometry args={[BEAM_LEN - 0.3, 0.3]} />
      </mesh>
      <instancedMesh ref={caps} args={[res.cap, res.capMat, 7]} frustumCulled={false} />
      <instancedMesh ref={bulbs} args={[res.bulb, res.bulbMat, BULBS]} frustumCulled={false} />
    </group>
  );
}
