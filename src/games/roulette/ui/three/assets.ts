"use client";
/**
 * The wheel's environment, textures, materials and geometry, built once per renderer and in
 * steps (the staged mount calls `prepare` one job per task), so nothing here lands in one long
 * main-thread block.
 *
 * Metal follows 3d-metal-material: true conductors (metalness 1, measured F0 in `color`), low
 * roughness, and a dark studio of bright cards prefiltered with PMREM and bound explicitly to
 * every metal and lacquer (three ignores envMapIntensity for scene.environment). Direct specular
 * from the pool light is capped under the bloom threshold, so only the neon and the win light bloom.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { POCKETS } from "../../config";
import { POCKET_ANGLE, W } from "../ballPlan";
import { monArtReady } from "@/casino/character/monArt";
import { CROUPIER } from "./croupierMoves";
import { A_END, B_START, HUB_CAP, NUM_H, loadDisplayFont, paintBlob, paintFelt, paintHub, paintInlay, paintNumerals, paintSign, paintWood } from "./paint";

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
export const BRASS_F0 = () => lin(0.89, 0.72, 0.36);
export const CHROME_F0 = () => lin(0.62, 0.63, 0.65);

// ── environment ──────────────────────────────────────────────────────────

type Card = { size: [number, number]; at: [number, number, number]; rgb: [number, number, number] };
/** linear radiance around a wheel at the origin, the player at +Z */
const CARDS: Card[] = [
  // the pool light's shade, straight above: the long highlight across the turret and the rim
  { size: [1.6, 1.6], at: [0, 3.2, 0.2], rgb: [3.4, 2.9, 2.4] },
  // a thin bright strip in front and above: a crisp line along every brass edge
  { size: [5, 0.12], at: [0, 2.2, 2.6], rgb: [3.0, 2.7, 2.4] },
  // warm low fill in front, so faces turned to the player read as brass, never brown
  { size: [5, 1.6], at: [0.4, 0.6, 3.6], rgb: [0.5, 0.36, 0.28] },
  // the neon sign behind the wheel
  { size: [2.6, 0.2], at: [0, 0.9, -2.6], rgb: [1.0, 0.16, 0.55] },
  // an amber practical, front right: warmth on the lacquer
  { size: [0.9, 0.9], at: [2.4, 0.7, 2.2], rgb: [1.4, 0.8, 0.3] },
  // Monad-purple side wash, left
  { size: [1.6, 3.2], at: [-3.6, 1.2, 0.4], rgb: [0.31, 0.19, 1.0] },
  // a narrow cyan kicker, right
  { size: [0.4, 2.4], at: [3.2, 1.3, 1.6], rgb: [0.42, 0.78, 1.0] },
  // lavender overhead card behind, for top faces
  { size: [2.6, 1.4], at: [-1.0, 3.0, -1.2], rgb: [0.7, 0.66, 0.96] },
  // the felt's faint plum bounce
  { size: [10, 10], at: [0, -2.4, 0], rgb: [0.05, 0.02, 0.06] },
];

/**
 * The studio as a prefiltered cube WITHOUT PMREMGenerator. three's PMREM prefilters with a
 * 256-sample GGX shader; ANGLE on Direct3D (most Windows laptops) unrolls that loop and spends
 * ~1–2 s compiling it in one task. Here the cards are drawn into a 256² half-float cube (six
 * draws of an unlit material) and the GPU builds its mip chain; the box-filtered mips stand in
 * for the roughness levels, and the texture is flagged as a PMREM so materials sample it by
 * roughness directly. Bright, hard-edged reflections at low roughness, soft at high: what the
 * metal needs, for a few milliseconds.
 */
