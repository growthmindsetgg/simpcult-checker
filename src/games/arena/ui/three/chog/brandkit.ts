/**
 * Chog Fight's branded fight gear (v0.6): every fighter's jersey (a fitted rash guard: SIMP CULT on
 * the chest, its name and number on the back, Monad's mark on both sleeves and under the number) and
 * its SIMPCULT headband. One canvas per fighter carries all three (BRAND_TEX: the jersey's body, the
 * sleeves, the band), painted from its kit (chog/outfit.ts: the corner's shade, the fighter's trim,
 * its style, motif, name and number), so the red and blue corners still read at a glance and no two
 * kits are cut the same: boxers wear pinstripes under a dark yoke, MMA fighters slashed panels,
 * brawlers a chest hoop, wrestlers a two-tone split. The motif (flames, stars, checks, a bolt)
 * runs on from the shorts. The shorts and the singlet are painted on the kit canvas (chog/wardrobe.ts
 * paintKit), with the same tools: prints are placed in millimetres on the cloth, so none is stretched.
 *
 * Marks only from src/lib/brand/marks.ts: nothing downloaded. Cost per fighter: 4 draw calls (jersey,
 * 2 sleeves, band), one 2:1 texture (wardrobe.ts kitDetail wide).
 *
 * Spaces as chog/rig.ts: chog space (feet at 0, facing +z) for the jersey and the band, arm space
 * (shoulder at 0, the arm down -y) for the sleeves. Nothing here is mirrored, so the lettering
 * reads the right way round on both corners.
 *
 * Tuning: BRAND_TEX (the canvas's layout), GUARD (the jersey's and the sleeves' shape), HEADBAND.
 */
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, LatheGeometry, TorusGeometry, Vector2 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BRAND, HEART_PATH, drawMonadMark, drawSimpMark } from "../../../../../lib/brand/marks";
import type { ChogOutfit } from "./outfit";
import { HEAD } from "./palette";
import { bodyRadius, bolt, checks, clothGrid, clothPrint, flames, jerseyName, jerseyNumber, kitCanvas, kitColors, kitPainted, meshHoles, piping, stars, stitch, tone } from "./wardrobe";

/** the brand canvas (v): the jersey's body over [body, 1] (its collar rib the top `rib`), the sleeves over [sleeve, body), the band below */
export const BRAND_TEX = { body: 0.36, rib: 0.03, sleeve: 0.13 } as const;

/** the jersey: from the waist (under the shorts' band) to a crew neck under the chin; short sleeves on the arms */
export const GUARD = {
  /** chog space: bottom and collar heights, how far it stands off the fur, the body's front-back squash (rig.ts bodyGeometry) */
  y0: 0.39,
  y1: 0.838,
  off: 0.007,
  zScale: 0.9,
  /** arm space: the sleeve's cuff, where its shoulder cap starts, its radius over the arm's (0.065) and at the cuff (over the "wraps" gear's crossed tape, rig.ts) */
  sleeveBot: -0.128,
  sleeveCap: -0.03,
  sleeveR: 0.0725,
  cuffR: 0.082,
} as const;

/** the headband: centre height over the head's centre, depth, how far it stands off the head, the forward tip */
export const HEADBAND = { dy: 0.15, h: 0.064, scale: 1.06, tip: 0.12 } as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;

const merge = (parts: BufferGeometry[]) => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error("chog brand kit merge failed");
  return g;
};

export type BrandKit = { guard: BufferGeometry; sleeve: BufferGeometry; band: BufferGeometry };

/** the sleeve's cloth from the cuff up over the shoulder cap (m) */
const SLEEVE_LEN = GUARD.sleeveCap - GUARD.sleeveBot + (Math.PI / 2) * GUARD.sleeveR;

