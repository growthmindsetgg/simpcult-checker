/**
 * Chog Fight's fight kit in three.js: the pieces chog/outfit.ts chooses between, built once per
 * stage (ChogKit holds them, both fighters share them), and the painter for each fighter's
 * shorts/singlet texture (one small canvas per fighter, redrawn only when its kit changes).
 *
 * Everything is procedural (lathes, tubes, ellipsoids, a canvas): no downloads. A fighter shows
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
import { BRAND, drawMonadMark, drawSimpMark, drawTextPrint } from "../../../../../lib/brand/marks";
import { plainText } from "../fight/overlay";
import { TEX, type Bottoms, type ChogOutfit } from "./outfit";
import { BODY_PROFILE } from "./palette";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const bump = (a: number, b: number, x: number) => (x <= a || x >= b ? 0 : Math.sin(((x - a) / (b - a)) * Math.PI));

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

/**
 * A lathe round the body with the seam at the back (u 0 back, 0.5 front), its v mapped into
 * [vFrom, 1]; `r` gets the texture's v (so a band painted from TEX.bandV bulges where it is painted).
 */
function shell(y0: number, y1: number, r: (tv: number) => number, vFrom: number, zScale: number, n = 18) {
  const pts: Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    const v = i / n;
    pts.push(new Vector2(r(vFrom + (1 - vFrom) * v), lerp(y0, y1, v)));
  }
  const g = new LatheGeometry(pts, 48, Math.PI, Math.PI * 2).scale(1, 1, zScale);
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, vFrom + (1 - vFrom) * uv.getY(i));
  return g;
}

/** the waistband's bulge over the top `band` of the shell */
const band = (v: number, from: number, amt: number) => amt * bump(from - 0.04, 1.02, v);

/** a lathe with a top edge that varies round the body (the singlet's scoop and armholes) */
function cutShell(y0: number, yTop: (u: number) => number, r: (y: number) => number, vFrom: number, zScale: number, n = 20) {
  const pts: Vector2[] = [];
  for (let i = 0; i <= n; i++) pts.push(new Vector2(1, i / n));
  const g = new LatheGeometry(pts, 48, Math.PI, Math.PI * 2);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const phi = Math.PI + u * Math.PI * 2;
    const y = lerp(y0, yTop(u), v);
    const rr = r(y);
    p.setXYZ(i, rr * Math.sin(phi), y, rr * Math.cos(phi) * zScale);
    uv.setY(i, vFrom + (1 - vFrom) * v);
  }
  g.computeVertexNormals();
  return g;
}

/** the strap of the singlet over one shoulder (x = ±0.15), front to back, reading the plain shade */
function strap(x: number) {
  const pts: Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * Math.PI;
    pts.push(new Vector3(x, 0.66 + 0.2 * Math.sin(t), 0.19 * Math.cos(t) * (t < Math.PI / 2 ? 1 : 0.95)));
  }
  return solidUv(new TubeGeometry(new CatmullRomCurve3(pts), 20, 0.017, 8, false), 0.012, 0.5);
}

/** the sleeve's v range and where its outer side sits on the texture (the side stripe) */
const SIDE_U = { L: TEX.sides[1], R: TEX.sides[0] } as const;

/**
 * A thigh sleeve for the leg on `side` ("L" at +x, "R" at -x), from `top` to `bot` (leg space).
 * Its UVs fold round the leg so the outer side reads the side stripe and the rest the plain shade
 * (u stays within 0.2 of the stripe, toward the front), the bottom edge reading the hem.
 */
