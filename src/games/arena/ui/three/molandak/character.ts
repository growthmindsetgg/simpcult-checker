/**
 * Molandak, built in code after the community's Molandak: a tall purple dome of dense, fine
 * spines (dark at the root, the tips catching the light) in one purple with the face, and the
 * community art's attitude in an original face: big white eyes with small pupils under heavy,
 * drooping lids (the unbothered half-lidded look), a broad flat muzzle with a wide closed mouth and
 * a small wet nose, and a jockey cap in the racer's silks, banded in SIMPCULT (v0.6, capBandGeometry).
 *
 * Body-local axes: +x forward (the snout), +y up, z across. Origin: the body's centre.
 *
 * Draw calls: the whole body (skin, muzzle, eyes, nose, ears, cap) is ONE merged mesh
 * whose parts are told apart by a per-vertex `aPart` id; the material picks colour, roughness,
 * clear coat, sheen and metal per part. Quills are one InstancedMesh per racer.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  LinearSRGBColorSpace,
  Matrix4,
  MeshPhysicalMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type IUniform,
} from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rng } from "./layout";

/** the body's half-extents (m) */
export const BODY = { a: 0.25, b: 0.205, c: 0.21 } as const;
/** the eye centres' height: blinking squashes the eyes toward it */
const EYE_Y = 0.012;

/** part ids, read by the body material */
export const PART = {
  skin: 0,
  fur: 1,
  eye: 2,
  nose: 3,
  ear: 4,
  silk: 5,
  glint: 6,
  gold: 7,
  sclera: 8,
} as const;

type Xf = {
  p?: [number, number, number];
  s?: [number, number, number];
  r?: [number, number, number];
};

/** a welded, smooth-shaded piece with its part id (positions and normals only) */
function piece(geo: BufferGeometry, part: number, xf: Xf, warp?: (v: Vector3) => void): BufferGeometry {
  geo.deleteAttribute("uv");
  geo.deleteAttribute("normal");
  const m = new Matrix4().compose(new Vector3(...(xf.p ?? [0, 0, 0])), new Quaternion().setFromEuler(new Euler(...(xf.r ?? [0, 0, 0]))), new Vector3(...(xf.s ?? [1, 1, 1])));
  const pos = geo.getAttribute("position");
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (warp) warp(v);
    v.applyMatrix4(m);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  const g = mergeVertices(geo, 1e-5);
  geo.dispose();
  g.computeVertexNormals();
  const ids = new Float32Array(g.getAttribute("position").count).fill(part);
  g.setAttribute("aPart", new BufferAttribute(ids, 1));
  return g;
}

/** the jockey cap's centre: quills part around it */
const CAP = new Vector3(0.1, 0.178, 0);
const tmpTip = new Vector3();
/** the ears (z mirrored): high on the sides, in a little clearing in the quills */
const EAR_AT = new Vector3(0.158, 0.118, 0.128);

