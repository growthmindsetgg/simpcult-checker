"use client";
/**
 * The Molandak Derby oval under the floodlights: a groomed dirt track inside white rails, the
 * starting gate on the finish line (its doors spring, then it sinks into the track before the
 * field comes round), the finish post with its mirror disc, striped furlong poles, the grandstand
 * full of cheering little Molandaks under a neon fascia, the infield (turf, a lake, flower beds,
 * the live tote board), floodlight towers, a ring of trees and the night sky. The crowd is all
 * Molandaks (stands.ts says where they sit, ../crowd draws them): the stand and its lawn, an
 * enclosure along the infield side of the home straight, the insides of the bends, and the Quill End
 * terrace outside the last one. Tap them and the ones near your finger cheer.
 *
 * Draw calls are kept low by merging (the rails, the gate frame, the stand, the towers) and
 * instancing (posts, poles, crowd, flowers, trees, doors).
 *
 * News and adverts run on the course's LED boards (board.ts): the big one on the back of the tote,
 * a strip across the gate's crown, and four panels in the enclosure's fence.
 *
 * The venue is laid out from layout.ts's oval (the v5 track, 1.5 × the v4 lap). The gate has one
 * stall per runner in the lineup on stage (2–10, against the inside rail), rebuilt only when the
 * field size changes; the rest of the venue is built once per quality tier.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  Curve,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Frustum,
  LatheGeometry,
  Matrix4,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PointsMaterial,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type InstancedMesh,
  type Group,
  type PerspectiveCamera,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { arenaShow } from "../../showStore";
import { sfx } from "../../sound";
import { watchNews } from "@/lib/news/client";
import { FENCE_LED, bannerGeometry, bannerMap } from "./banners";
import { LedBoard, ledGeometry } from "./board";
import { newCheer, showBursts, updateCheer } from "./cheer";
import type { ShowFrame } from "./frame";
import { BEND_R, FINISH_X, LAKES, LANES, LAP, LAPS, MAX_FIELD, STRAIGHT, TOTE, TOTE_BOARD as BOARD, TRACK_W, clamp01, easeOutBack, lapOf, makePoint, pathAt, rng, stallEdge } from "./layout";
import { boardOrder } from "./photo";
import { shotAt } from "./story";
import { DUCK, ENCLOSURE, INNER, QUILL_END, STAND, standSeats, standTier } from "./stands";
import { Crowd } from "../crowd/crowd";
import { calloutFont, onFaces, repaintOnFaces } from "../crowd/faces";
import { Puffs } from "../crowd/puff";
import { Taps, fanAt, tapReach } from "../crowd/taps";
import { checkerTexture, dirtTextures, neonText, skyTexture, toteBoard, turfTexture, whenFont } from "./textures";

type Tier = { quality: "high" | "mid"; constrained: boolean };

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
const pt = makePoint();
/** the tote's running order this frame (photo.boardOrder) */
const toteOrder: number[] = [];

export { STAND };
const GATE_FRONT = FINISH_X - 0.02;
const GATE_BACK = FINISH_X - 1.18;
/** the boards' trim, unlit like the lamps: brass, and the purple tube over the big one */
const BRASS = new Color("#d9a845");
const TUBE = new Color(0.52, 0.34, 1.0).multiplyScalar(3);
/** the floodlight towers, at the four corners clear of the track and the stand */
const TOWERS = [
  [-45, -30],
  [45, -30],
  [-45, 34],
  [45, 34],
] as const;
const TOWER_H = 23;

/** the field on stage: the lineup's (2–MAX_FIELD), six until one arrives */
function useField() {
  return useSyncExternalStore(
    arenaShow.subscribe,
    () => {
      const l = arenaShow.get().lineup;
      return l && l.game === "molandak-race" && l.entrants.length >= 1 && l.entrants.length <= MAX_FIELD ? l.entrants.length : LANES;
    },
    () => LANES,
  );
}

/** bake a transform (and an optional flat vertex colour) into a geometry */
function bake(g: BufferGeometry, p: Vector3, r: Euler = new Euler(), color?: Color): BufferGeometry {
  g.applyMatrix4(new Matrix4().compose(p, new Quaternion().setFromEuler(r), v3(1, 1, 1)));
  if (color) {
    const n = g.getAttribute("position").count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute("color", new BufferAttribute(c, 3));
  }
  return g;
}
const merge = (gs: BufferGeometry[]) => {
  const out = mergeGeometries(
    gs.map((g) => {
      const n = g.index ? g.toNonIndexed() : g;
      if (n !== g) g.dispose();
      return n;
    }),
    false,
  )!;
  gs.forEach((g) => g.dispose());
  return out;
};

/** a loop round the oval, `d` out from the rail, at height y */
class OvalCurve extends Curve<Vector3> {
  constructor(
    private d: number,
    private y: number,
  ) {
    super();
  }
  getPoint(t: number, target = new Vector3()) {
    pathAt(t * LAP, this.d, pt);
    return target.set(pt.x, this.y, pt.z);
  }
}

/** a flat band round the oval between d0 and d1 (u along the track every `tile` m, v across) */
function band(d0: number, d1: number, y: number, tile: number, n = 640): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * LAP;
    pathAt(s, d0, pt);
    pos.push(pt.x, y, pt.z);
    uv.push(s / tile, 0);
    pathAt(s, d1, pt);
    pos.push(pt.x, y, pt.z);
    uv.push(s / tile, 1);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute("normal", new BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** a disc filling the infield (inside the rail) */
function infield(d: number, y: number, n = 320): BufferGeometry {
  const pos: number[] = [0, y, 0];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    pathAt((i / n) * LAP, d, pt);
    pos.push(pt.x, y, pt.z);
  }
  for (let i = 0; i < n; i++) idx.push(0, i + 2, i + 1);
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  const uv: number[] = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 3, pos[i + 2] / 3);
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** stall numbers for an n-stall gate's header: gold on plum, lane 1 on the right as you face the gate */
function stallNumbers(n: number) {
  const C = 128;
  const c = document.createElement("canvas");
  c.width = C * n;
  c.height = C;
  const ctx = c.getContext("2d")!;
  const draw = () => {
    ctx.fillStyle = "#2a0f3a";
    ctx.fillRect(0, 0, c.width, C);
    for (let k = 0; k < n; k++) {
      const lane = n - 1 - k;
      ctx.strokeStyle = "#e9bf5a";
      ctx.lineWidth = 4;
      ctx.strokeRect(k * C + 6, 8, C - 12, C - 16);
      ctx.fillStyle = "#ffd36e";
      ctx.font = calloutFont(96);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(lane + 1), k * C + C / 2, C / 2 + 4);
    }
  };
  draw();
  const t = new CanvasTexture(c);
  t.colorSpace = "srgb";
  t.anisotropy = 8;
  repaintOnFaces(t, draw);
  return t;
}

