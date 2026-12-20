/**
 * Chog Fight's ring branding (v0.6): printed sleeves on the top and middle ropes of the three roped
 * sides reading "MONAD × SIMPCULT". Each sleeve carries the lockup twice round it (the ring side and
 * the outside, each the right way up and round for whoever looks at it). The canvas carries the
 * lockup too, the biggest surface the main camera sees (chog/textures.ts matTexture). (No apron
 * banner: no camera frames the apron's front.) Marks only from src/lib/brand/marks.ts.
 *
 * Cost: 1 draw call (the sleeves merged), one 1024×256 canvas (half that on constrained devices). Geometry follows the ropes as chog/set.ts builds them (chog/ropes.ts
 * RING, ROPE: the line, the sag).
 *
 * Tuning: RING_BRAND (which ropes, how far along, the sleeve's radius, the canvas).
 */
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, type Material, type Texture } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BRAND, drawMonadMark, drawTextPrint } from "../../../../../lib/brand/marks";
import { ROPE, ropeY } from "./ropes";

export const RING_BRAND = {
  /** the ropes sleeved (RING.ropes indices: 1 middle, 2 top) */
  ropes: [1, 2] as const,
  /**
   * The back sleeves run |x| < back (m), clear of the walk-in hop at x ±1.08 (chog/entrance.ts STEPS:
   * a body spans about ±0.2 round it); the side sleeves run z in [sideFrom, sideTo], clear of the
   * cornerman's hop near z -1.14 (chog/ringside.ts CREW) and the front posts' pads.
   */
  back: 0.8,
  sideFrom: -0.8,
  sideTo: 1.2,
  /** the sleeve's radius (the rope's is ROPE.r 0.02); a fighter's torso clamp still clears it (world.ts OFF_ROPES) */
  r: 0.034,
  /** the rope canvas: width (px; constrained halves it), height = width / aspect (each face, the ring side and the outside, is half of it) */
  texW: 1024,
  aspect: 4,
} as const;

/**
 * Metres of sleeve per lockup, so the canvas's texels land square on the rope: the canvas's width
 * runs along one lockup, its half-height round half the sleeve (π r).
 */
const LOCKUP_M = RING_BRAND.aspect * 2 * Math.PI * RING_BRAND.r;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A sleeve along a rope: `p(s)` the rope's centre at s (0..1 along the sleeve, in the order the text
 * reads from inside the ring), `side` the horizontal unit vector toward the ring. v runs round it: the
 * ring-side face is v 0..0.5 (centred 0.25), the outside 0.5..1; u counts lockups along it.
 */
function sleeve(p: (s: number) => [number, number, number], len: number, side: [number, number], n = 48, m = 16) {
  // a whole number of lockups along it (stretched a little to fit)
  const reps = Math.max(1, Math.round(len / LOCKUP_M));
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const [cx, cy, cz] = p(s);
    for (let j = 0; j <= m; j++) {
      const v = j / m;
      // v 0 bottom, 0.25 the ring side, 0.5 top, 0.75 the outside
      const th = v * Math.PI * 2 - Math.PI / 2;
      const h = Math.cos(th);
      const up = Math.sin(th);
      pos.push(cx + RING_BRAND.r * h * side[0], cy + RING_BRAND.r * up, cz + RING_BRAND.r * h * side[1]);
      uv.push(s * reps, v);
    }
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = i * (m + 1) + j;
      const b = a + m + 1;
      // counter-clockwise seen from outside the sleeve
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** the lockup's width at height h (brandLockup) */
export const lockupWidth = (h: number) => 6.4 * h;

/**
 * The "MONAD × SIMPCULT" lockup, centred on (cx, cy), h tall (lockupWidth(h) wide): the MONAD badge
 * (drawMonadMark, the placeholder), a pink ×, SIMPCULT in `text`. Used on the ropes and the canvas
 * (chog/textures.ts matTexture).
 */
export function brandLockup(c: CanvasRenderingContext2D, cx: number, cy: number, h: number, text = "#ffffff") {
  const w = lockupWidth(h);
  const x = cx - w / 2;
  const bw = 2.4 * h;
  drawMonadMark(c, x, cy - h / 2, bw, h);
  c.save();
  c.fillStyle = BRAND.simpPink;
  c.font = `800 ${h * 0.7}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("×", x + bw + 0.33 * h, cy + h * 0.02);
  c.restore();
  drawTextPrint(c, "SIMPCULT", x + bw + 0.66 * h, cy - h / 2, 3.34 * h, h, text, 900);
}

function ropeCanvas(w: number): { canvas: HTMLCanvasElement; tex: CanvasTexture } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = w / RING_BRAND.aspect;
  const c = canvas.getContext("2d")!;
  const H = canvas.height;
  c.fillStyle = "#1a0d22";
  c.fillRect(0, 0, w, H);
  // pink piping along both edges of each face (the sleeve's top and bottom)
  c.fillStyle = BRAND.simpPink;
  const pipe = Math.max(2, H * 0.025);
  for (const y of [0, H / 2 - pipe, H / 2, H - pipe]) c.fillRect(0, y, w, pipe);
  // each face's lockup fills its middle (the part that faces the viewer)
  const h = (H / 2) * 0.74;
  // the ring side (v 0..0.5: the canvas's lower half, upright)
  brandLockup(c, w / 2, (3 * H) / 4, h);
  // the outside (the canvas's upper half), turned round so it reads from out there
  c.save();
  c.translate(w / 2, H / 4);
  c.rotate(Math.PI);
  brandLockup(c, 0, 0, h);
  c.restore();
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.anisotropy = 4;
  return { canvas, tex };
}

/** the sleeves as one group (1 mesh), and what to dispose */
export function ringBrand(constrained: boolean): { group: Group; geos: BufferGeometry[]; mats: Material[]; texs: Texture[] } {
  const L = ROPE.line;
  const B = RING_BRAND.back;
  const z0 = RING_BRAND.sideFrom;
  const z1 = RING_BRAND.sideTo;
  const parts: BufferGeometry[] = [];
  for (const i of RING_BRAND.ropes) {
    // the back ropes (along x at z = -L), read left to right from inside: x rising; the ring side is +z
    parts.push(sleeve((s) => [lerp(-B, B, s), ropeY(i, lerp(-B, B, s)), -L], 2 * B, [0, 1]));
    // the left ropes (x = -L, ring side +x): read from inside, the text runs front to back (z falling)
    parts.push(sleeve((s) => [-L, ropeY(i, lerp(z1, z0, s)), lerp(z1, z0, s)], z1 - z0, [1, 0]));
    // the right ropes (x = +L, ring side -x): back to front (z rising)
    parts.push(sleeve((s) => [L, ropeY(i, lerp(z0, z1, s)), lerp(z0, z1, s)], z1 - z0, [-1, 0]));
  }
  const geo = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  const w = constrained ? RING_BRAND.texW / 2 : RING_BRAND.texW;
  const rc = ropeCanvas(w);
  const ropeMat = new MeshStandardMaterial({ map: rc.tex, roughness: 0.55, metalness: 0.05 });
  const sleeves = new Mesh(geo, ropeMat);
  const group = new Group();
  group.add(sleeves);
  return { group, geos: [geo], mats: [ropeMat], texs: [rc.tex] };
}
