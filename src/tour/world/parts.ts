/**
 * What the people and the animals share: two bones that reach for a point, and the emoji that
 * float over heads.
 */
import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, type Texture, Vector3 } from "three";
import { EMOJI_COLS } from "./textures";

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