/** the merged body: one geometry for every racer (tints are uniforms) */
export function bodyGeometry(detail: "high" | "mid"): BufferGeometry {
  const ws = detail === "high" ? 56 : 40;
  const hs = detail === "high" ? 40 : 28;
  const parts: BufferGeometry[] = [];
  // the skin under the quills: a dome with a flatter belly
  parts.push(
    piece(new SphereGeometry(1, ws, hs), PART.skin, { s: [BODY.a, BODY.b, BODY.c] }, (v) => {
      if (v.y < 0) v.y *= 0.74;
    }),
  );
  // the face: a soft cone of lavender fur, low at the front, tapering into the snout
  parts.push(
    piece(new SphereGeometry(1, ws, hs), PART.fur, { p: [0.125, -0.048, 0], s: [0.165, 0.122, 0.142] }, (v) => {
      if (v.x > 0) {
        const k = 1 - 0.3 * v.x * v.x;
        v.y *= k;
        v.z *= k;
      }
    }),
  );
  // the belly fur
  parts.push(piece(new SphereGeometry(1, 40, 24), PART.fur, { p: [-0.02, -0.075, 0], s: [0.2, 0.095, 0.16] }));
  // the snout, a touch upturned at the tip
  parts.push(
    piece(new SphereGeometry(1, 40, 24), PART.fur, { p: [0.282, -0.074, 0], s: [0.088, 0.054, 0.082] }, (v) => {
      if (v.x > 0) {
        const k = 1 - 0.22 * v.x;
        v.y = v.y * k + 0.05 * v.x * v.x;
        v.z *= k;
      }
    }),
  );
  parts.push(piece(new SphereGeometry(0.018, 24, 16), PART.nose, { p: [0.364, -0.062, 0], s: [0.9, 0.8, 1.35] }));
  // the mouth: a wide closed line across the muzzle and a full lower lip under it
  parts.push(piece(new SphereGeometry(1, 24, 12), PART.nose, { p: [0.329, -0.098, 0], s: [0.02, 0.0045, 0.07] }));
  parts.push(piece(new SphereGeometry(1, 24, 12), PART.ear, { p: [0.322, -0.108, 0], s: [0.026, 0.012, 0.066] }));
  for (const z of [-1, 1]) {
    // eyes: a big white with a small black pupil (glancing a little outward), a catch-light on it
    parts.push(piece(new SphereGeometry(0.031, 24, 16), PART.sclera, { p: [0.222, EYE_Y, z * 0.086], s: [0.75, 1, 0.95] }));
    parts.push(piece(new SphereGeometry(0.0125, 16, 12), PART.eye, { p: [0.243, EYE_Y - 0.004, z * 0.094], s: [0.55, 1, 1] }));
    parts.push(piece(new SphereGeometry(0.0038, 8, 6), PART.glint, { p: [0.249, EYE_Y + 0.001, z * 0.092] }));
    // the heavy upper lid: the top of a slightly bigger eyeball in the face fur, drooping to the front
    parts.push(
      piece(new SphereGeometry(0.035, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.46), PART.fur, { p: [0.221, EYE_Y + 0.002, z * 0.086], s: [0.8, 1, 1], r: [z * 0.12, 0, -0.32] }),
    );
    // ears: small rounded petals at the edge of the quills
    parts.push(piece(new SphereGeometry(1, 16, 12), PART.ear, { p: [EAR_AT.x, EAR_AT.y, z * EAR_AT.z], s: [0.027, 0.034, 0.011], r: [z * -0.5, z * 0.55, 0] }));
  }
  // the jockey cap: a satin crown tipped forward, a short brim, a gold button
  parts.push(piece(new SphereGeometry(0.1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), PART.silk, { p: [CAP.x, CAP.y, CAP.z], s: [1.04, 0.86, 0.98], r: [0, 0, -0.42] }));
  parts.push(piece(new CylinderGeometry(0.09, 0.09, 0.008, 32, 1, false, Math.PI * 0.06, Math.PI * 0.88), PART.silk, { p: [CAP.x + 0.04, CAP.y - 0.022, 0], r: [0, 0, -0.36] }));
  parts.push(piece(new SphereGeometry(0.015, 14, 10), PART.gold, { p: [CAP.x - 0.03, CAP.y + 0.08, 0] }));
  const g = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  g.computeBoundingSphere();
  return g;
}

/* ── the SIMPCULT cap band (v0.6) ───────────────────────────────────────────────────────── */

/**
 * The band round the jockey cap's crown, from its rim up CAP_BAND.top (rad of latitude), standing
 * CAP_BAND.out proud of the satin (its edges tucked in), in the cap's own transform (so it tips
 * forward with it). Body space, one geometry for the whole field (Racers.tsx instances it on every
 * body). It stays inside the quills' cap clearance (0.112 from CAP), so no quill spears it.
 * u runs once round, clockwise from above: 0.5 over the peak (+x), 0.25 the right side (+z),
 * 0.75 the left (−z), 0 / 1 the back; so text in it reads left to right from every side.
 */
export const CAP_BAND = { top: 0.52, out: 1.035, cols: 64 } as const;
export function capBandGeometry(): BufferGeometry {
  const m = new Matrix4().compose(CAP, new Quaternion().setFromEuler(new Euler(0, 0, -0.42)), new Vector3(1.04, 0.86, 0.98));
  // rows bottom → top: [latitude, radial scale, v]
  const rows: [number, number, number][] = [
    [-0.06, 0.985, 0],
    [0, CAP_BAND.out, 0],
    [CAP_BAND.top, CAP_BAND.out, 1],
    [CAP_BAND.top + 0.07, 0.985, 1],
  ];
  const N = CAP_BAND.cols;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const v = new Vector3();
  for (const [lat, k, vv] of rows)
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const phi = Math.PI * (1 - 2 * u);
      v.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi))
        .multiplyScalar(0.1 * k)
        .applyMatrix4(m);
      pos.push(v.x, v.y, v.z);
      uv.push(u, vv);
    }
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + N + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/* ── quills ────────────────────────────────────────────────────────────────────────────── */