export function brandKitGeometry(): BrandKit {
  const G = GUARD;
  const T = BRAND_TEX;
  // the jersey: round the body, the seam at the back (u 0 back, 0.5 front), a rolled rib at the neck
  const v = (y: number) => T.body + 0.003 + (1 - T.body - 0.003) * ((y - G.y0) / (G.y1 - G.y0));
  const neckR = bodyRadius(G.y1) + G.off;
  const collar = new TorusGeometry(neckR, 0.0125, 10, 64);
  {
    // the rib reads the collar strip: u once round it, its thickness across the strip
    const uv = collar.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), 1 - T.rib * lerp(0.15, 0.85, uv.getY(i)));
    collar.rotateX(Math.PI / 2).scale(1, 1.15, G.zScale).translate(0, G.y1 - 0.002, 0);
  }
  const guard = merge([clothGrid(72, 26, (_u, t) => ({ r: bodyRadius(lerp(G.y0, G.y1, t)) + G.off, y: lerp(G.y0, G.y1, t) }), v, G.zScale), collar]);

  // a sleeve (both arms share it), its cap set over the shoulder: u 0.25 is the arm's +x side, 0.75 its -x side (each arm's outer side is drawn)
  const prof: { r: number; y: number; s: number }[] = [
    { r: G.cuffR, y: G.sleeveBot, s: 0 },
    // out to nearly the cuff's width just under the shoulder: a tee's loose sleeve
    { r: G.cuffR - 0.0015, y: G.sleeveCap - 0.032, s: G.sleeveCap - 0.032 - G.sleeveBot },
    { r: G.sleeveR, y: G.sleeveCap, s: G.sleeveCap - G.sleeveBot },
  ];
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    prof.push({ r: Math.max(0.001, G.sleeveR * Math.cos(a)), y: G.sleeveCap + G.sleeveR * Math.sin(a), s: G.sleeveCap - G.sleeveBot + G.sleeveR * a });
  }
  const sleeveV = (s: number) => T.sleeve + 0.004 + (T.body - T.sleeve - 0.008) * (s / SLEEVE_LEN);
  const arm = new LatheGeometry(prof.map((p) => new Vector2(p.r, p.y)), 28);
  {
    const uv = arm.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setY(i, sleeveV(prof[i % prof.length].s));
  }
  const cuff = piping(() => ({ r: G.cuffR, y: G.sleeveBot }), 1, 0.0055, [0.5, sleeveV(0.004)], 28);
  const sleeve = merge([arm, cuff]);

  // the band: each edge round the head's cross-section at its own height (a frustum hugging the
  // head's curve), a touch proud of it, tipped down at the front
  const B = HEADBAND;
  const ring = (dy: number) => Math.sqrt(Math.max(0, 1 - ((B.dy + dy) / HEAD.ry) ** 2)) * B.scale;
  const seg = 56;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const phi = Math.PI + u * TAU;
    for (const [j, dy] of [
      [0, -B.h / 2],
      [1, B.h / 2],
    ] as const) {
      const k = ring(dy);
      pos.push(HEAD.rx * k * Math.sin(phi), B.dy + dy, HEAD.rz * k * Math.cos(phi));
      uvs.push(u, lerp(0.004, T.sleeve - 0.004, j));
    }
    if (i < seg) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const band = new BufferGeometry();
  band.setAttribute("position", new Float32BufferAttribute(pos, 3));
  band.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  band.setIndex(idx);
  band.rotateX(B.tip).translate(0, HEAD.cy, 0);
  band.computeVertexNormals();
  return { guard, sleeve, band };
}

/** one fighter's brand canvas: the same size as its kit's (wardrobe.ts kitDetail) */
export const brandCanvas = (): { canvas: HTMLCanvasElement; tex: CanvasTexture } => kitCanvas();

type C2 = CanvasRenderingContext2D;

