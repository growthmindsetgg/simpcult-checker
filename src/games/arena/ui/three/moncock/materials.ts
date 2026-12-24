/**
 * Materials for the pit. Everything is PBR and reads the pit's own studio environment
 * (env.ts), bound per material so envMapIntensity counts.
 *
 * `shine()` patches a standard/physical material with:
 *  - a cap on direct specular, so a lacquered glove or a brass rail facing the lamp glints
 *    without crossing the bloom threshold (2.8); only neon and the win burst bloom;
 *  - optionally a fresnel rim (the gold "you backed this one" edge) and a flat flash (the
 *    white pop on a hit), both uniforms shared by every material of one fighter.
 */
import { Color, LinearSRGBColorSpace, SRGBColorSpace, MeshPhysicalMaterial, MeshStandardMaterial } from "three";

export type FighterFx = { uRim: { value: Color }; uFlash: { value: number } };
export const fighterFx = (): FighterFx => ({ uRim: { value: new Color(0, 0, 0) }, uFlash: { value: 0 } });

export function shine<M extends MeshStandardMaterial>(m: M, cap = 0.9, fx?: FighterFx): M {
  const c = cap.toFixed(2);
  m.onBeforeCompile = (shader) => {
    let fs = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${c}));`,
    );
    if (fx) {
      shader.uniforms.uRim = fx.uRim;
      shader.uniforms.uFlash = fx.uFlash;
      fs = "uniform vec3 uRim;\nuniform float uFlash;\n" + fs;
      fs = fs.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float fr = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          totalEmissiveRadiance += uRim * (fr * fr * fr) + vec3(1.0, 0.86, 0.96) * uFlash * (0.45 + 1.6 * fr * fr);
        }`,
      );
    }
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `moncock-shine-${c}-${fx ? 1 : 0}`;
  return m;
}

/** linear brass F0 (3d-metal-material) */
export const brassF0 = (tint = 1) => new Color().setRGB(0.89 * tint, 0.72 * tint, 0.36 * tint, LinearSRGBColorSpace);

export function brass(roughness = 0.14, tint = 1) {
  const m = shine(new MeshPhysicalMaterial({ color: brassF0(tint), metalness: 1, roughness, clearcoat: 0.4, clearcoatRoughness: 0.08 }), 0.85);
  m.envMapIntensity = 1.15;
  return m;
}

/** neon tube core: unlit HDR, well over the bloom threshold */
export function neonColor(hex: string, power: number) {
  return new Color(hex).multiplyScalar(power);
}

/** shift a colour toward another in linear space */
export function mix(a: string | Color, b: string | Color, t: number) {
  return new Color(a).lerp(new Color(b), t);
}

const HSL = { h: 0, s: 0, l: 0 };
/** shift a colour in HSL (a look's plumage shift): hue in degrees, a lightness delta, a saturation multiplier */
export function shiftHsl(c: Color, { hue, light, sat }: { hue: number; light: number; sat: number }) {
  // in sRGB, so a lightness step looks the same on a dark bird as on a light one
  c.getHSL(HSL, SRGBColorSpace);
  c.setHSL((HSL.h + hue / 360 + 1) % 1, Math.min(1, HSL.s * sat), Math.min(0.85, Math.max(0.1, HSL.l + light)), SRGBColorSpace);
  return c;
}
