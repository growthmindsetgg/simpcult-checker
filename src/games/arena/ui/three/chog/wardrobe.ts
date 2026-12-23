/**
 * Chog Fight's fight kit in three.js: the pieces chog/outfit.ts chooses between, built once per
 * stage (ChogKit holds them, both fighters share them), and the painter for each fighter's
 * shorts/singlet texture (one small canvas per fighter, redrawn only when its kit changes).
 *
 * The prints are laid out in millimetres of cloth (`clothPrint`), so lettering keeps its shape on
 * every cut; rolled hems, piping and the singlet's straps are modelled, merged into the piece they
 * edge. Everything is procedural (lathes, tubes, ellipsoids, a canvas): no downloads. A fighter shows
 * one body piece (trunks, shorts, tights or singlet) instead of the old trunks + hem + belt +
 * buckle, so the kit costs no more draw calls than before:
 *
 *   trunks           1 (the band, the hem and the stripes are painted)
 *   shorts / tights  1 + 2 thigh sleeves (on the legs, so they move with a kick)
 *   singlet          1 (straps merged in) + 2 short sleeves
 *   knee pads/boots  1 per leg (merged), ankle wraps 1 per leg
 *   boxing gloves    glove + cuff (+ laces on high) per hand, as before
 *   MMA gloves       paw + knuckle pad + wrist strap per hand
 *   taped fists      paw + tape per hand
 *
 * Space conventions (as chog/rig.ts): chog space has the feet at y = 0 and faces +z; a leg's space
 * has the hip at 0 (the leg runs down -y, the foot 0.255 below); an arm's glove space has the fist's
 * centre at 0 (the fist points down -y, the thumb on the inner -x side).
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry, CatmullRomCurve3, CylinderGeometry, LatheGeometry, SRGBColorSpace, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { BRAND, calloutFont, drawMonadGlyph, drawMonadMark, drawSimpMark, onCalloutFont } from "../../../../../lib/brand/marks";
import { CUTS, TEX, contrast, luminance, rgbOf, type Bottoms, type ChogOutfit } from "./outfit";
import { BODY_PROFILE } from "./palette";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const merge = (parts: BufferGeometry[]) => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("chog wardrobe merge failed");
  return g;
};
const at = (g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
const ellipsoid = (rx: number, ry: number, rz: number, w = 24, h = 16) => new SphereGeometry(1, w, h).scale(rx, ry, rz);
/** every UV of a part set to one spot of the texture (a strap reads the plain shade) */
function solidUv(g: BufferGeometry, u: number, v: number) {
  const n = g.getAttribute("position").count;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) uv.set([u, v], i * 2);
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  return g;
}

/** the body's radius at height y (chog space), from its lathe profile */
export function bodyRadius(y: number): number {
  const P = BODY_PROFILE;
  if (y <= P[0][1]) return P[0][0];
  for (let i = 1; i < P.length; i++) {
    if (y <= P[i][1]) return lerp(P[i - 1][0], P[i][0], (y - P[i - 1][1]) / (P[i][1] - P[i - 1][1]));
  }
  return P[P.length - 1][0];
}

/* ── the body pieces ──────────────────────────────────────────────────────────────────────── */

const TAU = Math.PI * 2;
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** the shorts' cross-section, front to back (rig.ts squeezes the body to 0.9) */
const Z_SCALE = 0.92;
/** the angle (degrees) from the front or the back centre line, whichever is nearer: 0..90 */
const offCentre = (u: number) => 360 * Math.min(u, Math.abs(u - 0.5), 1 - u);

/**
 * A piece of cloth round the body, the seam at the back (u 0 back, 0.5 front): `at` gives the
 * radius and height at (u, t), t 0 the lower edge and 1 the upper, `v` the texture's v at a height.
 */
