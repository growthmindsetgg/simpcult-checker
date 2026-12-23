/**
 * Chog Fight materials. Fur is velvet (physical sheen over a fibre micro-normal, with the art's
 * light-rim-to-deep-violet gradient baked into vertex colours); the gloves and belt are lacquer
 * (clear coat); the posts and trims are true brass (metalness 1, brass F0); the eyes are glossy
 * black with a clear coat that mirrors the room. Direct specular is capped under the bloom
 * threshold (as the room's brass does), so only the neon, the hit flashes and the win sparkle bloom.
 */
import { Color, DoubleSide, LinearSRGBColorSpace, SRGBColorSpace, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Vector2, type Texture } from "three";
import { CHOG, CHOG_VIOLET } from "./palette";

/**
 * How much of the room's studio environment each material mirrors. The stage's environment is a
 * bright studio (good for brass and eyes); velvet and fur take only a little of it, so the room
 * stays dark and the spot does the lighting. Bound per material by ChogWorld.bindEnv.
 */
export const envLevel = <M extends MeshStandardMaterial>(m: M, level: number): M => {
  m.userData.env = level;
  return m;
};

/** cap the punctual-light specular (base + clear coat) so a glint gleams without blooming */
export function capSpec<M extends MeshStandardMaterial>(m: M, cap = 0.9): M {
  const c = cap.toFixed(2);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(${c}));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect = min(clearcoatSpecularDirect, max(vec3(${c}) - reflectedLight.directSpecular, vec3(0.0)));
      #endif`,
    );
  };
  m.customProgramCacheKey = () => `chog-cap-${c}`;
  return m;
}

/** a fighter's accent pushed a little richer, so pastel gear still reads as lacquer, not chalk */
export function gearColor(hex: string, out = new Color()): Color {
  out.set(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  if (hsl.s > 0.12) out.setHSL(hsl.h, Math.min(1, hsl.s * 1.15 + 0.08), hsl.l * 0.74);
  else out.setHSL(hsl.h, hsl.s, hsl.l * 0.86);
  return out;
}

/**
 * Chog's coat: the official violet as short dense fur, not vinyl. A strong fibre normal and a
 * magenta velvet sheen at grazing angles carry it; only a thin, rough clear coat is left, so the
 * rim still catches the light without the toy gloss.
 */
export function furMaterial(normalMap: Texture) {
  const m = new MeshPhysicalMaterial({
    color: CHOG_VIOLET,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
    sheen: 1,
    sheenRoughness: 0.42,
    sheenColor: new Color("#c46bff"),
    clearcoat: 0.22,
    clearcoatRoughness: 0.38,
    normalMap,
    normalScale: new Vector2(0.42, 0.42),
  });
  return envLevel(capSpec(m, 1.2), 0.42);
}

/**
 * The fur colour from a fighter's `colors.body` and its look: always Chog's own violet, nudged
 * toward the fighter's shade, then shifted by the look's hue / lightness / saturation so two chogs
 * on stage are told apart at a glance and both are still unmistakably Chog.
 */
export function tintFur(m: MeshPhysicalMaterial, body: string, shift?: { hue: number; light: number; sat: number }) {
  m.color.set(CHOG_VIOLET).lerp(new Color(body), 0.35);
  if (shift) shiftHsl(m.color, shift);
  // the art's violet runs from a light magenta rim to deep blue-violet: lift the sheen toward magenta
  m.sheenColor.set(body).lerp(new Color("#e07bff"), 0.65);
  if (shift) shiftHsl(m.sheenColor, { hue: shift.hue, light: shift.light * 0.6, sat: shift.sat });
}

const HSL = { h: 0, s: 0, l: 0 };
/** shift a colour in HSL: hue in degrees, a lightness delta, a saturation multiplier */
export function shiftHsl(c: Color, { hue, light, sat }: { hue: number; light: number; sat: number }) {
  // in sRGB, so a lightness step looks the same on a dark bird as on a light one
  c.getHSL(HSL, SRGBColorSpace);
  c.setHSL((HSL.h + hue / 360 + 1) % 1, Math.min(1, HSL.s * sat), Math.min(0.9, Math.max(0.12, HSL.l + light)), SRGBColorSpace);
  return c;
}

export const pinkMaterial = () =>
  envLevel(capSpec(
    new MeshPhysicalMaterial({ color: CHOG.pink, roughness: 0.48, sheen: 0.8, sheenRoughness: 0.35, sheenColor: new Color("#ffd0ec"), clearcoat: 0.25, clearcoatRoughness: 0.4 }),
    0.9,
  ), 0.4);

/** the cream of the face mask, for the 3D lids over the eyes (matches the painted mask) */
export const creamMaterial = () =>
  envLevel(new MeshPhysicalMaterial({ color: CHOG.cream, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.3, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new Color("#fff4dc") }), 0.3);

/** the white of the eye: glossy, a touch warm, clear-coated so it mirrors the room like the pupil */
export const scleraMaterial = () => envLevel(capSpec(new MeshPhysicalMaterial({ color: "#f3efe6", roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }), 1.2), 0.6);

/** waxed cotton laces on the gloves */
export const laceMaterial = () => envLevel(new MeshPhysicalMaterial({ color: "#f4efe6", roughness: 0.7, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new Color("#ffffff") }), 0.3);

export const glossPinkMaterial = () => envLevel(capSpec(new MeshPhysicalMaterial({ color: CHOG.pink, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 }), 1.4), 0.7);

export const lacquerMaterial = (color = "#f472b6") =>
  envLevel(capSpec(new MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, sheen: 0 }), 1.5), 0.75);