/**
 * The starting gate for an n-stall field (stall 1 on the rail; its frame, pads, header and wheels
 * merged): rebuilt when the field size changes, never per frame.
 */
function gateParts(n: number) {
  const gw: BufferGeometry[] = [];
  const gz = (d: number) => BEND_R + d;
  const gMid = (GATE_FRONT + GATE_BACK) / 2;
  const gLen = GATE_FRONT - GATE_BACK;
  for (let k = 0; k <= n; k++) {
    const z = gz(stallEdge(k));
    for (const x of [GATE_FRONT, GATE_BACK]) gw.push(bake(new CylinderGeometry(0.045, 0.05, 1.9, 12), v3(x, 0.95, z)));
    gw.push(bake(new BoxGeometry(gLen, 0.05, 0.06), v3(gMid, 1.25, z)));
  }
  const across = stallEdge(n) - stallEdge(0) + 0.2;
  const acrossMid = gz((stallEdge(0) + stallEdge(n)) / 2);
  for (const x of [GATE_FRONT, GATE_BACK]) gw.push(bake(new BoxGeometry(0.1, 0.1, across), v3(x, 1.9, acrossMid)));
  gw.push(bake(new BoxGeometry(gLen + 0.1, 0.05, across), v3(gMid, 1.96, acrossMid)));
  // wheels at each end, so it reads as a gate that rolls away
  for (const z of [gz(stallEdge(0)) - 0.12, gz(stallEdge(n)) + 0.12]) for (const x of [GATE_FRONT - 0.1, GATE_BACK + 0.1]) gw.push(bake(new CylinderGeometry(0.22, 0.22, 0.1, 20), v3(x, 0.22, z), new Euler(Math.PI / 2, 0, 0)));
  const frameGeo = merge(gw);
  const gp: BufferGeometry[] = [];
  for (let k = 0; k <= n; k++) gp.push(bake(new BoxGeometry(gLen - 0.1, 0.3, 0.05), v3(gMid, 0.3, gz(stallEdge(k)))));
  gp.push(bake(new BoxGeometry(0.14, 0.42, across), v3(GATE_FRONT + 0.02, 1.62, acrossMid)));
  // the crown: an LED strip (8 : 1) in a brass rim, as wide as the gate up to a point (beyond it the
  // strip would grow up out of the picture)
  const crownW = Math.min(4.8, Math.max(2, across * 0.88));
  const crownH = crownW / 8;
  const crownY = 1.85;
  const crownX = GATE_FRONT + 0.12;
  gp.push(bake(new BoxGeometry(0.1, crownH + 0.08, crownW + 0.1), v3(crownX - 0.052, crownY + crownH / 2, acrossMid)));
  const crownGeo = ledGeometry([{ face: "strip", at: [crownX, crownY, acrossMid + crownW / 2], along: [0, -1], w: crownW, h: crownH }]);
  const crownTrimGeo = merge([
    ...[crownY - 0.012, crownY + crownH + 0.012].map((y) => bake(new BoxGeometry(0.03, 0.024, crownW + 0.05), v3(crownX, y, acrossMid), undefined, BRASS)),
    ...[-1, 1].map((k) => bake(new BoxGeometry(0.03, crownH + 0.048, 0.024), v3(crownX, crownY + crownH / 2, acrossMid + k * (crownW / 2 + 0.012)), undefined, BRASS)),
  ]);
  const padGeo = merge(gp);
  const nums = stallNumbers(n);
  const numsMat = new MeshStandardMaterial({ map: nums, roughness: 0.4, emissive: new Color("#ffffff"), emissiveMap: nums, emissiveIntensity: 0.35 });
  // the crown's neon plaque: as wide as the gate allows (a match race's two stalls carry a smaller one)
  const plaqueW = Math.min(2.6, Math.max(1.5, across * 0.96));
  return {
    frameGeo,
    padGeo,
    nums,
    numsMat,
    across,
    acrossMid,
    plaqueW,
    crownGeo,
    crownTrimGeo,
    crownH,
    dispose: () => [frameGeo, padGeo, nums, numsMat, crownGeo, crownTrimGeo].forEach((d) => d.dispose()),
  };
}

