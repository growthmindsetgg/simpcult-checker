"use client";
/**
 * The Simp Machine cabinet in 3D. Stands at the origin facing +Z, outer size
 * CABINET_SIZE, lever pivot at ANCHORS.lever, reel window centred on
 * ANCHORS.reels. Rendered inside the casino Stage's <Canvas>; it brings no
 * canvas, environment or post of its own.
 *
 * It is self-sufficient on purpose: the Stage passes only `ref` and
 * `quality`, and React context doesn't cross into the R3F tree, so the
 * cabinet loads its own symbol art and faces (module stores) and plays its
 * own reel sounds.
 */
import "@fontsource-variable/bodoni-moda";
import "@fontsource-variable/bodoni-moda/wght-italic.css";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { ANCHORS, CABINET_SIZE, type CabinetHandle, type Quality } from "@/casino/contract";
import { PAYLINES, type SymbolId } from "../../config";
import { useSymbolArt } from "../symbols";
import { applyFaces, useFaces } from "../faces";
import { sfx } from "../sound";
import { ANTICIPATION_MS, ATTRACT_GRID } from "../useSlotGame";
import { createAtlas, paintAtlas } from "./atlas";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { contactShadowCanvas, drawBelly, drawSign, fontsReady, metalFinishCanvas } from "./textures";
import {
  bulbMaterial,
  cabinetEnv,
  FLASH_COLOR,
  GLINT,
  GLINT_PARKED,
  glassReflectMaterial,
  glassShadeMaterial,
  releaseCabinetEnv,
  shine,
} from "./materials";
import { resetCabinet, tickCabinet } from "./live";
import { ALPHA, RADIUS, REEL_GAP, REEL_W, REEL_X, ReelSystem } from "./reels";
import { roundedBox } from "./roundedBox";

type Tier = "small" | "nice" | "big" | "mega";
type Props = {
  ref?: Ref<CabinetHandle>;
  quality: Quality;
  /** skip coins and shake; when omitted the cabinet reads prefers-reduced-motion itself */
  reducedMotion?: boolean;
};

const [W, , D] = CABINET_SIZE;
const REEL_Y = ANCHORS.reels[1];
const DRUM_Z = 0.08; // drum axis; its face sits just behind the glass at z ≈ 0.34
const WIN_W = 0.6;
const WIN_H = 0.4;
const FRONT = 0.28; // front of the upper face plate
const GLASS_Z = 0.352;
const LINE_Z = 0.346;
const BRACKET_BACK = 0.08; // the lever bracket starts here on the cabinet's side
const LEVER_REST = 0.18; // rad, a slight forward lean
const LEVER_PULLED = 2.6; // rad: ball travels ~0.34 m down
/** the cabinet's rounded boxes (drei RoundedBox geometry, built once: see roundedBox.ts) */
type Box = readonly [size: readonly [number, number, number], radius: number, smoothness?: number];
const BOX = {
  plinth: [[W, 0.1, D], 0.012],
  kick: [[W - 0.02, 0.022, 0.006], 0.0025, 3],
  body: [[0.94, 0.86, 0.72], 0.02],
  trayBase: [[0.44, 0.012, 0.075], 0.004, 3],
  trayFront: [[0.44, 0.072, 0.01], 0.004, 3],
  traySide: [[0.01, 0.072, 0.075], 0.004, 3],
  deck: [[0.98, 0.05, 0.74], 0.01],
  back: [[0.94, 0.68, 0.38], 0.015],
  band: [[0.97, 0.024, 0.62], 0.008, 3],
} satisfies Record<string, Box>;

/**
 * Builds the cabinet's geometry (rounded boxes, extruded shapes) and its canvas textures ahead of
 * its mount, one piece per step (the casino stage runs each step in a task of its own), so the
 * mount itself only picks them up from their caches.
 */
export function* warmCabinetGeometry(): Generator<void> {
  for (const b of Object.values(BOX) as Box[]) {
    roundedBox(...b);
    yield;
  }
  for (const k of Object.keys(SHAPES) as (keyof Shapes)[]) {
    shapeGeo(k);
    yield;
  }
  // the canvas-drawn finish and contact shadow (cached per page load, so the mount only wraps them)
  metalFinishCanvas();
  yield;
  contactShadowCanvas();
  yield;
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** linear F0 reflectance for a conductor's `color` (no sRGB round trip) */
const F0 = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

/**
 * Win juice per tier (game-feel). Small: the reel ticks and a quiet glow, no
 * hold. Medium (nice): a 50 ms hold, a few coins. Large (big/mega): a
 * 120-150 ms hold, one flash, and a zoom punch (the page scales the stage).
 * The hold freezes the drums' clock only; the stop() promise never waits on it.
 */
const JUICE: Record<Tier, { hold: number; trauma: number; coins: number; flash: number }> = {
  small: { hold: 0, trauma: 0, coins: 0, flash: 0 },
  nice: { hold: 0.05, trauma: 0.32, coins: 9, flash: 0 },
  big: { hold: 0.12, trauma: 0.72, coins: 30, flash: 0.5 },
  mega: { hold: 0.15, trauma: 1, coins: 48, flash: 0.65 },
};
/** the winning line leads; coins follow once it has mostly drawn */
const COINS_AFTER_LINE = 0.28;

const COLORS = {
  lacquer: "#3d0b26",
  lacquerDeep: "#22061a",
  gold: "#d9a845",
  neon: "#ff3fae",
  ink: "#0a0610",
};

// ── shapes ──────────────────────────────────────────────────────────────────

function roundedRect(s: THREE.Shape | THREE.Path, cx: number, cy: number, w: number, h: number, r: number) {
  const x = cx - w / 2;
  const y = cy - h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function frameShape(ow: number, oh: number, or: number, iw: number, ih: number, ir: number, holeDy = 0) {
  const s = roundedRect(new THREE.Shape(), 0, 0, ow, oh, or) as THREE.Shape;
  // holes wind the other way
  const hole = new THREE.Path();
  const x = -iw / 2;
  const y = -ih / 2 + holeDy;
  hole.moveTo(x + ir, y);
  hole.quadraticCurveTo(x, y, x, y + ir);
  hole.lineTo(x, y + ih - ir);
  hole.quadraticCurveTo(x, y + ih, x + ir, y + ih);
  hole.lineTo(x + iw - ir, y + ih);
  hole.quadraticCurveTo(x + iw, y + ih, x + iw, y + ih - ir);
  hole.lineTo(x + iw, y + ir);
  hole.quadraticCurveTo(x + iw, y, x + iw - ir, y);
  hole.lineTo(x + ir, y);
  s.holes.push(hole);
  return s;
}

const N_TOP_BULBS = 26;
const TOPPER_BASE = 1.73;
const TOPPER_RECT = 0.13;
const TOPPER_RY = 0.175;
function archPoints(halfW: number, rect: number, ry: number, steps = 40): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [new THREE.Vector2(halfW, 0), new THREE.Vector2(halfW, rect)];
  for (let i = 1; i < steps; i++) {
    const a = (i / steps) * Math.PI;
    pts.push(new THREE.Vector2(Math.cos(a) * halfW, rect + Math.sin(a) * ry));
  }
  pts.push(new THREE.Vector2(-halfW, rect), new THREE.Vector2(-halfW, 0));
  return pts;
}

/**
 * Extrude a shape; `smooth` creases its normals so curved walls and bevels shade round, not
 * faceted. The flat caps keep their own flat normal: averaged with the first bevel step, their long
 * triangulation triangles would interpolate a few degrees of tilt corner to corner, and a polished
 * face shows that as diagonal wedges in its reflection.
 */
function extrude(shape: THREE.Shape, depth: number, bevel = 0, smooth = 0, bevelSegments = 3) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 18,
  });
  if (smooth <= 0) return g;
  const flat = (g.attributes.normal.array as Float32Array).slice();
  const s = toCreasedNormals(g, smooth); // non-indexed in, so the same vertex order out
  const n = s.attributes.normal.array as Float32Array;
  for (let i = 0; i < n.length; i += 3) if (Math.abs(flat[i + 2]) > 0.999) n.set(flat.subarray(i, i + 3), i);
  s.attributes.normal.needsUpdate = true;
  return s;
}

