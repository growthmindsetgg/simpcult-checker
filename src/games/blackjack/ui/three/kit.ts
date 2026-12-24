"use client";
/**
 * Every GPU resource the table uses, built in small steps (a generator) so the
 * stage can hand each one its own task: the reflection studio, each canvas,
 * the card atlas a few faces at a time, the geometry. Components then only
 * pick finished things up, so their mount is cheap.
 */
import * as THREE from "three";
import { CHIP, CARD, FELT, FELT_BOUNDS, RAIL, feltUV } from "./layout";
import { F0, buildTableEnv, capSpecular } from "./env";
import {
  BACK_CELL,
  cellUV,
  createAtlas,
  fontsReady,
  paintAtlas,
  paintBlob,
  paintChipSide,
  paintChipTop,
  paintCurtain,
  paintFelt,
  paintGlow,
  paintLeatherBump,
  paintNeon,
  paintWood,
  type Atlas,
} from "./textures";
import { C } from "@/casino/scene/palette";
import { monArtReady } from "@/casino/character/monArt";

export const DENOMS = [1000, 500, 100, 50, 10] as const;
export type Denom = (typeof DENOMS)[number];

export type Kit = {
  env: THREE.Texture;
  tex: Record<string, THREE.Texture>;
  mat: {
    felt: THREE.MeshPhysicalMaterial;
    leather: THREE.MeshPhysicalMaterial;
    brass: THREE.MeshStandardMaterial;
    brassSoft: THREE.MeshStandardMaterial;
    wood: THREE.MeshPhysicalMaterial;
    lacquer: THREE.MeshPhysicalMaterial;
    card: THREE.MeshPhysicalMaterial;
    blob: THREE.MeshBasicMaterial;
    neon: THREE.MeshBasicMaterial;
    curtain: THREE.MeshStandardMaterial;
    floor: THREE.MeshStandardMaterial;
    glow: THREE.MeshBasicMaterial;
    bulb: THREE.MeshBasicMaterial;
    dark: THREE.MeshStandardMaterial;
    chip: Record<Denom, THREE.Material[]>;
    roll: Record<Denom, THREE.MeshPhysicalMaterial>;
  };
  geo: {
    felt: THREE.BufferGeometry;
    rail: THREE.BufferGeometry;
    railCap: THREE.BufferGeometry;
    trim: THREE.BufferGeometry;
    apron: THREE.BufferGeometry;
    cardBack: THREE.BufferGeometry;
    chip: THREE.BufferGeometry;
    lamp: THREE.BufferGeometry;
    lampInner: THREE.BufferGeometry;
    shoe: THREE.BufferGeometry;
  };
  atlas: Atlas;
  /** a fresh front geometry for a pooled card (its UVs are rewritten per card) */
  cardFront(): THREE.BufferGeometry;
  dispose(): void;
};

// ── geometry helpers ────────────────────────────────────────────────────────

/** the D outline in shape space (x, −z): straight dealer edge, elliptical arc toward the player */
function dShape(a: number, b: number, z0: number, steps = 96): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI;
    const x = a * Math.cos(t);
    const z = z0 + b * Math.sin(t);
    if (i === 0) s.moveTo(x, -z);
    else s.lineTo(x, -z);
  }
  s.closePath();
  return s;
}

function ellipseCurve(a: number, b: number, z0: number, y: number, t0: number, t1: number, n = 96) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    pts.push(new THREE.Vector3(a * Math.cos(t), y, z0 + b * Math.sin(t)));
  }
  return new THREE.CatmullRomCurve3(pts, false, "centripetal");
}

/** a card face: rounded rectangle in XY (normal +Z), centred */
function cardShapeGeometry(): THREE.ShapeGeometry {
  const { w, h, r } = CARD;
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return new THREE.ShapeGeometry(s, 5);
}

/** point a card geometry's UVs at an atlas cell (positions → 0..1 across the card → the cell) */
export function setCardCell(geo: THREE.BufferGeometry, cell: number, mirror = false) {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  let uv = geo.getAttribute("uv") as THREE.BufferAttribute | undefined;
  if (!uv) {
    uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute("uv", uv);
  }
  const [u0, v0, u1, v1] = cellUV(cell);
  for (let i = 0; i < pos.count; i++) {
    let px = pos.getX(i) / CARD.w + 0.5;
    const py = pos.getY(i) / CARD.h + 0.5;
    if (mirror) px = 1 - px;
    uv.setXY(i, u0 + px * (u1 - u0), v0 + py * (v1 - v0));
  }
  uv.needsUpdate = true;
}

// ── the build ───────────────────────────────────────────────────────────────

export type KitTier = { constrained: boolean; quality: "high" | "mid" };

