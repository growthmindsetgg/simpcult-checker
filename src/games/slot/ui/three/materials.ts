"use client";

import * as THREE from "three";

/**
 * The cabinet's own reflection environment, its metal and lacquer shading, and its glass.
 *
 * Brass and chrome only read as metal when a dark room holds a few bright, hard-edged things to
 * reflect (3d-metal-material). The room's drei <Environment> is the stage's to change, so the
 * cabinet prefilters its own small studio of cards with PMREM and binds it to its metal and lacquer
 * explicitly. That also pins envMapIntensity per material: three ignores it when the map comes
 * only from scene.environment.
 */

type Card = { size: [number, number]; at: [number, number, number]; rgb: [number, number, number] };

/**
 * Linear radiance, metres around a cabinet at the origin facing +Z (the player is at +X+Z).
 *
 * Broad, dim cards give the brass its body colour; a few narrow bright strips give it shape: front
 * faces seen from the player's seat mirror a window of warm panes front-left and low, bevels and
 * rods that turn further left catch a vertical strip as one crisp line, and a long overhead strip
 * draws the line along every top edge. Strips and bars stay >= 0.2 m wide so the 256 px PMREM cube
 * keeps their edges. Cards are seen from the origin, so a nearer card hides a farther one.
 */
const CARDS: Card[] = [
  // the key's softbox, above and in front: the long soft highlight along top edges and the bullnose
  { size: [3.6, 1.0], at: [0.6, 4.6, 2.6], rgb: [2.4, 2.0, 1.7] },
  // a broad warm card front-left and below the horizon: the camera looks down on the machine from
  // the front-right (hero az 0.62 / el 0.1, play az 0.84 / el 0.26), so flat front faces mirror
  // exactly this patch (directions -0.58,-0.1,0.81 and -0.72,-0.26,0.65); it gives them their body
  // (as a 3 x 2 window of panes with 0.24 m bars, brighter toward the left: a flat face takes a ~8 degree
  // patch of it, so it shows a soft gradient and usually one dark bar, the structure real metal has)
  ...[0, 1, 2].flatMap((c) =>
    [0, 1].map((r): Card => {
      const k = 0.95 - c * 0.2 - r * 0.08;
      return { size: [1.0, 0.68], at: [-3.0 + (c - 1) * 0.9, -0.9 + (r - 0.5) * 0.92, 3.2 + (c - 1) * 0.84], rgb: [0.78 * k, 0.57 * k, 0.43 * k] };
    }),
  ),
  // a broad, dim warm fill out front, so faces turned to the player read as brass, never as brown
  { size: [6, 2.6], at: [0.4, 1.3, 5.2], rgb: [0.5, 0.39, 0.31] },
  // strip softbox, left of that patch, vertical: flat fronts just miss it, so it lands as one crisp
  // line on every bevel and rounded corner that turns toward the left (bezel, frames, tray, rods)
  { size: [0.32, 3.6], at: [-3.3, 0.3, 2.3], rgb: [3.2, 2.85, 2.45] },
  // strip softbox, front-right, vertical and cooler: the same line for views from the other side
  { size: [0.26, 3.0], at: [2.3, 1.4, 3.9], rgb: [2.1, 2.1, 2.3] },
  // a long thin overhead strip in front: the hot line along every top bevel and rail
  { size: [4.6, 0.24], at: [0.0, 3.4, 2.4], rgb: [3.4, 3.0, 2.6] },
  // the topper neon as a thin strip behind and above (kept low: it shows in the bezel's bottom lip, right under the reels)
  { size: [2.8, 0.2], at: [0, 3.0, -2.8], rgb: [1.3, 0.18, 0.7] },
  // Monad-purple side wash, left (#6E54FF)
  { size: [1.6, 3.6], at: [-4.6, 1.8, 0.4], rgb: [0.31, 0.19, 1.0] },
  // a narrow Monad-cyan kicker (#85E6FF), right, so cylinder edges catch a cool line
  { size: [0.5, 2.8], at: [3.6, 1.7, 2.2], rgb: [0.42, 0.78, 1.0] },
  // a lavender overhead card (#DDD7FE) behind the key, so top faces read lit from the house lights
  { size: [3.0, 1.6], at: [-1.2, 4.8, -0.6], rgb: [0.72, 0.68, 0.98] },
  // the lit plum floor out front and right, low: chrome turned down or away from the panes (the tray's
  // lip, the lever arm) mirrors it instead of black; kept right of the panes so it never covers them
  { size: [4.2, 2.2], at: [1.5, -0.9, 3.5], rgb: [0.3, 0.17, 0.26] },
  // the floor's faint bounce
  { size: [10, 10], at: [0, -3.2, 0], rgb: [0.05, 0.025, 0.035] },
];

