/**
 * Every texture in Chog Fight is painted here, in code, at a small size: the face masks (four
 * expressions), a fur micro-normal, the ring canvas, the neon sign and the impact star. Nothing is
 * loaded or traced; all of it is disposed with the scene.
 */
import { CanvasTexture, ClampToEdgeWrapping, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { BLUSH, CHOG, EYE, FACE, HEAD, MOUTH } from "./palette";
import { brandLockupAspect, drawBrandLockup, drawSimpEyes } from "../../../../../lib/brand/marks";

/** small deterministic PRNG (mulberry32), so every paint is the same on every load */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("2d canvas unavailable");
  return { c, g };
}

function tex(c: HTMLCanvasElement, color: boolean, anisotropy = 4): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = anisotropy;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/* ── the face ─────────────────────────────────────────────────────────────────────────────── */

export type Expression = 0 | 1 | 2 | 3 | 4; // happy, hurt, ko, grin, focus (the intent before a blow)
export const EXPR = { happy: 0, hurt: 1, ko: 2, grin: 3, focus: 4 } as const;

const FN = 512;
/** canvas position of a point on the head given (phi from straight ahead, theta from the crown) */
const fx = (phiRel: number) => ((phiRel + FACE.phiHalf) / (2 * FACE.phiHalf)) * FN;
const fy = (theta: number) => ((theta - FACE.th0) / FACE.thLen) * FN;
/** canvas pixels per metre of head surface, at theta */
const kx = (theta: number) => FN / (2 * FACE.phiHalf) / (HEAD.rx * Math.sin(theta));
const ky = FN / FACE.thLen / HEAD.ry;

