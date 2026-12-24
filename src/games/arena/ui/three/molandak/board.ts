/**
 * The Derby's LED boards: news and adverts, one line at a time (lib/billboard/rotation.ts). The big
 * one hangs on the back of the tote, for the back straight and the shot over the course; the
 * starting gate carries a strip across its crown while people bet and load; and three panels in the
 * enclosure's fence run behind the field up the home straight.
 *
 * One canvas for all of them, with the line showing and the next one side by side, painted only when
 * a line changes: the change itself is a wipe in the shader. Adverts and news say nothing about the
 * race, and the boards only read the clock.
 */
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, ShaderMaterial } from "three";
import { FACES, LED, paintFace, type Face } from "@/lib/billboard/paint";
import { Rotation } from "@/lib/billboard/rotation";
import { newsNow } from "@/lib/news/client";
import type { NewsItem } from "@/lib/news/types";
import { onFaces } from "../crowd/faces";

/** one side of the canvas: the big board's face over the strip's */
const SIDE = { w: FACES.board.w, h: FACES.board.h + FACES.strip.h };
const TOP: Record<Face, number> = { board: 0, strip: FACES.board.h };
/** LED dots across and down */
const DOTS: Record<Face, [number, number]> = { board: [256, 64], strip: [320, 40] };

const vertexShader = /* glsl */ `
  attribute vec4 cell;
  attribute vec2 dots;
  varying vec2 vUv;
  varying vec4 vCell;
  varying vec2 vDots;
  void main() {
    vUv = uv;
    vCell = cell;
    vDots = dots;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  uniform float front;
  uniform float wipe;
  varying vec2 vUv;
  varying vec4 vCell;
  varying vec2 vDots;
  vec3 side(float s) {
    return texture2D(map, vec2(vCell.x + vUv.x * vCell.z + s * 0.5, vCell.y + vUv.y * vCell.w)).rgb;
  }
  void main() {
    // the new line drops in column by column, left to right, behind a bright edge
    vec3 a = side(1.0 - front);
    vec3 b = side(front);
    float col = floor(vUv.x * 40.0) / 40.0;
    float t = clamp((wipe - col * 0.7) / 0.3, 0.0, 1.0);
    float edge = 1.0 - t * 1.04;
    vec3 c = mix(a, b, step(edge, vUv.y));
    float moving = step(0.001, t) * step(t, 0.999);
    c += vec3(1.0, 0.72, 0.3) * moving * (1.0 - smoothstep(0.0, 0.09, abs(vUv.y - edge))) * 0.6;
    // the dots, only where there are pixels enough to draw them
    vec2 g = vUv * vDots;
    vec2 w = fwidth(g);
    float near = 1.0 - smoothstep(0.22, 0.5, max(w.x, w.y));
    vec2 q = fract(g) - 0.5;
    float dot_ = 1.0 - smoothstep(0.3, 0.52, length(q));
    c *= mix(1.0, 0.5 + 0.72 * dot_, near);
    gl_FragColor = vec4(c * 1.12, 1.0);
    #include <colorspace_fragment>
  }
`;

/** a flat LED face: its lower left corner as read, the way it runs, and its size */
export type LedFace = { face: Face; at: readonly [number, number, number]; along: readonly [number, number]; w: number; h: number };

/** the faces, merged: position, UV, and which part of the canvas each shows */
export function ledGeometry(faces: readonly LedFace[]): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const cell: number[] = [];
  const dots: number[] = [];
  const idx: number[] = [];
  for (const f of faces) {
    const o = pos.length / 3;
    const h = FACES[f.face].h / SIDE.h;
    const y = 1 - TOP[f.face] / SIDE.h - h;
    for (const [i, j] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      pos.push(f.at[0] + f.along[0] * f.w * i, f.at[1] + f.h * j, f.at[2] + f.along[1] * f.w * i);
      uv.push(i, j);
      cell.push(0, y, 0.5, h);
      dots.push(...DOTS[f.face]);
    }
    idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setAttribute("cell", new Float32BufferAttribute(cell, 4));
  g.setAttribute("dots", new Float32BufferAttribute(dots, 2));
  g.setIndex(idx);
  return g;
}

export class LedBoard {
  readonly mat: ShaderMaterial;
  private map: CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private turns = new Rotation<NewsItem>();
  private stop: () => void;

  constructor(constrained: boolean) {
    const k = constrained ? 0.75 : 1;
    const c = document.createElement("canvas");
    c.width = SIDE.w * 2 * k;
    c.height = SIDE.h * k;
    this.ctx = c.getContext("2d")!;
    this.ctx.scale(k, k);
    this.ctx.fillStyle = LED.off;
    this.ctx.fillRect(0, 0, SIDE.w * 2, SIDE.h);
    this.map = new CanvasTexture(c);
    this.map.colorSpace = SRGBColorSpace;
    this.map.minFilter = LinearMipmapLinearFilter;
    this.map.magFilter = LinearFilter;
    this.map.anisotropy = 8;
    this.mat = new ShaderMaterial({ vertexShader, fragmentShader, uniforms: { map: { value: this.map }, front: { value: 0 }, wipe: { value: 1 } }, toneMapped: false });
    this.stop = onFaces(() => this.turns.repaint());
  }

  /** once a frame. `hold`: no change now (the photo finish is on) */
  update(hold: boolean, reduced: boolean) {
    const t = this.turns.step(Date.now(), newsNow(), hold, reduced);
    for (const { side, item } of t.paint) {
      for (const f of ["board", "strip"] as const) paintFace(this.ctx, f, item, side * SIDE.w, TOP[f]);
      this.map.needsUpdate = true;
    }
    this.mat.uniforms.front.value = t.front;
    this.mat.uniforms.wipe.value = t.wipe;
  }

  dispose() {
    this.stop();
    this.map.dispose();
    this.mat.dispose();
  }
}