export function clothGrid(cols: number, rows: number, at: (u: number, t: number) => { r: number; y: number }, v: (y: number) => number, zScale: number): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const P = rows + 1;
  for (let i = 0; i <= cols; i++) {
    const u = i / cols;
    const phi = Math.PI + u * TAU;
    for (let j = 0; j <= rows; j++) {
      const { r, y } = at(u, j / rows);
      pos.push(r * Math.sin(phi), y, r * Math.cos(phi) * zScale);
      uv.push(u, v(y));
      if (i < cols && j < rows) {
        const a = i * P + j;
        idx.push(a, a + P, a + 1, a + P + 1, a + 1, a + P);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the back seam: both edges share their normals, so it never shows as a crease
  const n = g.getAttribute("normal");
  for (let j = 0; j < P; j++) {
    const k = cols * P + j;
    const s = new Vector3(n.getX(j) + n.getX(k), n.getY(j) + n.getY(k), n.getZ(j) + n.getZ(k)).normalize();
    n.setXYZ(j, s.x, s.y, s.z);
    n.setXYZ(k, s.x, s.y, s.z);
  }
  return g;
}

/** a rolled edge or piping: a thin tube round the body through `at(u)`, reading one spot of the texture */
export function piping(at: (u: number) => { r: number; y: number }, zScale: number, thick: number, spot: readonly [number, number], seg = 96): BufferGeometry {
  const pts: Vector3[] = [];
  for (let i = 0; i < seg; i++) {
    const { r, y } = at(i / seg);
    const phi = Math.PI + (i / seg) * TAU;
    pts.push(new Vector3(r * Math.sin(phi), y, r * Math.cos(phi) * zScale));
  }
  return solidUv(new TubeGeometry(new CatmullRomCurve3(pts, true), seg, thick, 6, true), spot[0], spot[1]);
}

/** the texture's v at height y (chog space) on a cut */
const cutV = (cut: Bottoms) => (y: number) => TEX.legV + (1 - TEX.legV) * ((y - CUTS[cut].y0) / (CUTS[cut].y1 - CUTS[cut].y0));

/** the hem's height round trunks and shorts: a small vent up each side seam */
const VENT = 0.03;
/** how far the hem climbs between the legs, front and back: two leg openings, not a skirt */
const SPLIT = 0.066;
const hemY = (cut: Bottoms, u: number) => {
  if (cut !== "trunks" && cut !== "shorts") return CUTS[cut].y0;
  const a = offCentre(u);
  return CUTS[cut].y0 + VENT * Math.exp(-(((a - 90) / 5.5) ** 2)) + SPLIT * Math.exp(-((a / 7.5) ** 2));
};

/** the shorts' radius: flared from the band to the hem, drawn in between the legs, falling in soft folds, the elastic band standing proud */
function shortsR(cut: "trunks" | "shorts" | "tights", u: number, y: number): number {
  const C = CUTS[cut];
  const [hem, waist, inseam, fold] = cut === "trunks" ? [0.246, 0.212, 0.2, 0.012] : cut === "shorts" ? [0.24, 0.213, 0.18, 0.008] : [0.214, 0.205, 0.06, 0];
  const k = (y - C.y0) / (C.y1 - C.band - C.y0); // 0 the hem, 1 under the band
  if (k >= 1) {
    const b = (y - (C.y1 - C.band)) / C.band;
    return waist + 0.011 * Math.sqrt(Math.sin(Math.PI * lerp(0.06, 0.94, b)));
  }
  const loose = (1 - k) ** 1.3;
  const pinch = 1 - inseam * loose * Math.exp(-((offCentre(u) / 13) ** 2));
  return lerp(hem, waist, k) * pinch * (1 + fold * loose * Math.sin(u * TAU * 11));
}

/** trunks, shorts or tights: the cloth, a rolled hem, and a welt either side of the band */
function shorts(cut: "trunks" | "shorts" | "tights") {
  const C = CUTS[cut];
  const under = C.y1 - C.band;
  // the rows: most below the band, the last few on it
  const rows = 18;
  const body = 11;
  const y = (u: number, t: number) => {
    const j = t * rows;
    return j <= body ? lerp(hemY(cut, u), under, j / body) : lerp(under, C.y1, (j - body) / (rows - body));
  };
  return merge([
    clothGrid(cut === "tights" ? 64 : 112, rows, (u, t) => ({ r: shortsR(cut, u, y(u, t)), y: y(u, t) }), cutV(cut), Z_SCALE),
    piping((u) => ({ r: shortsR(cut, u, hemY(cut, u)), y: hemY(cut, u) }), Z_SCALE, 0.0045, TEX.trimAt, 112),
    piping((u) => ({ r: shortsR(cut, u, C.y1) - 0.001, y: C.y1 }), Z_SCALE, 0.0045, TEX.trimAt, 48),
  ]);
}

/** the singlet's top edge round the body: a scooped neck, straps over the shoulders, deep armholes */
export const singletTop = (u: number) => {
  const a = offCentre(u);
  const neck = u > 0.25 && u < 0.75 ? 0.705 : 0.735;
  const top = CUTS.singlet.y1;
  return a < 36 ? lerp(neck, top, smoothstep(13, 30, a)) : lerp(top, 0.585, smoothstep(41, 64, a));
};
const singletR = (y: number) => Math.max(bodyRadius(y) + 0.0125, 0.205 - 0.3 * Math.max(0, y - 0.22));

function singlet() {
  const { y0 } = CUTS.singlet;
  return merge([
    clothGrid(144, 24, (u, t) => {
      const y = lerp(y0, singletTop(u), t);
      return { r: singletR(y), y };
    }, cutV("singlet"), 0.905),
    piping((u) => ({ r: singletR(singletTop(u)), y: singletTop(u) }), 0.905, 0.0048, TEX.trimAt, 180),
    piping(() => ({ r: singletR(y0), y: y0 }), 0.905, 0.0045, TEX.trimAt, 56),
  ]);
}

/** where a sleeve's outer side sits on the texture (the side panel) */
const SIDE_U = { L: TEX.sides[1], R: TEX.sides[0] } as const;
/** how far round the texture (u) half a turn of the leg reads */
const LEG_U = 0.2;

/**
 * A thigh sleeve for the leg on `side` ("L" at +x, "R" at -x), from `top` to `bot` (leg space).
 * Its UVs fold round the leg so the outer side reads the side panel and the rest the plain shade
 * (u stays within LEG_U of the panel, toward the front), the bottom edge reading the hem.
 */
function sleeve(side: "L" | "R", top: number, bot: number, rTop: number, rBot: number) {
  const g = new CylinderGeometry(rTop, rBot, top - bot, 28, 3, true).translate(0, (top + bot) / 2, 0);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const out = side === "L" ? Math.PI / 2 : -Math.PI / 2;
  const dir = side === "L" ? -1 : 1;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getX(i), p.getZ(i));
    let d = a - out;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    uv.setXY(i, SIDE_U[side] + dir * LEG_U * (Math.abs(d) / Math.PI), ((p.getY(i) - bot) / LEG_M) * TEX.legV);
  }
  const roll = solidUv(new TorusGeometry(rBot, 0.0045, 6, 28).rotateX(Math.PI / 2).translate(0, bot, 0), TEX.trimAt[0], TEX.trimAt[1]);
  return merge([g, roll]);
}
/** the leg's cloth the texture has room for (m, from the hem up) */
const LEG_M = 0.25;