function buildEnv(gl: THREE.WebGLRenderer): THREE.Texture {
  const SIZE = 256;
  const LOD_MIN = 3; // the roughest level the shader reads is 8×8, as with three's PMREM
  const scene = new THREE.Scene();
  scene.background = lin(0.012, 0.007, 0.014);
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];
  for (const c of CARDS) {
    const m = new THREE.MeshBasicMaterial({ color: lin(...c.rgb), side: THREE.DoubleSide, toneMapped: false });
    mats.push(m);
    const mesh = new THREE.Mesh(geo, m);
    mesh.scale.set(c.size[0], c.size[1], 1);
    mesh.position.set(...c.at);
    mesh.lookAt(0, 0.1, 0);
    scene.add(mesh);
  }
  const target = new THREE.WebGLCubeRenderTarget(SIZE, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.LinearSRGBColorSpace,
  });
  const cam = new THREE.CubeCamera(0.05, 30, target);
  cam.position.set(0, 0.1, 0);
  const prevTone = gl.toneMapping;
  gl.toneMapping = THREE.NoToneMapping;
  cam.update(gl, scene);
  gl.toneMapping = prevTone;
  const tex = target.texture;
  // the shader's roughness → mip mapping reads the level count from `mipmaps`; set it only now,
  // after the cube is drawn and its chain generated, so the render target was allocated normally
  for (let lod = 0; lod <= Math.log2(SIZE) - LOD_MIN; lod++) (tex.mipmaps as unknown as { width: number; height: number }[]).push({ width: SIZE >> lod, height: SIZE >> lod });
  tex.isPMREMTexture = true;
  geo.dispose();
  mats.forEach((m) => m.dispose());
  return tex;
}

/** Cap the pool light's direct specular (clearcoat included) under the bloom threshold. */
export function capDirectSpecular<M extends THREE.MeshStandardMaterial>(m: M, cap = 0.85): M {
  const c = cap.toFixed(2);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${c}));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect = min(clearcoatSpecularDirect, max(vec3(${c}) - reflectedLight.directSpecular, vec3(0.0)));
      #endif`,
    );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `rl-cap-${cap}-${key()}`;
  return m;
}

// ── textures ─────────────────────────────────────────────────────────────

function canvasTexture(c: HTMLCanvasElement, gl: THREE.WebGLRenderer, srgb = true, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}

export type Assets = {
  env: THREE.Texture;
  numerals: THREE.Texture;
  wood: THREE.Texture;
  woodLight: THREE.Texture;
  felt: THREE.Texture;
  hub: THREE.Texture;
  inlay: THREE.Texture;
  sign: THREE.Texture;
  blob: THREE.Texture;
};

let cache: { gl: THREE.WebGLRenderer; a: Partial<Assets> } | null = null;

/** the preparation jobs, each one short; the stage runs them one per task */
export function prepareJobs(gl: THREE.WebGLRenderer): (() => Promise<void> | void)[] {
  if (cache?.gl !== gl) cache = { gl, a: {} };
  const a = cache.a;
  let family = "";
  return [
    () => {
      a.env ??= buildEnv(gl);
    },
    async () => {
      [family] = await Promise.all([loadDisplayFont(), monArtReady()]);
    },
    () => {
      a.numerals ??= canvasTexture(paintNumerals(family), gl);
    },
    // uploads: a canvas texture reaches the GPU on its first draw, which would put every upload
    // (and the canvas readback behind it) into the first frame. Each goes up in a task of its own.
    () => gl.initTexture(a.numerals!),
    () => {
      a.wood ??= canvasTexture(paintWood(7), gl, true, [3, 1]);
    },
    () => gl.initTexture(a.wood!),
    () => {
      a.woodLight ??= canvasTexture(paintWood(19, 1024, 256, "light"), gl, true, [4, 1]);
      gl.initTexture(a.woodLight);
    },
    () => {
      a.felt ??= canvasTexture(paintFelt(), gl, true, [20, 20]);
      a.blob ??= canvasTexture(paintBlob(), gl, false);
      gl.initTexture(a.felt);
      gl.initTexture(a.blob);
    },
    () => {
      a.hub ??= canvasTexture(paintHub(), gl);
      gl.initTexture(a.hub);
    },
    () => {
      const phone = window.matchMedia("(max-width: 639px)").matches;
      a.inlay ??= canvasTexture(paintInlay(phone ? 1024 : 1536, { phi: CROUPIER.phi, c: CROUPIER.railC }), gl);
      gl.initTexture(a.inlay);
    },
    () => {
      a.sign ??= canvasTexture(paintSign(family), gl);
    },
    () => gl.initTexture(a.sign!),
  ];
}

export function assets(): Assets {
  const a = cache?.a;
  if (!a?.env || !a.numerals || !a.wood || !a.woodLight || !a.felt || !a.hub || !a.inlay || !a.sign || !a.blob) throw new Error("roulette assets not prepared");
  return a as Assets;
}

// ── geometry ─────────────────────────────────────────────────────────────

