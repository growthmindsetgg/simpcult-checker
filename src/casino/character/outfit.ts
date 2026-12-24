/**
 * Keone's outfit layer: the jersey the visitor picks and the face masks, laid over the rig buildKeone()
 * makes. Everything is built in code (canvas paint, lathe shells); no downloaded images or models.
 *
 * Built once per rig and attached hidden, so the stage's precompile sees every program up front:
 * changing the look later only redraws a canvas, flips visibility and writes colours (uniforms), and
 * never compiles a program or swaps a texture binding. The default look (plain black tee, no mask)
 * leaves every existing mesh and material exactly as before, so the hero poster still matches.
 *
 * Jerseys: four thin shells a few mm proud of the plain tee (chest and shoulders, waist and hem, two
 * sleeves) that ride the same joints it does, all wearing one painted sheet (jerseys.ts), plus a ribbed
 * collar. Chest and waist share the sheet's body cell, so a pattern runs unbroken from collar to hem.
 *
 * Masks: founders/founderMasks.ts. Oversized costume masks of Keone, James, Eunice, Bill Monday and
 * John W Rich Kid (the only people allowed in the games), sculpted and painted in code. The first three
 * are stylised caricatures of public people; the other two follow public personas, not anyone's face.
 * Fan art, not affiliated with Monad. Emo is our own character and portrays no one.
 */
import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  SRGBColorSpace,
  SplineCurve,
  TorusGeometry,
  Vector2,
  type Material,
} from "three";
import { onCalloutFont } from "@/lib/brand/marks";
import type { Quality } from "../contract";
import { TORSO_DEPTH, getGeometry, getMaterials, type KeoneRig } from "./build";
import { D } from "./dims";
import { buildFounderMasks } from "./founders/founderMasks";
import { JERSEYS, bodyUV, paintJersey, sheetHeight, sleeveUV } from "./jerseys";
import { DEFAULT_LOOK, type KeoneLook } from "./look";

// ── the shells ──────────────────────────────────────────────────────────────

/** the plain black tee: the exact values build.ts gives the shared materials */
const PLAIN = { tee: "#18181c", sheen: "#50525e", rib: "#222227", ribSheen: "#5a5c68" };

type Profile = [radius: number, y: number][];
/** the chest and shoulders, a few mm over build.ts CHEST_PROFILE (on the chest joint) */
const CHEST: Profile = [
  [0.1845, -0.104],
  [0.186, -0.06],
  [0.1875, 0],
  [0.1872, 0.06],
  [0.1812, 0.1215],
  [0.1455, 0.1665],
  [0.079, 0.1845],
];
/** the waist and hem (on the spine joint), running up inside the chest shell so no bend opens a gap */
const WAIST: Profile = [
  [0.166, -0.121],
  [0.1845, -0.1235],
  [0.1885, -0.1],
  [0.1868, -0.03],
  [0.184, 0.025],
  [0.176, 0.058],
  [0.162, 0.095],
];
/** a sleeve (on the upper arm): its hem over the plain tee's cuff, straight up, over the shoulder's cap */
const SLEEVE_R = 0.0615;
const SLEEVE: Profile = [[0.056, -0.1165], [0.0658, -0.1175], [0.0664, -0.108], [0.0652, -0.092], [0.0622, -0.07], [SLEEVE_R, -0.045], [SLEEVE_R, -0.005], ...Array.from({ length: 9 }, (_, i): [number, number] => {
  const a = ((i + 1) / 9) * (Math.PI / 2);
  return [SLEEVE_R * Math.cos(a), -0.005 + SLEEVE_R * Math.sin(a)];
})];

/**
 * A shell turned from a profile, bottom to top. `uv` gets the turns round (0..1 from phi0, measured
 * along the cloth, not by angle: the body is squashed front to back) and the distance up the cloth.
 */