export type Wardrobe = {
  /** the body piece per cut (chog space) */
  shells: Record<Bottoms, BufferGeometry>;
  /** the thigh sleeves per cut, [left (+x) leg, right (-x) leg]; none for trunks */
  sleeves: Record<Exclude<Bottoms, "trunks">, [BufferGeometry, BufferGeometry]>;
  /** leg space: knee pads, boots, both (dark kit) and the ankle wraps (tape) */
  knee: BufferGeometry;
  boot: BufferGeometry;
  kneeBoot: BufferGeometry;
  ankle: BufferGeometry;
  /** glove space: the bare pink paw, the MMA knuckle pad and wrist strap, the tape */
  paw: BufferGeometry;
  mmaPad: BufferGeometry;
  mmaStrap: BufferGeometry;
  tape: BufferGeometry;
};

export function wardrobeGeometry(): Wardrobe {
  const shells: Record<Bottoms, BufferGeometry> = {
    // satin trunks, high-waisted and flared, a wide waistband
    trunks: shorts("trunks"),
    // fight shorts: looser at the leg, the band on top; the sleeves carry the legs on below the hem
    shorts: shorts("shorts"),
    // tights: snug, a narrow band
    tights: shorts("tights"),
    // the singlet: hugs the body from the hips to the chest, cut low under the arms, its straps over the shoulders
    singlet: singlet(),
  };
  const pair = (top: number, bot: number, rTop: number, rBot: number): [BufferGeometry, BufferGeometry] => [sleeve("L", top, bot, rTop, rBot), sleeve("R", top, bot, rTop, rBot)];
  const sleeves = {
    shorts: pair(0.05, -0.122, 0.108, 0.103),
    tights: pair(0.05, -0.19, 0.09, 0.081),
    singlet: pair(0.05, -0.07, 0.094, 0.09),
  };

  // knee pads on the front of the leg, high wrestling boots over the pink boot cuff
  const kneePad = () => merge([ellipsoid(0.072, 0.062, 0.046, 20, 14).translate(0, -0.105, 0.07), new TorusGeometry(0.06, 0.008, 6, 20).scale(1.1, 1, 0.7).rotateX(-0.1).translate(0, -0.105, 0.098)]);
  const bootShaft = () =>
    merge([
      new CylinderGeometry(0.094, 0.098, 0.15, 24, 1, true).translate(0, -0.165, 0),
      new TorusGeometry(0.095, 0.013, 8, 24).rotateX(Math.PI / 2).translate(0, -0.09, 0),
      ...[-0.13, -0.165, -0.2].map((y) => new TorusGeometry(0.097, 0.004, 4, 24).rotateX(Math.PI / 2).translate(0, y, 0)),
    ]);
  const knee = kneePad();
  const boot = bootShaft();
  const kneeBoot = merge([kneePad(), bootShaft()]);
  // ankle wraps: white tape round the shin above the boot cuff, crossed in front
  const ankle = merge([
    new CylinderGeometry(0.079, 0.081, 0.05, 20, 1, true).translate(0, -0.135, 0),
    ...[-1, 1].map((s) => at(new CapsuleGeometry(0.0065, 0.05, 2, 6), 0, -0.135, 0.08, 0, 0, s * 0.7)),
  ]);

  // the pink paw (the boxing glove's size, a touch smaller): fist and thumb
  const paw = merge([ellipsoid(0.076, 0.088, 0.08, 26, 20).translate(0, -0.012, 0.004), ellipsoid(0.031, 0.047, 0.035, 14, 10).translate(-0.061, 0.004, 0.038)]);
  // MMA gloves: a padded cap over the knuckles, its rim rolled
  // (a touch larger than the paw all round, so the paw never shows through it)
  const mmaPad = merge([
    new SphereGeometry(1, 28, 10, 0, Math.PI * 2, Math.PI * 0.47, Math.PI * 0.53).scale(0.087, 0.097, 0.091).translate(0, -0.012, 0.004),
    new TorusGeometry(0.087, 0.012, 8, 28).rotateX(Math.PI / 2).scale(1, 1, 1.04).translate(0, -0.003, 0.004),
  ]);
  const mmaStrap = merge([new CylinderGeometry(0.07, 0.073, 0.056, 22, 1, true).translate(0, 0.066, 0), new RoundedBoxGeometry(0.06, 0.038, 0.014, 2, 0.006).translate(0, 0.066, 0.074)]);
  // hand wraps: bands round the knuckles and the hand, the wrist taped, an X over the back of the hand
  const tape = merge([
    new TorusGeometry(0.058, 0.011, 6, 22).rotateX(Math.PI / 2).scale(1, 1, 1.05).translate(0, -0.07, 0.004),
    new TorusGeometry(0.072, 0.011, 6, 24).rotateX(Math.PI / 2).scale(1, 1, 1.05).translate(0, -0.042, 0.004),
    new TorusGeometry(0.079, 0.011, 6, 24).rotateX(Math.PI / 2).scale(1, 1, 1.03).translate(0, 0.0, 0.004),
    new CylinderGeometry(0.068, 0.071, 0.075, 22, 1, true).translate(0, 0.078, 0),
    ...[-1, 1].map((s) => at(new CapsuleGeometry(0.009, 0.075, 2, 6), 0, 0.012, 0.078, -0.1, 0, s * 0.62)),
  ]);
  return { shells, sleeves, knee, boot, kneeBoot, ankle, paw, mmaPad, mmaStrap, tape };
}