function softEllipse(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, alpha: number) {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, color);
  gr.addColorStop(0.55, color);
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.globalAlpha = alpha;
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function mouthD(g: CanvasRenderingContext2D, cx: number, cy: number, hw: number, h: number) {
  // the open happy mouth: a gently curved top lip, a round bottom, a pink tongue
  g.save();
  g.beginPath();
  g.moveTo(cx - hw, cy);
  g.quadraticCurveTo(cx, cy + h * 0.16, cx + hw, cy);
  g.bezierCurveTo(cx + hw * 0.9, cy + h * 1.15, cx - hw * 0.9, cy + h * 1.15, cx - hw, cy);
  g.closePath();
  g.fillStyle = CHOG.mouth;
  g.fill();
  g.clip();
  g.fillStyle = CHOG.tongue;
  g.beginPath();
  g.ellipse(cx + hw * 0.12, cy + h * 0.98, hw * 0.62, h * 0.42, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.beginPath();
  g.moveTo(cx - hw, cy);
  g.quadraticCurveTo(cx, cy + h * 0.16, cx + hw, cy);
  g.bezierCurveTo(cx + hw * 0.9, cy + h * 1.15, cx - hw * 0.9, cy + h * 1.15, cx - hw, cy);
  g.closePath();
  g.lineWidth = 5;
  g.lineJoin = "round";
  g.strokeStyle = CHOG.mouthLine;
  g.stroke();
}

function paintFace(expr: Expression): HTMLCanvasElement {
  const { c, g } = canvas(FN, FN);
  const r = rng(11 + expr);
  // the mask: the art's rounded shield of cream (broad cheeks, a round chin), its top edge cut by
  // three points of fur hanging into the forehead (the zigzag "bangs")
  const cx = FN / 2;
  const cy = fy(1.52);
  const hw = (0.86 / (2 * FACE.phiHalf)) * FN;
  const top = fy(0.98);
  const chin = fy(2.12);
  const notches: [x: number, depth: number, half: number][] = [
    [cx - 96, 50, 30],
    [cx + 4, 40, 26],
    [cx + 98, 48, 30],
  ];
  const mask = new Path2D();
  mask.moveTo(cx - hw, top + 34);
  mask.quadraticCurveTo(cx - hw * 0.96, top + 4, cx - hw * 0.7, top);
  for (const [x, depth, half] of notches) {
    mask.lineTo(x - half, top - 2);
    mask.lineTo(x, top + depth);
    mask.lineTo(x + half, top - 2);
  }
  mask.lineTo(cx + hw * 0.7, top);
  mask.quadraticCurveTo(cx + hw * 0.96, top + 4, cx + hw, top + 34);
  mask.bezierCurveTo(cx + hw * 1.04, cy + 70, cx + hw * 0.78, chin, cx, chin);
  mask.bezierCurveTo(cx - hw * 0.78, chin, cx - hw * 1.04, cy + 70, cx - hw, top + 34);
  mask.closePath();
  const gr = g.createRadialGradient(cx, cy - 30, 30, cx, cy + 20, hw * 1.05);
  gr.addColorStop(0, CHOG.creamHi);
  gr.addColorStop(0.6, CHOG.cream);
  gr.addColorStop(1, CHOG.creamShade);
  g.fillStyle = gr;
  g.fill(mask);
  // velvet grain
  g.save();
  g.clip(mask);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(120,90,60,0.05)";
    g.fillRect(r() * FN, r() * FN, 1.5, 1.5);
  }
  g.restore();
  // a soft dark line where the mask meets the fur (the art's outline, felt rather than drawn)
  g.save();
  g.globalCompositeOperation = "source-atop";
  g.strokeStyle = "rgba(70,30,90,0.6)";
  g.lineWidth = 10;
  g.filter = "blur(3px)";
  g.stroke(mask);
  g.filter = "none";

  // sockets: a faint shade where the eyes sit, so they read as set into the face
  for (const s of [-1, 1]) {
    const ex = fx(s * EYE.phi);
    const ey = fy(EYE.theta);
    softEllipse(g, ex, ey + 6, EYE.rx * kx(EYE.theta) * 1.5, EYE.ry * ky * 1.32, "rgb(186,160,130)", 0.42);
  }
  // the blush: Chog's pink under-eye marks
  for (const s of [-1, 1]) {
    const bx = fx(s * BLUSH.phi);
    const by = fy(BLUSH.theta);
    const rx = 0.058 * kx(BLUSH.theta);
    const ry = 0.03 * ky;
    g.save();
    g.filter = "blur(1.5px)";
    g.fillStyle = CHOG.blush;
    g.beginPath();
    g.ellipse(bx, by, rx, ry, s * 0.12, 0, Math.PI * 2);
    g.fill();
    // the bag's lower crease, so it reads as a puffy pouch under the eye, not a cheek blush
    g.strokeStyle = "rgba(120,30,70,0.45)";
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(bx, by + ry * 0.2, rx * 0.92, ry * 0.85, s * 0.12, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
    g.filter = "none";
    g.restore();
    softEllipse(g, bx, by - ry * 0.35, rx * 0.55, ry * 0.35, "#f17aac", 0.6);
  }

  const mx = cx;
  const my = fy(MOUTH.theta);
  // the muzzle: a soft shade under the nose and two creases out to the mouth corners, so the
  // lower face reads as a snout with some bone in it rather than a flat round baby face
  softEllipse(g, mx, my - 46, 86, 30, "rgba(255,252,236,1)", 0.5);
  g.save();
  g.filter = "blur(2.5px)";
  g.strokeStyle = "rgba(150,110,80,0.38)";
  g.lineWidth = 6;
  g.lineCap = "round";
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(mx + s * 22, my - 74);
    g.quadraticCurveTo(mx + s * 70, my - 52, mx + s * 66, my - 8);
    g.stroke();
  }
  // the chin: a shade under the mouth
  softEllipse(g, mx, my + 38, 54, 16, "rgba(170,130,95,1)", 0.22);
  g.filter = "none";
  g.restore();
  if (expr === EXPR.focus) {
    // intent: lips pressed into a hard flat line (the 3D brows carry the glare)
    g.lineCap = "round";
    g.strokeStyle = CHOG.mouthLine;
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(mx - 34, my - 4);
    g.quadraticCurveTo(mx, my - 12, mx + 34, my - 4);
    g.stroke();
  } else if (expr === EXPR.happy) {
    // the resting face: the community Chog's small, wavering deadpan mouth (unimpressed, a little
    // weary), the corners turned down
    g.strokeStyle = CHOG.mouthLine;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(mx - 38, my + 4);
    g.quadraticCurveTo(mx - 26, my - 8, mx - 12, my - 4);
    g.quadraticCurveTo(mx, my - 1, mx + 12, my - 5);
    g.quadraticCurveTo(mx + 26, my - 9, mx + 38, my + 4);
    g.stroke();
  }
  else if (expr === EXPR.grin) mouthD(g, mx, my - 24, 64, 66);
  else if (expr === EXPR.hurt) {
    // the grimace: clenched teeth
    g.fillStyle = CHOG.mouth;
    g.beginPath();
    g.roundRect(mx - 44, my - 20, 88, 34, 16);
    g.fill();
    g.fillStyle = "#fff6ee";
    g.beginPath();
    g.roundRect(mx - 36, my - 14, 72, 22, 9);
    g.fill();
    g.strokeStyle = CHOG.mouthLine;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(mx - 36, my - 3);
    g.lineTo(mx + 36, my - 3);
    for (const t of [-18, 0, 18]) {
      g.moveTo(mx + t, my - 14);
      g.lineTo(mx + t, my + 8);
    }
    g.stroke();
    g.lineWidth = 5;
    g.beginPath();
    g.roundRect(mx - 44, my - 20, 88, 34, 16);
    g.stroke();
  } else {
    // KO: X eyes and a wobbly mouth with the tongue out
    g.strokeStyle = CHOG.eye;
    g.lineCap = "round";
    g.lineWidth = 15;
    for (const s of [-1, 1]) {
      const ex = fx(s * EYE.phi);
      const ey = fy(EYE.theta);
      g.beginPath();
      g.moveTo(ex - 34, ey - 38);
      g.lineTo(ex + 34, ey + 38);
      g.moveTo(ex + 34, ey - 38);
      g.lineTo(ex - 34, ey + 38);
      g.stroke();
    }
    g.lineWidth = 7;
    g.strokeStyle = CHOG.mouthLine;
    g.beginPath();
    for (let i = 0; i <= 24; i++) {
      const x = mx - 48 + i * 4;
      const y = my - 6 + Math.sin(i * 0.8) * 6;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.fillStyle = CHOG.tongue;
    g.beginPath();
    g.ellipse(mx + 18, my + 14, 17, 22, 0.2, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 4;
    g.stroke();
  }
  g.restore();
  return c;
}

export function faceTextures(): CanvasTexture[] {
  return ([0, 1, 2, 3, 4] as Expression[]).map((e) => {
    const t = tex(paintFace(e), true, 8);
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
    return t;
  });
}

/* ── fur micro-normal ─────────────────────────────────────────────────────────────────────── */

/** short fibres as a height field, turned into a tangent-space normal map (tiles) */
export function furNormal(): CanvasTexture {
  const N = 256;
  const { c, g } = canvas(N, N);
  const r = rng(7);
  g.fillStyle = "rgb(128,128,128)";
  g.fillRect(0, 0, N, N);
  g.lineCap = "round";
  for (let i = 0; i < 2600; i++) {
    const x = r() * N;
    const y = r() * N;
    const a = -Math.PI / 2 + (r() - 0.5) * 0.9;
    const L = 5 + r() * 11;
    const light = r() < 0.55;
    g.strokeStyle = light ? `rgba(255,255,255,${0.18 + r() * 0.2})` : `rgba(0,0,0,${0.14 + r() * 0.18})`;
    g.lineWidth = 0.8 + r() * 1.3;
    for (const ox of [-N, 0, N])
      for (const oy of [-N, 0, N]) {
        if (Math.abs(x + ox - N / 2) > N * 0.75 || Math.abs(y + oy - N / 2) > N * 0.75) continue;
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.lineTo(x + ox + Math.cos(a) * L, y + oy + Math.sin(a) * L);
        g.stroke();
      }
  }
  const src = g.getImageData(0, 0, N, N).data;
  const out = g.createImageData(N, N);
  const h = (x: number, y: number) => src[(((y + N) % N) * N + ((x + N) % N)) * 4] / 255;
  const S = 2.2;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * S;
      const dy = (h(x, y + 1) - h(x, y - 1)) * S;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * N + x) * 4;
      out.data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  g.putImageData(out, 0, 0);
  const t = tex(c, false, 4);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
}

/**
 * The fighters' cloth in the normals: one small tile of ribbed knit (V-stitches in columns), used
 * at the jersey's scale and, finer, at the shorts' (one image, two repeats).
 */
export function weaveNormals(): { knit: CanvasTexture; satin: CanvasTexture } {
  const N = 128;
  const { c, g } = canvas(N, N);
  const cells = 8;
  const S = N / cells;
  // the height of a V-stitch column at (x, y): two strands leaning in to the middle, wrapped every cell
  const h = (x: number, y: number) => {
    const u = ((((x % S) + S) % S) / S) * 2 - 1;
    const v = ((((y + Math.abs(u) * S * 0.55) % S) + S) % S) / S;
    return Math.sqrt(Math.max(0, 1 - (Math.abs(u) - 0.5) ** 2 * 3.4)) * (0.55 + 0.45 * Math.sin(v * Math.PI));
  };
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * 1.6;
      const dy = (h(x, y + 1) - h(x, y - 1)) * 1.6;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * N + x) * 4;
      img.data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const knit = tex(c, false, 4);
  knit.wrapS = knit.wrapT = RepeatWrapping;
  // a stitch is about 4.5 mm on the jersey, 3 mm on the shorts
  knit.repeat.set(36, 20);
  const satin = knit.clone();
  satin.repeat.set(56, 15);
  return { knit, satin };
}