/** one quill: a slim 5-sided cone, base at y 0, tip at y 1 (scaled per instance), banded dark → light → dusky tip */
export function quillGeometry(radius: number): BufferGeometry {
  const g = new ConeGeometry(radius, 1, 5, 3, true);
  g.translate(0, 0.5, 0);
  const pos = g.getAttribute("position");
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    // one purple like the community art: dark at the root, lighter toward the tip, the very tip dusky
    const k = y < 0.35 ? 0.42 + y * 1.4 : y < 0.75 ? 0.91 + (y - 0.35) * 0.45 : 1.09 - (y - 0.75) * 1.4;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.deleteAttribute("uv");
  return g;
}

/**
 * Quill placements on the dome: an even (Fibonacci) spread over the back and sides, kept off
 * the face and belly, each swept back along the body and a little random in length and lean.
 * Returns instance matrices and per-quill brightness jitter (the same for every racer).
 */
export function quillLayout(count: number) {
  const r = rng(1337);
  const mats: Matrix4[] = [];
  const shade: number[] = [];
  const up = new Vector3(0, 1, 0);
  const q = new Quaternion();
  const n = new Vector3();
  const dir = new Vector3();
  const p = new Vector3();
  const golden = Math.PI * (3 - Math.sqrt(5));
  const tries = count * 3;
  for (let i = 0; i < tries && mats.length < count; i++) {
    const y = 1 - (i / (tries - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = golden * i;
    const d = new Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    // keep off the belly and off the face (in front of the brow)
    if (d.y < -0.3) continue;
    p.set(d.x * BODY.a, d.y * BODY.b * (d.y < 0 ? 0.74 : 1), d.z * BODY.c);
    // the face (in front of a brow plane) stays bare, and the quills part around the cap
    if (p.x - 0.9 * p.y > 0.12) continue;
    if (p.distanceTo(CAP) < 0.125) continue;
    if (Math.hypot(p.x - EAR_AT.x, p.y - EAR_AT.y, Math.abs(p.z) - EAR_AT.z) < 0.045) continue;
    // the saddle cloth's two flank panels lie on the skin (a crest of quills stays up the spine)
    if (inCloth(p)) continue;
    n.set(d.x / BODY.a, d.y / BODY.b, d.z / BODY.c).normalize();
    const top = Math.max(0, n.y);
    dir
      .copy(n)
      .multiplyScalar(0.78)
      .add(new Vector3(-0.62, 0.06, 0))
      .normalize();
    dir.x += (r() - 0.5) * 0.25;
    dir.y += (r() - 0.5) * 0.2;
    dir.z += (r() - 0.5) * 0.25;
    dir.normalize();
    q.setFromUnitVectors(up, dir);
    let len = (0.1 + 0.06 * top + r() * 0.035) * (d.y < -0.05 ? 0.75 : 1);
    // shorten (or drop) a quill that would spear through the cap: walk it base → tip
    let keep = 1;
    for (let k = 1; k <= 8; k++) {
      const tip = tmpTip.copy(p).addScaledVector(dir, (len * k) / 8);
      const inCrown = tip.distanceTo(CAP) < 0.112;
      const inBrim = Math.hypot(tip.x - (CAP.x + 0.05), tip.z) < 0.1 && Math.abs(tip.y - (CAP.y - 0.03)) < 0.035;
      if (inCrown || inBrim) {
        keep = (k - 1) / 8;
        break;
      }
    }
    if (keep < 0.45) continue;
    len *= keep;
    const thick = 0.85 + r() * 0.35;
    p.addScaledVector(n, -0.012);
    mats.push(new Matrix4().compose(p.clone(), q.clone(), new Vector3(thick, len, thick)));
    shade.push(0.82 + r() * 0.34);
  }
  return { mats, shade };
}

/* ── saddle cloth ──────────────────────────────────────────────────────────────────────── */

/** the cloth's extent: along the body (x) and round from the spine (radians either side) */
const CLOTH = { x0: -0.2, x1: 0.035, p0: 0.34, p1: 1.38 } as const;
function inCloth(p: Vector3): boolean {
  if (p.x < CLOTH.x0 - 0.01 || p.x > CLOTH.x1 + 0.01) return false;
  const phi = Math.atan2(Math.abs(p.z) / BODY.c, p.y / BODY.b);
  return phi > CLOTH.p0 - 0.06 && phi < CLOTH.p1 + 0.08;
}

/**
 * The saddle cloth: two satin panels on the flanks, fitted to the body a little above the skin,
 * the lower edge flared out a touch. UV: u 0..0.5 the left panel (top edge at 0.5), 0.5..1 the
 * right; v from the tail end to the shoulder.
 */
export function clothGeometry(): BufferGeometry {
  const NU = 14;
  const NV = 10;
  const panels: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      const x = CLOTH.x0 + (CLOTH.x1 - CLOTH.x0) * v;
      const sx = Math.sqrt(Math.max(0, 1 - (x / BODY.a) ** 2));
      for (let i = 0; i <= NU; i++) {
        const w = i / NU; // 0 at the spine edge, 1 at the hem
        const phi = CLOTH.p0 + (CLOTH.p1 - CLOTH.p0) * w;
        const off = 0.02 + 0.018 * w * w;
        let y = BODY.b * sx * Math.cos(phi);
        if (y < 0) y *= 0.74;
        const z = side * (BODY.c * sx * Math.sin(phi) + off * Math.sin(phi));
        y += off * Math.cos(phi);
        pos.push(x, y, z);
        uv.push(side < 0 ? 0.5 - 0.5 * w : 0.5 + 0.5 * w, v);
      }
    }
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const a = j * (NU + 1) + i;
        const b = a + 1;
        const c = a + NU + 1;
        const d = c + 1;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    panels.push(g);
  }
  const g = mergeGeometries(panels, false)!;
  panels.forEach((p) => p.dispose());
  return g;
}