export function* buildKit(gl: THREE.WebGLRenderer, tier: KitTier, out: { kit: Kit | null }): Generator<void | Promise<void>> {
  const aniso = Math.min(tier.constrained ? 4 : 8, gl.capabilities.getMaxAnisotropy());
  const textures: THREE.Texture[] = [];
  const tex = (c: HTMLCanvasElement, srgb = true, repeat?: [number, number]) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = aniso;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(...repeat);
    }
    textures.push(t);
    return t;
  };

  // 1. the reflection studio (PMREM renders and links its blur programs synchronously: its own step)
  const env = buildTableEnv(gl);
  yield;

  // 2. fonts and the mon animals (async; the stage awaits a yielded promise without blocking)
  const mons = monArtReady();
  yield fontsReady();
  yield mons.then(() => {});

  // 3. felt
  const felt = paintFelt(tier.constrained ? 1536 : 2048);
  const feltMap = tex(felt.color);
  const feltOrm = tex(felt.orm, false);
  yield;

  // 4. wood, leather, curtain, neon, blob
  const wood = tex(paintWood(), true, [3, 1]);
  const leatherBump = tex(paintLeatherBump(), false, [40, 2]);
  const curtain = tex(paintCurtain(), true, [2, 1]);
  const neon = tex(paintNeon());
  const blob = tex(paintBlob());
  const glowTex = tex(paintGlow());
  yield;

  // 5. chips
  const chipTop = {} as Record<Denom, THREE.Texture>;
  const chipSide = {} as Record<Denom, THREE.Texture>;
  const rollSide = {} as Record<Denom, THREE.Texture>;
  for (const d of DENOMS) {
    chipTop[d] = tex(paintChipTop(d, tier.constrained ? 128 : 256));
    const side = paintChipSide(d);
    chipSide[d] = tex(side);
    rollSide[d] = tex(side, true, [1, 26]);
  }
  yield;

  // 6. the card atlas, a few faces per step
  const atlas = createAtlas(tier.constrained ? 200 : 300);
  for (const s of paintAtlas(atlas, tier.constrained ? 4 : 6)) {
    void s;
    yield;
  }
  const atlasTex = tex(atlas.canvas);
  atlasTex.generateMipmaps = true;
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;

  // 7. materials
  const withEnv = <M extends THREE.MeshStandardMaterial>(m: M, k: number) => {
    m.envMap = env;
    m.envMapIntensity = k;
    return m;
  };
  const feltMat = capSpecular(
    withEnv(
      new THREE.MeshPhysicalMaterial({
        map: feltMap,
        roughnessMap: feltOrm,
        metalnessMap: feltOrm,
        roughness: 1,
        metalness: 1,
        sheen: 0.4,
        sheenColor: new THREE.Color("#a99bff"),
        sheenRoughness: 0.7,
      }),
      0.4,
    ),
    0.3,
  );
  const leather = capSpecular(
    withEnv(
      new THREE.MeshPhysicalMaterial({
        color: "#2e0c20",
        roughness: 0.5,
        bumpMap: leatherBump,
        bumpScale: 0.35,
        clearcoat: 0.55,
        clearcoatRoughness: 0.28,
      }),
      0.7,
    ),
  );
  const brass = capSpecular(withEnv(new THREE.MeshStandardMaterial({ color: F0(0.89, 0.7, 0.33), metalness: 1, roughness: 0.16 }), 1.0));
  const brassSoft = capSpecular(withEnv(new THREE.MeshStandardMaterial({ color: F0(0.78, 0.6, 0.28), metalness: 1, roughness: 0.32 }), 0.9));
  const woodMat = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.55, clearcoat: 0.7, clearcoatRoughness: 0.22 }), 0.6), 0.45);
  const lacquer = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ color: "#3d0b26", roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.22 }), 0.55), 0.45);
  // matte stock. Under the lamp plain cream paper alone came out brighter than the bloom threshold, so
  // every face glowed and washed its own print out: the tint keeps lit paper near 0.75, and there is
  // no coat to catch the lamp
  const card = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ map: atlasTex, color: "#ced0da", roughness: 0.95 }), 0.12), 0.04);
  const chip = {} as Record<Denom, THREE.Material[]>;
  const roll = {} as Record<Denom, THREE.MeshPhysicalMaterial>;
  for (const d of DENOMS) {
    const side = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ map: chipSide[d], roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.45 }), 0.4), 0.3);
    const top = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ map: chipTop[d], roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.45 }), 0.4), 0.3);
    chip[d] = [side, top, top];
    roll[d] = capSpecular(withEnv(new THREE.MeshPhysicalMaterial({ map: rollSide[d], roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.45 }), 0.4), 0.3);
  }
  const blobMat = new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, toneMapped: true });
  // the neon's white core lands ~2.5x over the bloom threshold (1.1), its painted spill under it
  const neonMat = new THREE.MeshBasicMaterial({
    map: neon,
    color: new THREE.Color(C.neon).multiplyScalar(7.5),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const curtainMat = new THREE.MeshStandardMaterial({ map: curtain, roughness: 0.9, color: "#ffffff" });
  const floor = new THREE.MeshStandardMaterial({ color: "#1a0a18", roughness: 1 });
  const glow = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: new THREE.Color(C.neon),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe6c4").multiplyScalar(2.6), toneMapped: false });
  const dark = new THREE.MeshStandardMaterial({ color: "#0d0509", roughness: 0.9 });
  yield;

  // 8. geometry
  const feltGeo = new THREE.ShapeGeometry(dShape(FELT.a, FELT.b, FELT.z0), 1);
  feltGeo.rotateX(-Math.PI / 2);
  {
    const pos = feltGeo.getAttribute("position") as THREE.BufferAttribute;
    const uv = feltGeo.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, ...feltUV(pos.getX(i), pos.getZ(i)));
    void FELT_BOUNDS;
  }
  const rail = new THREE.TubeGeometry(ellipseCurve(RAIL.a, RAIL.b, FELT.z0, RAIL.y, -0.035, Math.PI + 0.035, 120), tier.constrained ? 120 : 200, RAIL.r, tier.constrained ? 14 : 20, false);
  const railCap = new THREE.SphereGeometry(RAIL.r, 20, 12);
  const trim = new THREE.TubeGeometry(ellipseCurve(FELT.a + 0.006, FELT.b + 0.006, FELT.z0, 0.004, 0, Math.PI, 120), 200, 0.0055, 8, false);
  const apron = new THREE.ExtrudeGeometry(dShape(1.05, 1.235, -0.56), { depth: 0.1, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3, curveSegments: 64 });
  apron.rotateX(-Math.PI / 2);
  yield;
  const cardBack = cardShapeGeometry();
  cardBack.rotateY(Math.PI);
  cardBack.translate(0, 0, -0.0003);
  setCardCell(cardBack, BACK_CELL, true);
  const chipGeo = new THREE.CylinderGeometry(CHIP.r, CHIP.r, CHIP.h, 40, 1);
  // the chip's top/bottom caps: map the full texture (cylinder caps already span 0..1)
  // the pool lamp: a wide shallow shade
  const shadePts = [
    new THREE.Vector2(0.05, 0.36),
    new THREE.Vector2(0.09, 0.34),
    new THREE.Vector2(0.18, 0.24),
    new THREE.Vector2(0.34, 0.1),
    new THREE.Vector2(0.44, 0.02),
    new THREE.Vector2(0.455, 0),
  ];
  const lamp = new THREE.LatheGeometry(shadePts, 48);
  const lampInner = new THREE.CircleGeometry(0.43, 48);
  lampInner.rotateX(Math.PI / 2);
  // the shoe: a wedge (profile in YZ, extruded along X)
  const prof = new THREE.Shape();
  prof.moveTo(-0.1, 0);
  prof.lineTo(0.11, 0);
  prof.lineTo(0.11, 0.035);
  prof.lineTo(-0.08, 0.1);
  prof.lineTo(-0.1, 0.1);
  prof.closePath();
  const shoe = new THREE.ExtrudeGeometry(prof, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
  shoe.translate(0, 0, -0.055);
  shoe.rotateY(Math.PI / 2);
  yield;

  const geos = [feltGeo, rail, railCap, trim, apron, cardBack, chipGeo, lamp, lampInner, shoe];
  const mats: THREE.Material[] = [feltMat, leather, brass, brassSoft, woodMat, lacquer, card, blobMat, neonMat, curtainMat, floor, glow, bulb, dark];
  for (const d of DENOMS) mats.push(chip[d][0], chip[d][1], roll[d]);
  const fronts: THREE.BufferGeometry[] = [];

  out.kit = {
    env,
    tex: { feltMap, feltOrm, wood, leatherBump, curtain, neon, blob, glowTex, atlasTex },
    mat: {
      felt: feltMat,
      leather,
      brass,
      brassSoft,
      wood: woodMat,
      lacquer,
      card,
      blob: blobMat,
      neon: neonMat,
      curtain: curtainMat,
      floor,
      glow,
      bulb,
      dark,
      chip,
      roll,
    },
    geo: { felt: feltGeo, rail, railCap, trim, apron, cardBack, chip: chipGeo, lamp, lampInner, shoe },
    atlas,
    cardFront() {
      const g = cardShapeGeometry();
      setCardCell(g, BACK_CELL);
      fronts.push(g);
      return g;
    },
    dispose() {
      geos.forEach((g) => g.dispose());
      fronts.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      env.dispose();
    },
  };
}