export const satinMaterial = (color = "#f472b6") =>
  envLevel(capSpec(new MeshPhysicalMaterial({ color, roughness: 0.36, clearcoat: 0.7, clearcoatRoughness: 0.18, sheen: 0.6, sheenRoughness: 0.3, sheenColor: new Color("#ffffff") }), 1.1), 0.6);

/**
 * A fighter's printed cloth (rig.ts makes both as satin): the jersey is a matte performance knit, the
 * shorts a softer satin. No lacquer coat on either (it drew a hard white streak down the prints and is
 * a pass of shading saved), and a fine weave in the normals (`knit`, `satin`: textures.ts weaveNormals).
 */
export function clothFinish(jersey: MeshPhysicalMaterial, shorts: MeshPhysicalMaterial, weave: { knit: Texture; satin: Texture } | null) {
  for (const [m, rough, sheen, env, map, bump] of [
    [jersey, 0.66, 0.35, 0.3, weave?.knit, 0.5],
    [shorts, 0.46, 0.6, 0.42, weave?.satin, 0.3],
  ] as const) {
    m.clearcoat = 0;
    m.roughness = rough;
    m.sheen = sheen;
    m.sheenRoughness = 0.45;
    if (map) {
      m.normalMap = map;
      m.normalScale.set(bump, bump);
    }
    envLevel(m, env);
    m.needsUpdate = true;
  }
}

/** glossy black eye: the clear coat mirrors the room's studio, the cap keeps the key glint under bloom */
export const eyeMaterial = () => envLevel(capSpec(new MeshPhysicalMaterial({ color: CHOG.eye, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.45 }), 2.2), 1.1);

/** the painted catchlight sits on top of the real reflection; bright, but under the bloom threshold */
export const glintMaterial = () => new MeshBasicMaterial({ color: new Color().setRGB(1.9, 1.9, 2.0, LinearSRGBColorSpace) });

export const brassF0 = (tint = 1) => new Color().setRGB(0.89 * tint, 0.72 * tint, 0.36 * tint, LinearSRGBColorSpace);
export const brassMaterial = (roughness = 0.2, tint = 1) => envLevel(capSpec(new MeshStandardMaterial({ color: brassF0(tint), metalness: 1, roughness }), 1.3), 1.0);

export function faceMaterial(map: Texture) {
  return envLevel(new MeshPhysicalMaterial({
    map,
    alphaTest: 0.5,
    roughness: 0.5,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
    sheen: 0.5,
    sheenRoughness: 0.5,
    sheenColor: new Color("#fff4dc"),
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }), 0.3);
}

export const velvetMaterial = (color: string, sheenColor = "#c24a8e") =>
  envLevel(new MeshPhysicalMaterial({ color, roughness: 0.85, sheen: 1, sheenRoughness: 0.5, sheenColor: new Color(sheenColor), side: DoubleSide }), 0.15);

/** an unlit HDR emitter (neon, sparkle): linear values above the bloom threshold make it glow */
export const hdr = (r: number, g: number, b: number) => new Color().setRGB(r, g, b, LinearSRGBColorSpace);
