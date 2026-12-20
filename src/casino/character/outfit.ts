/**
 * Keone's outfit layer: the tee the visitor picks (a colour plus front and back prints) and the face
 * masks, laid over the rig buildKeone() makes. Everything is built in code (canvas prints, lathe and
 * primitive shapes); no downloaded images or models.
 *
 * Built once per rig and attached hidden, so the stage's precompile sees every program up front:
 * changing the look later only redraws canvases, flips visibility and writes colours (uniforms), and
 * never compiles a program or swaps a texture binding. The default look (plain black tee, no mask)
 * leaves every existing mesh and material exactly as before, so the hero poster still matches.
 *
 * Prints: two decal patches (front, back) hugging the tee's chest lathe, a few mm out, transparent,
 * each with its canvas always bound. The back print is the big one: the hero camera sees Keone 3/4
 * from behind. Partner prints are text only (lib/brand/marks drawTextPrint), no logos.
 *
 * Masks: original, playful designs with a small nameplate, never a likeness of a real person.
 *   keone     "Keone James": a split two-tone face (one pink half, one purple), round specs, a wink
 *   bill      "Bill Monday Intern": a kraft paper bag over the whole head, marker face, name sticker
 *   tunez     "Tunez": a black DJ visor with neon equaliser bars and its name lit on it, headphones
 *   wrichkid  "John Wrichkid": a gold face with dollar-sign eyes and a curled moustache, monocle, crown
 * Each reads from 3/4 behind too: a strap, the bag, the headphones or the crown.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  SplineCurve,
  TorusGeometry,
  Vector2,
  type Material,
} from "three";
import { BRAND, HEART_PATH, drawMonadMark, drawSimpMark, drawTextPrint } from "@/lib/brand/marks";
import type { Quality } from "../contract";
import { CHEST_PROFILE, HEAD_DEPTH, HEAD_WIDTH, TORSO_DEPTH, getMaterials, headFrontZ, profileRadius, type KeoneRig } from "./build";
import { DEFAULT_LOOK, type KeoneLook, type MaskId, type TeeId } from "./look";

type Ctx = CanvasRenderingContext2D;

// ── tees ────────────────────────────────────────────────────────────────────

type TeeSpec = {
  tee: string;
  sheen: string;
  rib: string;
  ribSheen: string;
  /** draw the print into a canvas (w × h); `back` is the big one */
  print: ((g: Ctx, w: number, h: number, back: boolean) => void) | null;
};

/** the plain black tee: the exact values build.ts gives the shared materials */
const PLAIN = { tee: "#18181c", sheen: "#50525e", rib: "#222227", ribSheen: "#5a5c68" };

const textTee = (text: string, ink: string, sub?: string) => (g: Ctx, w: number, h: number, back: boolean) => {
  if (back) {
    drawTextPrint(g, text, w * 0.04, h * 0.22, w * 0.92, h * 0.42, ink, 900);
    if (sub) drawTextPrint(g, sub, w * 0.2, h * 0.64, w * 0.6, h * 0.14, ink, 700);
  } else {
    drawTextPrint(g, text, w * 0.24, h * 0.34, w * 0.52, h * 0.22, ink, 900);
  }
};