export function buildCabinetEnv(gl: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color().setRGB(0.012, 0.007, 0.012, THREE.LinearSRGBColorSpace);
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];
  for (const c of CARDS) {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(...c.rgb, THREE.LinearSRGBColorSpace),
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    mats.push(m);
    const mesh = new THREE.Mesh(geo, m);
    mesh.scale.set(c.size[0], c.size[1], 1);
    mesh.position.set(...c.at);
    mesh.lookAt(0, 1.2, 0);
    scene.add(mesh);
  }
  const pm = new THREE.PMREMGenerator(gl);
  // sigma 0.006: just enough to anti-alias the cube, so the strips keep hard edges in a polished finish
  const rt = pm.fromScene(scene, 0.006, 0.1, 30);
  pm.dispose();
  geo.dispose();
  mats.forEach((m) => m.dispose());
  return rt.texture;
}

/**
 * The env, built at most once per renderer. The casino stage builds it in a step of its own before
 * the cabinet mounts (PMREM renders and links its blur programs synchronously), so it is not one
 * more piece of the cabinet's mount task; the cabinet then just picks it up.
 */
let envFor: { gl: THREE.WebGLRenderer; tex: THREE.Texture } | null = null;
export function cabinetEnv(gl: THREE.WebGLRenderer): THREE.Texture {
  if (envFor?.gl !== gl) {
    envFor?.tex.dispose();
    envFor = { gl, tex: buildCabinetEnv(gl) };
  }
  return envFor.tex;
}
export function releaseCabinetEnv(tex: THREE.Texture) {
  if (envFor?.tex === tex) envFor = null;
  tex.dispose();
}

/**
 * Cap the direct (punctual-light) specular, clearcoat included, under the
 * stage's bloom threshold (1.1, linear). The key spot is very bright; on a
 * polished bevel or lacquer facing it, its glint would sit far above the
 * threshold and haze the reel window it frames. The base and clear-coat
 * lobes share one cap (they add up in the output). Environment reflections
 * (the cards) are untouched, so brass and lacquer keep their structure.
 * (The room's brass uses this; the cabinet's own surfaces use `shine`.)
 */
export function capDirectSpecular<M extends THREE.MeshStandardMaterial>(m: M, cap = 0.8): M {
  const c = cap.toFixed(2);
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${c}));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect = min(clearcoatSpecularDirect, max(vec3(${c}) - reflectedLight.directSpecular, vec3(0.0)));
      #endif`,
    );
  };
  m.customProgramCacheKey = () => `cap-spec-sum-${cap}`;
  return m;
}

/**
 * The big-win glint: a soft band of light that sweeps up the cabinet's brass along a world-space
 * diagonal. One uniform object shared by every brass program, so the sweep is a uniform write per
 * frame (no define, no recompile at the first win). `value` is the band's position along the
 * diagonal in metres; parked far below the cabinet when idle.
 */
export const GLINT = { value: -10 };
export const GLINT_PARKED = -10;

