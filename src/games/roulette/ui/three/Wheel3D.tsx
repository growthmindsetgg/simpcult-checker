"use client";
/**
 * The roulette wheel: violet lacquered bowl, brass turret and frets, chrome diamonds, a gold-
 * numbered pocket ring, the mon animals on the turning cone, an ivory ball. The rotor and the ball move on the closed-form paths in
 * ballPlan.ts, sampled at wall-clock time, so a dropped frame never changes where the ball lands.
 *
 * `part` lets the staged mount bring the wheel up a piece at a time.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import * as THREE from "three";
import { wheelIndexOf } from "../../config";
import { NORMAL, Rotor, SHORT, W, ballY, planBall, pocketUnder, type BallPlan, type BallSample } from "../ballPlan";
import { sfx } from "../sound";
import type { WheelDriver } from "../wheelBridge";
import { devCount } from "../devCount";
import { CROUPIER, type BallAt, type Flight } from "./croupierMoves";
import { BRASS_F0, CHROME_F0, V_A, V_B, annulus, assets, capDirectSpecular, deflectorGeometry, fretsGeometry, fromAbove, HUB_CAP, lathe, spokesGeometry } from "./assets";
import { INLAY_M } from "./paint";

export type WheelHandle = WheelDriver & {
  /** dev: the pocket under the ball right now, from the meshes themselves */
  pocketUnderBall(): number | null;
  /** is anything moving that needs every frame (a spin, the highlight pulse)? */
  busy(): boolean;
  /** the last ball flight, read-only, for the croupier's choreography (null before the first spin) */
  flight(): Flight | null;
  /** is a ball on the wheel (resting in a pocket or flying)? */
  hasBall(): boolean;
};

const now = () => performance.now() / 1000;
const NEON = new THREE.Color().setRGB(1.0, 0.25, 0.68, THREE.LinearSRGBColorSpace);

type Part = "stator" | "rotor" | "ball";

function restPosition(rotor: Rotor, pocket: number, t: number, out: BallSample) {
  out.phi = rotor.angle(t) - wheelIndexOf(pocket) * ((Math.PI * 2) / 37);
  out.r = W.restR;
  out.y = ballY(W.restR);
  out.phase = "rest";
  return out;
}

let matCache: { env: THREE.Texture; m: ReturnType<typeof buildMaterials> } | null = null;
/** one set of materials per prepared asset set (the wheel and the table share them) */
function getMaterials() {
  const env = assets().env;
  if (matCache?.env !== env) matCache = { env, m: buildMaterials() };
  return matCache.m;
}
function useMaterials() {
  return useMemo(() => getMaterials(), []);
}
/** the win light on the number ring (module-level: the materials are shared, never React state) */
const RING = { uHi: { value: -1 }, uHiAmt: { value: 0 }, uNeon: { value: NEON } };
function setRing(index: number | null, amount?: number) {
  if (index !== null) RING.uHi.value = index;
  if (amount !== undefined) RING.uHiAmt.value = amount;
}