/** the tee table (v0.6). Colours are fabric base colours; prints are drawn in code */
export const TEE_SPECS: Record<TeeId, TeeSpec> = {
  plain: { ...PLAIN, print: null },
  simp: {
    ...PLAIN,
    print: (g, w, h, back) => {
      if (back) {
        // stacked (heart over the wordmark): compact enough to read from 3/4 behind
        heartAt(g, w * 0.5, h * 0.3, w * 0.3, BRAND.simpPink);
        g.save();
        g.fillStyle = "#fff4fa";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.font = `italic 800 ${h * 0.2}px Georgia, "Times New Roman", serif`;
        g.fillText("SIMP CULT", w * 0.5, h * 0.66, w * 0.92);
        g.restore();
      } else drawSimpMark(g, w * 0.22, h * 0.36, w * 0.56, h * 0.2, { color: "#fff4fa" });
    },
  },
  monad: {
    tee: "#2a1166",
    sheen: "#7a62d8",
    rib: "#341a78",
    ribSheen: "#8a74e6",
    print: (g, w, h, back) => {
      if (back) drawMonadMark(g, w * 0.08, h * 0.26, w * 0.84, h * 0.4);
      else drawMonadMark(g, w * 0.32, h * 0.34, w * 0.36, h * 0.18);
    },
  },
  r3tard: { tee: "#eeebe3", sheen: "#ffffff", rib: "#dedad0", ribSheen: "#ffffff", print: textTee("R3TARD", "#16131a") },
  skrumpeys: { tee: "#ef8a26", sheen: "#ffd6a6", rib: "#d8761c", ribSheen: "#ffcf9a", print: textTee("SKRUMPEYS", "#2a1200") },
  chog: { tee: "#6e54ff", sheen: "#c9bdff", rib: "#5c44e4", ribSheen: "#c0b2ff", print: textTee("CHOG", "#ffffff", "ON MONAD") },
  molandak: { tee: "#1d7f74", sheen: "#9fe6d9", rib: "#17695f", ribSheen: "#8fd8cb", print: textTee("MOLANDAK", "#f4fffb") },
};

/**
 * A patch of the tee's chest lathe: azimuth phi0..phi1 (0 = his front, +Z), heights y0..y1 on the
 * chest group, `out` metres proud of the fabric. UVs run straight across the patch (u with phi, v
 * with height), so a print drawn flat lands undistorted on the chest.
 */
function chestPatch(phi0: number, phi1: number, y0: number, y1: number, out: number, nu: number, nv: number) {
  const curve = new SplineCurve(CHEST_PROFILE.map(([r, y]) => new Vector2(r, y)));
  const prof = curve.getPoints(160);
  const radiusAt = (y: number) => {
    for (let i = 0; i < prof.length - 1; i++) {
      const a = prof[i];
      const b = prof[i + 1];
      if ((y - a.y) * (y - b.y) <= 0 && a.y !== b.y) return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
    }
    return prof[prof.length >> 1].x;
  };
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    const y = y0 + (y1 - y0) * v;
    const r = radiusAt(y) + out;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const phi = phi0 + (phi1 - phi0) * u;
      pos.push(r * Math.sin(phi), y, r * Math.cos(phi) * TORSO_DEPTH);
      uv.push(u, v);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + 1;
      const c = a + nu + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ── masks ───────────────────────────────────────────────────────────────────

/** the face shell's extent on the head mesh (x across, y up), and the canvas it maps to */
const SHELL = { x0: -0.21, x1: 0.21, y0: -0.215, y1: 0.12, out: 0.021 } as const;
const MASK_W = 512;
const MASK_H = Math.round((MASK_W * (SHELL.y1 - SHELL.y0)) / (SHELL.x1 - SHELL.x0));
const mx = (x: number) => ((x - SHELL.x0) / (SHELL.x1 - SHELL.x0)) * MASK_W;
const my = (y: number) => ((SHELL.y1 - y) / (SHELL.y1 - SHELL.y0)) * MASK_H;
const mpx = (m: number) => (m / (SHELL.x1 - SHELL.x0)) * MASK_W; // metres → canvas px

/**
 * A shell over the face, SHELL.out proud of the skull along its normal, so it clears the nose and
 * every face part under it. Points past the face's silhouette are pulled back onto it (the outline
 * the canvas draws stays well inside).
 */
function faceShell(nx: number, ny: number) {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const v = j / ny;
    const y = SHELL.y0 + (SHELL.y1 - SHELL.y0) * v;
    const r = profileRadius(y);
    const dr = (profileRadius(y + 0.004) - profileRadius(y - 0.004)) / 0.008;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      let x = SHELL.x0 + (SHELL.x1 - SHELL.x0) * u;
      x = Math.max(-HEAD_WIDTH * r * 0.985, Math.min(HEAD_WIDTH * r * 0.985, x));
      const z = headFrontZ(x, y);
      // the stretched lathe's normal: (x/W², −r·r′, z/D²)
      let ax = x / (HEAD_WIDTH * HEAD_WIDTH);
      let ay = -r * dr;
      let az = z / (HEAD_DEPTH * HEAD_DEPTH);
      const l = Math.hypot(ax, ay, az) || 1;
      ax /= l;
      ay /= l;
      az /= l;
      pos.push(x + ax * SHELL.out, y + ay * SHELL.out, z + az * SHELL.out);
      uv.push(u, v);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** the face oval's half-width at height y (inside the skull's silhouette) */
const faceHalf = (y: number, k = 0.86) => HEAD_WIDTH * profileRadius(y) * k;

/** the full-face outline: the face oval from just under the fringe to the chin */
function faceOutline(g: Ctx, top = 0.098, bottom = -0.198) {
  g.beginPath();
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const y = top + ((bottom - top) * i) / n;
    const x = faceHalf(y, i === 0 ? 0.78 : 0.86);
    if (i === 0) g.moveTo(mx(-x), my(y));
    g.lineTo(mx(x), my(y));
  }
  for (let i = n; i >= 0; i--) {
    const y = top + ((bottom - top) * i) / n;
    g.lineTo(mx(-faceHalf(y, i === 0 ? 0.78 : 0.86)), my(y));
  }
  g.closePath();
}

