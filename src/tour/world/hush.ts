/**
 * The house lights of the home page's rooms. At the machines, where the page opens, they are out:
 * a pool of light on Keone's machine, the neon on its curtain, and the rest of the hall in plum
 * shadow, as in the still picture the page starts with. On the way anywhere else they come up.
 *
 * It is a few lines at the end of every material's own shader, by where in the room the thing is.
 * With the lights up they change nothing. The tour itself (Scene.tsx) never asks for any of this.
 */
import { AdditiveBlending, type Material, type Mesh, type Object3D, type PerspectiveCamera, ShaderMaterial } from "three";
import type { V3 } from "./kit";

const f = (n: number) => n.toFixed(3);
const v3 = (p: V3) => `vec3(${p.map(f).join(", ")})`;

/**
 * `lamp`: it shines by itself, so away from the pool it is switched off; the rest just gets less
 * light. `air`: it is added to what is behind it (haze, a beam), so switched off means nothing.
 */
const lines = (lamp: boolean, air: boolean, pool: V3, neon: V3) => /* glsl */ `
  if (uHush > 0.0) {
    vec3 rAt = vec3(vRoom.x, abs(vRoom.y), vRoom.z);
    vec3 rOff = rAt - ${v3(pool)};
    float rFar = length(rOff);
    ${
      lamp
        ? "vec3 rLight = vec3(mix(0.02, 1.0, 1.0 - smoothstep(0.58, 0.64, length(rOff.xz * vec2(1.0, 0.6)))));"
        : /* glsl */ `
    float rPool = 1.0 - smoothstep(0.5, 1.1, length(rOff * vec3(1.25, 0.5, 0.8)));
    // the sign lights its curtain, and hardly what stands in front of it
    vec3 rSign = rAt - ${v3(neon)};
    float rNeon = (1.0 - smoothstep(0.2, 2.6, length(rSign))) * (1.0 - 0.85 * smoothstep(-0.2, 0.1, rSign.z));
    vec3 rLight = vec3(0.13, 0.06, 0.17) + vec3(0.87, 0.94, 0.83) * rPool + vec3(0.8, 0.35, 0.6) * rNeon * (1.0 - rPool);`
    }
    vec3 rCol = gl_FragColor.rgb * rLight;
    // the far end of the hall is one quiet colour
    rCol = mix(rCol, ${air ? "vec3(0.0)" : "vec3(0.022, 0.006, 0.06)"}, ${lamp ? "smoothstep(1.5, 4.0, rFar)" : "0.9 * smoothstep(2.4, 6.5, rFar)"});
    gl_FragColor.rgb = mix(gl_FragColor.rgb, rCol, uHush);
  }`;

export type Hush = ReturnType<typeof makeHush>;

/**
 * `pool` is the middle of the light on the floor, `neon` the sign's. `lamps` are the materials that
 * shine by themselves. To be made before the programs are (warm.ts).
 */
export function makeHush(root: Object3D, camera: PerspectiveCamera, lamps: readonly Material[], pool: V3, neon: V3) {
  const hush = { value: 0 };
  // the camera's own matrix, not a copy: always this frame's
  const eye = { value: camera.matrixWorld };
  const seen = new Set<Material>();
  root.traverse((o) => {
    const m = (o as Mesh).material;
    if (m) for (const one of Array.isArray(m) ? m : [m]) seen.add(one);
  });
  for (const m of seen) {
    const air = m.blending === AdditiveBlending;
    const lamp = air || lamps.includes(m);
    const own = m instanceof ShaderMaterial;
    const was = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = (s, gl) => {
      was.call(m, s, gl);
      s.uniforms.uHush = hush;
      s.uniforms.uEye = eye;
      s.vertexShader = `varying vec3 vRoom;\nuniform mat4 uEye;\n${
        own ? s.vertexShader.replace(/\}\s*$/, "vRoom = (modelMatrix * vec4(position, 1.0)).xyz; }") : s.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n  vRoom = (uEye * mvPosition).xyz;")
      }`;
      s.fragmentShader = `varying vec3 vRoom;\nuniform float uHush;\n${s.fragmentShader.replace("#include <tonemapping_fragment>", `${lines(lamp, air, pool, neon)}\n  #include <tonemapping_fragment>`)}`;
    };
    m.customProgramCacheKey = () => `hush-${air ? 2 : lamp ? 1 : 0}-${key}`;
  }
  return hush;
}