/* ── legs ──────────────────────────────────────────────────────────────────────────────── */

/** a short running leg from the hip (y 0) down (its foot 0.167 below), its paw darker */
export const LEG_LEN = 0.167;
export function legGeometry(): BufferGeometry {
  const g = new CapsuleGeometry(0.033, 0.12, 6, 12);
  g.translate(0, -0.075, 0);
  const pos = g.getAttribute("position");
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const k = y < -0.13 ? 0.5 : 1;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  return g;
}

/* ── colour ────────────────────────────────────────────────────────────────────────────── */

/** the OG Molandak purple, mixed into every racer's body colour so the family reads */
const OG = new Color("#7f5493");
const LAVENDER = new Color("#efe4fb");
const EAR = new Color("#c9a6e6");

export type RacerLook = {
  skin: Color;
  quill: Color;
  fur: Color;
  ear: Color;
  leg: Color;
  accent: Color;
};

export function racerLook(body: string, accent: string): RacerLook {
  const base = new Color(body).lerp(OG, 0.42);
  const skin = base.clone().multiplyScalar(0.55);
  const quill = base.clone().multiplyScalar(0.82);
  // the face is nearly the body's own purple (the community Molandak is one colour), a touch lighter
  const fur = base.clone().lerp(LAVENDER, 0.16);
  const ear = fur.clone().lerp(EAR, 0.3).multiplyScalar(0.9);
  const leg = fur.clone().lerp(skin, 0.45);
  return { skin, quill, fur, ear, leg, accent: new Color(accent) };
}

/* ── materials ─────────────────────────────────────────────────────────────────────────── */

export const GOLD_RIM = new Color(1.0, 0.72, 0.28);

export type BodyUniforms = {
  uSkin: IUniform<Color>;
  uFur: IUniform<Color>;
  uEar: IUniform<Color>;
  uAccent: IUniform<Color>;
  uBlink: IUniform<number>;
  uRim: IUniform<number>;
};