/* ── the ring canvas ──────────────────────────────────────────────────────────────────────── */

/** v0.6: the canvas's "MONAD × SIMPCULT" lockups (matTexture): centres (v down the canvas, 0 the back), height px, widest fraction */
export const MAT_BRAND = { at: [0.15, 0.85], h: 64, maxW: 0.6 } as const;

/** `size`: the texture's px (laid out in 1024 units, so every size paints the same canvas) */
export function matTexture(size = 1024): CanvasTexture {
  const N = 1024;
  const { c, g } = canvas(size, size);
  g.scale(size / N, size / N);
  const r = rng(3);
  g.fillStyle = "#56406e";
  g.fillRect(0, 0, N, N);
  // canvas weave
  for (let i = 0; i < N; i += 3) {
    g.fillStyle = `rgba(255,255,255,${0.025 + r() * 0.02})`;
    g.fillRect(0, i, N, 1);
    g.fillStyle = `rgba(20,0,30,${0.03 + r() * 0.02})`;
    g.fillRect(i, 0, 1, N);
  }
  // scuffs and wear, densest where fighters stand
  for (let i = 0; i < 900; i++) {
    const x = N / 2 + (r() - 0.5) * N * 0.8;
    const y = N / 2 + (r() - 0.5) * N * 0.5;
    g.fillStyle = `rgba(${r() < 0.5 ? "255,240,255" : "30,10,40"},${0.03 + r() * 0.05})`;
    g.beginPath();
    g.ellipse(x, y, 2 + r() * 10, 1 + r() * 4, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // edge band (deeper plum) and vignette
  const vg = g.createRadialGradient(N / 2, N / 2, N * 0.2, N / 2, N / 2, N * 0.72);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(18,3,26,0.75)");
  g.fillStyle = vg;
  g.fillRect(0, 0, N, N);
  g.strokeStyle = "rgba(40,10,50,0.6)";
  g.lineWidth = 34;
  g.strokeRect(17, 17, N - 34, N - 34);
  // the emblem: a gold double ring and the room's name
  const gold = "#e2b65a";
  g.strokeStyle = gold;
  g.globalAlpha = 0.85;
  g.lineWidth = 9;
  g.beginPath();
  g.arc(N / 2, N / 2, N * 0.26, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.arc(N / 2, N / 2, N * 0.237, 0, Math.PI * 2);
  g.stroke();
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    g.beginPath();
    g.arc(N / 2 + Math.cos(a) * N * 0.2485, N / 2 + Math.sin(a) * N * 0.2485, 3.2, 0, Math.PI * 2);
    g.fillStyle = gold;
    g.fill();
  }
  g.fillStyle = gold;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = 'italic 700 104px "Bodoni 72", "Didot", "Bodoni MT", Georgia, serif';
  g.fillText("Simp", N / 2, N / 2 + 42);
  g.font = '600 40px "Bodoni 72", "Didot", "Bodoni MT", Georgia, serif';
  g.fillText("A  R  E  N  A", N / 2, N / 2 + 126);
  // the his & hers eyes logo, over the name
  g.globalAlpha = 1;
  drawSimpEyes(g, N / 2 - 135, N / 2 - 200, 270, 180);
  // v0.6: "MONAD × SIMPCULT" painted on the canvas behind the fighters and in front of them (upright
  // for the main camera: the canvas's top is the ring's back). MAT_BRAND: centres as a fraction of
  // the canvas, the height in px (1024 px ≈ 3.1 m, so 64 px ≈ 0.19 m)
  g.globalAlpha = 0.82;
  for (const y of MAT_BRAND.at) {
    drawBrandLockup(g, N / 2, y * N, Math.min(MAT_BRAND.h, (N * MAT_BRAND.maxW) / brandLockupAspect(g)), { color: "#f6eefc" });
  }
  g.globalAlpha = 1;
  return tex(c, true, 8);
}

/* ── neon sign ────────────────────────────────────────────────────────────────────────────── */

export function neonSignTexture(text: string): CanvasTexture {
  const W = 1024;
  const H = 256;
  const { c, g } = canvas(W, H);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = 'italic 800 132px "Bodoni 72", "Didot", "Bodoni MT", Georgia, serif';
  g.lineJoin = "round";
  g.lineCap = "round";
  // halo first (soft), then the tube
  g.filter = "blur(10px)";
  g.strokeStyle = "rgba(255,255,255,0.32)";
  g.lineWidth = 22;
  g.strokeText(text, W / 2, H / 2 + 6);
  g.filter = "none";
  g.strokeStyle = "#fff";
  g.lineWidth = 7;
  g.strokeText(text, W / 2, H / 2 + 6);
  const t = tex(c, true, 4);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  return t;
}

/* ── impact star ──────────────────────────────────────────────────────────────────────────── */

export function starTexture(): CanvasTexture {
  const N = 256;
  const { c, g } = canvas(N, N);
  const m = N / 2;
  const core = g.createRadialGradient(m, m, 0, m, m, m);
  core.addColorStop(0, "rgba(255,255,255,1)");
  core.addColorStop(0.12, "rgba(255,255,255,0.9)");
  core.addColorStop(0.35, "rgba(255,255,255,0.18)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = core;
  g.fillRect(0, 0, N, N);
  const r = rng(5);
  g.fillStyle = "#fff";
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2 + r() * 0.3;
    const L = m * (0.55 + r() * 0.42);
    const w = 0.07 + r() * 0.05;
    g.beginPath();
    g.moveTo(m, m);
    g.lineTo(m + Math.cos(a - w) * L * 0.3, m + Math.sin(a - w) * L * 0.3);
    g.lineTo(m + Math.cos(a) * L, m + Math.sin(a) * L);
    g.lineTo(m + Math.cos(a + w) * L * 0.3, m + Math.sin(a + w) * L * 0.3);
    g.closePath();
    g.fill();
  }
  return tex(c, true, 1);
}

/** a vertical 0..1 ramp for the curtain's uplight glow (bright at the floor) */
export function rampTexture(): CanvasTexture {
  const { c, g } = canvas(4, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#000");
  gr.addColorStop(0.55, "#120310");
  gr.addColorStop(0.86, "#5a1446");
  gr.addColorStop(1, "#8a2063");
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  return tex(c, true, 1);
}

export const disposeAll = (ts: (Texture | null | undefined)[]) => ts.forEach((t) => t?.dispose());
