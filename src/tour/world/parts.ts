/**
 * What the walkers are made of: small geometries joined into one, a material that knows which
 * vertices wear their owner's colour, and the emoji that float over heads. Every part is instanced
 * across everyone who has it, so a dozen people cost about as much as one.
 */
import {
  BufferAttribute,
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  type Texture,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { EMOJI_COLS } from "./textures";
import { lin } from "./kit";

/** gives a geometry one colour; `null` leaves it to whoever wears it (their instance colour) */
export function paint(g: BufferGeometry, color: string | null, part = 0): BufferGeometry {
  const n = g.getAttribute("position").count;
  const c = color ? lin(color) : [1, 1, 1];
  const col = new Float32Array(n * 3);
  const own = new Float32Array(n).fill(color ? 1 : 0);
  for (let i = 0; i < n; i++) col.set(c, i * 3);
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setAttribute("aOwn", new BufferAttribute(own, 1));
  g.setAttribute("aPart", new BufferAttribute(new Float32Array(n).fill(part), 1));
  return g;
}
/** joins painted parts and throws the pieces away */
export function join(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error("tour: parts don't match");
  for (const p of parts) p.dispose();
  return g;
}

/** lit cloth and skin: a vertex is its own colour or its owner's, by aOwn */
export function wornMaterial(env: Texture, roughness: number, extra?: (s: { vertexShader: string; fragmentShader: string }) => void, map?: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness, metalness: 0, envMap: env, envMapIntensity: 0.7, map: map ?? null });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aOwn;\nattribute float aPart;")
      .replace(
        "#include <color_vertex>",
        /* glsl */ `
        vColor = vec4(color, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(instanceColor.rgb, vec3(1.0), aOwn);
        #endif`,
      );
    extra?.(s);
  };
  // two of these with different extras must not share a program
  m.customProgramCacheKey = () => `tour-worn-${extra ? extra.toString().length : 0}-${map ? 1 : 0}`;
  return m;
}

const hidden = new Matrix4().makeScale(0, 0, 0);
export function instances(g: BufferGeometry, m: Material, n: number, colors?: readonly string[]): InstancedMesh {
  const mesh = new InstancedMesh(g, m, n);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false; // they are all over the place: one box round them says nothing
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, hidden);
  if (colors) {
    const c = new Color();
    colors.forEach((k, i) => mesh.setColorAt(i, c.set(k)));
  }
  return mesh;
}
export const hide = (mesh: InstancedMesh, i: number) => mesh.setMatrixAt(i, hidden);

const UP = new Vector3(0, 1, 0);
const dir = new Vector3();
const mid = new Vector3();
const size = new Vector3();
const quat = new Quaternion();
/** a limb from a to b: the geometry is `len` long and `r` thick, standing on y */
export function limb(out: Matrix4, a: Vector3, b: Vector3, len: number, thick: number): Matrix4 {
  dir.subVectors(b, a);
  const l = dir.length() || 1e-4;
  quat.setFromUnitVectors(UP, dir.divideScalar(l));
  mid.addVectors(a, b).multiplyScalar(0.5);
  return out.compose(mid, quat, size.set(thick, l / len, thick));
}

const ab = new Vector3();
const side = new Vector3();
/** two bones from `a` reaching for `t`, bending toward `pole`: gives the elbow, and pulls `t` in if it is too far */
export function reach(a: Vector3, t: Vector3, l1: number, l2: number, pole: Vector3, elbow: Vector3) {
  ab.subVectors(t, a);
  let d = ab.length();
  const max = (l1 + l2) * 0.999;
  if (d > max) {
    ab.multiplyScalar(max / d);
    t.copy(a).add(ab);
    d = max;
  }
  d = Math.max(d, 0.02);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  ab.divideScalar(d);
  side.copy(pole).addScaledVector(ab, -pole.dot(ab));
  if (side.lengthSq() < 1e-6) side.set(0, 0, 1);
  side.normalize();
  elbow.copy(a).addScaledVector(ab, along).addScaledVector(side, out);
}

/* ── the emoji over heads ─────────────────────────────────────────────────────────────── */

export type Bubbles = ReturnType<typeof makeBubbles>;
/** cream speech bubbles that always face the visitor, one instance each: where, which emoji, how big */
export function makeBubbles(emoji: Texture, n: number) {
  const g = new PlaneGeometry(1, 1);
  const at = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  const cell = new InstancedBufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  g.setAttribute("aAt", at);
  g.setAttribute("aCell", cell);
  const m = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uMap: { value: emoji } },
    vertexShader: /* glsl */ `
      attribute vec4 aAt;
      attribute float aCell;
      varying vec2 vUv;
      varying vec2 vCell;
      void main() {
        vUv = uv;
        vCell = vec2(mod(aCell, ${EMOJI_COLS}.0), ${EMOJI_COLS - 1}.0 - floor(aCell / ${EMOJI_COLS}.0));
        vec4 v = viewMatrix * vec4(aAt.xyz, 1.0);
        // the tail points at the head, so it grows from there
        v.xy += (position.xy + vec2(0.0, 0.5)) * aAt.w;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec2 vCell;
      void main() {
        vec2 p = (vUv - vec2(0.5, 0.56)) * 2.0;
        float disc = length(p) - 0.8;
        vec2 q = vUv - vec2(0.5, 0.03);
        float tail = max(abs(q.x) * 1.5 - q.y * 0.7, q.y - 0.22);
        float a = max(1.0 - smoothstep(-0.02, 0.02, disc), 1.0 - smoothstep(0.0, 0.015, tail));
        if (a < 0.02) discard;
        vec2 e = (vUv - vec2(0.5, 0.56)) / 0.62 + 0.5;
        vec4 k = e.x > 0.0 && e.x < 1.0 && e.y > 0.0 && e.y < 1.0 ? texture2D(uMap, (vCell + e) / ${EMOJI_COLS}.0) : vec4(0.0);
        vec3 paper = mix(vec3(0.93, 0.8, 0.62), vec3(0.98, 0.92, 0.82), smoothstep(-0.9, 0.7, p.y));
        paper = mix(paper, vec3(0.85, 0.56, 0.2), smoothstep(-0.075, -0.045, disc) * step(0.2, vUv.y));
        gl_FragColor = vec4(mix(paper, k.rgb, k.a), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new InstancedMesh(g, m, n);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  const id = new Matrix4();
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, id);
  return {
    mesh,
    set(i: number, x: number, y: number, z: number, s: number, c: number) {
      at.setXYZW(i, x, y, z, s);
      cell.setX(i, c);
      at.needsUpdate = true;
      cell.needsUpdate = true;
    },
    dispose() {
      g.dispose();
      m.dispose();
      mesh.dispose();
    },
  };
}