export function disposeWardrobe(w: Wardrobe) {
  Object.values(w.shells).forEach((g) => g.dispose());
  Object.values(w.sleeves).forEach(([a, b]) => (a.dispose(), b.dispose()));
  [w.knee, w.boot, w.kneeBoot, w.ankle, w.paw, w.mmaPad, w.mmaStrap, w.tape].forEach((g) => g.dispose());
}

/* ── the walk-out pieces ──────────────────────────────────────────────────────────────────── */

/**
 * The hoodie for the ring walk (chog space): a closed shell from the hips to the neck, the hood
 * bunched behind the neck, a front pocket and the drawstrings (`metal`: their tips); `arms`: a sleeve
 * per arm (arm space, the shoulder at 0).
 */
export function hoodieGeometry(): { main: BufferGeometry; metal: BufferGeometry; arms: BufferGeometry } {
  const prof = [
    [0.276, 0.27],
    [0.272, 0.34],
    [0.266, 0.44],
    [0.264, 0.56],
    [0.272, 0.68],
    [0.262, 0.78],
    [0.218, 0.85],
    [0.166, 0.895],
  ].map(([r, y]) => new Vector2(r, y));
  const body = new LatheGeometry(prof, 40).scale(1, 1, 0.94);
  const hem = new TorusGeometry(0.272, 0.02, 8, 40).rotateX(Math.PI / 2).scale(1, 1, 0.94).translate(0, 0.28, 0);
  const hood = merge([new TorusGeometry(0.2, 0.072, 10, 20, Math.PI).rotateX(-Math.PI / 2).scale(1.02, 1, 0.85).translate(0, 0.865, -0.02), ellipsoid(0.2, 0.15, 0.09, 20, 12).translate(0, 0.84, -0.2)]);
  const pocket = new RoundedBoxGeometry(0.24, 0.11, 0.03, 2, 0.012).translate(0, 0.43, 0.262);
  const strings = [-1, 1].map((s) => at(new CapsuleGeometry(0.006, 0.12, 2, 6), s * 0.045, 0.77, 0.218, -0.12, 0, s * 0.05));
  const tips = [-1, 1].map((s) => new CylinderGeometry(0.008, 0.008, 0.022, 8).translate(s * 0.048, 0.69, 0.228));
  // (roomy enough for the jersey's sleeve under it: brandkit.ts GUARD.cuffR)
  const arms = merge([new CylinderGeometry(0.092, 0.09, 0.21, 16, 1, true).translate(0, -0.07, 0), new TorusGeometry(0.086, 0.014, 6, 16).rotateX(Math.PI / 2).translate(0, -0.175, 0)]);
  return { main: merge([body, hem, hood, pocket, ...strings]), metal: merge(tips), arms };
}

/**
 * The title belt carried over one shoulder down the aisle: `over` sizes it to sit on a robe or a
 * hoodie (else on the fur, as Brick's always was). `strap` in the accent, `plate` brass.
 */
export function carriedBelt(over: boolean): { strap: BufferGeometry; plate: BufferGeometry } {
  const zr = over ? 1.3 : 0.98;
  const xr = over ? 1.66 : 1.55;
  const pz = 0.207 * zr + (over ? 0.022 : 0.009);
  const strapG = new TorusGeometry(0.207, 0.04, 10, 48).rotateX(Math.PI / 2).scale(xr, 0.9, zr).rotateZ(0.9).translate(0, 0.6, 0);
  const plate = new RoundedBoxGeometry(0.19, 0.12, 0.026, 3, 0.012).rotateZ(0.9).translate(0, 0.6, pz);
  const gem = new SphereGeometry(0.028, 16, 10).scale(1, 1, 0.5).translate(0, 0.6, pz + 0.016);
  return { strap: merge([strapG, gem]), plate };
}

/* ── the painter ──────────────────────────────────────────────────────────────────────────── */

/** the kit textures' width (px): the high tier's full size, half of it on the others (set before a stage is built) */
let detail: number = TEX.w / 2;
export const kitDetail = {
  set: (high: boolean) => void (detail = high ? TEX.w : TEX.w / 2),
  get: () => detail,
};

/** each kit canvas's last painting, to do again when the lettering's face arrives (paintKit, brandkit.ts paintBrandKit) */
export const kitPainted = new WeakMap<HTMLCanvasElement, () => void>();

/** a canvas (width : height = 2 : 1) and its texture for one fighter's kit */
export function kitCanvas(): { canvas: HTMLCanvasElement; tex: CanvasTexture } {
  const canvas = document.createElement("canvas");
  canvas.width = detail;
  canvas.height = detail / 2;
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  onCalloutFont(() => {
    kitPainted.get(canvas)?.();
    tex.needsUpdate = true;
  });
  return { canvas, tex };
}

type C2 = CanvasRenderingContext2D;

/** a colour moved toward black (k < 0) or white (k > 0) */
export function tone(hex: string, k: number): string {
  const to = k < 0 ? 0 : 1;
  const ch = rgbOf(hex).map((v) => Math.round(255 * lerp(v, to, Math.abs(k))).toString(16).padStart(2, "0"));
  return `#${ch.join("")}`;
}

