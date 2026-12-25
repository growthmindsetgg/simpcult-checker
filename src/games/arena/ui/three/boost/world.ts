/**
 * The power boost's three.js graph (v0.6), built once per tier and advanced from one `update()` a
 * frame (the fight scenes' pattern: ../chog/world.ts, ../moncock/world.ts). BoostFx.tsx mounts it.
 *
 * While a boost plays on a fighter (./store.ts) the fighter stands in a corner-coloured aura with
 * embers rising off it and a pulsing ring under its feet, a "POWER BOOST" plate floats above it,
 * every blow it lands throws a bigger burst of sparks off the other fighter (./hits.ts, on the
 * show clock), and the crowd's phones flash around the ring as the boost lands. Purely additive:
 * nothing here moves, retimes or restyles what the fight draws. Hidden (no draw calls) while no
 * boost plays.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  Points,
  RingGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  type PerspectiveCamera,
} from "three";
import { cornerOf, type BoostGame } from "../../../live/boost";
import type { AnyScript } from "../../../engine";
import { barsBottom, canvasFonts, font } from "../fight/overlay";
import { boostStage } from "./store";
import { hitsBetween, landedHits } from "./hits";

export const BOOST_COLORS = { RED: "#ff3858", BLUE: "#3f8cff", hot: "#ffe9a8" } as const;

const BURSTS = 4;
/** the "POWER BOOST" plate (m), and the most of the picture's half height it may take in a close shot */
const PLATE_W = 1.35;
const PLATE_H = 0.42;
const PLATE_MAX = 0.34;
const BURST_MS = 460;
const BIG_BURST_MS = 680;

const AURA_VS = /* glsl */ `
varying vec2 vUv;
varying float vRim;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vec3 v = normalize(cameraPosition - wp.xyz);
  vRim = 1.0 - abs(dot(n, v));
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const AURA_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uK;
uniform float uTime;
varying vec2 vUv;
varying float vRim;
void main() {
  float y = vUv.y;
  // every pow() base is kept >= 0: GLSL leaves pow(x < 0, y) undefined, and on Windows (ANGLE → D3D)
  // it is NaN, which the stage's bloom then smears over the whole frame (a black stage)
  float fade = smoothstep(0.0, 0.1, y) * pow(max(1.0 - y, 0.0), 1.3);
  float flick = 0.62 + 0.38 * sin(vUv.x * 37.7 + uTime * 9.0 - y * 14.0) * sin(vUv.x * 18.85 - uTime * 6.0 + y * 7.0);
  float a = fade * (0.3 + 0.7 * clamp(vRim, 0.0, 1.0)) * flick * uK;
  float rim = clamp(vRim, 0.0, 1.0);
  vec3 c = mix(uColor, uHot, rim * rim * rim * 0.55 + (1.0 - y) * 0.25);
  gl_FragColor = vec4(c * 1.5, a);
}`;
const RING_VS = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const RING_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uK;
uniform float uTime;
varying vec2 vP;
void main() {
  float r = length(vP);
  float pulse = fract(uTime * 1.3);
  float band = smoothstep(0.6, 0.78, r) * (1.0 - smoothstep(0.86, 1.0, r));
  float dw = (r - (0.6 + pulse * 0.4)) * 10.0;
  float wave = exp(-dw * dw) * (1.0 - pulse);
  float a = (band * 0.55 + wave * 0.9) * uK;
  gl_FragColor = vec4(mix(uColor, uHot, wave) * 1.4, a);
}`;
const EMBER_VS = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uK;
uniform float uH;
uniform float uR;
uniform float uSize;
uniform float uScale;
varying float vA;
void main() {
  float life = fract(uTime * (0.42 + aSeed.y * 0.35) + aSeed.x);
  float ang = aSeed.z * 6.2832 + uTime * (1.1 + aSeed.y);
  float rad = uR * (0.55 + 0.55 * aSeed.y) * (1.0 - life * 0.4);
  vec3 p = vec3(cos(ang) * rad, life * uH * 1.15, sin(ang) * rad);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vA = uK * smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.65, 1.0, life));
  gl_PointSize = uSize * (0.55 + aSeed.y) * uScale / max(0.1, -mv.z);
}`;
const BURST_VS = /* glsl */ `
attribute vec3 aSeed;
uniform float uT;
uniform float uPower;
uniform float uSize;
uniform float uScale;
varying float vA;
void main() {
  // a direction on the sphere from the seed, flung out and falling a little
  float th = aSeed.x * 6.2832;
  float ph = acos(2.0 * aSeed.y - 1.0);
  vec3 dir = vec3(sin(ph) * cos(th), cos(ph) * 0.8 + 0.25, sin(ph) * sin(th));
  float t = clamp(uT, 0.0, 1.0);
  float u = 1.0 - t;
  vec3 p = dir * (0.25 + 0.75 * aSeed.z) * 0.9 * uPower * (1.0 - u * u * u);
  p.y -= 0.5 * t * t;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vA = 1.0 - t;
  gl_PointSize = uSize * (0.5 + aSeed.z) * (1.0 - 0.45 * t) * uScale / max(0.1, -mv.z);
}`;
const FLASH_VS = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uK;
uniform float uSize;
uniform float uScale;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float ph = fract(uTime * (1.4 + aSeed.y * 2.2) + aSeed.x);
  vA = uK * step(0.8, ph) * (1.0 - (ph - 0.8) / 0.2);
  gl_PointSize = uSize * (0.6 + aSeed.z) * uScale / max(0.1, -mv.z);
}`;
const DOT_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHot;
varying float vA;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;
  float g = pow(max(1.0 - r * 2.0, 0.0), 1.8);
  gl_FragColor = vec4(mix(uColor, uHot, g) * 1.6, g * vA);
}`;