function buildMaterials() {
  {
    const a = assets();
    const env = a.env;
    const brass = capDirectSpecular(new THREE.MeshStandardMaterial({ color: BRASS_F0(), metalness: 1, roughness: 0.17, envMap: env, envMapIntensity: 1.15 }));
    const brassSoft = capDirectSpecular(new THREE.MeshStandardMaterial({ color: BRASS_F0(), metalness: 1, roughness: 0.26, envMap: env, envMapIntensity: 1 }));
    const chrome = capDirectSpecular(new THREE.MeshStandardMaterial({ color: CHROME_F0(), metalness: 1, roughness: 0.07, envMap: env, envMapIntensity: 1.25 }));
    const lacquer = (map: THREE.Texture, rough: number, tint = "#ffffff") =>
      capDirectSpecular(
        new THREE.MeshPhysicalMaterial({
          map,
          color: tint,
          roughness: rough,
          metalness: 0,
          clearcoat: 1,
          clearcoatRoughness: 0.05,
          envMap: env,
          envMapIntensity: 0.95,
        }),
      );
    const wood = lacquer(a.wood, 0.42);
    const woodDark = lacquer(a.wood, 0.5, "#a99cf0");
    woodDark.clearcoat = 0.6;
    woodDark.envMapIntensity = 0.6;
    const track = lacquer(a.woodLight, 0.3, "#cfc8e6");
    // the cone's artwork: the same lacquer, calmer, so the animals aren't lost in its reflections
    const hub = lacquer(a.hub, 0.6, "#b3acc9");
    hub.clearcoat = 0.4;
    hub.clearcoatRoughness = 0.16;
    hub.envMapIntensity = 0.4;

    // the number ring: lacquer over the painted strip, plus the win light on one segment
    const ringUniforms = RING;
    const ring = capDirectSpecular(
      new THREE.MeshPhysicalMaterial({ map: a.numerals, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMap: env, envMapIntensity: 0.9 }),
    );
    const floor = new THREE.MeshStandardMaterial({ map: a.numerals, roughness: 0.55, envMap: env, envMapIntensity: 0.5 });
    for (const m of [ring, floor]) {
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (shader, r) => {
        prev?.call(m, shader, r);
        Object.assign(shader.uniforms, ringUniforms);
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform float uHi;\nuniform float uHiAmt;\nuniform vec3 uNeon;")
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>
            #ifdef USE_MAP
            {
              float seg = floor(vMapUv.x * 37.0);
              float on = step(0.0, uHi) * (1.0 - step(0.5, abs(seg - uHi)));
              float fx = fract(vMapUv.x * 37.0);
              float edge = smoothstep(0.0, 0.08, fx) * smoothstep(1.0, 0.92, fx);
              totalEmissiveRadiance += uNeon * on * edge * uHiAmt;
            }
            #endif`,
          );
      };
      const key = m.customProgramCacheKey.bind(m);
      m.customProgramCacheKey = () => `rl-ring-${key()}`;
    }

    const ball = capDirectSpecular(
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color("#f6f1e6"),
        roughness: 0.22,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMap: env,
        envMapIntensity: 1.3,
      }),
      0.95,
    );
    const felt = new THREE.MeshStandardMaterial({ map: a.felt, roughness: 1, metalness: 0 });
    // the felt runs out into the room: past the pool of light it melts into the plum, no edge
    felt.onBeforeCompile = (shader) => {
      shader.uniforms.uRoom = { value: new THREE.Color("#2c0e6b") };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vFeltXZ;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFeltXZ = position.xz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vFeltXZ;\nuniform vec3 uRoom;")
        .replace("#include <fog_fragment>", "gl_FragColor.rgb = mix(gl_FragColor.rgb, uRoom, smoothstep(1.2, 2.8, length(vFeltXZ)));\n#include <fog_fragment>");
    };
    felt.customProgramCacheKey = () => "rl-felt";
    const inlay = new THREE.MeshStandardMaterial({ map: a.inlay, roughness: 0.8, metalness: 0, transparent: true, depthWrite: false });
    const blob = new THREE.MeshBasicMaterial({ map: a.blob, transparent: true, depthWrite: false, opacity: 0.75, toneMapped: false });
    const sign = new THREE.MeshBasicMaterial({
      map: a.sign,
      color: new THREE.Color(6, 6, 6),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    return { brass, brassSoft, chrome, wood, woodDark, track, hub, ring, floor, ball, felt, inlay, blob, sign };
  }
}

let geoCache: ReturnType<typeof buildGeometry> | null = null;
/** the staged mount builds this in a task of its own before the wheel mounts (see wheelPrepJobs) */
function getGeometry() {
  geoCache ??= buildGeometry();
  return geoCache;
}
function useGeometry() {
  return useMemo(() => getGeometry(), []);
}
/** prepare steps for the staged mount: geometry, then materials, each in a task of its own */
let bladeCache: { frets: THREE.BufferGeometry; spokes: THREE.BufferGeometry } | null = null;
const blades = () => (bladeCache ??= { frets: fretsGeometry(), spokes: spokesGeometry() });
export const wheelPrepJobs = (): (() => void)[] => [() => void blades(), () => void getGeometry(), () => void getMaterials()];