/**
 * The cabinet's extruded and swept shapes, built once per page load (like roundedBox's boxes) and
 * warmed one per step by warmCabinetGeometry, so the mount only picks them up. Never disposed.
 */
const SHAPES = {
  facePlate: () => extrude(frameShape(0.94, 0.68, 0.02, WIN_W, WIN_H, 0.012, REEL_Y - 1.36), FRONT),
  // the bezel's bevel shades as one rolled edge (smooth across its 4 segments), so it carries a continuous highlight
  bezel: () => extrude(frameShape(0.7, 0.52, 0.045, WIN_W, WIN_H, 0.012), 0.05, 0.012, 0.6, 4),
  bellyFrame: () => extrude(frameShape(0.74, 0.37, 0.02, 0.66, 0.31, 0.006), 0.012, 0.006, 0.6),
  // the arch: 64 steps, normals smoothed along the curve (flat-shaded steps read as bands under the clear coat)
  topper: () => extrude(new THREE.Shape(archPoints(0.49, TOPPER_RECT, TOPPER_RY, 64)), 0.54, 0.012, 0.5),
  inner: () => new THREE.ShapeGeometry(new THREE.Shape(archPoints(0.43, TOPPER_RECT - 0.03, TOPPER_RY - 0.035)), 24),
  rim: () => {
    const pts = archPoints(0.455, TOPPER_RECT - 0.012, TOPPER_RY - 0.016, 48).map((p) => new THREE.Vector3(p.x, p.y, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "centripetal"), 160, 0.009, 8, false);
  },
  // paylines: neon tubes through the cell centres, just behind the glass
  lines: () => {
    const rowY = (row: number) => RADIUS * Math.sin((1 - row) * ALPHA);
    return PAYLINES.map((rows) => {
      const pts = [
        new THREE.Vector3(-WIN_W / 2 + 0.012, rowY(rows[0]), 0),
        ...rows.map((row, reel) => new THREE.Vector3(REEL_X[reel], rowY(row), 0)),
        new THREE.Vector3(WIN_W / 2 - 0.012, rowY(rows[2]), 0),
      ];
      const path = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
      return new THREE.TubeGeometry(path, 80, 0.0042, 6, false);
    });
  },
  // a domed screw head facing +Z, and the chrome collar each bulb sits in
  screw: () => new THREE.SphereGeometry(0.0062, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.5),
  collar: () => new THREE.TorusGeometry(0.0122, 0.0026, 6, 16),
};
type Shapes = { [K in keyof typeof SHAPES]: ReturnType<(typeof SHAPES)[K]> };
const shapeCache: Partial<Shapes> = {};
function shapeGeo<K extends keyof Shapes>(k: K): Shapes[K] {
  return (shapeCache[k] ??= SHAPES[k]() as Shapes[K]) as Shapes[K];
}

/** screw heads: face plate, belly frame, bezel and kick plate corners */
const SCREWS: [number, number, number][] = [
  ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => [sx * 0.437, 1.36 + sy * 0.31, FRONT + 0.001] as [number, number, number])),
  ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => [sx * 0.35, 0.665 + sy * 0.165, 0.336] as [number, number, number])),
  ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => [sx * 0.322, REEL_Y + sy * 0.232, 0.35] as [number, number, number])),
  ...[-1, 1].map((sx) => [sx * (W / 2 - 0.035), 0.085, D / 2 + 0.005] as [number, number, number]),
];

/** big-win glint: the band's travel along the diagonal (metres) and its length (s); mega sweeps twice */
const GLINT_FROM = -0.35;
const GLINT_TO = 2.1;
const GLINT_S = 1.0;

type CoinSim = {
  p: Float32Array;
  v: Float32Array;
  r: Float32Array;
  w: Float32Array;
  life: Float32Array;
  pending: { at: number; n: number; tier?: Tier; soft?: boolean }[];
  next: number;
};
const newCoinSim = (n: number): CoinSim => ({
  p: new Float32Array(n * 3),
  v: new Float32Array(n * 3),
  r: new Float32Array(n * 3),
  w: new Float32Array(n * 3),
  life: new Float32Array(n),
  pending: [],
  next: 0,
});