export function Track({ frame, tier, reduced }: { frame: RefObject<ShowFrame>; tier: Tier; reduced: boolean }) {
  const high = tier.quality === "high";
  const constrained = tier.constrained;
  const field = useField();

  const res = useMemo(() => {
    const bag: { dispose: () => void }[] = [];
    const keep = <T extends { dispose: () => void }>(x: T) => {
      bag.push(x);
      return x;
    };

    /* sky */
    const sky = keep(skyTexture());
    const skyMat = keep(new MeshBasicMaterial({ map: sky, side: BackSide, fog: false, depthWrite: false }));
    const skyGeo = keep(new SphereGeometry(150, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.56));
    const starGeo = keep(new BufferGeometry());
    {
      const r = rng(77);
      const p: number[] = [];
      for (let i = 0; i < 420; i++) {
        const th = r() * Math.PI * 2;
        const y = 0.18 + r() * 0.82;
        const rr = Math.sqrt(1 - y * y);
        p.push(Math.cos(th) * rr * 140, y * 140, Math.sin(th) * rr * 140);
      }
      starGeo.setAttribute("position", new Float32BufferAttribute(p, 3));
    }
    const starMat = keep(new PointsMaterial({ color: new Color(1.6, 1.5, 1.9), size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8, depthWrite: false }));

    /* ground: turf everywhere, the dirt band on top */
    const turf = keep(turfTexture());
    turf.repeat.set(82, 82);
    const groundMat = keep(new MeshStandardMaterial({ map: turf, roughness: 0.95 }));
    const infieldTurf = keep(turfTexture());
    infieldTurf.repeat.set(1, 1);
    const infieldMat = keep(new MeshStandardMaterial({ map: infieldTurf, roughness: 0.9, color: new Color(1.08, 1.12, 1.05) }));
    const infieldGeo = keep(infield(-0.3, 0.004));
    const dirt = dirtTextures();
    keep(dirt.map);
    keep(dirt.bump);
    const trackMat = keep(
      high
        ? new MeshPhysicalMaterial({ map: dirt.map, bumpMap: dirt.bump, bumpScale: 0.6, roughness: 0.92, sheen: 0.25, sheenRoughness: 0.7, sheenColor: new Color("#ffcf9e") })
        : new MeshStandardMaterial({ map: dirt.map, roughness: 0.92 }),
    );
    const trackGeo = keep(band(-0.3, TRACK_W + 0.3, 0.008, 4));
    // the cushion's edges: a darker raked strip along each rail
    const edgeGeo = keep(merge([band(-0.3, -0.05, 0.01, 4), band(TRACK_W + 0.05, TRACK_W + 0.3, 0.01, 4)]));
    const edgeMat = keep(new MeshStandardMaterial({ map: dirt.map, color: new Color(0.62, 0.55, 0.52), roughness: 0.95 }));

    /* rails: white, glossy; posts instanced */
    const rail = constrained ? 640 : 820;
    const railGeo = keep(
      merge([
        new TubeGeometry(new OvalCurve(-0.14, 0.66), rail, 0.04, 8, true),
        new TubeGeometry(new OvalCurve(-0.14, 0.42), rail, 0.016, 6, true),
        new TubeGeometry(new OvalCurve(TRACK_W + 0.14, 0.66), rail + 80, 0.04, 8, true),
        new TubeGeometry(new OvalCurve(TRACK_W + 0.14, 0.42), rail + 80, 0.016, 6, true),
      ]),
    );
    const railMat = keep(new MeshPhysicalMaterial({ color: "#c8c3d4", roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.3 }));
    const postGeo = keep(new CylinderGeometry(0.03, 0.035, 0.66, 8).translate(0, 0.33, 0));
    const posts: Matrix4[] = [];
    for (const d of [-0.14, TRACK_W + 0.14]) {
      const n = Math.round(LAP / 1.5);
      for (let k = 0; k < n; k++) {
        pathAt((k / n) * LAP + 0.3, d, pt);
        posts.push(new Matrix4().makeTranslation(pt.x, 0, pt.z));
      }
    }

    /* furlong poles (every eighth of a lap) on the inside, red and white */
    const poles: { m: Matrix4; c: Color }[] = [];
    for (let k = 1; k < 8; k++) {
      pathAt((k * LAP) / 8, -0.42, pt);
      poles.push({ m: new Matrix4().makeTranslation(pt.x, 0, pt.z), c: k % 2 ? new Color("#f7f2f8") : new Color("#e02c4a") });
    }
    const poleGeo = keep(new CylinderGeometry(0.035, 0.04, 1.35, 10).translate(0, 0.675, 0));
    const poleMat = keep(new MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 1 }));
    const capGeo = keep(new SphereGeometry(0.075, 14, 10).translate(0, 1.4, 0));
    const capMat = keep(new MeshBasicMaterial({ color: new Color(1.0, 0.72, 0.34).multiplyScalar(3.2), toneMapped: false }));

    /* the finish post: a red-and-white pole with a mirror disc; the photo mast across the track */
    const postBands: BufferGeometry[] = [];
    pathAt(0, -0.5, pt);
    const fpX = pt.x;
    const fpZ = pt.z;
    for (let k = 0; k < 8; k++) postBands.push(bake(new CylinderGeometry(0.06, 0.06, 0.3, 14), v3(fpX, 0.15 + k * 0.3, fpZ), undefined, k % 2 ? new Color("#f6f2f8") : new Color("#d8203f")));
    postBands.push(bake(new CylinderGeometry(0.36, 0.36, 0.05, 32), v3(fpX, 2.7, fpZ), new Euler(Math.PI / 2, 0, 0), new Color("#e02c4a")));
    postBands.push(bake(new CylinderGeometry(0.3, 0.3, 0.06, 32), v3(fpX, 2.7, fpZ + 0.01), new Euler(Math.PI / 2, 0, 0), new Color("#f6f2f8")));
    pathAt(-1.6, TRACK_W + 0.55, pt);
    postBands.push(bake(new CylinderGeometry(0.05, 0.06, 2.4, 12), v3(pt.x, 1.2, pt.z), undefined, new Color("#f6f2f8")));
    postBands.push(bake(new BoxGeometry(0.34, 0.22, 0.24), v3(pt.x, 2.5, pt.z - 0.02), undefined, new Color("#2a0f3a")));
    const finishGeo = keep(merge(postBands));
    const finishMat = keep(new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }));
    const checker = keep(checkerTexture(Math.round(TRACK_W / 0.16)));
    const checkerMat = keep(new MeshStandardMaterial({ map: checker, roughness: 0.7 }));

    /* the starting gate's materials (its geometry follows the field: gateParts) */
    const gateFrameMat = keep(new MeshPhysicalMaterial({ color: "#f5f0fa", roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 }));
    const gatePadMat = keep(new MeshPhysicalMaterial({ color: "#5b2a86", roughness: 0.5, sheen: 1, sheenRoughness: 0.4, sheenColor: new Color("#d6a8ff"), clearcoat: 0.4 }));
    const doorGeo = keep(new BoxGeometry(0.035, 0.24, 0.33).translate(0, 0.25, 0.165));
    const doorMat = keep(new MeshPhysicalMaterial({ color: "#7a3fb0", roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 }));

    /* neon lettering (the gate's crown, the stand's fascia) */
    const plaque = neonText("Molandak Derby", "#ff5fb8");
    keep(plaque.core);
    keep(plaque.halo);
    const plaqueCore = keep(new MeshBasicMaterial({ map: plaque.core, transparent: true, depthWrite: false, toneMapped: false, fog: false, color: new Color(1, 1, 1).multiplyScalar(3.2), side: DoubleSide }));
    const plaqueHalo = keep(new MeshBasicMaterial({ map: plaque.halo, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false, color: new Color(1, 1, 1).multiplyScalar(0.9), side: DoubleSide }));

    /* the grandstand: stepped tiers, a back wall, a roof on slim columns; neon along the front */
    const st: BufferGeometry[] = [];
    const L = STAND.halfLen * 2;
    for (let k = 0; k < STAND.rows; k++) {
      const h = STAND.rise * (k + 1);
      st.push(bake(new BoxGeometry(L, h, STAND.step), v3(0, h / 2, STAND.z0 + (k + 0.5) * STAND.step)));
    }
    const backZ = STAND.z0 + STAND.rows * STAND.step;
    st.push(bake(new BoxGeometry(L, 7.4, 0.3), v3(0, 3.7, backZ + 0.15)));
    for (const sx of [-1, 1]) st.push(bake(new BoxGeometry(0.3, 7.4, backZ - STAND.z0 + 0.3), v3(sx * (STAND.halfLen + 0.15), 3.7, (STAND.z0 + backZ) / 2)));
    st.push(bake(new BoxGeometry(L + 1, 0.22, backZ - STAND.z0 + 1.6), v3(0, 7.3, (STAND.z0 + backZ) / 2 - 0.6)));
    st.push(bake(new BoxGeometry(L + 1, 0.9, 0.12), v3(0, 6.85, STAND.z0 - 1.36)));
    const COLS = Math.round(L / 3.75);
    for (let k = 0; k <= COLS; k++) st.push(bake(new CylinderGeometry(0.07, 0.08, 7.2, 10), v3(-STAND.halfLen + (k * L) / COLS, 3.6, STAND.z0 - 1.1)));
    st.push(bake(new BoxGeometry(L, 0.75, 0.18), v3(0, 0.37, STAND.z0 - 0.1)));
    // the enclosure's steps, the steps inside each bend, and the Quill End (its front wall, five tiers, a back rail)
    for (let k = 1; k < ENCLOSURE.rows; k++) {
      const h = ENCLOSURE.rise * k;
      st.push(bake(new BoxGeometry(ENCLOSURE.halfLen * 2, h, ENCLOSURE.step), v3(0, h / 2, ENCLOSURE.z0 - k * ENCLOSURE.step)));
    }
    // (a lathe's angle runs from +z toward +x; the second bend's from +z toward −x)
    const arc = (cx: number, prof: Vector2[], from: number, to: number) => new LatheGeometry(prof, 40, from, to - from).translate(cx, 0, 0);
    for (const side of [1, -1]) {
      const r1 = INNER.r0 - INNER.step / 2;
      const r0 = r1 - INNER.step * (INNER.rows - 1);
      const prof = [new Vector2(r1, 0), new Vector2(r1, INNER.rise), new Vector2(r0, INNER.rise), new Vector2(r0, 0)];
      st.push(arc((side * STRAIGHT) / 2, prof, side > 0 ? INNER.from : -INNER.to, side > 0 ? INNER.to : -INNER.from));
    }
    {
      const Q = QUILL_END;
      const prof: Vector2[] = [new Vector2(Q.r0 - 0.44, 0), new Vector2(Q.r0 - 0.44, 0.62), new Vector2(Q.r0 - 0.4, 0.62), new Vector2(Q.r0 - 0.4, Q.rise)];
      for (let k = 0; k < Q.rows; k++) {
        const r1 = Q.r0 + (k + 0.5) * Q.step;
        prof.push(new Vector2(r1, Q.rise * (k + 1)));
        if (k + 1 < Q.rows) prof.push(new Vector2(r1, Q.rise * (k + 2)));
      }
      const rOut = Q.r0 + (Q.rows - 0.5) * Q.step;
      const top = Q.rise * Q.rows;
      prof.push(new Vector2(rOut, top + 0.9), new Vector2(rOut + 0.1, top + 0.9), new Vector2(rOut + 0.1, 0));
      st.push(arc(Q.cx, prof, -Q.to, -Q.from));
      // its end walls: the same outline, closed (mirrored at the near end, so each faces out)
      for (const [a, m] of [
        [Q.from, -1],
        [Q.to, 1],
      ] as const)
        st.push(new ShapeGeometry(new Shape(prof.map((p) => new Vector2(p.x * m, p.y)))).rotateY((m < 0 ? Math.PI : 0) - Math.PI / 2 - a).translate(Q.cx, 0, 0));
    }
    const standGeo = keep(merge(st));
    // weathered dark steel and concrete, not lacquer
    const standMat = keep(new MeshPhysicalMaterial({ color: "#1d1c23", roughness: 0.78, metalness: 0.25, clearcoat: 0.12, clearcoatRoughness: 0.6 }));
    const neonGeo = keep(
      merge([
        bake(new CylinderGeometry(0.025, 0.025, L, 8), v3(0, 0.76, STAND.z0 - 0.2), new Euler(0, 0, Math.PI / 2), new Color(1.0, 0.3, 0.72).multiplyScalar(3.4)),
        bake(new CylinderGeometry(0.03, 0.03, L + 1, 8), v3(0, 6.38, STAND.z0 - 1.44), new Euler(0, 0, Math.PI / 2), new Color(0.35, 0.85, 1.0).multiplyScalar(3.2)),
        bake(new CylinderGeometry(0.03, 0.03, L + 1, 8), v3(0, 7.31, STAND.z0 - 1.44), new Euler(0, 0, Math.PI / 2), new Color(0.35, 0.85, 1.0).multiplyScalar(3.2)),
        // under-roof light strips
        ...[0.2, 0.45, 0.7].map((f) => bake(new BoxGeometry(L - 1, 0.04, 0.18), v3(0, 7.15, STAND.z0 - 0.6 + f * (backZ - STAND.z0)), undefined, new Color(1.0, 0.86, 0.7).multiplyScalar(2.4))),
      ]),
    );
    const neonMat = keep(new MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }));

    /* the crowd (stands.ts): three instanced draws, so a shot that looks away from a part skips it */
    const seats = standSeats(standTier({ quality: high ? "high" : "mid", constrained }));
    // (kept a stop under the runners, who carry the light: a purple crowd must not swallow them)
    const lit = { ambient: ["#6a58a6", 0.7] as [string, number], rim: ["#8f7bff", 0.3] as [string, number], mix: [0, 0, 1] as [number, number, number] };
    const crowds = [
      new Crowd({ ...lit, seats: seats.near, seed: 5521, fans: constrained ? "mid" : "full", spill: { pos: [FINISH_X, 4, BEND_R], color: "#fff1dc", intensity: 1.3, reach: 38, wrap: 0.5 } }),
      new Crowd({ ...lit, seats: seats.stand, seed: 7717, fans: "lite", spill: { pos: [FINISH_X * 0.6, 4, STAND.z0 - 2], color: "#fff1dc", intensity: 1.5, reach: 29, wrap: 0.3 } }),
      new Crowd({ ...lit, seats: seats.bends, seed: 9203, fans: "lite", spill: { pos: [-STRAIGHT / 2 - BEND_R - 3.6, 4, 9.6], color: "#fff1dc", intensity: 1.3, reach: 44, wrap: 0.3 } }),
    ];
    crowds.forEach(keep);
    const taps = new Taps();
    const puffs = keep(new Puffs(high ? 26 : constrained ? 16 : 22));
    const bannerTex = keep(bannerMap());
    const bannerGeo = keep(bannerGeometry());
    const bannerMat = keep(new MeshBasicMaterial({ map: bannerTex, vertexColors: true, side: DoubleSide }));

    /* infield: the lakes, flower beds, clipped bushes, the tote board */
    const lakeGeo = keep(merge(LAKES.map((k) => new SphereGeometry(1, 56, 8, 0, Math.PI * 2, 0, 0.12).scale(k.rx / Math.sin(0.12), 0.02, k.rz / Math.sin(0.12)).translate(k.x, -0.012, k.z))));
    const lakeMat = keep(new MeshPhysicalMaterial({ color: "#1b0f3a", roughness: 0.05, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02 }));
    const flowers: { m: Matrix4; c: Color }[] = [];
    {
      const r = rng(12);
      const cols = ["#ff5fa2", "#ffd1e6", "#c084fc", "#fff4d6", "#ff3b6b", "#f0abfc"];
      // a bed along the inside rail of the home straight, and a ring round each lake
      const bed = high ? 380 : constrained ? 200 : 260;
      for (let k = 0; k < bed; k++) {
        const x = -STRAIGHT / 2 + r() * STRAIGHT;
        const z = BEND_R - 0.75 - r() * 0.55;
        const s = 0.7 + r() * 0.6;
        flowers.push({ m: new Matrix4().compose(v3(x, 0.04 * s, z), new Quaternion(), v3(s, s, s)), c: new Color(cols[Math.floor(r() * cols.length)]) });
      }
      for (const lake of LAKES) {
        const ring = Math.round((lake.rx + lake.rz) * (high ? 14 : constrained ? 8 : 10));
        for (let k = 0; k < ring; k++) {
          const a = (k / ring) * Math.PI * 2 + r() * 0.05;
          const s = 0.7 + r() * 0.5;
          flowers.push({ m: new Matrix4().compose(v3(lake.x + Math.cos(a) * (lake.rx + 0.3 + r() * 0.3), 0.08 * s, lake.z + Math.sin(a) * (lake.rz + 0.3 + r() * 0.2)), new Quaternion(), v3(s, s, s)), c: new Color(cols[Math.floor(r() * cols.length)]) });
        }
      }
    }
    const flowerGeo = keep(new SphereGeometry(0.07, 8, 6).scale(1, 0.7, 1));
    const flowerMat = keep(new MeshPhysicalMaterial({ roughness: 0.5, sheen: 1, sheenRoughness: 0.4, sheenColor: new Color("#ffffff") }));
    // clipped bushes: a broken line inside the back straight's rail and the first bend's exit (they
    // give the runners something to go past there), and a few round the lakes and the tote's foot
    const bushes: { m: Matrix4; c: Color }[] = [];
    {
      const r = rng(29);
      const greens = ["#2f6b3f", "#3a7a48", "#275a3a", "#417f4a"];
      const bush = (x: number, z: number, s: number, squash = 0.86) =>
        bushes.push({ m: new Matrix4().compose(v3(x, s * squash * 0.8, z), new Quaternion().setFromAxisAngle(v3(0, 1, 0), r() * 6), v3(s, s * squash, s)), c: new Color(greens[Math.floor(r() * greens.length)]) });
      for (let k = 0; k < 13; k++) for (const d of [-0.4, 0.4]) bush(-STRAIGHT / 2 + ((k + 0.5) * STRAIGHT) / 13 + d + (r() - 0.5) * 0.1, -BEND_R + 1.5 + (r() - 0.5) * 0.1, 0.4 + r() * 0.08);
      for (const lake of LAKES)
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + 0.5 + r() * 0.35;
          bush(lake.x + Math.cos(a) * (lake.rx + 1.25), lake.z + Math.sin(a) * (lake.rz + 1.05), 0.5 + r() * 0.32);
        }
      for (let k = 0; k < 8; k++) bush(TOTE.x - TOTE.w / 2 + ((k + 0.5) * TOTE.w) / 8, TOTE.z + 0.75, 0.42 + r() * 0.1);
    }
    const bushGeo = keep(new SphereGeometry(1, high ? 18 : 12, high ? 12 : 8));
    const bushMat = keep(new MeshStandardMaterial({ roughness: 0.92 }));
    const tote = toteBoard();
    keep(tote.map);
    const toteMat = keep(new MeshBasicMaterial({ map: tote.map, toneMapped: false, color: new Color(1.5, 1.5, 1.5) }));
    const toteFrameGeo = keep(
      merge([
        bake(new BoxGeometry(TOTE.w + 0.3, TOTE.h + 0.3, 0.2), v3(TOTE.x, TOTE.y + TOTE.h / 2, TOTE.z - 0.12)),
        bake(new BoxGeometry(0.18, TOTE.y, 0.18), v3(TOTE.x - TOTE.w / 3, TOTE.y / 2, TOTE.z - 0.12)),
        bake(new BoxGeometry(0.18, TOTE.y, 0.18), v3(TOTE.x + TOTE.w / 3, TOTE.y / 2, TOTE.z - 0.12)),
        // the LED board's cabinet on its back, and the lamp arms over it
        bake(new BoxGeometry(BOARD.w + 0.3, BOARD.h + 0.3, 0.3), v3(BOARD.x, BOARD.y + BOARD.h / 2, BOARD.z + 0.16)),
        ...[-2, -1, 0, 1, 2].map((k) => bake(new BoxGeometry(0.06, 0.06, 0.62), v3(BOARD.x + (k * BOARD.w) / 5, BOARD.y + BOARD.h + 0.46, BOARD.z - 0.02), new Euler(0.35, 0, 0))),
      ]),
    );

    /* the LED boards: one canvas, one material; the gate carries its own strip (gateParts) */
    const led = keep(new LedBoard(constrained));
    const ledGeo = keep(ledGeometry([{ face: "board", at: [BOARD.x + BOARD.w / 2, BOARD.y, BOARD.z], along: [-1, 0], w: BOARD.w, h: BOARD.h }, ...FENCE_LED.map((f) => ({ face: "strip" as const, along: [1, 0] as const, ...f }))]));
    const trim: BufferGeometry[] = [];
    for (const y of [BOARD.y - 0.04, BOARD.y + BOARD.h + 0.04]) trim.push(bake(new BoxGeometry(BOARD.w + 0.24, 0.08, 0.05), v3(BOARD.x, y, BOARD.z), undefined, BRASS));
    for (const k of [-1, 1]) trim.push(bake(new BoxGeometry(0.08, BOARD.h + 0.16, 0.05), v3(BOARD.x + k * (BOARD.w / 2 + 0.08), BOARD.y + BOARD.h / 2, BOARD.z), undefined, BRASS));
    trim.push(bake(new CylinderGeometry(0.035, 0.035, BOARD.w + 0.3, 8), v3(BOARD.x, BOARD.y + BOARD.h + 0.2, BOARD.z - 0.02), new Euler(0, 0, Math.PI / 2), TUBE));
    for (const k of [-2, -1, 0, 1, 2]) trim.push(bake(new BoxGeometry(0.5, 0.05, 0.14), v3(BOARD.x + (k * BOARD.w) / 5, BOARD.y + BOARD.h + 0.53, BOARD.z - 0.3), new Euler(-0.5, 0, 0), new Color(1.0, 0.86, 0.66).multiplyScalar(3)));
    for (const f of FENCE_LED) for (const y of [f.at[1] - 0.008, f.at[1] + f.h + 0.008]) trim.push(bake(new BoxGeometry(f.w, 0.016, 0.02), v3(f.at[0] + f.w / 2, y, f.at[2]), undefined, BRASS));

    /* floodlight towers at the four corners, their lamp banks blazing */
    const tw: BufferGeometry[] = [];
    const lamps: BufferGeometry[] = [...trim];
    for (const [x, z] of TOWERS) {
      tw.push(bake(new CylinderGeometry(0.18, 0.3, TOWER_H, 10), v3(x, TOWER_H / 2, z)));
      const yaw = Math.atan2(-x, -z);
      const head = new Euler(0.4, yaw, 0, "YXZ");
      tw.push(bake(new BoxGeometry(3.4, 1.8, 0.25), v3(x, TOWER_H + 0.2, z), head));
      const lampColor = new Color(1.0, 0.95, 0.85).multiplyScalar(6);
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 5; c++) {
          const off = new Vector3(-1.32 + c * 0.66, -0.55 + r * 0.55, 0.14).applyEuler(head);
          lamps.push(bake(new CylinderGeometry(0.2, 0.2, 0.05, 12).rotateX(Math.PI / 2), v3(x + off.x, TOWER_H + 0.2 + off.y, z + off.z), head, lampColor));
        }
    }
    const towerGeo = keep(merge(tw));
    const towerMat = keep(new MeshStandardMaterial({ color: "#3a3046", roughness: 0.6, metalness: 0.5 }));
    const lampGeo = keep(merge(lamps));

    /* a ring of trees beyond, fading into the night */
    const trees: Matrix4[] = [];
    {
      const r = rng(8);
      const n = 124;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.04;
        const rad = 68 + r() * 16;
        const x = Math.cos(a) * rad * 1.15;
        const z = Math.sin(a) * rad * 0.85;
        if (z > STAND.z0 - 3 && Math.abs(x) < STAND.halfLen + 5) continue;
        const s = 3 + r() * 2.6;
        trees.push(new Matrix4().compose(v3(x, s * 1.1, z), new Quaternion(), v3(s, s * 1.15, s)));
      }
    }
    const treeGeo = keep(new ConeGeometry(0.9, 2.2, 7));
    const treeMat = keep(new MeshStandardMaterial({ color: "#14261f", roughness: 0.9 }));

    return {
      bag,
      skyMat,
      skyGeo,
      starGeo,
      starMat,
      groundMat,
      infieldMat,
      infieldGeo,
      trackMat,
      trackGeo,
      edgeGeo,
      edgeMat,
      railGeo,
      railMat,
      postGeo,
      posts,
      poles,
      poleGeo,
      poleMat,
      capGeo,
      capMat,
      finishGeo,
      finishMat,
      checkerMat,
      gateFrameMat,
      gatePadMat,
      doorGeo,
      doorMat,
      plaque,
      plaqueCore,
      plaqueHalo,
      standGeo,
      standMat,
      neonGeo,
      neonMat,
      seats,
      crowds,
      taps,
      puffs,
      bannerGeo,
      bannerMat,
      lakeGeo,
      lakeMat,
      flowers,
      flowerGeo,
      flowerMat,
      bushes,
      bushGeo,
      bushMat,
      tote,
      toteMat,
      toteFrameGeo,
      led,
      ledGeo,
      towerGeo,
      towerMat,
      lampGeo,
      trees,
      treeGeo,
      treeMat,
    };
  }, [high, constrained]);

  useEffect(() => {
    // dev only: the crowd's size on this tier, for checking the phone budget, and where everyone is
    if (process.env.NODE_ENV !== "production") {
      const w = window as unknown as { __molandakSeats?: number; __molandakCrowd?: unknown };
      w.__molandakSeats = res.crowds.reduce((n, c) => n + c.mesh.count, 0);
      w.__molandakCrowd = { seats: res.seats, taps: res.taps, tris: res.crowds.map((c) => (c.mesh.geometry.index?.count ?? 0) / 3) };
    }
    return () => {
      res.plaque.stop();
      res.bag.forEach((d) => d.dispose());
    };
  }, [res]);
  const gate3 = useMemo(() => gateParts(field), [field]);
  useEffect(() => () => gate3.dispose(), [gate3]);

  const postsRef = useRef<InstancedMesh>(null);
  const polesRef = useRef<InstancedMesh>(null);
  const capsRef = useRef<InstancedMesh>(null);
  const flowersRef = useRef<InstancedMesh>(null);
  const treesRef = useRef<InstancedMesh>(null);
  const bushesRef = useRef<InstancedMesh>(null);
  const doors = useRef<InstancedMesh>(null);
  const gate = useRef<Group>(null);

  // static instances, set once
  useLayoutEffect(() => {
    const set = (m: InstancedMesh | null, list: { m: Matrix4; c?: Color }[] | Matrix4[]) => {
      if (!m) return;
      list.forEach((it, k) => {
        if (it instanceof Matrix4) m.setMatrixAt(k, it);
        else {
          m.setMatrixAt(k, it.m);
          if (it.c) m.setColorAt(k, it.c);
        }
      });
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    };
    set(postsRef.current, res.posts);
    set(polesRef.current, res.poles);
    set(capsRef.current, res.poles.map((p) => p.m));
    set(flowersRef.current, res.flowers);
    set(treesRef.current, res.trees);
    set(bushesRef.current, res.bushes);
  }, [res]);

  // the LED boards' lines (one shared fetch, kept fresh while the course is up)
  useEffect(() => watchNews(), []);

  // the tote board's numbers: repainted only when something on it changes
  const toteKey = useRef("");
  useEffect(() => {
    const stop = whenFont(() => {
      toteKey.current = "";
    });
    const stopFaces = onFaces(() => {
      toteKey.current = "";
    });
    return () => {
      stop();
      stopFaces();
    };
  }, []);

  /*
   * Tapping the crowd: the fans round the one under the finger jump, wave and look at you, with a
   * small burst over them. A `click` on the canvas, listened to passively: the browser has already
   * told a tap from a scroll or a pinch, the buttons over the stage keep their own clicks, and the
   * camera and the page never hear of it. Nothing is focusable and nothing is announced: it is a
   * flourish, and a keyboard loses no control by its absence.
   */
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    const el = gl.domElement;
    const parts = [res.seats.near, res.seats.stand, res.seats.bends];
    const m = new Matrix4();
    const onTap = (e: MouseEvent) => {
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1) return;
      const nx = ((e.clientX - b.left) / b.width) * 2 - 1;
      const ny = 1 - ((e.clientY - b.top) / b.height) * 2;
      camera.updateMatrixWorld();
      m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      let hit: { x: number; y: number; z: number; depth: number } | null = null;
      for (const list of parts) {
        const h = fanAt(list, m.elements, nx, ny, b.width, b.height, 22);
        if (h && (!hit || h.depth < hit.depth)) hit = { ...list[h.index], depth: h.depth };
      }
      // the same clock the cheers are aged on below
      const t = frame.current.t;
      if (!hit || !res.taps.add(hit.x, hit.y, hit.z, tapReach(hit.depth), t)) return;
      if (res.taps.sound(t)) sfx.rise();
    };
    el.addEventListener("click", onTap, { passive: true });
    return () => el.removeEventListener("click", onTap);
  }, [gl, camera, frame, res]);

  const crowdFocus = useMemo(() => new Vector3(), []);
  const cheer = useMemo(() => newCheer(), []);
  const view = useMemo(() => ({ frustum: new Frustum(), m: new Matrix4() }), []);
  const lanesKey = useRef("");
  // a rebuilt venue's crowds start uncoloured
  useEffect(() => {
    lanesKey.current = "";
  }, [res]);
  const tmp = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), s: new Vector3(1, 1, 1), y: new Vector3(0, 1, 0) }), []);

  useFrame((state) => {
    const f = frame.current;
    // the gate: doors spring open, then it sinks away into the track
    const g = gate.current;
    if (g) {
      g.position.y = -(2.4 + gate3.crownH) * f.gateSink;
      g.visible = f.gateSink < 0.999;
    }
    const dm = doors.current;
    const n = Math.min(field, MAX_FIELD);
    if (dm && (g?.visible ?? true)) {
      dm.count = n * 2;
      for (let i = 0; i < n; i++) {
        const open = f.round ? easeOutBack(clamp01(f.gate * 1.2 - i * 0.03), 1.8) : 0;
        const a = 1.75 * open;
        for (const side of [0, 1]) {
          const z = BEND_R + stallEdge(i + side);
          tmp.p.set(GATE_FRONT + 0.03, 0, z);
          tmp.q.setFromAxisAngle(tmp.y, side === 0 ? a : Math.PI - a);
          dm.setMatrixAt(i * 2 + side, tmp.m.compose(tmp.p, tmp.q, tmp.s));
        }
      }
      dm.instanceMatrix.needsUpdate = true;
    }
    // the crowd: its mood is a pure function of the race and the pictures' clock (frozen with the
    // photo finish); everyone watches the leader. On top of it, the fans' own reactions (cheer.ts)
    const lead = f.order[0];
    const leadS = f.s[lead] ?? 0;
    crowdFocus.set(f.px[lead] ?? FINISH_X, 0.4, f.pz[lead] ?? BEND_R);
    updateCheer(cheer, f, reduced);
    // the camera is already where this frame's shot puts it (the Director runs first)
    const cam = state.camera as PerspectiveCamera;
    cam.updateMatrixWorld();
    view.frustum.setFromProjectionMatrix(view.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const lanes = f.colors.map((c) => c.accent).join("|");
    const recolor = lanes !== lanesKey.current;
    const headOn = f.round && !!f.story && shotAt(f.story, f.ms).kind === "headon";
    for (const c of res.crowds) {
      c.race(f.round ? f.script : null, f.round ? f.vms : -1, f.t, crowdFocus, reduced);
      c.cheer(cheer);
      c.listen(res.taps, f.t);
      c.duck(DUCK.x0, DUCK.x1, headOn ? DUCK.by : 0);
      c.cull(view.frustum);
      if (recolor) c.lanes(f.colors.map((x) => x.accent));
    }
    lanesKey.current = lanes;
    const px = state.size.height * state.viewport.dpr * 0.5 * cam.projectionMatrix.elements[5];
    res.puffs.update(res.taps, f.t, showBursts(f), px, 13 * state.viewport.dpr, reduced);

    // the LED boards hold their line while the finish camera's picture is up
    res.led.update(!!f.photoNow?.live, reduced);

    // tote board (PHOTO, lit, until the judge's call)
    const names = f.names;
    const photo = !!f.photoNow && f.photoNow.x >= 0 && !f.photoNow.resolved;
    const lapTxt = !f.round
      ? f.n === 2
        ? `MATCH · ${LAPS} LAPS`
        : `${LAPS} LAPS`
      : photo
        ? "PHOTO"
        : f.celebrate >= 0
          ? "RESULT"
          : f.started
            ? `LAP ${lapOf(leadS)}/${LAPS}`
            : "AT THE GATE";
    // through a photo the runners on the print lead in lane order, unplaced, until the call (photo.boardOrder)
    const undecided = boardOrder(f.order, f.n, f.round ? f.photo : null, f.ms, toteOrder);
    const key = `${lapTxt}|${toteOrder.join(",")}|${undecided}|${names.join(",")}|${f.colors.map((c) => c.accent).join("")}`;
    if (key !== toteKey.current && names.length >= f.n && f.colors.length >= f.n && f.order.length === f.n) {
      toteKey.current = key;
      res.tote.draw(
        "Molandak Derby",
        lapTxt,
        toteOrder.map((lane) => ({ lane, name: names[lane], accent: f.colors[lane].accent, body: f.colors[lane].body })),
        photo,
        undecided,
      );
    }
  });

  const plaqueW = gate3.plaqueW;
  // clear of the LED strip in front of it
  const plaqueY = 2.32 + gate3.crownH;
  const signW = 14;
  const gMid = (GATE_FRONT + GATE_BACK) / 2;
  return (
    <group>
      {/* sky and ground */}
      <mesh geometry={res.skyGeo} material={res.skyMat} renderOrder={-10} />
      <points geometry={res.starGeo} material={res.starMat} renderOrder={-9} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} material={res.groundMat} receiveShadow>
        <planeGeometry args={[300, 300]} />
      </mesh>
      <mesh geometry={res.infieldGeo} material={res.infieldMat} receiveShadow />
      {/* the track */}
      <mesh geometry={res.trackGeo} material={res.trackMat} receiveShadow />
      <mesh geometry={res.edgeGeo} material={res.edgeMat} receiveShadow />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[FINISH_X, 0.016, BEND_R + TRACK_W / 2]} material={res.checkerMat} receiveShadow>
        <planeGeometry args={[0.2, TRACK_W + 0.5]} />
      </mesh>
      <mesh geometry={res.railGeo} material={res.railMat} castShadow={high} />
      <instancedMesh ref={postsRef} args={[res.postGeo, res.railMat, res.posts.length]} castShadow={high} />
      <instancedMesh ref={polesRef} args={[res.poleGeo, res.poleMat, res.poles.length]} />
      <instancedMesh ref={capsRef} args={[res.capGeo, res.capMat, res.poles.length]} />
      <mesh geometry={res.finishGeo} material={res.finishMat} castShadow={high} />
      {/* the starting gate */}
      <group ref={gate}>
        <mesh geometry={gate3.frameGeo} material={res.gateFrameMat} castShadow={high} />
        <mesh geometry={gate3.padGeo} material={res.gatePadMat} castShadow={high} />
        <mesh position={[GATE_FRONT + 0.1, 1.62, gate3.acrossMid]} rotation={[0, Math.PI / 2, 0]} material={gate3.numsMat}>
          <planeGeometry args={[gate3.across - 0.2, 0.36]} />
        </mesh>
        <instancedMesh ref={doors} args={[res.doorGeo, res.doorMat, MAX_FIELD * 2]} frustumCulled={false} castShadow={high} />
        <mesh geometry={gate3.crownGeo} material={res.led.mat} />
        <mesh geometry={gate3.crownTrimGeo} material={res.neonMat} />
        <mesh position={[gMid, plaqueY, gate3.acrossMid]} rotation={[0, Math.PI / 2, 0]} material={res.plaqueHalo} renderOrder={4}>
          <planeGeometry args={[plaqueW * 1.08, (plaqueW * 1.08) / res.plaque.aspect]} />
        </mesh>
        <mesh position={[gMid + 0.01, plaqueY, gate3.acrossMid]} rotation={[0, Math.PI / 2, 0]} material={res.plaqueCore} renderOrder={5}>
          <planeGeometry args={[plaqueW, plaqueW / res.plaque.aspect]} />
        </mesh>
      </group>
      {/* the grandstand and its crowd */}
      <mesh geometry={res.standGeo} material={res.standMat} receiveShadow={high} />
      <mesh geometry={res.neonGeo} material={res.neonMat} />
      <mesh geometry={res.bannerGeo} material={res.bannerMat} />
      {res.crowds.map((c, i) => (
        <primitive key={i} object={c.mesh} />
      ))}
      <primitive object={res.puffs.points} />
      <mesh position={[0, 6.85, STAND.z0 - 1.44]} rotation={[0, Math.PI, 0]} material={res.plaqueHalo} renderOrder={4}>
        <planeGeometry args={[signW * 1.08, (signW * 1.08) / res.plaque.aspect]} />
      </mesh>
      <mesh position={[0, 6.85, STAND.z0 - 1.46]} rotation={[0, Math.PI, 0]} material={res.plaqueCore} renderOrder={5}>
        <planeGeometry args={[signW, signW / res.plaque.aspect]} />
      </mesh>
      {/* infield */}
      <mesh geometry={res.lakeGeo} material={res.lakeMat} />
      <instancedMesh ref={bushesRef} args={[res.bushGeo, res.bushMat, res.bushes.length]} castShadow={high} />
      <instancedMesh ref={flowersRef} args={[res.flowerGeo, res.flowerMat, res.flowers.length]} />
      <mesh geometry={res.toteFrameGeo} material={res.standMat} castShadow={high} />
      <mesh position={[TOTE.x, TOTE.y + TOTE.h / 2, TOTE.z]} material={res.toteMat}>
        <planeGeometry args={[TOTE.w, TOTE.h]} />
      </mesh>
      <mesh geometry={res.ledGeo} material={res.led.mat} />
      {/* floodlights, trees */}
      <mesh geometry={res.towerGeo} material={res.towerMat} />
      <mesh geometry={res.lampGeo} material={res.neonMat} />
      <instancedMesh ref={treesRef} args={[res.treeGeo, res.treeMat, res.trees.length]} />
    </group>
  );
}