function buildGeometry() {
  {
    const bowl = lathe(
      [
        [W.trackWallR, W.trackOuter.y],
        [W.trackWallR + 0.003, 0.097],
        [0.457, 0.106],
        [0.47, 0.111],
        [0.49, 0.109],
        [0.503, 0.1],
        [0.508, 0.085],
        [0.512, 0.04],
        [0.518, 0.008],
        [0.522, 0.0],
      ],
      160,
    );
    const track = lathe([[W.trackInner.r, W.trackInner.y], [W.trackOuter.r, W.trackOuter.y], [W.trackWallR, W.trackOuter.y + 0.0005]], 160);
    const cone = lathe([[W.coneInner.r - 0.002, W.coneInner.y - 0.004], [W.coneInner.r, W.coneInner.y], [W.trackInner.r, W.trackInner.y]], 160);
    const ring = annulus(W.ringInner.r, W.rotorOuter.r, W.ringInner.y, W.rotorOuter.y, V_A.inner, V_A.outer);
    const floor = annulus(W.pocketInner, W.pocketOuter + 0.003, W.pocketFloorY, W.pocketFloorY, V_B.inner, V_B.outer);
    const rotorEdge = lathe([[W.rotorOuter.r - 0.001, W.rotorOuter.y], [W.rotorOuter.r + 0.001, W.rotorOuter.y - 0.004], [W.rotorOuter.r, 0.012]], 160);
    const pocketWall = lathe([[W.pocketOuter + 0.003, W.pocketFloorY], [W.pocketOuter + 0.004, W.ringInner.y]], 160);
    const innerWall = lathe([[W.pocketInner, W.pocketFloorY + 0.012], [W.pocketInner, W.pocketFloorY]], 160);
    const rotorCone = fromAbove(lathe(
      [
        [0.06, 0.074],
        [0.08, 0.07],
        [0.12, 0.058],
        [0.17, 0.044],
        [0.205, 0.034],
        [W.pocketInner, W.pocketFloorY + 0.012],
      ],
      160,
    ), W.pocketInner);
    const turret = lathe(
      [
        [0.0, 0.187],
        [0.031, 0.187],
        [0.0355, 0.1845],
        [0.0355, 0.1805],
        [0.027, 0.174],
        [0.016, 0.167],
        [0.012, 0.157],
        [0.013, 0.149],
        [0.021, 0.141],
        [0.021, 0.134],
        [0.015, 0.126],
        [0.024, 0.118],
        [0.016, 0.11],
        [0.014, 0.096],
        [0.03, 0.086],
        [0.055, 0.079],
        [0.072, 0.073],
        [0.074, 0.069],
      ],
      96,
    );
    // the turret's cap: enamel with the logomark, a shallow dome in the brass
    const cap = fromAbove(lathe([[0, 0.1905], [0.018, 0.1897], [0.0305, 0.1872]], 64), 0.0305, HUB_CAP);
    const trimTop = new THREE.TorusGeometry(0.474, 0.0046, 10, 200);
    trimTop.rotateX(Math.PI / 2);
    trimTop.translate(0, 0.1115, 0);
    const lipOuter = new THREE.TorusGeometry(W.rotorOuter.r, 0.0024, 8, 200);
    lipOuter.rotateX(Math.PI / 2);
    lipOuter.translate(0, W.rotorOuter.y + 0.001, 0);
    const lipInner = new THREE.TorusGeometry(W.ringInner.r, 0.0022, 8, 200);
    lipInner.rotateX(Math.PI / 2);
    lipInner.translate(0, W.ringInner.y + 0.0008, 0);
    const { frets, spokes } = blades();
    const deflector = deflectorGeometry();
    const ball = new THREE.SphereGeometry(W.ballR, 32, 20);
    const blob = new THREE.PlaneGeometry(1, 1);
    blob.rotateX(-Math.PI / 2);
    return { bowl, track, cone, ring, floor, rotorEdge, pocketWall, innerWall, rotorCone, turret, cap, trimTop, lipOuter, lipInner, frets, spokes, deflector, ball, blob };
  }
}