function plate(g: Ctx, text: string, cx: number, cy: number, w: number, h: number, bg: string, ink: string) {
  g.save();
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(cx - w / 2, cy - h / 2, w, h, h * 0.35);
  g.fill();
  g.lineWidth = Math.max(2, h * 0.08);
  g.strokeStyle = "rgba(0,0,0,0.25)";
  g.stroke();
  drawTextPrint(g, text, cx - w / 2 + h * 0.2, cy - h / 2, w - h * 0.4, h, ink, 800);
  g.restore();
}

function heartAt(g: Ctx, cx: number, cy: number, w: number, fill: string) {
  g.save();
  g.translate(cx - w / 2, cy - w * 0.44);
  g.scale(w / 16, w / 16);
  g.fillStyle = fill;
  g.fill(new Path2D(HEART_PATH));
  g.restore();
}

/** draws a mask's face into the shell canvas (transparent outside the mask) */
const MASK_ART: Partial<Record<MaskId, (g: Ctx) => void>> = {
  keone(g) {
    // "Keone James": two founders, one face. A pink half and a purple half, specs, one wink
    faceOutline(g);
    g.save();
    g.clip();
    g.fillStyle = "#ff7cc0";
    g.fillRect(0, 0, MASK_W / 2, MASK_H);
    g.fillStyle = "#8c6cff";
    g.fillRect(MASK_W / 2, 0, MASK_W / 2, MASK_H);
    // a soft gloss band across the top
    const gl = g.createLinearGradient(0, my(0.1), 0, my(-0.02));
    gl.addColorStop(0, "rgba(255,255,255,0.28)");
    gl.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gl;
    g.fillRect(0, 0, MASK_W, MASK_H);
    // eyes: an open one (his right, image left) and a wink
    g.fillStyle = "#1a1020";
    g.beginPath();
    g.ellipse(mx(-0.088), my(0.0), mpx(0.026), mpx(0.032), 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#ffffff";
    g.beginPath();
    g.arc(mx(-0.08), my(0.012), mpx(0.008), 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#1a1020";
    g.lineWidth = mpx(0.009);
    g.lineCap = "round";
    g.beginPath();
    g.arc(mx(0.088), my(0.012), mpx(0.022), Math.PI * 0.15, Math.PI * 0.85);
    g.stroke();
    // a wide grin with teeth
    g.fillStyle = "#3a0d2a";
    g.beginPath();
    g.ellipse(mx(0), my(-0.1), mpx(0.07), mpx(0.04), 0, 0, Math.PI);
    g.fill();
    g.fillStyle = "#fff6ee";
    g.fillRect(mx(-0.055), my(-0.1), mpx(0.11), mpx(0.014));
    // the seam down the middle, and a little heart on the pink cheek
    g.fillStyle = "rgba(40,10,60,0.35)";
    g.fillRect(MASK_W / 2 - 2, 0, 4, MASK_H);
    heartAt(g, mx(-0.13), my(-0.055), mpx(0.034), "#ffd1ea");
    g.restore();
    plate(g, "KEONE JAMES", mx(0), my(-0.172), mpx(0.2), mpx(0.034), "#fff4d6", "#2a0a3a");
  },
  tunez(g) {
    // "Tunez": a black DJ visor over the eyes, an equaliser lit across it, the name in neon
    const top = 0.085;
    const bot = -0.035;
    g.beginPath();
    g.moveTo(mx(-faceHalf(top, 0.9)), my(top));
    g.quadraticCurveTo(mx(0), my(top + 0.012), mx(faceHalf(top, 0.9)), my(top));
    g.lineTo(mx(faceHalf(bot, 0.95)), my(bot));
    g.quadraticCurveTo(mx(0), my(bot - 0.02), mx(-faceHalf(bot, 0.95)), my(bot));
    g.closePath();
    g.save();
    g.fillStyle = "#0e0b14";
    g.fill();
    g.clip();
    const bars = 15;
    for (let i = 0; i < bars; i++) {
      const x = -0.16 + (0.32 * (i + 0.5)) / bars;
      const hgt = 0.018 + 0.05 * Math.abs(Math.sin(i * 1.7 + 0.6)) * (1 - Math.abs(x) * 2.2);
      g.fillStyle = i % 2 ? "#ff4fa3" : "#4fe3ff";
      g.fillRect(mx(x) - mpx(0.006), my(0.0 + hgt * 0.5), mpx(0.012), mpx(hgt));
    }
    const sh = g.createLinearGradient(0, my(top), 0, my(bot));
    sh.addColorStop(0, "rgba(255,255,255,0.22)");
    sh.addColorStop(0.45, "rgba(255,255,255,0)");
    g.fillStyle = sh;
    g.fillRect(0, 0, MASK_W, MASK_H);
    g.restore();
    plate(g, "TUNEZ", mx(0), my(-0.052), mpx(0.1), mpx(0.026), "#ff4fa3", "#ffffff");
  },
  wrichkid(g) {
    // "John Wrichkid": a gold face, dollar-sign eyes, a curled moustache
    faceOutline(g);
    g.save();
    g.clip();
    const gold = g.createLinearGradient(0, 0, MASK_W, MASK_H);
    gold.addColorStop(0, "#fff0b0");
    gold.addColorStop(0.45, "#e0b24a");
    gold.addColorStop(1, "#a8761e");
    g.fillStyle = gold;
    g.fillRect(0, 0, MASK_W, MASK_H);
    g.fillStyle = "#1d6b3a";
    g.font = `900 ${mpx(0.07)}px Georgia, "Times New Roman", serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("$", mx(-0.088), my(0.0));
    g.fillText("$", mx(0.088), my(0.0));
    // the moustache: two curls
    g.fillStyle = "#3a2410";
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(mx(0), my(-0.072));
      g.bezierCurveTo(mx(s * 0.03), my(-0.05), mx(s * 0.075), my(-0.06), mx(s * 0.09), my(-0.082));
      g.bezierCurveTo(mx(s * 0.1), my(-0.1), mx(s * 0.08), my(-0.11), mx(s * 0.075), my(-0.096));
      g.bezierCurveTo(mx(s * 0.06), my(-0.088), mx(s * 0.03), my(-0.09), mx(0), my(-0.084));
      g.fill();
    }
    g.strokeStyle = "#5a3a10";
    g.lineWidth = mpx(0.006);
    g.beginPath();
    g.arc(mx(0), my(-0.118), mpx(0.026), Math.PI * 0.2, Math.PI * 0.8);
    g.stroke();
    g.restore();
    plate(g, "JOHN WRICHKID", mx(0), my(-0.172), mpx(0.21), mpx(0.034), "#1d6b3a", "#fff0b0");
  },
};

/** the paper bag's front: kraft, a marker face, the name on a sticker */
function drawBagFront(g: Ctx, w: number, h: number) {
  g.fillStyle = "#c89a62";
  g.fillRect(0, 0, w, h);
  // paper fibres and a fold line
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 220; i++) {
    g.strokeStyle = `rgba(${rnd() < 0.5 ? "90,60,30" : "235,205,160"},${0.08 + rnd() * 0.1})`;
    g.lineWidth = 1 + rnd() * 2;
    const x = rnd() * w;
    const y = rnd() * h;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 30, y + rnd() * 40);
    g.stroke();
  }
  g.fillStyle = "rgba(90,60,30,0.18)";
  g.fillRect(0, h * 0.12, w, 3);
  // eye holes and a wobbly marker smile
  g.fillStyle = "#1b1209";
  g.beginPath();
  g.ellipse(w * 0.33, h * 0.42, w * 0.06, h * 0.075, 0, 0, Math.PI * 2);
  g.ellipse(w * 0.67, h * 0.42, w * 0.06, h * 0.075, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#1b1209";
  g.lineWidth = w * 0.022;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(w * 0.3, h * 0.62);
  g.quadraticCurveTo(w * 0.42, h * 0.72, w * 0.5, h * 0.66);
  g.quadraticCurveTo(w * 0.6, h * 0.73, w * 0.71, h * 0.6);
  g.stroke();
  // the name sticker, slightly crooked
  g.save();
  g.translate(w * 0.5, h * 0.85);
  g.rotate(-0.05);
  plate(g, "BILL MONDAY INTERN", 0, 0, w * 0.78, h * 0.1, "#ffffff", "#1a3a8a");
  g.restore();
  drawTextPrint(g, "HELLO, I'M", w * 0.3, h * 0.755, w * 0.4, h * 0.05, "#1a3a8a", 700);
}

// ── assembly ────────────────────────────────────────────────────────────────

function canvas(w: number, h: number) {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function texture(c: HTMLCanvasElement | null) {
  const t = new CanvasTexture(c ?? undefined);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export type KeoneOutfit = {
  apply(look: KeoneLook): void;
  /** the look on the rig now */
  readonly look: KeoneLook;
  /** frees the layer's own GPU resources and detaches it (the rig is unusable for outfits after) */
  dispose(): void;
};

/** builds the outfit layer onto a rig (hidden), returns its controls */
export function buildOutfit(rig: KeoneRig, q: Quality): KeoneOutfit {
  const hi = q === "high";
  const M = getMaterials();
  const headMesh = (rig.head.getObjectByName("headMesh") as Group | undefined) ?? rig.head;
  const owned: { geos: BufferGeometry[]; mats: Material[]; texs: CanvasTexture[] } = { geos: [], mats: [], texs: [] };
  const geo = <G extends BufferGeometry>(g: G) => (owned.geos.push(g), g);
  const mat = <T extends Material>(m: T) => (owned.mats.push(m), m);

  // prints: front and back patches, canvases always bound
  // canvas aspect = patch aspect (front ≈ 0.30 × 0.20 m, back ≈ 0.26 × 0.225 m), so prints aren't stretched
  const frontC = canvas(512, 352);
  const backC = canvas(512, 448);
  const frontT = texture(frontC);
  const backT = texture(backC);
  owned.texs.push(frontT, backT);
  const printMat = (map: CanvasTexture) =>
    mat(
      new MeshStandardMaterial({
        map,
        transparent: true,
        depthWrite: false,
        roughness: 0.78,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
  const nu = hi ? 28 : 16;
  const nv = hi ? 14 : 8;
  const front = new Mesh(geo(chestPatch(-0.85, 0.85, -0.075, 0.125, 0.0035, nu, nv)), printMat(frontT));
  const back = new Mesh(geo(chestPatch(Math.PI - 0.72, Math.PI + 0.72, -0.085, 0.14, 0.0035, nu, nv)), printMat(backT));
  // (u runs left to right on both as seen from outside: phi0 sits on the viewer's left either way)
  front.name = "teePrintFront";
  back.name = "teePrintBack";
  front.visible = back.visible = false;
  front.renderOrder = back.renderOrder = 1;
  rig.chest.add(front, back);

  // masks
  const maskC = canvas(MASK_W, MASK_H);
  const maskT = texture(maskC);
  owned.texs.push(maskT);
  const maskFace = mat(
    new MeshPhysicalMaterial({ map: maskT, alphaTest: 0.5, roughness: 0.42, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
  );
  const gloss = mat(new MeshPhysicalMaterial({ color: new Color("#141118"), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 }));
  const gold = mat(new MeshStandardMaterial({ color: new Color("#e8b850"), metalness: 1, roughness: 0.28 }));
  const pink = mat(new MeshPhysicalMaterial({ color: new Color(BRAND.simpPink), roughness: 0.35, clearcoat: 0.8, emissive: new Color(BRAND.simpPink), emissiveIntensity: 0.25 }));
  const kraft = mat(new MeshStandardMaterial({ color: new Color("#c89a62"), roughness: 0.92 }));
  const bagC = canvas(512, 512);
  const bagT = texture(bagC);
  owned.texs.push(bagT);
  const bagFace = mat(new MeshStandardMaterial({ map: bagT, roughness: 0.92 }));

  const masks = new Group();
  masks.name = "masks";
  headMesh.add(masks);
  const groups = {} as Record<Exclude<MaskId, "none">, Group>;
  const shellGeo = geo(faceShell(hi ? 30 : 18, hi ? 24 : 14));
  // the strap: round the head above the ears, over the hair, so a mask reads from behind (scaled flat:
  // a band ~3 mm proud and ~12 mm tall)
  const strapGeo = geo(new TorusGeometry(1, 0.012, hi ? 8 : 5, hi ? 64 : 36));
  const strap = (y: number, m: Material) => {
    const s = new Mesh(strapGeo, m);
    const r = profileRadius(y) + 0.016;
    s.rotation.x = Math.PI / 2;
    s.scale.set(HEAD_WIDTH * r, HEAD_DEPTH * r, 1);
    s.position.y = y;
    return s;
  };
  const mk = (id: Exclude<MaskId, "none">) => {
    const g = new Group();
    g.name = `mask-${id}`;
    g.visible = false;
    masks.add(g);
    groups[id] = g;
    return g;
  };

  {
    // Keone James: the shell, round specs proud of it, a strap
    const g = mk("keone");
    g.add(new Mesh(shellGeo, maskFace), strap(0.062, gloss));
    const rimGeo = geo(new TorusGeometry(0.036, 0.0055, hi ? 8 : 5, hi ? 32 : 18));
    for (const s of [-1, 1]) {
      const rim = new Mesh(rimGeo, gloss);
      const x = s * 0.088;
      rim.position.set(x, 0.004, headFrontZ(x, 0.004) + SHELL.out + 0.006);
      rim.rotation.y = s * 0.32;
      g.add(rim);
    }
    const bridge = new Mesh(geo(new CylinderGeometry(0.004, 0.004, 0.06, 6)), gloss);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, 0.012, headFrontZ(0, 0.012) + SHELL.out + 0.008);
    g.add(bridge);
  }
  {
    // Bill Monday Intern: a paper bag over the whole head (open at the neck), the face on its front
    const g = mk("bill");
    const box = geo(new BoxGeometry(0.58, 0.6, 0.5, 1, 1, 1));
    box.groups = box.groups.filter((gr) => gr.materialIndex !== 3); // no bottom: it is a bag
    const bag = new Mesh(box, [kraft, kraft, kraft, kraft, bagFace, kraft]);
    bag.position.set(0, 0.045, 0.01);
    bag.rotation.z = 0.035;
    g.add(bag);
    // the crumpled rim: a few creases standing proud of the top edge
    const crease = geo(new BoxGeometry(0.1, 0.03, 0.006));
    for (let i = 0; i < 6; i++) {
      const c = new Mesh(crease, kraft);
      const side = i < 3 ? 1 : -1;
      c.position.set(-0.19 + (i % 3) * 0.19, 0.355, side * 0.252 + 0.01);
      c.rotation.set(side * 0.25, 0, (i % 2 ? 1 : -1) * 0.12);
      g.add(c);
    }
  }
  {
    // Tunez: the visor, headphones (band over the crown, cups on the ears)
    const g = mk("tunez");
    g.add(new Mesh(shellGeo, maskFace), strap(0.062, gloss));
    const band = new Mesh(geo(new TorusGeometry(0.262, 0.014, hi ? 8 : 5, hi ? 40 : 24, Math.PI)), gloss);
    band.position.set(0, 0.0, -0.01);
    band.scale.set(1.06, 1.12, 1);
    g.add(band);
    const cupGeo = geo(new CylinderGeometry(0.058, 0.062, 0.05, hi ? 28 : 16));
    const ringGeo = geo(new TorusGeometry(0.052, 0.008, 6, hi ? 28 : 16));
    for (const s of [-1, 1]) {
      const cup = new Mesh(cupGeo, gloss);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(s * 0.272, -0.012, -0.012);
      const ring = new Mesh(ringGeo, pink);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(s * 0.299, -0.012, -0.012);
      g.add(cup, ring);
    }
  }
  {
    // John Wrichkid: the gold face, a monocle, a little crown on the crown
    const g = mk("wrichkid");
    g.add(new Mesh(shellGeo, maskFace), strap(0.062, gold));
    const mono = new Mesh(geo(new TorusGeometry(0.034, 0.005, hi ? 8 : 5, hi ? 32 : 18)), gold);
    mono.position.set(-0.088, 0.0, headFrontZ(-0.088, 0) + SHELL.out + 0.008);
    mono.rotation.y = -0.3;
    g.add(mono);
    const crownPts = [
      [0.07, 0],
      [0.074, 0.012],
      [0.072, 0.05],
    ].map(([r, y]) => new Vector2(r, y));
    const crown = new Group();
    crown.add(new Mesh(geo(new LatheGeometry(crownPts, hi ? 32 : 18)), gold));
    const spike = geo(new CylinderGeometry(0, 0.014, 0.04, 6));
    const gem = geo(new BoxGeometry(0.012, 0.012, 0.012));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sp = new Mesh(spike, gold);
      sp.position.set(0.071 * Math.sin(a), 0.07, 0.071 * Math.cos(a));
      crown.add(sp);
      const ge = new Mesh(gem, pink);
      ge.position.set(0.075 * Math.sin(a), 0.026, 0.075 * Math.cos(a));
      ge.rotation.set(0.6, a, 0.6);
      crown.add(ge);
    }
    crown.position.set(0.02, 0.262, 0.03);
    crown.rotation.set(-0.12, 0, -0.16);
    g.add(crown);
  }

  let current: KeoneLook = DEFAULT_LOOK;

  const drawPrints = (spec: TeeSpec) => {
    for (const [c, t, isBack] of [
      [frontC, frontT, false],
      [backC, backT, true],
    ] as const) {
      const g = c?.getContext("2d");
      if (!g || !c) continue;
      g.clearRect(0, 0, c.width, c.height);
      spec.print?.(g, c.width, c.height, isBack);
      t.needsUpdate = true;
    }
  };
  const drawMask = (id: MaskId) => {
    const g = maskC?.getContext("2d");
    if (g && maskC) {
      g.clearRect(0, 0, maskC.width, maskC.height);
      MASK_ART[id]?.(g);
      maskT.needsUpdate = true;
    }
    if (id === "bill") {
      const b = bagC?.getContext("2d");
      if (b && bagC) {
        drawBagFront(b, bagC.width, bagC.height);
        bagT.needsUpdate = true;
      }
    }
    // a gold face is metal; the rest are glossy vinyl (uniforms only: no recompile)
    maskFace.metalness = id === "wrichkid" ? 0.65 : 0;
    maskFace.roughness = id === "wrichkid" ? 0.3 : 0.42;
  };

  return {
    get look() {
      return current;
    },
    apply(look) {
      if (look.tee !== current.tee) {
        const spec = TEE_SPECS[look.tee];
        M.tee.color.set(spec.tee);
        M.tee.sheenColor.set(spec.sheen);
        M.teeRib.color.set(spec.rib);
        M.teeRib.sheenColor.set(spec.ribSheen);
        drawPrints(spec);
        front.visible = back.visible = spec.print !== null;
      }
      if (look.mask !== current.mask) {
        drawMask(look.mask);
        for (const [id, g] of Object.entries(groups)) g.visible = id === look.mask;
      }
      current = look;
    },
    dispose() {
      // the tee materials are shared singletons: hand them back to the plain black tee
      M.tee.color.set(PLAIN.tee);
      M.tee.sheenColor.set(PLAIN.sheen);
      M.teeRib.color.set(PLAIN.rib);
      M.teeRib.sheenColor.set(PLAIN.ribSheen);
      front.removeFromParent();
      back.removeFromParent();
      masks.removeFromParent();
      owned.geos.forEach((g) => g.dispose());
      owned.mats.forEach((m) => m.dispose());
      owned.texs.forEach((t) => t.dispose());
    },
  };
}