// ── component ───────────────────────────────────────────────────────────────

export function Cabinet3D({ ref, quality, reducedMotion }: Props) {
  const shadows = quality === "high";
  const root = useRef<THREE.Group>(null);
  const leverArm = useRef<THREE.Group>(null);

  // symbol art + faces → one atlas texture (sharp and smeared)
  const { art: baseArt, ready } = useSymbolArt();
  const faces = useFaces();
  const art = useMemo(() => applyFaces(baseArt, faces), [baseArt, faces]);

  const gl = useThree((s) => s.gl);
  const [gfx] = useState(() => {
    const atlas = createAtlas();
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const tex = (c: HTMLCanvasElement, premultiplied = false) => {
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = aniso;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.premultiplyAlpha = premultiplied;
      return t;
    };
    const map = tex(atlas.sharp, true);
    const blur = tex(atlas.blur, true);
    const signCanvas = document.createElement("canvas");
    const bellyCanvas = document.createElement("canvas");
    drawSign(signCanvas);
    drawBelly(bellyCanvas);
    const sign = tex(signCanvas);
    const belly = tex(bellyCanvas);
    // the metal finish (streaks in G, smudges in B): drawn once per page load, a new texture per mount
    const rough = new THREE.CanvasTexture(metalFinishCanvas());
    rough.colorSpace = THREE.NoColorSpace;
    rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
    // extrude UVs are in metres and primitives' are 0..1 per face: ~14 tiles keeps the streaks millimetre-fine on both
    rough.repeat.set(14, 14);
    rough.anisotropy = aniso;
    const contact = new THREE.CanvasTexture(contactShadowCanvas());
    const env = cabinetEnv(gl);
    const reels = new ReelSystem(map, blur);
    reels.show(ATTRACT_GRID);
    return { atlas, map, blur, sign, signCanvas, belly, bellyCanvas, rough, contact, env, reels };
  });
  const { reels } = gfx;
  /** how many atlas cells fell back to the drawn name tile on the last paint (-1: not painted yet) */
  const fallbackCount = useRef(-1);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    // paintAtlas always resolves with every cell painted (art, its fallback source, or the name tile)
    const upload = () => {
      if (!alive) return;
      gfx.map.needsUpdate = true;
      gfx.blur.needsUpdate = true;
    };
    void paintAtlas(gfx.atlas, art, () => {
      // art that arrived after its timeout replaced its name tile
      fallbackCount.current = Math.max(0, fallbackCount.current - 1);
      upload();
    }).then((fallbacks) => {
      if (!alive) return;
      fallbackCount.current = fallbacks;
      gfx.map.needsUpdate = true;
      gfx.blur.needsUpdate = true;
    });
    return () => {
      alive = false;
    };
  }, [art, ready, gfx]);

  useEffect(() => {
    let alive = true;
    void fontsReady().then(() => {
      if (!alive) return;
      drawSign(gfx.signCanvas);
      drawBelly(gfx.bellyCanvas);
      gfx.sign.needsUpdate = true;
      gfx.belly.needsUpdate = true;
    });
    return () => {
      alive = false;
    };
  }, [gfx]);

  useEffect(
    () => () => {
      reels.dispose();
      gfx.map.dispose();
      gfx.blur.dispose();
      gfx.sign.dispose();
      gfx.belly.dispose();
      gfx.rough.dispose();
      gfx.contact.dispose();
      releaseCabinetEnv(gfx.env);
      resetCabinet();
    },
    [gfx, reels],
  );

  // dev-only readback for the play tests: what the drums show, and the meshes worth toggling
  const glassRef = useRef<THREE.Group>(null);
  const handle = useRef<CabinetHandle | null>(null);
  /** dev only: a pinned glint position for look-dev frames */
  const glintPin = useRef<number | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __simpCabinet?: unknown };
    w.__simpCabinet = {
      grid: () => reels.visibleGrid(),
      busy: () => reels.busy,
      glass: () => glassRef.current,
      fallbacks: () => fallbackCount.current,
      // look-dev: light a win on the middle row without a spin (the handle's own highlight path)
      win: (tier: Tier | null) => handle.current?.highlight(tier ? [0, 1, 2].map((r) => [r, 1] as [number, number]) : [], tier),
      // look-dev: pin the win glint's band at a position along its diagonal (null releases it)
      glint: (at: number | null) => {
        glintPin.current = at;
      },
      // draw cost of the cabinet: visible meshes (one draw each), shadow casters (one more each), materials, triangles
      stats: () => {
        let draws = 0;
        let casters = 0;
        let tris = 0;
        const ms = new Set<THREE.Material>();
        root.current?.traverseVisible((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          draws++;
          if (m.castShadow) casters++;
          for (const x of Array.isArray(m.material) ? m.material : [m.material]) ms.add(x);
          const g = m.geometry;
          const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
          tris += n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
        });
        return { draws, casters, materials: ms.size, tris: Math.round(tris) };
      },
    };
    return () => {
      delete w.__simpCabinet;
    };
  }, [reels]);

  const reduced = useRef(false);
  useEffect(() => {
    reduced.current = reducedMotion ?? window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, [reducedMotion]);

  // ── materials ─────────────────────────────────────────────────────────────
  // conductors: metalness 1, measured linear F0 in `color`, polished, with the finish map breaking
  // the roughness up; everything glossy goes through `shine` (direct glint capped, the env
  // reflection soft-clamped under the bloom threshold, smudges, the win glint on the brass)
  const mats = useMemo(() => {
    const env = gfx.env;
    const finish = gfx.rough;
    /** smudge field tiling relative to the streaks (14 tiles): ~1.7 tiles a metre */
    const SM = 0.12;
    // red lacquer under a clear coat: the base keeps its satin (0.7 x ~0.59 finish = ~0.41), the
    // coat is a mirror (0.03) clouded only where hands have been (up to ~0.09)
    const lacquer = shine(
      new THREE.MeshPhysicalMaterial({
        color: COLORS.lacquer,
        roughness: 0.7,
        roughnessMap: finish,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMap: env,
        envMapIntensity: 0.75,
      }),
      { smudge: SM, smudgeCoat: 2.2 },
    );
    const lacquerDeep = shine(
      new THREE.MeshPhysicalMaterial({
        color: COLORS.lacquerDeep,
        roughness: 0.85,
        roughnessMap: finish,
        clearcoat: 0.9,
        clearcoatRoughness: 0.07,
        envMap: env,
        envMapIntensity: 0.6,
      }),
      { smudge: SM, smudgeCoat: 1.5 },
    );
    // polished brass, F0 0.89/0.69/0.32 (measured 0.89/0.72/0.36, nudged toward the palette gold): roughness 0.26 x finish = 0.11-0.20 along the streaks, up
    // to ~0.28 in a smudge
    const brass = shine(
      new THREE.MeshStandardMaterial({
        color: F0(0.89, 0.69, 0.32),
        metalness: 1,
        roughness: 0.26,
        roughnessMap: finish,
        envMap: env,
        envMapIntensity: 1,
      }),
      { smudge: SM, smudgeRough: 0.6, glint: 0.9 },
    );
    // the long brass rods (bullnose, corner trims): turned and polished along their length, so their
    // highlights stretch into streaks along the rod (anisotropy along the cylinder's height, its UV v)
    const brassRod = shine(
      new THREE.MeshPhysicalMaterial({
        color: F0(0.89, 0.69, 0.32),
        metalness: 1,
        roughness: 0.3,
        roughnessMap: finish,
        anisotropy: 0.65,
        anisotropyRotation: Math.PI / 2,
        envMap: env,
        envMapIntensity: 1,
      }),
      { smudge: SM, smudgeRough: 0.5, glint: 0.9 },
    );
    // the lever boss and button rings: older, darker, satin
    const brassSoft = shine(
      new THREE.MeshStandardMaterial({
        color: F0(0.7, 0.52, 0.24),
        metalness: 1,
        roughness: 0.6,
        roughnessMap: finish,
        envMap: env,
        envMapIntensity: 0.9,
      }),
      { smudge: SM, smudgeRough: 0.4, glint: 0.9 },
    );
    // chrome (coin tray, lever arm, screws, bulb collars): F0 0.95, roughness 0.13 x finish = ~0.08,
    // fingerprints up to ~0.15; a neutral mirror, so its ceiling sits a touch lower than the brass's
    const chrome = shine(
      new THREE.MeshStandardMaterial({
        color: F0(0.95, 0.95, 0.95),
        metalness: 1,
        roughness: 0.13,
        roughnessMap: finish,
        envMap: env,
        envMapIntensity: 1,
      }),
      { smudge: SM, smudgeRough: 0.9, knee: 0.7, ceil: 0.98 },
    );
    const dark = new THREE.MeshStandardMaterial({ color: "#0b0308", roughness: 0.95 });
    // glass, reel window and belly alike: a dark shade layer under the reels, then a pure Fresnel
    // reflection of the studio drawn additively (no transmission pass); the win flash is its emissive
    const reelGlassShade = glassShadeMaterial(WIN_W / WIN_H);
    const glass = glassReflectMaterial(env);
    const bellyGlass = glassReflectMaterial(env);
    // the lever ball: deep red under a mirror clear coat, so it carries the strips as hard white catches
    const ball = shine(
      new THREE.MeshPhysicalMaterial({
        color: "#a50f45",
        roughness: 0.32,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
        envMap: env,
        envMapIntensity: 1.1,
      }),
    );
    const cream = shine(
      new THREE.MeshPhysicalMaterial({ color: "#f1e4cc", roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.08, envMap: env, envMapIntensity: 0.6 }),
    );
    const belly = new THREE.MeshStandardMaterial({
      map: gfx.belly,
      emissiveMap: gfx.belly,
      emissive: new THREE.Color("#ffffff"),
      emissiveIntensity: 0.5,
      roughness: 0.35,
    });
    // the topper neon: its white tube core lands ~2x over the stage's bloom threshold (1.1, linear
    // luminance), its painted spill well under it, so only the tube blooms
    const sign = new THREE.MeshBasicMaterial({
      map: gfx.sign,
      color: new THREE.Color(COLORS.neon).multiplyScalar(8.5),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const line = new THREE.MeshBasicMaterial({
      color: new THREE.Color("#ff6cc4").multiplyScalar(5),
      toneMapped: false,
      transparent: true,
    });
    // coins: gold F0, polished
    const coin = shine(
      new THREE.MeshStandardMaterial({
        color: F0(1.0, 0.71, 0.29),
        metalness: 1,
        roughness: 0.22,
        envMap: env,
        envMapIntensity: 1.15,
      }),
      { cap: 1.0, knee: 0.8, ceil: 1.05 },
    );
    const bulb = bulbMaterial();
    // the soft contact shadow: black, alpha from the drawn falloff
    const contact = new THREE.MeshBasicMaterial({
      map: gfx.contact,
      color: "#000000",
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    return { lacquer, lacquerDeep, brass, brassRod, brassSoft, chrome, dark, glass, bellyGlass, reelGlassShade, ball, cream, belly, sign, line, coin, bulb, contact };
  }, [gfx]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  // ── geometry that isn't a primitive (cached per page load: see SHAPES) ─────
  const geo = useMemo(
    () => ({
      facePlate: shapeGeo("facePlate"),
      bezel: shapeGeo("bezel"),
      bellyFrame: shapeGeo("bellyFrame"),
      topper: shapeGeo("topper"),
      inner: shapeGeo("inner"),
      rim: shapeGeo("rim"),
      lines: shapeGeo("lines"),
      screw: shapeGeo("screw"),
      collar: shapeGeo("collar"),
    }),
    [],
  );

  // ── bulbs (instanced, warm gold) ──────────────────────────────────────────
  const bulbs = useMemo(() => {
    const pos: THREE.Vector3[] = [];
    // along the topper arch
    const arch = archPoints(0.47, TOPPER_RECT - 0.002, TOPPER_RY + 0.0, 200);
    const curve = new THREE.CatmullRomCurve3(arch.map((p) => new THREE.Vector3(p.x, p.y, 0)));
    for (let i = 0; i < N_TOP_BULBS; i++) {
      const p = curve.getPointAt(0.04 + (i / (N_TOP_BULBS - 1)) * 0.92);
      pos.push(new THREE.Vector3(p.x, TOPPER_BASE + p.y, 0.18 + 0.014));
    }
    // around the reel bezel
    const bw = 0.79;
    const bh = 0.58;
    const per = 2 * (bw + bh);
    const nWin = 32;
    for (let i = 0; i < nWin; i++) {
      let d = (i / nWin) * per;
      let x: number;
      let y: number;
      if (d < bw) [x, y] = [-bw / 2 + d, bh / 2];
      else if ((d -= bw) < bh) [x, y] = [bw / 2, bh / 2 - d];
      else if ((d -= bh) < bw) [x, y] = [bw / 2 - d, -bh / 2];
      else [x, y] = [-bw / 2, -bh / 2 + (d - bw)];
      pos.push(new THREE.Vector3(x, REEL_Y + y, FRONT + 0.006));
    }
    return pos;
  }, []);
  const bulbMesh = useRef<THREE.InstancedMesh>(null);
  const collarMesh = useRef<THREE.InstancedMesh>(null);
  const screwMesh = useRef<THREE.InstancedMesh>(null);
  // layout effect: the instance colours must exist before the stage compiles the bulb program
  useLayoutEffect(() => {
    const m = bulbMesh.current;
    const c = collarMesh.current;
    const sc = screwMesh.current;
    const o = new THREE.Object3D();
    bulbs.forEach((p, i) => {
      o.position.copy(p);
      o.updateMatrix();
      m?.setMatrixAt(i, o.matrix);
      m?.setColorAt(i, new THREE.Color(0, 0, 0));
      o.position.z -= 0.0045;
      o.updateMatrix();
      c?.setMatrixAt(i, o.matrix);
    });
    SCREWS.forEach((p, i) => {
      o.position.set(...p);
      o.rotation.z = i * 0.7;
      o.updateMatrix();
      sc?.setMatrixAt(i, o.matrix);
    });
    for (const x of [m, c, sc]) if (x) x.instanceMatrix.needsUpdate = true;
  }, [bulbs]);

  // ── coins (instanced, simple ballistics) ──────────────────────────────────
  const COINS = 96;
  const coinMesh = useRef<THREE.InstancedMesh>(null);
  const coins = useRef<CoinSim | null>(null);
  const coinSim = () => (coins.current ??= newCoinSim(COINS));

  // ── animation state ──────────────────────────────────────────────────────
  const fx = useRef({
    mode: "idle" as "idle" | "spin" | Tier,
    modeAt: 0,
    /** hit-stop: the drums' clock is held until this wall-clock second */
    holdUntil: 0,
    /** screen-shake energy 0..1, decays in real time; the visible offset is trauma² */
    trauma: 0,
    shakeT: 0,
    flash: 0,
    lineOn: [] as number[],
    lineAt: 0,
    lever: { from: LEVER_REST, to: LEVER_REST, t0: 0, dur: 0, spring: false },
    born: 0,
    /** big-win glint: when the next sweep starts, and how many sweeps are left */
    glintAt: 0,
    glints: 0,
  });
  useEffect(() => {
    fx.current.born = performance.now() / 1000;
  }, []);
  const lineMeshes = useRef<(THREE.Mesh | null)[]>([]);

  const scratch = useRef<{ color: THREE.Color; obj: THREE.Object3D } | null>(null);
  const signMesh = useRef<THREE.Mesh>(null);
  const reelGlassMesh = useRef<THREE.Mesh>(null);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 20);
    const now = performance.now() / 1000;
    scratch.current ??= { color: new THREE.Color(), obj: new THREE.Object3D() };
    const { color, obj } = scratch.current;
    const f = fx.current;
    tickCabinet(delta);
    // hit-stop holds the drums (their settle, glow and wink) for a beat; everything else runs on
    reels.update(now < f.holdUntil ? 0 : dt);

    // bulbs: a chase whose pace says what the machine is doing
    const m = bulbMesh.current;
    if (m) {
      const pace = f.mode === "idle" ? 1.4 : f.mode === "spin" ? 9 : f.mode === "big" || f.mode === "mega" ? 16 : 11;
      const step = Math.floor(now * pace);
      // big wins alternate halves twice a second (well under the 3 flashes/s limit)
      const winFlash = (f.mode === "big" || f.mode === "mega") && Math.floor(now * 4) % 2 === 0;
      for (let i = 0; i < bulbs.length; i++) {
        const lit = winFlash ? i % 2 === 0 : (i + step) % 3 === 0;
        // the ring around the reel window stays dimmer than the arch, so its bloom never veils the symbols
        // (the arch's lit bulbs sit over the bloom threshold even at idle; the ring's filament cores peak
        // at ~1.0 linear luminance once the bulb shader's whiter core is added, under it)
        const peak = i < N_TOP_BULBS ? 3.4 : 1.15;
        const k = f.mode === "idle" ? (lit ? (i < N_TOP_BULBS ? 1.9 : 0.9) : 0.2) : lit ? peak : 0.16;
        color.setRGB(1.0 * k, 0.66 * k, 0.26 * k);
        m.setColorAt(i, color);
      }
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    if (f.mode !== "idle" && f.mode !== "spin" && now - f.modeAt > (f.mode === "mega" ? 6 : f.mode === "big" ? 4.5 : 3)) f.mode = "idle";

    // the neon sign: flickers on, then the odd stutter
    {
      const age = now - f.born;
      let k = 1;
      if (age < 1.6) k = [0.15, 1, 0.1, 0.9, 0.2, 1][Math.floor(age * 4) % 6] ?? 1;
      else if (Math.sin(now * 0.7) > 0.995) k = 0.55;
      const sm = signMesh.current?.material as THREE.MeshBasicMaterial | undefined;
      if (sm) sm.opacity = k;
    }

    // paylines draw on, one after another
    lineMeshes.current.forEach((mesh, i) => {
      if (!mesh) return;
      const order = f.lineOn.indexOf(i);
      mesh.visible = order >= 0;
      if (order < 0) return;
      // the first line leads; later ones follow on shrinking gaps so the set reads as one wave
      const t = Math.min(1, Math.max(0, (now - f.lineAt - (order * 0.085 - order * order * 0.008)) / 0.42));
      const g = mesh.geometry as THREE.TubeGeometry;
      const total = g.index ? g.index.count : 0;
      g.setDrawRange(0, Math.floor(((1 - Math.pow(1 - t, 3)) * total) / 6) * 6);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 + 0.25 * Math.sin(now * 8 + i);
    });

    // lever
    const arm = leverArm.current;
    if (arm) {
      const l = f.lever;
      const t = l.dur > 0 ? Math.min(1, (now - l.t0) / l.dur) : 1;
      let a: number;
      if (l.spring) {
        // released: swing back past rest and settle
        const e = 1 - Math.exp(-t * 6) * Math.cos(t * 11);
        a = l.from + (l.to - l.from) * e;
      } else {
        a = l.from + (l.to - l.from) * (t * t * (3 - 2 * t));
      }
      arm.rotation.x = a;
    }

    // shake: the cabinet shivers from decaying trauma on summed sines (never per-frame noise);
    // the camera stays the director's
    const g = root.current;
    if (g) {
      if (f.trauma > 0) {
        f.trauma = Math.max(0, f.trauma - 1.5 * dt);
        f.shakeT += dt * 30;
        const k = f.trauma * f.trauma;
        g.position.set(0.006 * k * Math.sin(f.shakeT * 1.7), 0.003 * k * Math.sin(f.shakeT * 2.3), 0);
        g.rotation.z = 0.0035 * k * Math.sin(f.shakeT * 1.1);
      } else if (g.position.x !== 0 || g.rotation.z !== 0) {
        g.position.set(0, 0, 0);
        g.rotation.z = 0;
      }
    }

    // the one flash on a large win: a pink wash over the glass, gone in ~0.2 s
    if (f.flash > 0) f.flash = Math.max(0, f.flash - dt * 3.2);
    const glassMat = reelGlassMesh.current?.material as THREE.MeshStandardMaterial | undefined;
    glassMat?.emissive.copy(FLASH_COLOR).multiplyScalar(f.flash * f.flash);

    // the big-win glint: one soft band of light up the brass (twice on mega), eased in and out
    let glint = GLINT_PARKED;
    if (f.glints > 0) {
      const t = (now - f.glintAt) / GLINT_S;
      if (t >= 1) {
        f.glints--;
        f.glintAt = now + 0.25;
      } else if (t >= 0) {
        const e = t * t * (3 - 2 * t);
        glint = GLINT_FROM + (GLINT_TO - GLINT_FROM) * e;
      }
    }
    GLINT.value = glintPin.current ?? glint;

    // coins
    const cm = coinMesh.current;
    if (cm) {
      const s = coinSim();
      while (s.pending.length && s.pending[0].at <= now) {
        const { n, tier, soft } = s.pending.shift()!;
        if (tier === "big" || tier === "mega") sfx.coinShower(tier);
        for (let k = 0; k < n; k++) {
          const i = s.next++ % COINS;
          const j = i * 3;
          s.p[j] = (Math.random() - 0.5) * 0.4;
          s.p[j + 1] = REEL_Y + (Math.random() - 0.5) * 0.2;
          s.p[j + 2] = GLASS_Z + 0.02;
          // soft: the few coins of a nice win hop out and drop into the tray
          const pow = soft ? 0.45 : 1;
          s.v[j] = (Math.random() - 0.5) * 2.2 * pow;
          s.v[j + 1] = (1.2 + Math.random() * 2.2) * pow;
          s.v[j + 2] = (0.9 + Math.random() * 1.6) * pow;
          s.r[j] = Math.random() * 6;
          s.r[j + 1] = Math.random() * 6;
          s.r[j + 2] = Math.random() * 6;
          s.w[j] = (Math.random() - 0.5) * 24;
          s.w[j + 1] = (Math.random() - 0.5) * 8;
          s.w[j + 2] = (Math.random() - 0.5) * 24;
          s.life[i] = 3.2 + Math.random() * 0.8;
        }
      }
      let any = false;
      for (let i = 0; i < COINS; i++) {
        const j = i * 3;
        if (s.life[i] <= 0) {
          obj.scale.setScalar(0);
        } else {
          any = true;
          s.life[i] -= dt;
          s.v[j + 1] -= 9.8 * dt;
          s.p[j] += s.v[j] * dt;
          s.p[j + 1] += s.v[j + 1] * dt;
          s.p[j + 2] += s.v[j + 2] * dt;
          if (s.p[j + 1] < 0.003) {
            // floor: bounce, lose energy, slide to a stop
            s.p[j + 1] = 0.003;
            s.v[j + 1] = Math.abs(s.v[j + 1]) * 0.32;
            s.v[j] *= 0.6;
            s.v[j + 2] *= 0.6;
            s.w[j] *= 0.5;
            s.w[j + 2] *= 0.5;
            if (Math.abs(s.v[j + 1]) < 0.25) {
              s.v[j + 1] = 0;
              s.r[j] = Math.PI / 2;
              s.r[j + 2] = 0;
              s.w[j] = 0;
              s.w[j + 2] = 0;
            }
          }
          s.r[j] += s.w[j] * dt;
          s.r[j + 1] += s.w[j + 1] * dt;
          s.r[j + 2] += s.w[j + 2] * dt;
          obj.position.set(s.p[j], s.p[j + 1], s.p[j + 2]);
          obj.rotation.set(s.r[j], s.r[j + 1], s.r[j + 2]);
          obj.scale.setScalar(Math.min(1, s.life[i] / 0.5));
        }
        obj.updateMatrix();
        cm.setMatrixAt(i, obj.matrix);
      }
      cm.instanceMatrix.needsUpdate = true;
      cm.visible = any;
    }
  });

  // ── the handle ────────────────────────────────────────────────────────────
  useImperativeHandle(
    ref,
    (): CabinetHandle => (handle.current = {
      startSpin() {
        fx.current.lineOn = [];
        fx.current.mode = "spin";
        reels.startSpin();
      },
      async stop(grid: SymbolId[][], { staggerMs, anticipationReel }) {
        const landed: Promise<void>[] = [];
        for (let i = 0; i < grid.length; i++) {
          if (i === anticipationReel) {
            reels.hunt(i, true);
            sfx.anticipation(ANTICIPATION_MS / 1000);
            await sleep(ANTICIPATION_MS);
          }
          landed.push(reels.stopReel(i, grid[i]));
          if (i < grid.length - 1) await sleep(staggerMs);
        }
        await Promise.all(landed);
        if (fx.current.mode === "spin") fx.current.mode = "idle";
      },
      show(grid) {
        if (!reels.busy) reels.show(grid);
      },
      highlight(cells, tier) {
        const f = fx.current;
        const now = performance.now() / 1000;
        reels.highlight(cells, !!tier);
        if (!tier) {
          f.lineOn = [];
          return;
        }
        // the win, choreographed: impact (hold + flash) → the winning line draws (the lead) →
        // the page's counter runs (support) → coins (decoration)
        const j = JUICE[tier];
        const calm = reduced.current;
        const hold = calm ? 0 : j.hold;
        const key = new Set(cells.map(([r, w]) => `${r}:${w}`));
        f.lineOn = PAYLINES.map((rows, i) => (rows.every((row, reel) => key.has(`${reel}:${row}`)) ? i : -1)).filter((i) => i >= 0);
        f.holdUntil = now + hold;
        f.lineAt = now + hold;
        f.mode = tier;
        f.modeAt = now;
        // reduced motion: no hold, no shake, no coins; the flash becomes a faint tint
        f.flash = calm ? j.flash * 0.35 : j.flash;
        if (calm) return;
        if (tier === "big" || tier === "mega") {
          f.glintAt = now + hold + 0.12;
          f.glints = tier === "mega" ? 2 : 1;
        }
        f.trauma = Math.min(1, f.trauma + j.trauma);
        if (j.coins > 0) {
          const cs = coinSim();
          const at = now + hold + COINS_AFTER_LINE;
          cs.pending.push({ at, n: j.coins, tier, soft: tier === "nice" });
          if (tier === "mega") cs.pending.push({ at: at + 0.65, n: 40 });
        }
      },
      pullLever() {
        // resolves when the arm bottoms out; the spring back carries on
        const f = fx.current;
        const now = performance.now() / 1000;
        const down = 0.34;
        f.lever = {
          from: leverArm.current?.rotation.x ?? LEVER_REST,
          to: LEVER_PULLED,
          t0: now,
          dur: down,
          spring: false,
        };
        return sleep(down * 1000).then(() => {
          f.lever = {
            from: LEVER_PULLED,
            to: LEVER_REST,
            t0: performance.now() / 1000,
            dur: 0.9,
            spring: true,
          };
        });
      },
    }),
    [reels],
  );

  const onLever = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    window.dispatchEvent(new Event("simp:lever"));
  };
  const hover = (on: boolean) => () => {
    document.body.style.cursor = on ? "pointer" : "";
  };

  const cast = shadows ? { castShadow: true, receiveShadow: true } : {};
  const [lx, ly, lz] = ANCHORS.lever;
  const reelSep = REEL_W / 2 + REEL_GAP / 2;

  return (
    <group ref={root} name="simp-cabinet">
      {/* soft contact shadow on the floor around the plinth */}
      <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.contact} renderOrder={-1}>
        <planeGeometry args={[W + 0.42, D + 0.42]} />
      </mesh>
      {/* plinth + brass kick plate */}
      <mesh geometry={roundedBox(...BOX.plinth)} position={[0, 0.05, 0]} material={mats.lacquerDeep} {...cast} />
      <mesh geometry={roundedBox(...BOX.kick)} position={[0, 0.085, D / 2 + 0.002]} material={mats.brass} />

      {/* lower body */}
      <mesh geometry={roundedBox(...BOX.body)} position={[0, 0.53, -0.04]} material={mats.lacquer} {...cast} />
      {/* belly glass: printed art, backlit */}
      <mesh position={[0, 0.665, 0.321]} material={mats.belly}>
        <planeGeometry args={[0.66, 0.31]} />
      </mesh>
      <mesh geometry={geo.bellyFrame} position={[0, 0.665, 0.318]} material={mats.brass} />
      <mesh position={[0, 0.665, 0.33]} material={mats.bellyGlass}>
        <planeGeometry args={[0.66, 0.31]} />
      </mesh>

      {/* coin tray */}
      <mesh position={[0, 0.262, 0.322]} material={mats.dark}>
        <planeGeometry args={[0.4, 0.09]} />
      </mesh>
      <mesh geometry={roundedBox(...BOX.trayBase)} position={[0, 0.205, 0.358]} material={mats.chrome} />
      <mesh geometry={roundedBox(...BOX.trayFront)} position={[0, 0.235, 0.394]} material={mats.chrome} />
      {[-1, 1].map((sx) => (
        <mesh key={sx} geometry={roundedBox(...BOX.traySide)} position={[sx * 0.215, 0.235, 0.358]} material={mats.chrome} />
      ))}

      {/* front corner trims */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <mesh position={[sx * 0.47, 0.54, 0.32]} material={mats.brassRod}>
            <cylinderGeometry args={[0.009, 0.009, 0.84, 10]} />
          </mesh>
          <mesh position={[sx * 0.47, 1.36, FRONT]} material={mats.brassRod}>
            <cylinderGeometry args={[0.009, 0.009, 0.66, 10]} />
          </mesh>
        </group>
      ))}

      {/* deck ledge with a brass bullnose and two cream push buttons */}
      <mesh geometry={roundedBox(...BOX.deck)} position={[0, 0.985, 0.01]} material={mats.lacquerDeep} {...cast} />
      <mesh position={[0, 0.985, 0.38]} rotation={[0, 0, Math.PI / 2]} material={mats.brassRod}>
        <cylinderGeometry args={[0.026, 0.026, 0.98, 20]} />
      </mesh>
      {[-0.26, -0.15].map((x) => (
        <group key={x} position={[x, 1.012, 0.25]}>
          <mesh material={mats.brassSoft}>
            <cylinderGeometry args={[0.032, 0.034, 0.008, 24]} />
          </mesh>
          <mesh position={[0, 0.008, 0]} material={mats.cream}>
            <cylinderGeometry args={[0.024, 0.026, 0.012, 24]} />
          </mesh>
        </group>
      ))}

      {/* upper body: back box + face plate with the reel window */}
      <mesh geometry={roundedBox(...BOX.back)} position={[0, 1.36, -0.19]} material={mats.lacquer} {...cast} />
      <mesh geometry={geo.facePlate} position={[0, 1.36, 0]} material={mats.lacquer} {...cast} />
      {/* dark liner inside the window so the cavity never shows lacquer */}
      <mesh position={[0, REEL_Y + WIN_H / 2 - 0.001, 0.17]} rotation={[Math.PI / 2, 0, 0]} material={mats.dark}>
        <planeGeometry args={[WIN_W, 0.36]} />
      </mesh>
      <mesh position={[0, REEL_Y - WIN_H / 2 + 0.001, 0.17]} rotation={[-Math.PI / 2, 0, 0]} material={mats.dark}>
        <planeGeometry args={[WIN_W, 0.36]} />
      </mesh>
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * (WIN_W / 2 - 0.001), REEL_Y, 0.17]} rotation={[0, -sx * (Math.PI / 2), 0]} material={mats.dark}>
          <planeGeometry args={[0.36, WIN_H]} />
        </mesh>
      ))}
      <mesh position={[0, REEL_Y, 0.002]} material={mats.dark}>
        <planeGeometry args={[WIN_W, WIN_H]} />
      </mesh>

      {/* the reels */}
      <primitive object={reels.group} position={[0, REEL_Y, DRUM_Z]} />
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * reelSep, REEL_Y, 0.31]} material={mats.dark}>
          <boxGeometry args={[REEL_GAP * 0.8, WIN_H, 0.06]} />
        </mesh>
      ))}

      {/* paylines */}
      {geo.lines.map((g, i) => (
        <mesh
          key={i}
          ref={(m) => {
            lineMeshes.current[i] = m;
          }}
          geometry={g}
          material={mats.line}
          position={[0, REEL_Y, LINE_Z]}
          visible={false}
          renderOrder={2}
        />
      ))}

      {/* brass bezel and glass */}
      <mesh geometry={geo.bezel} position={[0, REEL_Y, FRONT + 0.008]} material={mats.brass} {...cast} />
      {/* reel glass: a dark inner-shadow layer, then the pane's own Fresnel reflection of the studio (and the win flash) */}
      <group ref={glassRef}>
        <mesh position={[0, REEL_Y, GLASS_Z - 0.001]} material={mats.reelGlassShade} renderOrder={3}>
          <planeGeometry args={[WIN_W, WIN_H]} />
        </mesh>
        <mesh ref={reelGlassMesh} position={[0, REEL_Y, GLASS_Z]} material={mats.glass} renderOrder={4}>
          <planeGeometry args={[WIN_W, WIN_H]} />
        </mesh>
      </group>

      {/* band + arched topper with the neon sign */}
      <mesh geometry={roundedBox(...BOX.band)} position={[0, TOPPER_BASE - 0.012, -0.08]} material={mats.brass} />
      <mesh geometry={geo.topper} position={[0, TOPPER_BASE, -0.36]} material={mats.lacquer} {...cast} />
      <mesh geometry={geo.inner} position={[0, TOPPER_BASE, 0.193]} material={mats.dark} />
      <mesh geometry={geo.rim} position={[0, TOPPER_BASE, 0.194]} material={mats.brass} />
      <mesh ref={signMesh} position={[0, TOPPER_BASE + 0.135, 0.197]} material={mats.sign} renderOrder={4}>
        <planeGeometry args={[0.8, 0.25]} />
      </mesh>
      <pointLight position={[0, TOPPER_BASE + 0.14, 0.5]} color={COLORS.neon} intensity={0.5} distance={1.6} decay={2} />

      <instancedMesh ref={bulbMesh} args={[undefined, undefined, bulbs.length]} material={mats.bulb} frustumCulled={false}>
        <sphereGeometry args={[0.0105, 12, 9]} />
      </instancedMesh>
      <instancedMesh ref={collarMesh} args={[geo.collar, mats.chrome, bulbs.length]} frustumCulled={false} />
      <instancedMesh ref={screwMesh} args={[geo.screw, mats.chrome, SCREWS.length]} frustumCulled={false} />

      {/* the lever, on the player's right */}
      {/* side bracket: runs from the cabinet's side out to the pivot (ANCHORS.lever) */}
      <mesh position={[0.495, ly, (BRACKET_BACK + lz + 0.05) / 2]} material={mats.lacquerDeep}>
        <boxGeometry args={[0.05, 0.14, lz + 0.05 - BRACKET_BACK]} />
      </mesh>
      <mesh position={[0.532, ly, lz]} rotation={[0, 0, Math.PI / 2]} material={mats.brassSoft}>
        <cylinderGeometry args={[0.056, 0.06, 0.026, 28]} />
      </mesh>
      <group ref={leverArm} position={[lx, ly, lz]} rotation={[LEVER_REST, 0, 0]}>
        <mesh material={mats.chrome}>
          <sphereGeometry args={[0.022, 20, 14]} />
        </mesh>
        <mesh position={[0, 0.09, 0]} material={mats.chrome} onClick={onLever} onPointerOver={hover(true)} onPointerOut={hover(false)}>
          <cylinderGeometry args={[0.0095, 0.012, 0.18, 12]} />
        </mesh>
        <mesh position={[0, 0.19, 0]} material={mats.ball} onClick={onLever} onPointerOver={hover(true)} onPointerOut={hover(false)} {...cast}>
          <sphereGeometry args={[0.038, 32, 24]} />
        </mesh>
      </group>

      <instancedMesh ref={coinMesh} args={[undefined, undefined, COINS]} material={mats.coin} frustumCulled={false} visible={false}>
        <cylinderGeometry args={[0.021, 0.021, 0.0035, 18]} />
      </instancedMesh>
    </group>
  );
}
