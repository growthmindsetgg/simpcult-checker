/**
 * What lights up when something can be clicked: a brass frame round a thing on a wall, a ring round
 * a thing on the floor, and the ripple where a tap landed. Three small quads, moved about; nothing
 * is drawn while nothing is pointed at.
 */
import { AdditiveBlending, DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from "three";
import type { Mark } from "./spots";

const VERT = /* glsl */ `
  varying vec2 vP;
  uniform vec2 uSize;
  void main() {
    vP = position.xy * uSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 0.0, 1.0);
  }`;
const TAIL = /* glsl */ `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>`;

function glow(fragment: string) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uSize: { value: new Vector2(1, 1) }, uA: { value: 0 }, uR: { value: 0.4 } },
    vertexShader: VERT,
    fragmentShader: `varying vec2 vP;\nuniform vec2 uSize;\nuniform float uA;\nuniform float uR;\nconst vec3 GOLD = vec3(1.0, 0.74, 0.32);\nvoid main() {\n${fragment}\n${TAIL}\n}`,
  });
}

/** the glow reaches this far past the line, in metres */
const PAD = 0.22;

export function makeMarks() {
  const group = new Group();
  const quad = new PlaneGeometry(1, 1);
  // a frame: a crisp line, a soft glow outside it, and a breath of light inside
  const frame = new Mesh(
    quad,
    glow(/* glsl */ `
      vec2 b = uSize * 0.5 - ${PAD.toFixed(2)};
      vec2 q = abs(vP) - b + 0.04;
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.04;
      float w = max(fwidth(d), 0.004);
      float line = 1.0 - smoothstep(0.012, 0.012 + w * 1.5, abs(d));
      float halo = exp(-abs(d) * 16.0) * (1.0 - smoothstep(0.05, ${PAD.toFixed(2)}, d));
      gl_FragColor = vec4(GOLD * (line * 1.5 + halo * 0.42 + step(d, 0.0) * 0.035) * uA, 1.0);`),
  );
  const ringShader = /* glsl */ `
      float d = abs(length(vP) - uR);
      float w = max(fwidth(d), 0.004);
      float line = 1.0 - smoothstep(0.014, 0.014 + w * 1.5, d);
      gl_FragColor = vec4(GOLD * (line * 1.4 + exp(-d * 13.0) * (1.0 - smoothstep(0.05, ${PAD.toFixed(2)}, d)) * 0.5) * uA, 1.0);`;
  const ring = new Mesh(quad, glow(ringShader));
  const tap = new Mesh(quad, glow(ringShader));
  ring.rotation.x = tap.rotation.x = -Math.PI / 2;
  for (const m of [frame, ring, tap]) {
    m.visible = false;
    m.frustumCulled = false;
    m.renderOrder = 9;
    group.add(m);
  }
  let on: Mark | null = null;
  let a = 0;
  let tapT = 0;
  const u = (m: Mesh) => (m.material as ShaderMaterial).uniforms;
  return {
    group,
    /** what to light, or null; called every frame, since some of them walk */
    set(m: Mark | null) {
      if (m !== on && m) a = Math.min(a, 0.35);
      on = m;
    },
    /** a tap on the floor that will be walked to */
    tap(x: number, z: number) {
      tap.position.set(x, 0.022, z);
      tapT = 1;
    },
    update(dt: number) {
      a += ((on ? 1 : 0) - a) * (1 - Math.exp(-dt * 14));
      frame.visible = on?.kind === "rect";
      ring.visible = on?.kind === "ring";
      if (on?.kind === "rect") {
        frame.position.set(on.x, on.y, on.z);
        frame.rotation.y = on.ry;
        u(frame).uSize.value.set(on.w + PAD * 2, on.h + PAD * 2);
        u(frame).uA.value = a;
      } else if (on) {
        ring.position.set(on.x, 0.02, on.z);
        u(ring).uSize.value.setScalar((on.r + PAD) * 2);
        u(ring).uR.value = on.r;
        u(ring).uA.value = a;
      }
      if (tapT > 0) {
        tapT = Math.max(0, tapT - dt * 1.4);
        const k = 1 - tapT;
        const r = 0.12 + 0.3 * (1 - (1 - k) * (1 - k));
        u(tap).uSize.value.setScalar((r + PAD) * 2);
        u(tap).uR.value = r;
        u(tap).uA.value = tapT;
      }
      tap.visible = tapT > 0;
    },
    dispose() {
      quad.dispose();
      for (const m of [frame, ring, tap]) (m.material as ShaderMaterial).dispose();
    },
  };
}
