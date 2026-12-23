/**
 * The little burst over a tapped fan: hearts, Molandak faces, spines and confetti popping up out of
 * the crowd and drifting down. One Points mesh (one draw call, and only while something is in the
 * air), every sprite's path a function of its slot's age, so there is nothing to step.
 *
 * Slots 0..TAPS-1 follow the taps (taps.ts); the rest are the show's own (the winner's section on
 * the result), set by the caller. Reduced motion: no burst at all (the fans' change of pose is the
 * answer to a tap).
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, Points, SRGBColorSpace, ShaderMaterial, Vector4 } from "three";
import { HEART_PATH } from "@/lib/brand/marks";
import { DAK, drawDakFace } from "./dakArt";
import { prng } from "./crowd";
import { TAPS, type Taps } from "./taps";

/** bursts the show can set off itself */
export const SHOW_BURSTS = 3;
const SLOTS = TAPS + SHOW_BURSTS;
/** how long a burst is in the air (s) */
export const PUFF_LIFE = 1.7;

/** the four sprites: a heart, the face, a gold spine, a scrap of confetti */
function sprites(): CanvasTexture {
  const S = 64;
  const c = document.createElement("canvas");
  c.width = S * 4;
  c.height = S;
  const ctx = c.getContext("2d")!;
  ctx.save();
  ctx.translate(6, 9);
  ctx.scale(52 / 16, 52 / 16);
  ctx.fillStyle = "#ff4fa3";
  ctx.fill(new Path2D(HEART_PATH));
  ctx.restore();
  drawDakFace(ctx, S + 1, 1, S - 2, S - 2, { body: "#a57bd6", spine: "#5a2a8c" });
  ctx.fillStyle = DAK.gold;
  ctx.beginPath();
  ctx.moveTo(2 * S + 32, 3);
  ctx.lineTo(2 * S + 45, 58);
  ctx.lineTo(2 * S + 19, 58);
  ctx.fill();
  ctx.fillStyle = "#e9d8ff";
  ctx.beginPath();
  ctx.roundRect(3 * S + 16, 10, 32, 44, 5);
  ctx.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.premultiplyAlpha = true;
  return t;
}

export class Puffs {
  readonly points: Points;
  private mat: ShaderMaterial;
  private geo: BufferGeometry;
  private map: CanvasTexture;
  private at: Vector4[];

  constructor(perSlot: number) {
    const n = perSlot * SLOTS;
    const r = prng(9041);
    const seed = new Float32Array(n * 4);
    const slot = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      seed.set([r(), r(), r(), r()], i * 4);
      // mostly confetti and spines, a few hearts, one or two faces
      const k = i % perSlot;
      slot.set([Math.floor(i / perSlot), k < 2 ? 1 : k < 2 + perSlot * 0.25 ? 0 : k % 2 ? 2 : 3], i * 2);
    }
    this.geo = new BufferGeometry();
    this.geo.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
    this.geo.setAttribute("aSeed", new BufferAttribute(seed, 4));
    this.geo.setAttribute("aSlot", new BufferAttribute(slot, 2));
    this.map = sprites();
    this.at = Array.from({ length: SLOTS }, () => new Vector4(0, 0, 0, -1));
    this.mat = new ShaderMaterial({
      uniforms: { uMap: { value: this.map }, uAt: { value: this.at }, uScale: { value: 500 }, uMin: { value: 14 } },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; attribute vec2 aSlot;
        uniform vec4 uAt[${SLOTS}]; uniform float uScale; uniform float uMin;
        varying float vKind; varying float vA; varying float vTurn;
        void main() {
          vec4 s = uAt[int(aSlot.x + 0.5)];
          float t = s.w - aSeed.w * 0.16;
          float life = t / ${PUFF_LIFE.toFixed(2)};
          vKind = aSlot.y;
          vA = s.w < 0.0 || t < 0.0 || life > 1.0 ? 0.0 : 1.0 - smoothstep(0.72, 1.0, life);
          // hearts and faces float up; spines and confetti are thrown and fall
          float th = aSeed.x * 6.2832;
          float throwing = vKind > 1.5 ? 1.0 : 0.0;
          float away = mix(0.4 + 0.65 * aSeed.y, 0.7 + 1.25 * aSeed.y, throwing);
          float ease = 1.0 - exp(-max(t, 0.0) * 4.6);
          float up = mix(0.3 + 0.8 * aSeed.z, 0.6 + 0.8 * aSeed.z, throwing);
          vec3 p = s.xyz + vec3(cos(th) * away * ease, up * ease - throwing * 0.42 * t * t, sin(th) * away * ease * 0.7);
          p.x += 0.05 * sin(t * 5.0 + th);
          vTurn = throwing * (t * (2.0 + 5.0 * aSeed.y) + th) + (1.0 - throwing) * 0.35 * sin(t * 4.0 + th);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = vA > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
          float size = vKind < 0.5 ? 0.22 : vKind < 1.5 ? 0.36 : 0.13;
          gl_PointSize = max(uMin * (vKind < 0.5 ? 0.9 : vKind < 1.5 ? 1.5 : 0.55), size * uScale / max(0.1, -mv.z)) * smoothstep(0.0, 0.12, t);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; varying float vKind; varying float vA; varying float vTurn;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float c = cos(vTurn), s = sin(vTurn);
          q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
          if (max(abs(q.x), abs(q.y)) > 0.5) discard;
          vec4 t = texture2D(uMap, vec2((floor(vKind + 0.5) + 0.5 + q.x * 0.98) / 4.0, 0.5 - q.y)) * vA;
          if (t.a < 0.02) discard;
          gl_FragColor = t;
          #include <colorspace_fragment>
        }`,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    });
    this.points = new Points(this.geo, this.mat);
    this.points.name = "crowd-puffs";
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
    this.points.visible = false;
  }

  /** one frame: the taps' bursts at `t` (s), the show's own (age in s, −1: none), and px per metre at 1 m */
  update(taps: Taps, t: number, show: readonly { x: number; y: number; z: number; age: number }[], pxScale: number, minPx: number, off: boolean) {
    let live = false;
    for (let i = 0; i < SLOTS; i++) {
      const v = this.at[i];
      if (i < TAPS) {
        const s = taps.slots[i];
        v.set(s.x, s.y + 0.85, s.z, taps.age(i, t));
      } else {
        const b = show[i - TAPS];
        if (b) v.set(b.x, b.y, b.z, b.age);
        else v.w = -1;
      }
      if (off || v.w > PUFF_LIFE + 0.2) v.w = -1;
      if (v.w >= 0) live = true;
    }
    this.mat.uniforms.uScale.value = pxScale;
    this.mat.uniforms.uMin.value = minPx;
    this.points.visible = live;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.map.dispose();
  }
}