export function Wheel3D({
  ref,
  parts,
  shadows,
  reducedMotion,
  handStart = null,
}: {
  ref?: Ref<WheelHandle>;
  parts: readonly Part[];
  shadows: boolean;
  reducedMotion: boolean;
  /**
   * Where the ball sits before the first spin of a visit (no ball on the wheel yet): the croupier's
   * palm, so the pickup arc starts in her hand. Only the start point of that first pickup moves;
   * the plan still solves the landing for the server's pocket, and every duration is unchanged.
   * null: the wheel's own default (the front of the track).
   */
  handStart?: BallAt | null;
}) {
  devCount("Wheel3D");
  const m = useMaterials();
  const g = useGeometry();
  const rotorRef = useRef<THREE.Group>(null);
  const ballRef = useRef<THREE.Mesh>(null);
  const blobRef = useRef<THREE.Mesh>(null);
  const defRef = useRef<THREE.InstancedMesh>(null);

  const rotor = useMemo(() => new Rotor(0.22, 7), []);
  const st = useRef({
    plan: null as BallPlan | null,
    rest: null as number | null,
    sample: { phi: 0, r: W.restR, y: ballY(W.restR), phase: "rest" } as BallSample,
    prevY: 0,
    prevDy: 0,
    prevPhi: 0,
    prevT: 0,
    hiTarget: 0,
    hiAmt: 0,
    hiPulseAt: -10,
    landTimer: 0,
    flight: null as Flight | null,
  });

  // deflectors: eight, alternating along and across the track
  useEffect(() => {
    const im = defRef.current;
    if (!im) return;
    const o = new THREE.Object3D();
    for (let i = 0; i < W.deflectors; i++) {
      const phi = (i * Math.PI * 2) / W.deflectors + Math.PI / W.deflectors;
      const r = W.deflectorR;
      const t = (r - W.coneInner.r) / (W.trackInner.r - W.coneInner.r);
      const y = W.coneInner.y + (W.trackInner.y - W.coneInner.y) * t + 0.004;
      o.position.set(r * Math.sin(phi), y, r * Math.cos(phi));
      o.rotation.set(0, phi + (i % 2 ? Math.PI / 2 : 0), 0);
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
  }, [parts]);


  useImperativeHandle(
    ref,
    (): WheelHandle => ({
      push() {
        rotor.push(now(), reducedMotion ? 1.1 : 2.4);
      },
      rest(pocket) {
        const s = st.current;
        if (s.plan && now() < s.plan.end) return; // never yank a ball mid-flight
        s.plan = null;
        s.rest = pocket;
      },
      land(pocket, { short }) {
        const s = st.current;
        const t = now();
        let from: BallSample;
        const fromHand = !s.plan && s.rest === null;
        if (s.plan) from = s.plan.sample(t, { ...s.sample });
        else if (s.rest !== null) from = restPosition(rotor, s.rest, t, { ...s.sample });
        else if (handStart) from = { ...handStart, phase: "pickup" }; // from the croupier's palm
        else from = { phi: 0.15, r: W.trackBallR, y: 0.16, phase: "pickup" }; // from the croupier's hand, front of the wheel
        const timing = short ? SHORT : NORMAL;
        const plan = planBall({ start: t, phi: from.phi, r: from.r, y: from.y, rotor, pocket, timing });
        s.plan = plan;
        s.rest = pocket;
        const scratch: BallSample = { phi: 0, r: 0, y: 0, phase: "pickup" };
        s.flight = {
          start: t,
          tOrbit: t + timing.pickup,
          end: plan.end,
          fromHand: fromHand && !!handStart,
          ball(at: number, out: BallAt) {
            plan.sample(at, scratch);
            out.phi = scratch.phi;
            out.r = scratch.r;
            out.y = scratch.y;
            return out;
          },
        };
        const ms = (s.plan.end - t) * 1000 + 60;
        clearTimeout(s.landTimer);
        // resolves on wall time, not frames: a hidden tab or a stalled frame can't hold the game up
        return new Promise<void>((resolve) => {
          s.landTimer = window.setTimeout(resolve, ms);
        });
      },
      highlight(pocket, won) {
        const s = st.current;
        setRing(pocket === null ? -1 : wheelIndexOf(pocket));
        s.hiTarget = pocket === null ? 0 : won ? 1 : 0.45;
        s.hiPulseAt = pocket === null ? -10 : now();
      },
      focus() {},
      pocketUnderBall() {
        const b = ballRef.current;
        const r = rotorRef.current;
        if (!b || !r || !b.visible) return null;
        return pocketUnder(Math.atan2(b.position.x, b.position.z), r.rotation.y);
      },
      busy() {
        const s = st.current;
        const t = now();
        return (!!s.plan && t < s.plan.end + 0.3) || t - s.hiPulseAt < 2.2 || Math.abs(s.hiAmt - s.hiTarget) > 0.01 || rotor.speed(t) > 0.5;
      },
      flight() {
        return st.current.flight;
      },
      hasBall() {
        return !!st.current.plan || st.current.rest !== null;
      },
    }),
    [rotor, reducedMotion, handStart],
  );

  useEffect(() => () => clearTimeout(st.current.landTimer), []);

  useFrame(() => {
    const t = now();
    const s = st.current;
    const rg = rotorRef.current;
    if (rg) rg.rotation.y = rotor.angle(t);

    // the win light: a quick bloom-bright flash that settles to a steady glow
    const sinceHi = t - s.hiPulseAt;
    const pulse = s.hiTarget > 0 && sinceHi < 1.6 && !reducedMotion ? 0.9 * Math.max(0, Math.sin((sinceHi / 1.6) * Math.PI * 2)) : 0;
    s.hiAmt += (s.hiTarget - s.hiAmt) * 0.12;
    setRing(null, (s.hiAmt + pulse * s.hiTarget) * 5.5);

    const ball = ballRef.current;
    const blob = blobRef.current;
    if (!ball || !blob) return;
    let sample: BallSample | null = null;
    if (s.plan) {
      sample = s.plan.sample(t, s.sample);
      if (t >= s.plan.end + 0.05) s.plan = null;
    } else if (s.rest !== null) sample = restPosition(rotor, s.rest, t, s.sample);
    ball.visible = blob.visible = sample !== null;
    if (!sample) return;
    const x = sample.r * Math.sin(sample.phi);
    const z = sample.r * Math.cos(sample.phi);
    ball.position.set(x, sample.y, z);
    const surface = ballY(sample.r) - W.ballR;
    blob.position.set(x, surface + 0.0008, z);
    const lift = Math.max(0, sample.y - W.ballR - surface);
    const k = 1 + lift * 18;
    blob.scale.set(0.034 * k, 1, 0.034 * k);
    (blob.material as THREE.MeshBasicMaterial).opacity = 0.7 / (k * k);

    // sound: the roll follows the ball's speed; a click at every bounce
    const dy = sample.y - s.prevY;
    const dt = Math.max(1e-3, t - s.prevT);
    const speed = Math.abs(sample.phi - s.prevPhi) / dt; // rad/s, world
    if (sample.phase === "orbit" || sample.phase === "drop") sfx.roll(Math.min(1, speed / 14));
    else sfx.roll(0);
    s.prevPhi = sample.phi;
    s.prevT = t;
    if ((sample.phase === "drop" || sample.phase === "rattle") && s.prevDy < -1e-5 && dy >= 0) sfx.tick(sample.phase === "drop" ? 1 : 0.7);
    s.prevDy = dy;
    s.prevY = sample.y;
  });

  const has = (p: Part) => parts.includes(p);
  return (
    <group>
      {has("stator") && (
        <group>
          <mesh geometry={g.bowl} material={m.wood} castShadow={false} receiveShadow={shadows} />
          <mesh geometry={g.track} material={m.track} receiveShadow={shadows} />
          <mesh geometry={g.cone} material={m.woodDark} receiveShadow={shadows} />
          <mesh geometry={g.trimTop} material={m.brass} />
          <instancedMesh ref={defRef} args={[g.deflector, m.chrome, W.deflectors]} castShadow={shadows} />
        </group>
      )}
      {has("rotor") && (
        <group ref={rotorRef}>
          <mesh geometry={g.ring} material={m.ring} receiveShadow={shadows} />
          <mesh geometry={g.floor} material={m.floor} receiveShadow={shadows} />
          <mesh geometry={g.rotorEdge} material={m.woodDark} />
          <mesh geometry={g.pocketWall} material={m.brassSoft} />
          <mesh geometry={g.innerWall} material={m.brassSoft} />
          <mesh geometry={g.rotorCone} material={m.hub} receiveShadow={shadows} />
          <mesh geometry={g.lipOuter} material={m.brass} />
          <mesh geometry={g.lipInner} material={m.brass} />
          <mesh geometry={g.frets} material={m.brass} castShadow={shadows} receiveShadow={shadows} />
          <mesh geometry={g.turret} material={m.brass} castShadow={shadows} />
          <mesh geometry={g.cap} material={m.hub} />
          <mesh geometry={g.spokes} material={m.brass} castShadow={shadows} />
        </group>
      )}
      {has("ball") && (
        <>
          <mesh ref={ballRef} geometry={g.ball} material={m.ball} castShadow={shadows} visible={false} />
          <mesh ref={blobRef} geometry={g.blob} material={m.blob} visible={false} renderOrder={2} />
        </>
      )}
    </group>
  );
}

/**
 * The felt's outline when the croupier works the wheel: the round felt, cut along a straight table
 * edge between her and the wheel (polygon clip, then triangulated). The weave is laid as on a disc
 * of radius `tile`, so a bigger table keeps the same threads.
 */
function feltWithEdge(R: number, phi: number, c: number, tile = R) {
  // shape space: (x, y) with y = −z (CircleGeometry lies in xy and is turned onto the floor by −90° about x)
  const nx = Math.sin(phi);
  const ny = -Math.cos(phi);
  const pts: THREE.Vector2[] = [];
  const N = 96;
  const ring = Array.from({ length: N }, (_, i) => new THREE.Vector2(R * Math.cos((i / N) * Math.PI * 2), R * Math.sin((i / N) * Math.PI * 2)));
  const inside = (p: THREE.Vector2) => p.x * nx + p.y * ny <= c;
  for (let i = 0; i < N; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % N];
    const ia = inside(a);
    const ib = inside(b);
    if (ia) pts.push(a);
    if (ia !== ib) {
      const da = a.x * nx + a.y * ny - c;
      const db = b.x * nx + b.y * ny - c;
      pts.push(a.clone().lerp(b, da / (da - db)));
    }
  }
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts), 1);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / (2 * tile) + 0.5, pos.getY(i) / (2 * tile) + 0.5);
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * The table under the wheel and the neon behind it. With `croupier`, the felt ends at a padded
 * lacquered rail behind the wheel (her side), with a dark apron below it, so she stands behind a
 * real table edge instead of sinking into an endless felt; the neon moves left, clear of her.
 */