/** a kit's working colours: the shade, its panel tone (away from the trim, so the trim shows on both), the trim, and the lettering on each */
export function kitColors(o: ChogOutfit) {
  const lightTrim = luminance(o.trim) >= luminance(o.main);
  const deep = tone(o.main, lightTrim ? -0.46 : 0.5);
  const on = (ground: string) => (contrast("#ffffff", ground) >= 2.4 ? "#ffffff" : tone(o.main, -0.72));
  return { main: o.main, deep, dark: tone(o.main, -0.68), trim: o.trim, onMain: on(o.main), onDeep: on(deep), onTrim: tone(o.main, lightTrim ? -0.34 : 0.7) };
}

/**
 * Draw on the cloth in millimetres: `fn` gets the canvas with its origin at (u, px y), x running
 * round the body and y down it, 1 unit = 1 mm on the fighter (`sx`, `sy`: canvas px per metre each
 * way). A print on the back seam (u 0) is drawn at both edges, so it wraps.
 */
export function clothPrint(c: C2, u: number, y: number, sx: number, sy: number, fn: (c: C2) => void) {
  for (const uu of u < 0.12 ? [u, u + 1] : u > 0.88 ? [u - 1, u] : [u]) {
    c.save();
    c.translate(uu * c.canvas.width, y);
    c.scale(sx / 1000, sy / 1000);
    fn(c);
    c.restore();
  }
}

/** a row of thread: short dashes along the path `line` traces (mm) */
export function stitch(c: C2, line: (c: C2) => void, color: string, alpha = 0.55) {
  c.save();
  c.globalAlpha *= alpha;
  c.strokeStyle = color;
  c.lineWidth = 1.3;
  c.lineCap = "butt";
  c.setLineDash([5, 3.2]);
  c.beginPath();
  line(c);
  c.stroke();
  c.restore();
}

/** airy sports mesh over a box (mm): small holes in a staggered grid */
export function meshHoles(c: C2, x: number, y: number, w: number, h: number, color: string, pitch = 7.5) {
  c.fillStyle = color;
  c.beginPath();
  for (let j = 0; j * pitch < h; j++)
    for (let i = 0; i * pitch < w; i++) {
      const px = x + (i + (j % 2 ? 0.75 : 0.25)) * pitch;
      const py = y + (j + 0.5) * pitch;
      if (px > x + w - 1) continue;
      c.moveTo(px + 1.5, py);
      c.arc(px, py, 1.5, 0, TAU);
    }
  c.fill();
}

/**
 * Jersey numerals: chamfered block digits drawn as strokes (the same on every device, crisp at any
 * size). Each is polylines in a 0.6 × 1 cell; `true` closes one.
 */
const DIGITS: readonly (readonly [boolean, ...number[]])[][] = [
  [[true, 0.21, 0.1, 0.39, 0.1, 0.5, 0.21, 0.5, 0.79, 0.39, 0.9, 0.21, 0.9, 0.1, 0.79, 0.1, 0.21]],
  [[false, 0.1, 0.27, 0.33, 0.1, 0.33, 1], [false, 0.12, 0.9, 0.54, 0.9]],
  [[false, 0.1, 0.33, 0.1, 0.21, 0.21, 0.1, 0.39, 0.1, 0.5, 0.21, 0.5, 0.38, 0.1, 0.76, 0.1, 0.9, 0.6, 0.9]],
  [[false, 0.1, 0.3, 0.1, 0.21, 0.21, 0.1, 0.39, 0.1, 0.5, 0.21, 0.5, 0.39, 0.4, 0.49, 0.22, 0.49], [false, 0.4, 0.49, 0.5, 0.6, 0.5, 0.79, 0.39, 0.9, 0.21, 0.9, 0.1, 0.79, 0.1, 0.7]],
  [[false, 0.42, 1, 0.42, 0.1, 0.36, 0.1, 0.1, 0.58, 0.1, 0.7, 0.6, 0.7]],
  [[false, 0.57, 0.1, 0.1, 0.1, 0.1, 0.44, 0.39, 0.44, 0.5, 0.55, 0.5, 0.79, 0.39, 0.9, 0.21, 0.9, 0.1, 0.79, 0.1, 0.7]],
  [[false, 0.5, 0.3, 0.5, 0.21, 0.39, 0.1, 0.21, 0.1, 0.1, 0.21, 0.1, 0.79, 0.21, 0.9, 0.39, 0.9, 0.5, 0.79, 0.5, 0.57, 0.39, 0.46, 0.1, 0.46]],
  [[false, 0.02, 0.1, 0.5, 0.1, 0.5, 0.24, 0.27, 0.62, 0.27, 1]],
  [[true, 0.21, 0.1, 0.39, 0.1, 0.5, 0.21, 0.5, 0.38, 0.39, 0.49, 0.21, 0.49, 0.1, 0.38, 0.1, 0.21], [true, 0.21, 0.49, 0.39, 0.49, 0.5, 0.6, 0.5, 0.79, 0.39, 0.9, 0.21, 0.9, 0.1, 0.79, 0.1, 0.6]],
  [[false, 0.1, 0.7, 0.1, 0.79, 0.21, 0.9, 0.39, 0.9, 0.5, 0.79, 0.5, 0.21, 0.39, 0.1, 0.21, 0.1, 0.1, 0.21, 0.1, 0.43, 0.21, 0.54, 0.5, 0.54]],
];