/** the jersey's cut, painted under the marks (mm: x round the body from the back, y down from the collar) */
function paintCut(c: C2, o: ChogOutfit, K: ReturnType<typeof kitColors>, round: number, tall: number) {
  const all = (y: number, h: number, color: string) => {
    c.fillStyle = color;
    c.fillRect(0, y, round, h);
  };
  const sides = [0.25 * round, 0.75 * round];
  const panel = 60;
  const sidePanels = (from: number) => {
    for (const x of sides) {
      c.fillStyle = K.deep;
      c.fillRect(x - panel, from, panel * 2, tall);
      meshHoles(c, x - panel, from + 4, panel * 2, tall - from, "rgba(0,0,0,0.3)");
      c.fillStyle = K.trim;
      for (const k of [-1, 1]) c.fillRect(x + k * panel - 2.5, from, 5, tall);
      stitch(c, (q) => [-1, 1].forEach((k) => (q.moveTo(x + k * (panel + 8), from), q.lineTo(x + k * (panel + 8), tall))), "#ffffff", 0.4);
    }
  };
  if (o.bottoms === "singlet") {
    // under a singlet only the shoulders show: a plain dark mesh
    all(0, tall, K.deep);
    meshHoles(c, 0, 26, round, tall - 26, "rgba(0,0,0,0.26)", 9);
    return;
  }
  switch (o.style) {
    case "boxer": {
      // old-school: pinstripes under a dark yoke
      const n = 30;
      c.fillStyle = K.trim;
      c.globalAlpha = 0.5;
      for (let i = 0; i < n; i++) c.fillRect(((i + 0.5) * round) / n - 1.3, 0, 2.6, tall);
      c.globalAlpha = 1;
      sidePanels(0);
      all(0, 104, K.deep);
      all(104, 7, K.trim);
      all(115, 2.4, K.trim);
      stitch(c, (q) => (q.moveTo(0, 98), q.lineTo(round, 98)), "#ffffff", 0.45);
      break;
    }
    case "mma": {
      // slashed: tonal blades sweep down from the sides to the front and back
      all(0, tall, K.deep);
      const w = round / 4;
      // a blade `h` deep: at `y` on the sides, 96 lower on the front and back centre lines
      const blade = (y: number, h: number, color: string) => {
        c.fillStyle = color;
        c.beginPath();
        for (const x of [0, round / 2, round])
          for (const k of [-1, 1]) {
            c.moveTo(x, y + 96);
            c.lineTo(x + k * w, y);
            c.lineTo(x + k * w, y + h);
            c.lineTo(x, y + 96 + h);
            c.closePath();
          }
        c.fill("nonzero");
      };
      blade(-150, 158, K.main);
      blade(166, 92, K.main);
      blade(160, 5, K.trim);
      blade(272, 20, tone(K.main, 0.22));
      blade(304, 9, K.main);
      break;
    }
    case "brawler": {
      // a wide hoop round the chest, piped top and bottom
      sidePanels(0);
      all(118, 150, K.trim);
      all(126, 134, K.dark);
      all(131, 124, K.deep);
      stitch(c, (q) => [111, 275].forEach((y) => (q.moveTo(0, y), q.lineTo(round, y))), "#ffffff", 0.45);
      break;
    }
    case "wrestler": {
      // a two-tone split: the shade over the chest, the panel tone under a double welt
      sidePanels(0);
      all(268, tall, K.deep);
      meshHoles(c, 0, 282, round, tall - 282, "rgba(0,0,0,0.22)", 9);
      all(262, 8, K.trim);
      all(275, 3, K.trim);
      break;
    }
  }
  /* the motif runs on from the shorts, above the waistband */
  c.fillStyle = K.trim;
  if (o.motif === "flames") {
    flames(c, 0, round, tall - 30, 112, 74);
    c.fill();
    c.fillStyle = K.dark;
    flames(c, 0, round, tall - 30, 66, 74);
    c.fill();
  } else if (o.motif === "stars") {
    if (o.style === "boxer") stars(c, 0, 26, round, 68, 52, 9);
    else stars(c, 0, 290, round, 100, 60, 11);
  } else if (o.motif === "checks") {
    checks(c, 0, round, tall - 46, 2, 20, K.trim, K.dark);
  } else if (o.motif === "bolt") {
    for (const s of [0.355, 0.645]) {
      bolt(c, s * round, 312, 120, s > 0.5);
      c.fillStyle = K.trim;
      c.fill();
    }
  }
}