export function Table({ shadows, croupier = false }: { shadows: boolean; croupier?: boolean }) {
  const m = useMaterials();
  const geo = useMemo(() => {
    const { phi, railC } = CROUPIER;
    let felt: THREE.BufferGeometry;
    // the picture is as wide as the window: the table runs on past both sides of the widest of them
    if (croupier) felt = feltWithEdge(9, phi, railC, 4);
    else {
      felt = new THREE.CircleGeometry(4, 64);
      felt.rotateX(-Math.PI / 2);
    }
    const sign = new THREE.PlaneGeometry(0.86, 0.27);
    const rail = new THREE.CapsuleGeometry(0.03, 17, 4, 14);
    rail.rotateZ(Math.PI / 2);
    rail.scale(1, 0.8, 1);
    const apron = new THREE.PlaneGeometry(17.2, 0.82);
    apron.rotateY(Math.PI);
    const apronMat = new THREE.MeshStandardMaterial({ color: "#170a33", roughness: 0.7, metalness: 0 });
    const inlay = new THREE.PlaneGeometry(INLAY_M, INLAY_M);
    inlay.rotateX(-Math.PI / 2);
    return { felt, inlay, sign, rail, apron, apronMat };
  }, [croupier]);
  const { phi, railC, railY } = CROUPIER;
  return (
    <>
      <mesh geometry={geo.felt} material={m.felt} receiveShadow={shadows} position={[0, -0.001, 0]} />
      <mesh geometry={geo.inlay} material={m.inlay} receiveShadow={shadows} position={[0, 0.0004, 0]} renderOrder={1} />
      {croupier && (
        <group position={[railC * Math.sin(phi), 0, railC * Math.cos(phi)]} rotation={[0, phi, 0]}>
          <mesh geometry={geo.rail} material={m.wood} position={[0, railY - 0.01, 0.012]} receiveShadow={shadows} />
          <mesh geometry={geo.apron} material={geo.apronMat} position={[0, -0.41, 0.03]} />
        </group>
      )}
      {/* the neon stands at the back of the table, just behind the wheel: the top of the frame on desktop */}
      <mesh geometry={geo.sign} material={m.sign} position={croupier ? [-0.58, 0.18, -0.7] : [0, 0.19, -0.7]} rotation={[-0.62, croupier ? 0.12 : 0, 0]} scale={croupier ? 0.76 : 1} renderOrder={3} />
    </>
  );
}