/** a number `h` tall centred on (x, y), in `fill` with an outline round it */
export function jerseyNumber(c: C2, n: number, x: number, y: number, h: number, fill: string, edge: string) {
  const ds = [...String(Math.max(0, Math.round(n)))].map(Number);
  const adv = 0.72;
  c.save();
  c.translate(x, y);
  c.scale(h, h);
  c.translate(-(ds.length * adv - (adv - 0.6)) / 2, -0.5);
  c.lineJoin = "miter";
  c.miterLimit = 3;
  c.lineCap = "butt";
  const rim = 0.065;
  for (const pass of [0, 1]) {
    c.strokeStyle = pass ? fill : edge;
    c.lineWidth = pass ? 0.2 : 0.2 + 2 * rim;
    ds.forEach((d, i) => {
      for (const [closed, ...pts] of DIGITS[d]) {
        const p = [...pts];
        if (!pass && !closed) {
          // the outline runs on past each open end by its own width, so the rim is even all round
          for (const [a, b] of [
            [0, 2],
            [p.length - 2, p.length - 4],
          ]) {
            const l = Math.hypot(pts[a] - pts[b], pts[a + 1] - pts[b + 1]);
            p[a] += ((pts[a] - pts[b]) / l) * rim;
            p[a + 1] += ((pts[a + 1] - pts[b + 1]) / l) * rim;
          }
        }
        c.beginPath();
        for (let k = 0; k < p.length; k += 2) c.lineTo(i * adv + p[k], p[k + 1]);
        if (closed) c.closePath();
        c.stroke();
      }
    });
  }
  c.restore();
}

/** block lettering centred on (x, y): at most `size` high and `room` wide, letter-spaced, with an optional outline */
export function jerseyName(c: C2, text: string, x: number, y: number, size: number, room: number, fill: string, edge?: string) {
  c.save();
  c.font = calloutFont(100);
  const track = 6;
  const widths = [...text].map((ch) => c.measureText(ch).width + track);
  const total = widths.reduce((a, b) => a + b, 0) - track;
  const cap = c.measureText("H").actualBoundingBoxAscent || 70;
  const k = Math.min(size / cap, room / total);
  c.translate(x, y);
  c.scale(k, k);
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
  c.lineJoin = "round";
  for (const pass of edge ? [0, 1] : [1]) {
    let at = -total / 2;
    [...text].forEach((ch, i) => {
      if (pass) {
        c.fillStyle = fill;
        c.fillText(ch, at, cap / 2);
      } else {
        c.strokeStyle = edge!;
        c.lineWidth = 16;
        c.strokeText(ch, at, cap / 2);
      }
      at += widths[i];
    });
  }
  c.restore();
}

/** a 5-point star at (x, y), turned by `a` */
function star(c: C2, x: number, y: number, r: number, a = 0) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const t = -Math.PI / 2 + (i * Math.PI) / 5 + a;
    const rr = i % 2 ? r * 0.42 : r;
    c.lineTo(x + Math.cos(t) * rr, y + Math.sin(t) * rr);
  }
  c.closePath();
  c.fill();
}

/** a field of stars in staggered rows over a box (mm), skipping what `clear` keeps free */
export function stars(c: C2, x: number, y: number, w: number, h: number, pitch: number, r: number, clear: (x: number, y: number) => boolean = () => false) {
  const rows = Math.max(1, Math.round(h / (pitch * 0.62)));
  const cols = Math.round(w / pitch);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const px = x + ((i + (j % 2 ? 0.75 : 0.25)) * w) / cols;
      const py = y + ((j + 0.5) * h) / rows;
      if (!clear(px, py)) star(c, px, py, j % 2 ? r * 0.72 : r, j % 2 ? 0.3 : 0);
    }
}

/** a lightning bolt `h` tall centred on (x, y); `flip` leans it the other way */
export function bolt(c: C2, x: number, y: number, h: number, flip: boolean) {
  const s = h / 100;
  c.beginPath();
  for (const [px, py] of [
    [14, -50],
    [-20, 6],
    [-1, 6],
    [-15, 50],
    [21, -12],
    [3, -12],
    [20, -50],
  ])
    c.lineTo(x + px * s * (flip ? -1 : 1), y + py * s);
  c.closePath();
}

/** tongues of flame along a base line at `y` (mm, canvas y down), over [x0, x0 + w], up to `h` tall */
export function flames(c: C2, x0: number, w: number, y: number, h: number, pitch: number) {
  const n = Math.round(w / pitch);
  const p = w / n;
  const tall = [1, 0.62, 0.86, 0.54, 0.94, 0.7];
  c.beginPath();
  c.moveTo(x0, y + 4);
  for (let i = 0; i < n; i++) {
    const x = x0 + i * p;
    const t = tall[i % tall.length] * h;
    c.lineTo(x, y);
    c.bezierCurveTo(x + p * 0.02, y - t * 0.42, x + p * 0.42, y - t * 0.46, x + p * 0.36, y - t);
    c.bezierCurveTo(x + p * 0.72, y - t * 0.74, x + p * 0.62, y - t * 0.4, x + p * 0.8, y - t * 0.3);
    c.bezierCurveTo(x + p * 0.94, y - t * 0.22, x + p * 0.96, y - t * 0.1, x + p, y);
  }
  c.lineTo(x0 + w, y + 4);
  c.closePath();
}

/** a checked band: `rows` rows of squares up from y (mm) over [x0, x0 + w] */
export function checks(c: C2, x0: number, w: number, y: number, rows: number, size: number, a: string, b: string) {
  const n = Math.round(w / size / 2) * 2;
  const s = w / n;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < n; i++) {
      c.fillStyle = (i + j) % 2 ? a : b;
      c.fillRect(x0 + i * s, y - (j + 1) * size, s + 0.3, size + 0.3);
    }
}