function sleeve(side: "L" | "R", top: number, bot: number, rTop: number, rBot: number) {
  const g = new CylinderGeometry(rTop, rBot, top - bot, 22, 3, true).translate(0, (top + bot) / 2, 0);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const out = side === "L" ? Math.PI / 2 : -Math.PI / 2;
  const dir = side === "L" ? -1 : 1;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getX(i), p.getZ(i));
    let d = a - out;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    uv.setXY(i, SIDE_U[side] + dir * 0.2 * (Math.abs(d) / Math.PI), ((p.getY(i) - bot) / (top - bot)) * TEX.sleeveV);
  }
  return g;
}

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
  const V = TEX.sleeveV;
  const BV = TEX.bandV;
  const shells: Record<Bottoms, BufferGeometry> = {
    // satin trunks, high-waisted and flared, the wide waistband from v 0.8
    trunks: shell(0.2, 0.436, (tv) => lerp(0.24, 0.213, Math.min(1, tv / BV)) + band(tv, BV, 0.014), 0, 0.92),
    // fight shorts: looser at the leg, the band on top; the sleeves carry the hem
    shorts: shell(0.21, 0.44, (tv) => lerp(0.24, 0.215, Math.min(1, (tv - V) / (BV - V))) + band(tv, BV, 0.012), V, 0.92),
    // tights: snug, a narrow band
    tights: shell(0.205, 0.43, (tv) => lerp(0.214, 0.205, (tv - V) / (1 - V)) + band(tv, BV, 0.01), V, 0.92),
    // the singlet: hugs the body from the hips to the chest, cut low under the arms, two straps
    singlet: merge([
      cutShell(
        0.215,
        (u) => 0.71 - 0.15 * Math.sin(u * Math.PI * 2) ** 2,
        (y) => Math.max(bodyRadius(y) + 0.012, 0.205 - 0.3 * Math.max(0, y - 0.22)),
        V,
        0.9,
      ),
      strap(0.15),
      strap(-0.15),
    ]),
  };
  const pair = (top: number, bot: number, rTop: number, rBot: number): [BufferGeometry, BufferGeometry] => [sleeve("L", top, bot, rTop, rBot), sleeve("R", top, bot, rTop, rBot)];
  const sleeves = {
    shorts: pair(0.05, -0.12, 0.108, 0.1),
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
  const arms = merge([new CylinderGeometry(0.088, 0.08, 0.21, 16, 1, true).translate(0, -0.07, 0), new TorusGeometry(0.079, 0.014, 6, 16).rotateX(Math.PI / 2).translate(0, -0.175, 0)]);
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

/** a 5-point star */
function star(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

/** a canvas and its texture for one fighter's kit */
export function kitCanvas(): { canvas: HTMLCanvasElement; tex: CanvasTexture } {
  const canvas = document.createElement("canvas");
  canvas.width = TEX.w;
  canvas.height = TEX.h;
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return { canvas, tex };
}

/**
 * Paint a fighter's shorts / singlet (TEX's layout: x = u × width, y = (1 − v) × height). The
 * texels are about 1.3× wider on the body than they are tall, so lettering is drawn squeezed by
 * that much to read square. v0.6 branding: SIMP CULT on the front of the waistband (the singlet's
 * chest), the name on the back, MONAD down each side stripe (src/lib/brand/marks.ts).
 */
export function paintKit(canvas: HTMLCanvasElement, o: ChogOutfit) {
  const c = canvas.getContext("2d")!;
  const W = canvas.width;
  const H = canvas.height;
  const X = (u: number) => u * W;
  const Y = (v: number) => (1 - v) * H;
  const singlet = o.bottoms === "singlet";
  c.clearRect(0, 0, W, H);
  c.fillStyle = o.main;
  c.fillRect(0, 0, W, H);
  // satin: a soft sheen down the middle of each panel
  const sheen = c.createLinearGradient(0, 0, 0, H);
  sheen.addColorStop(0, "rgba(255,255,255,0.0)");
  sheen.addColorStop(0.55, "rgba(255,255,255,0.08)");
  sheen.addColorStop(1, "rgba(0,0,0,0.12)");
  c.fillStyle = sheen;
  c.fillRect(0, 0, W, H);

  /* the motif, over the body between the hem and the band */
  const top = singlet ? 0.98 : TEX.bandV;
  c.save();
  c.beginPath();
  c.rect(0, Y(top), W, Y(TEX.hemV) - Y(top));
  c.clip();
  c.fillStyle = o.trim;
  c.strokeStyle = o.trim;
  if (o.motif === "flames") {
    // tongues of flame up from the hem, a darker core in each
    for (let pass = 0; pass < 2; pass++) {
      c.fillStyle = pass ? "rgba(0,0,0,0.18)" : o.trim;
      for (let x = -32; x < W + 64; x += 64) {
        const hgt = (pass ? 0.2 : 0.34) + 0.12 * Math.sin(x * 0.07);
        c.beginPath();
        c.moveTo(x - 30, Y(TEX.hemV));
        c.quadraticCurveTo(x - 26, Y(TEX.hemV + hgt * 0.5), x + 6, Y(TEX.hemV + hgt));
        c.quadraticCurveTo(x - 4, Y(TEX.hemV + hgt * 0.45), x + 30, Y(TEX.hemV));
        c.closePath();
        c.fill();
      }
    }
  } else if (o.motif === "stars") {
    let s = o.number * 7919 + 17;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 26; i++) {
      const u = rnd();
      const v = lerp(TEX.hemV + 0.06, top - 0.06, rnd());
      // keep the front lettering and the side numbers clear
      if (Math.abs(u - 0.5) < 0.09 && v > top - 0.2) continue;
      if (TEX.sides.some((su) => Math.abs(u - su) < 0.06)) continue;
      star(c, X(u), Y(v), 9 + rnd() * 6);
    }
  } else if (o.motif === "checks") {
    const sq = 16;
    for (let row = 0; row < 2; row++)
      for (let x = 0; x * sq < W; x++) if ((x + row) % 2 === 0) c.fillRect(x * sq, Y(TEX.hemV) - (row + 1) * sq, sq, sq);
  } else if (o.motif === "bolt") {
    for (const su of TEX.sides) {
      const x = X(su + (su < 0.5 ? 0.075 : -0.075));
      const y0 = Y(top - 0.06);
      const y1 = Y(TEX.hemV + 0.04);
      const k = y1 - y0;
      c.beginPath();
      c.moveTo(x + 10, y0);
      c.lineTo(x - 14, y0 + k * 0.52);
      c.lineTo(x + 2, y0 + k * 0.52);
      c.lineTo(x - 10, y1);
      c.lineTo(x + 16, y0 + k * 0.42);
      c.lineTo(x + 1, y0 + k * 0.42);
      c.lineTo(x + 18, y0);
      c.closePath();
      c.fill();
    }
  }
  c.restore();

  /* the side stripes (and the panel's number) */
  for (const su of TEX.sides) {
    const x = X(su);
    c.fillStyle = o.trim;
    if (o.stripe === "piping") c.fillRect(x - 5, 0, 10, H);
    else if (o.stripe === "double") {
      c.fillRect(x - 15, 0, 9, H);
      c.fillRect(x + 6, 0, 9, H);
    } else {
      c.fillRect(x - 46, 0, 92, H);
      c.fillStyle = o.main;
      c.fillRect(x - 46, 0, 5, H);
      c.fillRect(x + 41, 0, 5, H);
    }
  }
  // v0.6: MONAD down each leg, on the side stripe (it faces the camera: the fighters square up along
  // the fight line), the hip's number beside it toward the front
  const legTop = singlet ? 0.9 : TEX.bandV - 0.03;
  const legBot = singlet ? 0.2 : o.bottoms === "trunks" ? TEX.hemV + 0.04 : TEX.sleeveV + 0.02;
  for (const su of TEX.sides) {
    const len = Y(legBot) - Y(legTop);
    c.save();
    c.translate(X(su), (Y(legTop) + Y(legBot)) / 2);
    c.rotate(Math.PI / 2);
    // rotated, the canvas's x runs down the leg: the mark's height is the texture's u (the squeeze applies to it)
    drawMonadMark(c, -len / 2, -X(0.034), len, X(0.068));
    c.restore();
  }
  const numV = singlet ? 0.5 : (TEX.bandV + TEX.sleeveV) / 2 + 0.04;
  for (const su of TEX.sides) {
    const x = X(su + (su < 0.5 ? 0.075 : -0.075));
    c.save();
    c.translate(x, Y(numV));
    c.scale(0.78, 1);
    plainText(c, String(o.number), 0, 0, H * 0.17, o.trim, 900, 0.12);
    c.restore();
  }

  /* the hem, the band and its lettering (the singlet: a trim edge and the name across the chest) */
  c.fillStyle = o.trim;
  c.fillRect(0, Y(TEX.hemV), W, H - Y(TEX.hemV));
  if (singlet) {
    // v0.6: SIMP CULT across the chest (the name goes on the back, over the seam)
    c.fillRect(0, 0, W, Y(0.965));
    c.save();
    c.translate(X(0.5), Y(TEX.chestV));
    c.scale(0.78, 1);
    drawSimpMark(c, -X(0.15) / 0.78, -H * 0.075, (2 * X(0.15)) / 0.78, H * 0.15, { color: o.trim, heartColor: BRAND.simpPink });
    c.restore();
    for (const x0 of [0, W]) {
      c.save();
      c.translate(x0, Y(TEX.chestV));
      c.scale(0.78, 1);
      fitText(c, o.band, X(0.2) / 0.78, H * 0.11, o.trim);
      c.restore();
    }
  } else {
    c.fillRect(0, 0, W, Y(TEX.bandV));
    // a pinstripe in the shade under the band
    c.fillStyle = o.main;
    c.fillRect(0, Y(TEX.bandV) - 4, W, 3);
    // v0.6: SIMP CULT on the front of the waistband, in the shade with the pink heart
    const bandMid = Y((TEX.bandV + 1) / 2);
    const bandH = H * (1 - TEX.bandV);
    c.save();
    c.translate(X(0.5), bandMid);
    c.scale(0.78, 1);
    drawSimpMark(c, -X(0.15) / 0.78, -bandH * 0.42, (2 * X(0.15)) / 0.78, bandH * 0.84, { color: o.main, heartColor: BRAND.simpPink });
    c.restore();
    // the fighter's name on the back of the band (drawn at both edges: it wraps over the seam)
    for (const x0 of [0, W]) {
      c.save();
      c.translate(x0, bandMid);
      c.scale(0.78, 1);
      drawTextPrint(c, o.band, -X(0.11) / 0.78, -bandH * 0.36, (2 * X(0.11)) / 0.78, bandH * 0.72, o.main, 900);
      c.restore();
    }
  }
  // the straps' plain swatch at the back seam
  c.fillStyle = o.main;
  c.fillRect(0, Y(0.62), X(0.025), Y(0.38) - Y(0.62));
}

/** lettering at most `room` px wide (shrinking from `size`), dark-edged; measured in the overlay's own font */
function fitText(c: CanvasRenderingContext2D, text: string, room: number, size: number, fill: string) {
  c.save();
  c.globalAlpha = 0;
  plainText(c, text, 0, 0, 100, fill, 900, 0); // sets the font at 100 px (drawn invisibly) so it can be measured
  const at100 = Math.max(1, c.measureText(text).width);
  c.restore();
  plainText(c, text, 0, 0, Math.min(size, (100 * room) / at100), fill, 900, 0.12);
}