/**
 * Lathe from (r, y) points listed inside → out (or top → bottom). three's lathe faces a profile
 * that runs outward DOWN and one that runs upward OUT, so the points are reversed here: listed
 * the natural way, every surface faces up and toward the viewer.
 */
export function lathe(points: [number, number][], segments = 128): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [...points].reverse().map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/**
 * The hub sheet laid over a turned part from straight above (canvas top = away from the player):
 * a point `rOut` from the axis lands on the circle `to` of the way from the sheet's middle to its edge.
 */
export function fromAbove<G extends THREE.BufferGeometry>(g: G, rOut: number, to = 1): G {
  const pos = g.attributes.position;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const k = to / (2 * rOut);
  for (let i = 0; i < pos.count; i++) uv.setXY(i, 0.5 + pos.getX(i) * k, 0.5 - pos.getZ(i) * k);
  return g;
}
export { HUB_CAP };

/**
 * A flat-ish annulus with angular UVs: u = angle fraction (segment k of the numerals strip sits at
 * rotor-local angle −k·2π/37), v from vInner to vOuter. y interpolates between the edges, so the
 * number ring can slope.
 */
export function annulus(rIn: number, rOut: number, yIn: number, yOut: number, vInner: number, vOuter: number, seg = 296): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const s = i / seg;
    // φ = −2π(s − ½/37): segment k's centre lands at −k·POCKET_ANGLE
    const phi = -Math.PI * 2 * (s - 0.5 / POCKETS);
    const sx = Math.sin(phi);
    const cz = Math.cos(phi);
    pos.push(rIn * sx, yIn, rIn * cz, rOut * sx, yOut, rOut * cz);
    uv.push(s, vInner, s, vOuter);
    if (i < seg) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the winding above faces down for this φ direction: flip so the top is lit
  if (g.attributes.normal.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

export const V_A = { inner: 1 - A_END / NUM_H + 0.012, outer: 1 - 0.012 };
export const V_B = { inner: 0.02, outer: 1 - B_START / NUM_H - 0.01 };

/** the 37 pocket frets as one merged brass mesh: thin radial blades with a rounded top */
export function fretsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const len = W.pocketOuter - W.pocketInner + 0.004;
  const mid = (W.pocketOuter + W.pocketInner) / 2;
  const blade = new THREE.BoxGeometry(0.0026, W.fretH, len, 1, 1, 1);
  const cap = new THREE.CylinderGeometry(0.0016, 0.0016, len, 8, 1);
  cap.rotateX(Math.PI / 2);
  cap.translate(0, W.fretH / 2, 0);
  const one = mergeGeometries([blade, cap])!;
  for (let k = 0; k < POCKETS; k++) {
    const phi = -(k + 0.5) * POCKET_ANGLE;
    const g = one.clone();
    g.translate(0, W.pocketFloorY + W.fretH / 2, mid);
    g.rotateY(phi);
    parts.push(g);
  }
  const out = mergeGeometries(parts)!;
  blade.dispose();
  cap.dispose();
  one.dispose();
  parts.forEach((p) => p.dispose());
  return out;
}

/** four spokes with ball finials, merged */
export function spokesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.CylinderGeometry(0.0062, 0.0095, 0.1, 20, 1);
    arm.rotateZ(Math.PI / 2);
    arm.translate(0.05 + 0.016, 0, 0);
    const ball = new THREE.SphereGeometry(0.0135, 28, 18);
    ball.translate(0.122, 0.001, 0);
    const tip = new THREE.ConeGeometry(0.0065, 0.018, 20);
    tip.rotateZ(-Math.PI / 2);
    tip.translate(0.142, 0.001, 0);
    const m = mergeGeometries([arm.toNonIndexed(), ball.toNonIndexed(), tip.toNonIndexed()])!;
    m.rotateZ(-0.12); // a slight droop
    m.rotateY((i * Math.PI) / 2 + Math.PI / 4);
    m.translate(0, 0.128, 0);
    parts.push(m);
    [arm, ball, tip].forEach((g) => g.dispose());
  }
  const out = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return out;
}

/** a diamond deflector: an elongated octahedron, its long axis along the track */
export function deflectorGeometry(): THREE.BufferGeometry {
  const g = new THREE.OctahedronGeometry(0.012, 0);
  g.scale(0.55, 0.42, 1.25);
  return g;
}