/**
 * Paint a fighter's shorts / singlet and its thigh sleeves (TEX's layout). Everything is placed in
 * millimetres on the cloth (clothPrint), so nothing is stretched, and nothing runs under a hem, a
 * band or a panel edge: a panel down each side carries Monad's mark, the hip number sits clear of it
 * toward the front, SIMP CULT runs round the waistband with the fighter's name at the back.
 */
export function paintKit(canvas: HTMLCanvasElement, o: ChogOutfit) {
  kitPainted.set(canvas, () => paintKit(canvas, o));
  const c = canvas.getContext("2d")!;
  const W = canvas.width;
  const H = canvas.height;
  const K = kitColors(o);
  const cut = o.bottoms;
  const C = CUTS[cut];
  const isSinglet = cut === "singlet";
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = K.main;
  c.fillRect(0, 0, W, H);

  /* the body piece: px per metre up it, and round it at height y */
  const tall = (C.y1 - C.y0) * 1000;
  const sy = ((1 - TEX.legV) * H) / (C.y1 - C.y0);
  const rAt = (y: number) => (isSinglet ? singletR(y) : shortsR(cut, 0.125, y));
  const sx = (y: number) => W / (TAU * rAt(y) * 0.955);
  /** the px row `mm` below the top edge */
  const row = (mm: number) => (mm / 1000) * sy;
  const print = (u: number, mm: number, fn: (c: C2) => void) => clothPrint(c, u, row(mm), sx(C.y1 - mm / 1000), sy, fn);
  /** round the whole body at one scale (the mid height's): x 0..round mm */
  const mid = isSinglet ? 0.4 : (C.y0 + C.y1 - C.band) / 2;
  const round = (W / sx(mid)) * 1000;
  const all = (fn: (c: C2) => void) => {
    c.save();
    c.beginPath();
    c.rect(0, 0, W, (1 - TEX.legV) * H);
    c.clip();
    c.scale(W / round, sy / 1000);
    fn(c);
    c.restore();
  };
  const band = C.band * 1000;
  const half = isSinglet ? 66 : cut === "tights" ? 58 : 62;
  const hem = (x: number) => (C.y1 - hemY(cut, ((x / round) % 1 + 1) % 1)) * 1000;
  const nearSide = (x: number, room: number) => TEX.sides.some((s) => Math.abs(x - s * round) < room);

  all(() => {
    // satin: a soft sheen across the seat, a little shade under the band
    const g = c.createLinearGradient(0, band, 0, tall);
    g.addColorStop(0, "rgba(0,0,0,0.2)");
    g.addColorStop(0.14, "rgba(0,0,0,0)");
    g.addColorStop(0.5, "rgba(255,255,255,0.07)");
    g.addColorStop(1, "rgba(0,0,0,0.14)");
    c.fillStyle = g;
    c.fillRect(0, 0, round, tall);

    if (isSinglet) {
      // two-tone: the hips in the panel tone, a double welt in the trim over them
      c.fillStyle = K.deep;
      c.fillRect(0, 424, round, tall);
      c.fillStyle = K.trim;
      c.fillRect(0, 418, round, 7);
      c.fillRect(0, 430, round, 2.5);
    }

    /* the motif */
    c.fillStyle = K.trim;
    if (o.motif === "flames") {
      const base = tall - 8;
      flames(c, 0, round, base, 104, 58);
      c.fill();
      c.fillStyle = K.deep;
      flames(c, 0, round, base, 60, 58);
      c.fill();
    } else if (o.motif === "stars") {
      const y0 = isSinglet ? 440 : band + 10;
      stars(c, 0, y0, round, tall - 22 - y0, 58, 11, (x) => nearSide(x, half + 14) || TEX.sides.some((s) => Math.abs(x - (s + (s < 0.5 ? 1 : -1) * 0.098) * round) < 52));
    } else if (o.motif === "checks") {
      checks(c, 0, round, tall - 14, 2, 19, K.trim, K.deep);
      c.fillStyle = K.trim;
      c.fillRect(0, tall - 56, round, 3);
    } else if (o.motif === "bolt") {
      for (const s of TEX.sides) {
        const d = s < 0.5 ? 1 : -1;
        bolt(c, (s + d * 0.185) * round, (band + tall) / 2 - 2, 132, d < 0);
        c.fillStyle = K.trim;
        c.fill();
      }
    }

    /* the side panels, edged by the kit's stripe */
    for (const s of TEX.sides) {
      const x = s * round;
      const top = isSinglet ? 200 : band;
      const edge = (d: number, w: number, color: string) => {
        c.fillStyle = color;
        for (const k of [-1, 1]) c.fillRect(x + k * d - w / 2, top, w, tall);
      };
      c.fillStyle = o.stripe === "panel" ? K.trim : K.deep;
      c.fillRect(x - half, top, half * 2, tall);
      if (o.stripe !== "panel") meshHoles(c, x - half, top, half * 2, tall - top, "rgba(0,0,0,0.28)");
      if (o.stripe === "panel") {
        edge(half - 5, 3, K.onTrim);
        edge(half + 1, 4, K.dark);
      } else if (o.stripe === "double") {
        edge(half, 5, K.trim);
        edge(half - 11, 5, K.trim);
      } else edge(half, 6, K.trim);
      stitch(c, (q) => [-1, 1].forEach((k) => (q.moveTo(x + k * (half + 8), top), q.lineTo(x + k * (half + 8), tall))), "#ffffff", 0.4);
    }

    /* loose shorts: the shade between the legs and the centre seam up to the band, front and back */
    if (cut === "trunks" || cut === "shorts")
      for (const x of [0, round / 2, round]) {
        const g = c.createLinearGradient(x - 34, 0, x + 34, 0);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(0.5, "rgba(0,0,0,0.34)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(x, band + 40);
        c.lineTo(x + 34, tall);
        c.lineTo(x - 34, tall);
        c.closePath();
        c.fill();
        stitch(c, (q) => [-2.5, 2.5].forEach((d) => (q.moveTo(x + d, band), q.lineTo(x + d, tall))), "#ffffff", 0.3);
      }

    /* the hem: a band in the trim that follows the side vents and the split, stitched */
    const line = (off: number) => (q: C2) => {
      for (let x = 0; x <= round; x += 6) q.lineTo(x, hem(x) - off);
    };
    if (o.motif !== "checks") {
      c.strokeStyle = K.trim;
      c.lineWidth = 22;
      c.beginPath();
      line(1)(c);
      c.stroke();
      stitch(c, line(8.5), K.dark, 0.5);
    }
    if (isSinglet) {
      // the neck and armholes: a bound edge along the cut, stitched
      const cutLine = (off: number) => (q: C2) => {
        for (let i = 0; i <= 360; i++) q.lineTo((i / 360) * round, (C.y1 - singletTop(i / 360)) * 1000 + off);
      };
      c.strokeStyle = K.trim;
      c.lineWidth = 20;
      c.lineJoin = "round";
      c.beginPath();
      cutLine(0)(c);
      c.stroke();
      stitch(c, cutLine(16), "#ffffff", 0.45);
    }
  });

  /* the prints: Monad's mark in each side panel, the number clear of it toward the front */
  const markAt = isSinglet ? 510 : band + (tall - band - 24) / 2 - 2;
  const markH = isSinglet ? 84 : cut === "tights" ? 78 : 88;
  const panelInk = o.stripe === "panel" ? K.onTrim : K.onDeep;
  for (const s of TEX.sides) {
    const d = s < 0.5 ? 1 : -1;
    print(s, markAt, (q) => drawMonadMark(q, -half + 12, -markH / 2, 2 * half - 24, markH, { layout: "stack", color: panelInk, glyph: panelInk, weight: 900 }));
    const num = isSinglet ? K.deep : K.main;
    print(s + d * 0.1, markAt, (q) => jerseyNumber(q, o.number, 0, 0, isSinglet ? 84 : 76, K.trim, isSinglet ? K.dark : tone(num, -0.6)));
  }
  if (isSinglet) {
    print(0.5, 232, (q) => drawSimpMark(q, -132, -36, 264, 72, { color: K.onMain, heartColor: BRAND.simpPink }));
    print(0, 176, (q) => jerseyName(q, o.band, 0, 0, 40, 220, K.onMain));
    print(0, 292, (q) => jerseyNumber(q, o.number, 0, 0, 136, K.trim, K.dark));
    print(0, 482, (q) => drawMonadMark(q, -95, -19, 190, 38, { color: K.onDeep, glyph: K.onDeep, weight: 900 }));
  } else {
    /* the waistband: ribbed elastic in the trim, SIMP CULT woven round it, the name at the back */
    all(() => {
      c.fillStyle = K.trim;
      c.fillRect(0, -1, round, band + 1);
      c.fillStyle = "rgba(0,0,0,0.07)";
      for (let y = 3; y < band; y += 4.2) c.fillRect(0, y, round, 1.4);
      c.fillStyle = K.onTrim;
      c.fillRect(0, band * 0.09, round, 2.2);
      c.fillRect(0, band * 0.91 - 2.2, round, 2.2);
      c.fillStyle = "rgba(0,0,0,0.3)";
      c.fillRect(0, band, round, 2);
    });
    for (const u of [0.3, 0.5, 0.7]) print(u, band / 2, (q) => drawSimpMark(q, -88, -band / 2, 176, band, { color: K.onTrim, heartColor: BRAND.simpPink }));
    for (const u of [0.18, 0.4, 0.6, 0.82]) print(u, band / 2, (q) => drawMonadGlyph(q, -band * 0.22, -band * 0.22, band * 0.44, band * 0.44, K.onTrim));
    print(0, band / 2, (q) => jerseyName(q, o.band, 0, 0, band * 0.46, 200, K.onTrim));
  }

  /* the thigh sleeves: the shade, the side panel carried on down the outer leg, a stitched hem */
  const lsy = (TEX.legV * H) / LEG_M;
  const lsx = (LEG_U * W) / (Math.PI * 0.105);
  c.save();
  c.beginPath();
  c.rect(0, (1 - TEX.legV) * H + 2, W, H);
  c.clip();
  c.fillStyle = K.main;
  c.fillRect(0, 0, W, H);
  for (const s of TEX.sides) {
    c.save();
    c.translate(s * W, H);
    c.scale(lsx / 1000, lsy / 1000);
    const w = o.stripe === "panel" ? 34 : 30;
    c.fillStyle = o.stripe === "panel" ? K.trim : K.deep;
    c.fillRect(-w, -260, 2 * w, 260);
    c.fillStyle = o.stripe === "panel" ? K.dark : K.trim;
    for (const k of [-1, 1]) c.fillRect(k * w - 2.5, -260, 5, 260);
    c.fillStyle = K.trim;
    c.fillRect(-400, -13, 800, 13);
    stitch(c, (q) => (q.moveTo(-400, -9), q.lineTo(400, -9)), K.dark, 0.5);
    c.restore();
  }
  // the plain patch the rolled hems and piping read
  c.fillStyle = K.trim;
  c.fillRect(0, H * 0.8, W * 0.16, H * 0.2);
  c.restore();
}
