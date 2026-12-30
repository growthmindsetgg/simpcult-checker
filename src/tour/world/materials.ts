/**
 * The tour's materials. Few of them, shared by everything: rooms are drawn per material, so each new
 * one costs a draw call per room.
 *
 * Matte surfaces carry their light in their colours (kit.ts), so they need no lamps at all; only
 * brass, lacquer and the figures are really lit, by a small room of light panels and two lamps.
 */
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  Color,
  type DataTexture,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  type Texture,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import type { Textures } from "./textures";

/** a dark violet room with warm and pink light panels: what the brass mirrors */
export function makeEnv(gl: WebGLRenderer): WebGLRenderTarget {
  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const mats: MeshBasicMaterial[] = [];
  const put = (c: Color, at: [number, number, number], size: [number, number, number], inside = false) => {
    const m = new MeshBasicMaterial({ color: c, side: inside ? BackSide : DoubleSide });
    mats.push(m);
    const mesh = new Mesh(box, m);
    mesh.position.set(...at);
    mesh.scale.set(...size);
    scene.add(mesh);
  };
  const c = (r: number, g: number, b: number) => new Color(r, g, b);
  put(c(0.11, 0.07, 0.26), [0, 2, 0], [20, 7, 16], true);
  put(c(0.2, 0.1, 0.32), [0, -1.45, 0], [19, 0.1, 15]);
  // the chandelier, the cove, the window, the slots' pink
  put(c(9, 6.4, 3.6), [0, 5.2, 0], [4, 0.1, 4]);
  for (const z of [-7.6, 7.6]) put(c(1.9, 1.5, 3.4), [0, 4.7, z], [18, 0.35, 0.2]);
  for (const x of [-9.6, 9.6]) put(c(2.4, 1.9, 3.2), [x, 4.7, 0], [0.2, 0.35, 14]);
  put(c(1.1, 1.3, 2.9), [0, 2.4, 7.8], [12, 3, 0.1]);
  put(c(4.4, 1, 2.9), [8.5, 1.6, -7.4], [4, 1.2, 0.1]);
  put(c(1.8, 1.3, 3.8), [0, 2.6, -7.8], [6, 3, 0.1]);
  put(c(4.2, 2.8, 1.3), [-9.6, 1.6, -3], [0.1, 2, 4]);
  const pmrem = new PMREMGenerator(gl);
  const rt = pmrem.fromScene(scene, 0.02, 0.1, 40, { position: new Vector3(0, 1.4, 0) });
  pmrem.dispose();
  box.dispose();
  for (const m of mats) m.dispose();
  return rt;
}

export type Materials = ReturnType<typeof makeMaterials>;

export function makeMaterials(tex: Textures, env: Texture) {
  const flat = (map: Texture, o: Partial<MeshBasicMaterial> = {}) => {
    const m = new MeshBasicMaterial({ map, vertexColors: true });
    return Object.assign(m, o);
  };
  /** the lit ones share a floor of light, so nothing falls to black away from the lamps */
  const std = (roughness: number, metalness: number, envMapIntensity: number) =>
    new MeshStandardMaterial({ vertexColors: true, roughness, metalness, envMap: env, envMapIntensity });

  const set = {
    matte: new MeshBasicMaterial({ vertexColors: true }),
    gloss: std(0.34, 0, 0.85),
    brass: std(0.24, 1, 1.05),
    glow: new MeshBasicMaterial({ vertexColors: true }),
    neon: flat(tex.signs, { transparent: true, depthWrite: false }),
    signs: flat(tex.signs, { alphaTest: 0.35 }),
    halo: flat(tex.signs, { transparent: true, depthWrite: false, blending: AdditiveBlending }),
    shade: flat(tex.signs, { transparent: true, depthWrite: false }),
    gallery: flat(tex.gallery),
    board: flat(tex.board),
    monitors: flat(tex.monitors),
    art: flat(tex.art),
    screen: flat(tex.screen),
    floor: floorMaterial(tex.tiles),
  };
  return {
    ...set,
    dispose: () => Object.values(set).forEach((m) => m.dispose()),
  };
}

/**
 * Polished marble over a mirrored copy of the room: more mirror at a low angle, more stone straight
 * down. The light on it is baked into its vertices like the walls'.
 */
function floorMaterial(tiles: Texture | DataTexture): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: { uTiles: { value: tiles }, uScale: { value: 1 / 2.2 } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      varying vec3 vCol;
      varying vec3 vW;
      void main() {
        vCol = color;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTiles;
      uniform float uScale;
      varying vec3 vCol;
      varying vec3 vW;
      void main() {
        vec3 stone = texture2D(uTiles, vW.xz * uScale).rgb;
        float up = normalize(cameraPosition - vW).y;
        // polished stone: about a tenth back straight down, over half at a glance
        float back = 0.1 + 0.5 * pow(1.0 - clamp(up, 0.0, 1.0), 2.6);
        gl_FragColor = vec4(stone * vCol, 1.0 - back);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