const seeds = (n: number, salt: number): BufferGeometry => {
  // deterministic: the same embers on every screen
  let a = (salt * 2654435761) >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const g = new BufferGeometry();
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) seed[i] = rnd();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new BufferAttribute(seed, 3));
  return g;
};

const additive = (vertexShader: string, fragmentShader: string, uniforms: Record<string, { value: unknown }>, side = DoubleSide) =>
  new ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, side, toneMapped: false });

/** the "POWER BOOST" plate for one corner: drawn at once, and again when the callout face has loaded */
function plateTexture(corner: "RED" | "BLUE"): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 160;
  const x = c.getContext("2d");
  if (!x) return null;
  const col = BOOST_COLORS[corner];
  const paint = () => {
    x.clearRect(0, 0, c.width, c.height);
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.shadowColor = col;
    x.shadowBlur = 26;
    x.fillStyle = "#fff4cf";
    x.font = `800 82px ${font()}`;
    x.fillText("POWER BOOST", 256, 64);
    x.shadowBlur = 12;
    x.fillStyle = col;
    x.font = `800 42px ${font()}`;
    x.fillText(`${corner} CORNER`, 256, 126);
  };
  paint();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  void canvasFonts().then(() => {
    paint();
    t.needsUpdate = true;
  });
  return t;
}

type Side = {
  group: Group;
  aura: Mesh<CylinderGeometry, ShaderMaterial>;
  ring: Mesh<RingGeometry, ShaderMaterial>;
  embers: Points<BufferGeometry, ShaderMaterial>;
  plate: Sprite;
};

type Burst = { points: Points<BufferGeometry, ShaderMaterial>; at: number; dur: number };

export type BoostWorldOpts = {
  /** "mid" or constrained: half the points, no crowd flashes */
  lean: boolean;
  /** where the crowd sits, m from `center` (0: no flashes) */
  crowdRadius: number;
  center: readonly [number, number, number];
};

/** what one frame needs to know */
export type BoostFrame = {
  game: BoostGame;
  /** performance.now() */
  now: number;
  /** real seconds since the last frame */
  dt: number;
  /** the show's clock (ms into it; -1: no show) and its script, if the show on stage is this game's */
  elapsed: number;
  script: AnyScript | null;
  /** fighter i's torso centre this frame (world space), written into `out`; null when unknown */
  fighterPos: (i: 0 | 1, out: Vector3) => Vector3 | null;
  height: number;
  radius: number;
  floorY: number | undefined;
  reducedMotion: boolean;
  camera: PerspectiveCamera;
  /** half the drawing buffer's height × the projection's focal term: a point's pixels per metre at 1 m */
  pointScale: number;
};

export class BoostWorld {
  readonly root = new Group();
  private sides: Side[];
  private bursts: Burst[];
  private flashes: Points<BufferGeometry, ShaderMaterial> | null = null;
  private auraGeo: CylinderGeometry;
  private ringGeo: RingGeometry;
  private v = new Vector3();
  private w = new Vector3();
  private u = new Vector3();
  /** the show clock at the last frame (-1: none) */
  private last = -1;
  /** the shaders' animation clock (s) */
  private clock = 0;