function shell(profile: Profile, o: { nu: number; nv: number; depth: number; phi0: number; smooth: boolean; uv: (a: number, s: number) => [number, number] }) {
  const pts = o.smooth ? new SplineCurve(profile.map(([r, y]) => new Vector2(r, y))).getPoints(o.nv) : profile.map(([r, y]) => new Vector2(r, y));
  // angle for each equal step of cloth
  const FINE = 720;
  const run = [0];
  for (let i = 1; i <= FINE; i++) {
    const at = (k: number) => [Math.sin(o.phi0 + (k / FINE) * Math.PI * 2), Math.cos(o.phi0 + (k / FINE) * Math.PI * 2) * o.depth];
    const [ax, az] = at(i - 1);
    const [bx, bz] = at(i);
    run.push(run[i - 1] + Math.hypot(bx - ax, bz - az));
  }
  const phi = (a: number) => {
    const want = a * run[FINE];
    let i = 1;
    while (i < FINE && run[i] < want) i++;
    return o.phi0 + ((i - 1 + (want - run[i - 1]) / (run[i] - run[i - 1])) / FINE) * Math.PI * 2;
  };
  const turns = Array.from({ length: o.nu + 1 }, (_, i) => phi(i / o.nu));
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let s = 0;
  pts.forEach((p, j) => {
    if (j) s += p.distanceTo(pts[j - 1]);
    turns.forEach((f, i) => {
      pos.push(p.x * Math.sin(f), p.y, p.x * Math.cos(f) * o.depth);
      uv.push(...o.uv(i / o.nu, s));
    });
  });
  const row = o.nu + 1;
  for (let j = 0; j < pts.length - 1; j++)
    for (let i = 0; i < o.nu; i++) {
      const a = j * row + i;
      idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the seam's two edges are one line of cloth: share their normals
  const n = g.getAttribute("normal");
  for (let j = 0; j < pts.length; j++) {
    const a = j * row;
    const b = a + o.nu;
    const v = [n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)];
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    for (const k of [a, b]) n.setXYZ(k, v[0] / l, v[1] / l, v[2] / l);
  }
  return g;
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

  // the jersey: one sheet, always bound; blank until one is worn
  const sheet = canvas(hi ? 2048 : 1024, sheetHeight(hi ? 2048 : 1024));
  const sheetT = texture(sheet);
  sheetT.anisotropy = hi ? 8 : 4;
  owned.texs.push(sheetT);
  const cloth = mat(new MeshPhysicalMaterial({ map: sheetT, roughness: 0.84, sheen: 1, sheenRoughness: 0.45 }));
  const nu = hi ? 72 : 40;
  const RIGHT = -Math.PI / 2; // his right side: the front is a quarter turn on, the back three
  const chestAt = CHEST[0][1];
  const waistUp = D.chestUp; // the chest joint above the spine's
  // the plain tee's waist bulges past a fitted shell: it steps aside while a jersey is on
  const plainWaist = rig.spine.children.find((c) => (c as Mesh).geometry === getGeometry(q).hem);
  const worn: Mesh[] = [];
  const wear = (m: Mesh, on: Group) => {
    m.visible = false;
    on.add(m);
    worn.push(m);
    rig.shadowCasters.push(m);
    return m;
  };
  wear(new Mesh(geo(shell(CHEST, { nu, nv: hi ? 26 : 16, depth: TORSO_DEPTH, phi0: RIGHT, smooth: true, uv: (a, s) => bodyUV(a, chestAt + s) })), cloth), rig.chest);
  // the waist's cloth is measured from where it meets the chest's
  const lip = Math.hypot(WAIST[1][0] - WAIST[0][0], WAIST[1][1] - WAIST[0][1]);
  wear(new Mesh(geo(shell(WAIST, { nu, nv: hi ? 24 : 14, depth: TORSO_DEPTH, phi0: RIGHT, smooth: true, uv: (a, s) => bodyUV(a, WAIST[1][1] - waistUp + s - lip) })), cloth), rig.spine);
  for (const left of [true, false]) {
    const lipS = Math.hypot(SLEEVE[1][0] - SLEEVE[0][0], SLEEVE[1][1] - SLEEVE[0][1]);
    wear(
      new Mesh(geo(shell(SLEEVE, { nu: hi ? 32 : 20, nv: 0, depth: 1, phi0: left ? -Math.PI / 2 : Math.PI / 2, smooth: false, uv: (a, s) => sleeveUV(left, a, s - lipS) })), cloth),
      (left ? rig.arms.l : rig.arms.r).upper,
    );
  }
  // the collar: a proper rib standing on the shoulders (the plain tee's own ring is under the shell)
  const collar = wear(new Mesh(geo(new TorusGeometry(0.0795, 0.0105, hi ? 10 : 6, hi ? 40 : 24)), M.teeRib), rig.chest);
  collar.rotation.x = Math.PI / 2 - 0.1;
  collar.position.set(0, 0.186, 0.003);
  collar.scale.set(1, 0.92, 1.25);

  // masks: hidden on the head until one is worn
  const masks = buildFounderMasks(headMesh, hi);

  let current: KeoneLook = DEFAULT_LOOK;

  const paint = () => {
    const g = sheet?.getContext("2d");
    if (!g || !sheet || current.tee === "plain") return;
    paintJersey(g, sheet.width, sheet.height, JERSEYS[current.tee]);
    sheetT.needsUpdate = true;
  };
  // the lettering's face may still be loading: paint again when it is in
  let gone = false;
  onCalloutFont(() => {
    if (!gone) paint();
  });

  return {
    get look() {
      return current;
    },
    apply(look) {
      const was = current;
      current = look;
      if (look.tee !== was.tee) {
        const j = look.tee === "plain" ? null : JERSEYS[look.tee];
        M.tee.color.set(j?.base ?? PLAIN.tee);
        M.tee.sheenColor.set(j?.sheen ?? PLAIN.sheen);
        M.teeRib.color.set(j?.trim ?? PLAIN.rib);
        M.teeRib.sheenColor.set(j?.trimSheen ?? PLAIN.ribSheen);
        if (j) cloth.sheenColor.set(j.sheen);
        paint();
        for (const m of worn) m.visible = j !== null;
        if (plainWaist) plainWaist.visible = j === null;
      }
      if (look.mask !== was.mask) masks.wear(look.mask === "none" ? null : look.mask);
    },
    dispose() {
      gone = true;
      // the tee materials are shared singletons: hand them back to the plain black tee
      M.tee.color.set(PLAIN.tee);
      M.tee.sheenColor.set(PLAIN.sheen);
      M.teeRib.color.set(PLAIN.rib);
      M.teeRib.sheenColor.set(PLAIN.ribSheen);
      for (const m of worn) m.removeFromParent();
      if (plainWaist) plainWaist.visible = true;
      masks.dispose();
      owned.geos.forEach((g) => g.dispose());
      owned.mats.forEach((m) => m.dispose());
      owned.texs.forEach((t) => t.dispose());
    },
  };
}
