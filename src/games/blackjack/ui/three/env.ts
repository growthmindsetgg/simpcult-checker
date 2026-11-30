"use client";
/**
 * The table's reflection studio and its material helpers.
 *
 * Brass and lacquer only read as metal and gloss when a dark room holds a few
 * bright, hard-edged things to reflect (3d-metal-material). The table builds
 * its own small studio of emissive cards, prefilters it with PMREM, and binds
 * it to every material explicitly (three ignores envMapIntensity when a
 * material only inherits scene.environment).
 *
 * The cards are placed for a table at the origin seen from the player's seat
 * (+Z, above): a horizontal rail or bevel mirrors what is above and BEYOND
 * the table, so that is where the bright things are.
 */
import * as THREE from "three";

type Card = { size: [number, number]; at: [number, number, number]; rgb: [number, number, number] };

const CARDS: Card[] = [
  // the pool lamp's diffuser straight above
  { size: [0.9, 0.9], at: [0, 1.7, 0], rgb: [4.2, 3.4, 2.6] },
  // a long thin strip high beyond the table: one crisp highlight line along the rail and brass edges
  { size: [6, 0.12], at: [0, 2.1, -2.2], rgb: [3.2, 2.9, 2.5] },
  // the neon on the back wall, as a pink strip
  { size: [1.4, 0.5], at: [0, 1.5, -2.6], rgb: [2.2, 0.35, 1.3] },
  // Monad-purple side wash, left
  { size: [2.2, 3.4], at: [-3.4, 1.6, -0.4], rgb: [0.31, 0.19, 1.0] },
  // amber practical, right and behind
  { size: [1.0, 1.0], at: [3.0, 1.2, -1.6], rgb: [1.5, 0.8, 0.3] },
  // a narrow cyan kicker, front right: chip and brass edges toward you catch a cool line
  { size: [0.4, 2.4], at: [2.6, 1.3, 2.4], rgb: [0.35, 0.68, 0.95] },
  // a dim warm fill behind the player, so faces toward you read gold, never brown
  { size: [5, 2.2], at: [0, 1.2, 4.2], rgb: [0.4, 0.3, 0.24] },
  // the carpet's faint bounce
  { size: [10, 10], at: [0, -1.5, 0], rgb: [0.04, 0.02, 0.03] },
];

export function buildTableEnv(gl: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color().setRGB(0.014, 0.008, 0.016, THREE.LinearSRGBColorSpace);
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];
  for (const c of CARDS) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...c.rgb, THREE.LinearSRGBColorSpace), side: THREE.DoubleSide, toneMapped: false });
    mats.push(m);
    const mesh = new THREE.Mesh(geo, m);
    mesh.scale.set(c.size[0], c.size[1], 1);
    mesh.position.set(...c.at);
    mesh.lookAt(0, 0.2, 0);
    scene.add(mesh);
  }
  const pm = new THREE.PMREMGenerator(gl);
  const rt = pm.fromScene(scene, 0.01, 0.1, 30);
  pm.dispose();
  geo.dispose();
  mats.forEach((m) => m.dispose());
  return rt.texture;
}

/** linear F0 for a conductor's `color` (no sRGB round trip) */
export const F0 = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

/**
 * Cap the direct (punctual-light) specular, clearcoat included, under the bloom threshold (1.1
 * linear): the pool lamp right above would put a blooming glint on every polished rail, chip and
 * card. Environment reflections stay untouched, so metal keeps its structure.
 */
export function capSpecular<M extends THREE.MeshStandardMaterial>(m: M, cap = 0.75): M {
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
  m.customProgramCacheKey = () => `bj-cap-${c}`;
  return m;
}