/** the body: one physical material, its parts picked per vertex */
export function bodyMaterial() {
  const u: BodyUniforms = {
    uSkin: { value: new Color() },
    uFur: { value: new Color() },
    uEar: { value: new Color() },
    uAccent: { value: new Color() },
    uBlink: { value: 1 },
    uRim: { value: 0 },
  };
  const m = new MeshPhysicalMaterial({
    roughness: 0.6,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    sheen: 1,
    sheenRoughness: 0.45,
    sheenColor: new Color("#f3dcff"),
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uGoldRim: { value: GOLD_RIM } });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aPart;\nvarying float vPart;\nuniform float uBlink;").replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
        vPart = aPart;
        if (aPart > 1.5 && aPart < 2.5 || aPart > 5.5 && aPart < 6.5 || aPart > 7.5) transformed.y = ${EYE_Y.toFixed(3)} + (transformed.y - ${EYE_Y.toFixed(3)}) * uBlink;`,
    );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vPart;
        uniform vec3 uSkin; uniform vec3 uFur; uniform vec3 uEar; uniform vec3 uAccent; uniform float uRim; uniform vec3 uGoldRim;
        float pk(float id) { return 1.0 - step(0.5, abs(vPart - id)); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        diffuseColor.rgb = uSkin * pk(0.0) + uFur * pk(1.0) + vec3(0.006, 0.004, 0.01) * pk(2.0) + vec3(0.035, 0.012, 0.035) * pk(3.0)
          + uEar * pk(4.0) + uAccent * pk(5.0) + vec3(1.0) * pk(6.0) + vec3(1.0, 0.71, 0.29) * pk(7.0) + vec3(0.86, 0.84, 0.8) * pk(8.0);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = 0.6 * pk(0.0) + 0.68 * pk(1.0) + 0.06 * pk(2.0) + 0.22 * pk(3.0) + 0.55 * pk(4.0) + 0.34 * pk(5.0) + pk(6.0) + 0.2 * pk(7.0) + 0.18 * pk(8.0);`,
      )
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = pk(7.0);")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.7) * pk(6.0);
        float rimF = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.6);
        totalEmissiveRadiance += uGoldRim * rimF * uRim * (1.0 - pk(2.0));`,
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
        material.clearcoat *= pk(2.0) + 0.85 * pk(3.0) + 0.45 * pk(5.0) + pk(8.0);
        material.sheenColor *= 0.55 * pk(0.0) + pk(1.0) + 0.6 * pk(4.0) + 0.7 * uAccent * pk(5.0);`,
      );
  };
  m.customProgramCacheKey = () => "molandak-body-v2";
  return { material: m, uniforms: u };
}

export type QuillUniforms = {
  uTime: IUniform<number>;
  uRuffle: IUniform<number>;
  uPuff: IUniform<number>;
  uLean: IUniform<number>;
  uRim: IUniform<number>;
};

/**
 * Quills: glossy (clear coat over a satin sheen), banded by vertex colour, jittered per
 * instance. The vertex stage ruffles each tip (phase per instance), puffs them longer, and
 * sweeps them back with speed; the fragment adds the picked racer's gold rim.
 */
export function quillMaterial() {
  const u: QuillUniforms = {
    uTime: { value: 0 },
    uRuffle: { value: 0 },
    uPuff: { value: 0 },
    uLean: { value: 0 },
    uRim: { value: 0 },
  };
  const m = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.38,
    clearcoat: 0.32,
    clearcoatRoughness: 0.14,
    sheen: 0.15,
    sheenRoughness: 0.35,
    sheenColor: new Color("#c99bff"),
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uGoldRim: { value: GOLD_RIM } });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime; uniform float uRuffle; uniform float uPuff; uniform float uLean;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.y *= 1.0 + uPuff;")
      .replace(
        "#include <project_vertex>",
        `vec4 ip = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          ip = instanceMatrix * ip;
          float tw = clamp(position.y, 0.0, 1.0);
          float ph = float(gl_InstanceID) * 2.399;
          vec3 wob = vec3(sin(uTime * 9.0 + ph), cos(uTime * 7.3 + ph * 1.7), sin(uTime * 8.1 + ph * 0.7));
          ip.xyz += wob * (uRuffle * tw * 0.014);
          ip.x -= uLean * tw * tw * 0.045;
          ip.y -= uLean * tw * tw * 0.012;
        #endif
        vec4 mvPosition = modelViewMatrix * ip;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uRim; uniform vec3 uGoldRim;").replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
        float rimF = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);
        totalEmissiveRadiance += uGoldRim * rimF * uRim * 0.9;`,
    );
  };
  m.customProgramCacheKey = () => "molandak-quill-v1";
  return { material: m, uniforms: u };
}

/** linear helper for F0 tints */
export const linear = (r: number, g: number, b: number) => new Color().setRGB(r, g, b, LinearSRGBColorSpace);