type ShineOpts = {
  /** direct (punctual) specular cap, base + clear coat together */
  cap?: number;
  /** soft ceiling for the environment reflection, per channel: the knee and the asymptote */
  knee?: number;
  ceil?: number;
  /** the roughness map's blue channel is a large smudge field: sample it at this fraction of the streak tiling */
  smudge?: number;
  /** how much a smudge raises roughness (base layer) and clear-coat roughness */
  smudgeRough?: number;
  smudgeCoat?: number;
  /** how strongly the big-win glint sweep lights this surface (x F0); 0 leaves it out */
  glint?: number;
};

/**
 * The cabinet's one shader patch for its metal, lacquer and glass (one onBeforeCompile per
 * material, so everything composes here):
 * - direct specular capped as in capDirectSpecular;
 * - the environment reflection soft-clamped per channel under the bloom threshold: polished brass
 *   mirroring a 3.4 strip would otherwise land at ~2.7 linear and haze the reel window. Below the
 *   knee it is untouched; above it rolls off toward `ceil`, so highlights stay hot and shaped but
 *   only the neon, bulbs and paylines bloom;
 * - large-scale smudges (fingerprints, polish marks) from the roughness map's blue channel at a
 *   coarser tiling, raising roughness a little so no highlight is CG-uniform;
 * - the big-win glint band, added on top of the clamped reflection: +0.9 x F0 at its core on the
 *   brass, so on the brightest brass it crosses the bloom threshold for the second it passes, and
 *   on the darker faces it reads as a clear sweep of light; parked, it costs one exp per fragment.
 * Every amount is a uniform and the source is the same for every material, so materials that
 * differ only in these amounts share one program (fewer programs for the stage to compile).
 */
export function shine<M extends THREE.MeshStandardMaterial>(m: M, o: ShineOpts = {}): M {
  const { cap = 0.8, knee = 0.75, ceil = 1.02, smudge = 0, smudgeRough = 0, smudgeCoat = 0, glint = 0 } = o;
  // x: direct cap, y: knee, z: ceil - knee, w: glint amount
  const uShine = { value: new THREE.Vector4(cap, knee, ceil - knee, glint) };
  // x: smudge tiling, y: roughness gain, z: clear-coat roughness gain
  const uSmudge = { value: new THREE.Vector3(smudge, smudgeRough, smudgeCoat) };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGlint = GLINT;
    shader.uniforms.uShine = uShine;
    shader.uniforms.uSmudge = uSmudge;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGlintW;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvGlintW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uGlint;
        uniform vec4 uShine;
        uniform vec3 uSmudge;
        varying vec3 vGlintW;
        vec3 shineClamp(vec3 x) {
          vec3 over = max(x - uShine.y, 0.0);
          return min(x, vec3(uShine.y)) + uShine.z * (1.0 - exp(-over / uShine.z));
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float smudgeK = 0.0;
        #ifdef USE_ROUGHNESSMAP
          smudgeK = texture2D(roughnessMap, vRoughnessMapUv * uSmudge.x).b;
          roughnessFactor *= 1.0 + uSmudge.y * smudgeK;
        #endif`,
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoatRoughness = clamp(material.clearcoatRoughness * (1.0 + uSmudge.z * smudgeK), 0.0, 1.0);
        #endif`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(uShine.x));
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect = min(clearcoatSpecularDirect, max(vec3(uShine.x) - reflectedLight.directSpecular, vec3(0.0)));
        #endif
        reflectedLight.indirectSpecular = shineClamp(reflectedLight.indirectSpecular);
        {
          float gd = dot(vGlintW, vec3(0.48, 0.88, 0.0)) - uGlint;
          reflectedLight.indirectSpecular += material.specularColor * exp(-gd * gd / 0.004) * uShine.w;
        }
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect = shineClamp(clearcoatSpecularIndirect);
        #endif`,
      );
  };
  m.customProgramCacheKey = () => "shine-2";
  return m;
}

const glassVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * The shadow side of the glass: the bezel lip shades the top row a little,
 * the sides a touch less, and the pane itself absorbs a few percent. Normal
 * blending, dark only, so it can never add light over the symbols.
 */
export function glassShadeMaterial(aspect: number) {
  return new THREE.ShaderMaterial({
    vertexShader: glassVert,
    fragmentShader: /* glsl */ `
      uniform float uAspect;
      varying vec2 vUv;
      void main() {
        float top = 1.0 - smoothstep(0.0, 0.16, 1.0 - vUv.y);
        float bottom = 1.0 - smoothstep(0.0, 0.07, vUv.y);
        float side = 1.0 - smoothstep(0.0, 0.05, min(vUv.x, 1.0 - vUv.x) * uAspect);
        float a = 0.05 + 0.42 * top * top + 0.22 * bottom + 0.28 * side;
        gl_FragColor = vec4(0.02, 0.008, 0.016, clamp(a, 0.0, 0.7));
      }`,
    uniforms: { uAspect: { value: aspect } },
    transparent: true,
    depthWrite: false,
    fog: false,
  });
}

/**
 * The bright side of the glass: a real reflection of the cabinet's studio, nothing else. A black,
 * non-metal, polished pane has no diffuse term, so what it outputs is only its Fresnel reflection
 * (4% face-on, rising toward grazing); drawn additively, that reflection lies over the reels the
 * way a pane's does, with the strips' hard edges in it. No transmission pass. The direct glint of
 * the key spot is capped far down, so it never puts a hotspot (and a bloom halo) over the symbols.
 * The large-win flash rides on `emissive` (a uniform, no recompile).
 */
export function glassReflectMaterial(env: THREE.Texture) {
  return shine(
    new THREE.MeshStandardMaterial({
      color: "#000000",
      metalness: 0,
      roughness: 0.035,
      envMap: env,
      envMapIntensity: 1.6,
      emissive: new THREE.Color(0, 0, 0),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
    { cap: 0.06, knee: 0.22, ceil: 0.32 },
  );
}

/** the flash colour of the large-win wash over the glass (linear) */
export const FLASH_COLOR = new THREE.Color(1.0, 0.55, 0.85);

/**
 * The marquee bulbs: one instanced sphere per bulb, coloured per instance by the chase. Unlit, so
 * the key spot never matters; shaded like a small glass bulb instead of a flat disc: the colour
 * fills the centre and thins toward a darker rim, a lit bulb gets a whiter filament core (that
 * core is what crosses the bloom threshold), and every bulb, lit or dark, carries one small fixed
 * catch of the room's softbox in its glass.
 */
export function bulbMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vC;
      void main() {
        #ifdef USE_INSTANCING
          vec4 lp = instanceMatrix * vec4(position, 1.0);
          vec3 ln = mat3(instanceMatrix) * normal;
        #else
          vec4 lp = vec4(position, 1.0);
          vec3 ln = normal;
        #endif
        vec4 mv = modelViewMatrix * lp;
        vN = normalize(normalMatrix * ln);
        vV = -mv.xyz;
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #else
          vC = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vC;
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float lum = max(vC.r, max(vC.g, vC.b));
        vec3 col = vC * (0.22 + 0.78 * pow(ndv, 1.4));
        float lit = smoothstep(0.5, 1.6, lum);
        col += mix(vC, vec3(lum * 0.9), 0.6) * pow(ndv, 8.0) * 0.35 * lit;
        // the clear glass envelope: a pale Fresnel rim, so a dark bulb reads as glass, not as a bead
        col += vec3(0.16, 0.14, 0.12) * pow(1.0 - ndv, 2.0) * (1.0 - lit);
        vec3 r = reflect(-v, n);
        col += vec3(1.0, 0.92, 0.85) * pow(max(dot(r, normalize(vec3(-0.35, 0.65, 0.68))), 0.0), 60.0) * 0.4;
        gl_FragColor = vec4(col, 1.0);
      }`,
    toneMapped: false,
  });
}