/** Paint a fighter's jersey, sleeves and band (BRAND_TEX's layout; x = u × width, y = (1 − v) × height). */
export function paintBrandKit(canvas: HTMLCanvasElement, o: ChogOutfit) {
  kitPainted.set(canvas, () => paintBrandKit(canvas, o));
  const c = canvas.getContext("2d")!;
  const W = canvas.width;
  const H = canvas.height;
  const T = BRAND_TEX;
  const G = GUARD;
  const K = kitColors(o);
  c.setTransform(1, 0, 0, 1, 0, 0);

  /* the jersey */
  const bh = (1 - T.body) * H;
  const tall = (G.y1 - G.y0) * 1000;
  const sy = bh / (G.y1 - G.y0);
  const sx = (y: number) => W / (TAU * (bodyRadius(y) + G.off) * 0.951);
  const round = (W / sx(0.62)) * 1000;
  c.save();
  c.beginPath();
  c.rect(0, 0, W, bh);
  c.clip();
  c.fillStyle = K.main;
  c.fillRect(0, 0, W, bh);
  c.save();
  c.scale(W / round, sy / 1000);
  paintCut(c, o, K, round, tall);
  // a little shade where the shorts' band meets it
  const g = c.createLinearGradient(0, tall - 80, 0, tall - 46);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.3)");
  c.fillStyle = g;
  c.fillRect(0, tall - 80, round, 80);
  // the collar: ribbed, in the trim, a stitched seam under it
  const rib = T.rib * (tall / (1 - T.body));
  c.fillStyle = K.trim;
  c.fillRect(0, 0, round, rib);
  c.fillStyle = "rgba(0,0,0,0.16)";
  for (let x = 0; x < round; x += 8) c.fillRect(x, 0, 3, rib);
  stitch(c, (q) => (q.moveTo(0, rib + 6), q.lineTo(round, rib + 6)), "#ffffff", 0.5);
  c.restore();

  const print = (u: number, mm: number, fn: (c: C2) => void) => clothPrint(c, u, (mm / 1000) * sy, sx(G.y1 - mm / 1000), sy, fn);
  if (o.bottoms !== "singlet") {
    const chest = o.style === "brawler" ? 193 : o.style === "mma" ? 178 : 186;
    const onChest = o.style === "brawler" ? K.onDeep : K.onMain;
    print(0.5, chest, (q) => drawSimpMark(q, -140, -40, 280, 80, { color: onChest, heartColor: BRAND.simpPink }));
    // the back: the name, the number, Monad's mark (under the mane, clear of the waistband)
    print(0, 143, (q) => jerseyName(q, o.band, 0, 0, o.style === "brawler" ? 33 : 38, 230, onChest, K.dark));
    print(0, 246, (q) => jerseyNumber(q, o.number, 0, 0, 132, K.trim, K.dark));
    const low = o.style === "wrestler" || o.style === "mma" ? K.onDeep : K.onMain;
    if (o.motif !== "flames" && o.motif !== "checks") print(0, 354, (q) => drawMonadMark(q, -95, -19, 190, 38, { color: low, glyph: low, weight: 900 }));
  }
  c.restore();

  /* the sleeves: the shoulder cap in the panel tone under a trim welt, a ribbed cuff, Monad's mark on each outer side */
  const st = (1 - T.body) * H;
  const sh = (T.body - T.sleeve) * H;
  c.save();
  c.beginPath();
  c.rect(0, st, W, sh);
  c.clip();
  c.translate(0, st + sh);
  const armRound = TAU * G.sleeveR * 1000;
  c.scale(W / armRound, sh / (SLEEVE_LEN * 1000));
  const len = SLEEVE_LEN * 1000;
  // y up the sleeve is negative from here: -len the cap's top, 0 the cuff
  const dark = o.style === "mma" || o.bottoms === "singlet";
  c.fillStyle = dark ? K.deep : K.main;
  c.fillRect(0, -len, armRound, len);
  c.fillStyle = dark ? K.main : K.deep;
  c.fillRect(0, -len, armRound, len - 112);
  c.fillStyle = K.trim;
  c.fillRect(0, -112, armRound, 5);
  c.fillRect(0, -21, armRound, 21);
  c.fillStyle = "rgba(0,0,0,0.14)";
  for (let x = 0; x < armRound; x += 6.5) c.fillRect(x, -19, 2.4, 19);
  stitch(c, (q) => [-26, -103].forEach((y) => (q.moveTo(0, y), q.lineTo(armRound, y))), "#ffffff", 0.5);
  const ink = dark ? K.onDeep : K.onMain;
  for (const su of [0.25, 0.75]) drawMonadMark(c, su * armRound - 46, -93, 92, 58, { layout: "stack", color: ink, glyph: ink, weight: 900 });
  c.restore();

  /* the band: near-black, bound in the trim, SIMPCULT four times round (one always faces the camera), pink hearts between */
  const hh = T.sleeve * H;
  const bandH = HEADBAND.h * 1000 * 1.12;
  const bandRound = 1230;
  c.save();
  c.beginPath();
  c.rect(0, H - hh, W, hh);
  c.clip();
  c.translate(0, H - hh);
  c.scale(W / bandRound, hh / bandH);
  c.fillStyle = "#150c1c";
  c.fillRect(0, 0, bandRound, bandH);
  c.fillStyle = "rgba(255,255,255,0.045)";
  for (let y = 9; y < bandH - 9; y += 3.4) c.fillRect(0, y, bandRound, 1.2);
  c.fillStyle = K.trim;
  c.fillRect(0, 0, bandRound, 7.5);
  c.fillRect(0, bandH - 7.5, bandRound, 7.5);
  stitch(c, (q) => [11.5, bandH - 11.5].forEach((y) => (q.moveTo(0, y), q.lineTo(bandRound, y))), K.trim, 0.55);
  const heart = new Path2D(HEART_PATH);
  for (let i = 0; i <= 4; i++) {
    if (i < 4) jerseyName(c, "SIMPCULT", ((i + 0.5) / 4) * bandRound, bandH / 2, 36, 214, "#ffffff");
    // a heart on each seam between the words
    c.save();
    c.translate((i / 4) * bandRound, bandH / 2);
    c.scale(1.7, 1.7);
    c.translate(-8, -7);
    c.fillStyle = BRAND.simpPink;
    c.fill(heart);
    c.restore();
  }
  c.restore();
}