  constructor(opts: BoostWorldOpts) {
    const { lean, crowdRadius, center } = opts;
    this.root.name = "boost-fx";
    const hot = new Color(BOOST_COLORS.hot);
    this.auraGeo = new CylinderGeometry(1, 0.82, 1, lean ? 20 : 32, 1, true);
    this.auraGeo.translate(0, 0.5, 0);
    this.ringGeo = new RingGeometry(0.58, 1, lean ? 32 : 56);
    this.sides = ([0, 1] as const).map((i) => {
      const col = new Color(BOOST_COLORS[cornerOf(i)]);
      const group = new Group();
      group.visible = false;
      const aura = new Mesh(this.auraGeo, additive(AURA_VS, AURA_FS, { uColor: { value: col }, uHot: { value: hot }, uK: { value: 0 }, uTime: { value: 0 } }));
      aura.renderOrder = 5;
      const ring = new Mesh(this.ringGeo, additive(RING_VS, RING_FS, { uColor: { value: col }, uHot: { value: hot }, uK: { value: 0 }, uTime: { value: 0 } }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      ring.renderOrder = 5;
      const embers = new Points(
        seeds(lean ? 22 : 46, 11 + i),
        additive(EMBER_VS, DOT_FS, { uColor: { value: col }, uHot: { value: hot }, uK: { value: 0 }, uTime: { value: 0 }, uH: { value: 1 }, uR: { value: 1 }, uSize: { value: 0.07 }, uScale: { value: 400 } }),
      );
      embers.frustumCulled = false;
      embers.renderOrder = 6;
      const plate = new Sprite(new SpriteMaterial({ map: plateTexture(cornerOf(i)), transparent: true, depthTest: false, depthWrite: false, opacity: 0, toneMapped: false }));
      plate.renderOrder = 20;
      group.add(aura, ring, embers, plate);
      this.root.add(group);
      return { group, aura, ring, embers, plate };
    });
    this.bursts = Array.from({ length: BURSTS }, (_, k) => {
      const points = new Points(
        seeds(lean ? 18 : 34, 101 + k),
        additive(BURST_VS, DOT_FS, { uColor: { value: new Color(BOOST_COLORS.RED) }, uHot: { value: hot }, uT: { value: 1 }, uPower: { value: 1 }, uSize: { value: 0.09 }, uScale: { value: 400 } }),
      );
      points.frustumCulled = false;
      points.visible = false;
      points.renderOrder = 7;
      this.root.add(points);
      return { points, at: -Infinity, dur: BURST_MS };
    });
    // the crowd's phones: a ring of flashes round the ring, lit as a boost lands
    if (!lean && crowdRadius > 0) {
      const n = 44;
      const g = seeds(n, 7);
      const pos = g.getAttribute("position") as BufferAttribute;
      const s = g.getAttribute("aSeed") as BufferAttribute;
      for (let j = 0; j < n; j++) {
        const ang = s.getX(j) * Math.PI * 2;
        const r = crowdRadius * (1 + 0.28 * s.getY(j));
        pos.setXYZ(j, center[0] + Math.cos(ang) * r, center[1] + 0.9 + 2.6 * s.getZ(j), center[2] + Math.sin(ang) * r);
      }
      const white = new Color("#ffffff");
      this.flashes = new Points(g, additive(FLASH_VS, DOT_FS, { uColor: { value: white }, uHot: { value: white }, uK: { value: 0 }, uTime: { value: 0 }, uSize: { value: 0.11 }, uScale: { value: 400 } }));
      this.flashes.frustumCulled = false;
      this.flashes.visible = false;
      this.flashes.renderOrder = 4;
      this.root.add(this.flashes);
    }
  }

  /** in the close shots there is no room above the head: the plate comes down the screen, to under the health bars, and stays a sign's size */
  private keepInPicture(side: Side, camera: PerspectiveCamera) {
    side.plate.scale.set(PLATE_W, PLATE_H, 1);
    const at = this.u.copy(side.group.position).add(side.plate.position).applyMatrix4(camera.matrixWorldInverse);
    if (at.z > -0.1) return;
    // one metre at the plate's distance, in NDC
    const m = camera.projectionMatrix.elements[5] / -at.z;
    const k = Math.min(1, PLATE_MAX / (PLATE_H * m));
    side.plate.scale.multiplyScalar(k);
    const over = (at.y + (PLATE_H * k) / 2) * m - barsBottom(camera.aspect);
    if (over > 0) side.plate.position.addScaledVector(this.u.setFromMatrixColumn(camera.matrixWorld, 1), -over / m);
  }

  update(f: BoostFrame) {
    const { now, game, elapsed, height, radius } = f;
    const onStage = elapsed >= 0 && boostStage.get().game === game;
    this.clock += Math.min(0.1, Math.max(0, f.dt)) * (f.reducedMotion ? 0.35 : 1);
    const t = this.clock;
    const hits = onStage ? landedHits(f.script) : [];
    let surge = 0;
    for (const i of [0, 1] as const) {
      const side = this.sides[i];
      const lv = onStage ? boostStage.levelOn(i, now, game) : null;
      const p = lv && lv.k > 0 ? f.fighterPos(i, this.v) : null;
      if (!lv || !p) {
        side.group.visible = false;
        continue;
      }
      const k = lv.k;
      side.group.visible = true;
      side.group.position.set(p.x, f.floorY ?? p.y - height * 0.5, p.z);
      const breathe = 1 + (f.reducedMotion ? 0 : 0.05 * Math.sin(t * 7));
      side.aura.scale.set(radius * breathe, height * 1.08, radius * breathe);
      side.aura.material.uniforms.uK.value = k * 0.85;
      side.aura.material.uniforms.uTime.value = t;
      side.ring.scale.setScalar(radius * 1.65);
      side.ring.material.uniforms.uK.value = k;
      side.ring.material.uniforms.uTime.value = t;
      const eu = side.embers.material.uniforms;
      eu.uK.value = k;
      eu.uTime.value = t;
      eu.uH.value = height;
      eu.uR.value = radius;
      eu.uScale.value = f.pointScale;
      const bob = f.reducedMotion ? 0 : Math.sin(t * 2.2) * 0.04;
      side.plate.position.set(0, height + 0.42 + bob, 0);
      this.keepInPicture(side, f.camera);
      side.plate.material.opacity = k;
      // the crowd surges as a boost lands (its first 2.5 s), then settles
      surge = Math.max(surge, k * (lv.ms < 2500 ? 1 : Math.max(0, 1 - (lv.ms - 2500) / 800)));
      // the boosted fighter's blows that landed since the last frame: bigger sparks off the other one
      if (this.last >= 0 && elapsed > this.last && elapsed - this.last < 1000)
        for (const h of hitsBetween(hits, i, this.last, elapsed)) {
          const q = f.fighterPos((1 - i) as 0 | 1, this.w);
          if (!q) continue;
          const b = this.bursts.reduce((a, x) => (x.at < a.at ? x : a));
          b.at = now;
          b.dur = h.big ? BIG_BURST_MS : BURST_MS;
          b.points.position.set(q.x, q.y + height * 0.12, q.z);
          const u = b.points.material.uniforms;
          (u.uColor.value as Color).set(BOOST_COLORS[cornerOf(i)]);
          u.uPower.value = (h.big ? 1.55 : 1.05) * (0.6 + 0.4 * k);
        }
    }
    this.last = onStage ? elapsed : -1;
    for (const b of this.bursts) {
      const bt = (now - b.at) / b.dur;
      if (!(bt >= 0 && bt < 1)) {
        b.points.visible = false;
        continue;
      }
      b.points.visible = true;
      b.points.material.uniforms.uT.value = bt;
      b.points.material.uniforms.uScale.value = f.pointScale;
    }
    if (this.flashes) {
      const on = surge > 0.01 && !f.reducedMotion;
      this.flashes.visible = on;
      if (on) {
        const u = this.flashes.material.uniforms;
        u.uK.value = surge;
        u.uTime.value = t;
        u.uScale.value = f.pointScale;
      }
    }
  }

  /** draw calls it adds this frame (for the scenes' budgets) */
  drawCalls(): number {
    let n = 0;
    for (const s of this.sides) if (s.group.visible) n += 4;
    for (const b of this.bursts) if (b.points.visible) n++;
    if (this.flashes?.visible) n++;
    return n;
  }

  dispose() {
    this.auraGeo.dispose();
    this.ringGeo.dispose();
    for (const s of this.sides) {
      s.aura.material.dispose();
      s.ring.material.dispose();
      s.embers.geometry.dispose();
      s.embers.material.dispose();
      s.plate.material.map?.dispose();
      s.plate.material.dispose();
    }
    for (const b of this.bursts) {
      b.points.geometry.dispose();
      b.points.material.dispose();
    }
    this.flashes?.geometry.dispose();
    this.flashes?.material.dispose();
    // no removeFromParent(): the scene owns the root (r3f removes the <primitive> on unmount), and in
    // React's dev double-run the same world is mounted again right after this
  }
}
