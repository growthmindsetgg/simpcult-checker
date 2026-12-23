"use client";
/**
 * The field (2–10 racers): Molandaks in jockey caps and numbered satin saddle cloths, bounding round
 * the oval on their own four paws. Idle fidgets in the stalls (rocking, looking round, quill
 * ruffles, blinks), a crouch before the doors spring, the run (a bounding gait whose stride follows
 * the speed, quills swept back, a lean into the bends), the coast past the post, and the winner's
 * hop-and-spin under a garland of roses.
 *
 * Your runners (every pick, the lead one strongest): a gold rim on the body and quills, a pulsing
 * ring on the track, and a floating "YOUR PICK" chevron overhead, kept a readable size on screen
 * in every shot (phone included) and drawn over everything.
 *
 * All MAX_FIELD racers are mounted up front and the ones past the field are hidden, so a new
 * lineup never compiles anything. Per racer: body and quills (2 draw calls). Shared across racers:
 * legs, saddle cloths, the SIMPCULT cap bands (v0.6), number tags, contact shadows, the place
 * medallions and the garland (1 each); the pick rings and chevrons (2 per pick).
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix4,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Group,
  type InstancedMesh,
  type Mesh,
  type PerspectiveCamera,
  type Texture,
} from "three";
import type { Contestant } from "../../../config";
import { arenaShow } from "../../showStore";
import { LEG_LEN, bodyGeometry, capBandGeometry, clothGeometry, legGeometry, quillGeometry, quillLayout, quillMaterial, bodyMaterial, racerLook, type BodyUniforms, type QuillUniforms } from "./character";
import type { ShowFrame } from "./frame";
import { MAX_FIELD, RACER_SCALE, S_START, capOnScreen, clamp01, easeOutBack, markDirty, rng, setValue, smooth } from "./layout";
import { capBandTexture, clothAtlas, pickLabel, placeAtlas, softDot, tagAtlas } from "./textures";
import { repaintOnFaces } from "../crowd/faces";

/** the body centre's height above the track, standing */
const BODY_Y = 0.1 + LEG_LEN + 0.012;
/** metres per bounding stride: the stride cycle is locked to distance run, so legs never skate */
const STRIDE_M = 1.15;
const ROSES = 26;
/** picks marked at once (a player backs up to 3) */
const PICKS = 3;
/** the chevron's height on screen: this share of the stage's height, in px bounds (the lead pick; the others 80%) */
const CHEVRON = { share: 0.13, minPx: 36, maxPx: 66, other: 0.8, maxWorld: 3.2 } as const;
/** the place medallions and number tags: at most this share of the view's height (the winner's a bit more); gone when nearer than layout.BILLBOARD_NEAR */
const BADGE_SCREEN = { share: 0.12, winner: 0.15 } as const;
/** a lane past the lineup (never seen: it is hidden) */
const NO_SILKS = { body: "#3b2a4a", accent: "#6b5a7a" };

type Tier = { quality: "high" | "mid"; constrained: boolean };

type Racer = {
  body: { material: MeshPhysicalMaterial; uniforms: BodyUniforms };
  quill: { material: MeshPhysicalMaterial; uniforms: QuillUniforms };
};

/** hips in body space: front left, front right, rear left, rear right */
const HIPS = [
  [0.12, -0.1, 0.09],
  [0.12, -0.1, -0.09],
  [-0.11, -0.095, 0.1],
  [-0.11, -0.095, -0.1],
] as const;

/** a billboard atlas material: picks its cell from a per-instance attribute */
function atlasMaterial(map: Texture, cells: number, key: string) {
  const m = new MeshBasicMaterial({ map, transparent: true, depthWrite: false, alphaTest: 0.02 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aCell;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>\nvMapUv.x = (vMapUv.x + aCell) / ${cells.toFixed(1)};`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

export function Racers({ frame, entrants: fallback, tier, reduced }: { frame: RefObject<ShowFrame>; entrants: Contestant["colors"][]; tier: Tier; reduced: boolean }) {
  // the silks: the lineup on stage (any field size), else the scene's stand-in cast; always
  // MAX_FIELD cells, so the atlases' shaders never change
  const lineup = useSyncExternalStore(
    arenaShow.subscribe,
    () => arenaShow.get().lineup,
    () => null,
  );
  const silksKey = (lineup && lineup.game === "molandak-race" && lineup.entrants.length <= MAX_FIELD ? lineup.entrants.map((e) => e.colors) : fallback)
    .slice(0, MAX_FIELD)
    .map((c) => `${c.body}:${c.accent}`)
    .join("|");
  const entrants = useMemo(() => {
    const list = silksKey.split("|").map((k) => {
      const [body, accent] = k.split(":");
      return { body, accent };
    });
    while (list.length < MAX_FIELD) list.push(NO_SILKS);
    return list;
  }, [silksKey]);

  // dense fine spines at the high tier (the community Molandak's bristly coat); phones keep fewer, thicker ones
  const quillCount = tier.quality === "high" ? 900 : tier.constrained ? 320 : 480;
  const quillRadius = tier.quality === "high" ? 0.0105 : tier.constrained ? 0.015 : 0.013;

  const shared = useMemo(() => {
    const layout = quillLayout(quillCount);
    const cellAttr = (n: number, dynamic: boolean) => {
      const a = new InstancedBufferAttribute(new Float32Array(n), 1);
      if (dynamic) a.setUsage(DynamicDrawUsage);
      return a;
    };
    const badge = new PlaneGeometry(1, 1);
    const badgeCell = cellAttr(MAX_FIELD, true);
    badge.setAttribute("aCell", badgeCell);
    const tag = new PlaneGeometry(1, 1);
    const tagCell = cellAttr(MAX_FIELD, false);
    for (let i = 0; i < MAX_FIELD; i++) tagCell.setX(i, i);
    tag.setAttribute("aCell", tagCell);
    const cloth = clothGeometry();
    const clothCell = cellAttr(MAX_FIELD, false);
    for (let i = 0; i < MAX_FIELD; i++) clothCell.setX(i, i);
    cloth.setAttribute("aCell", clothCell);
    return {
      badgeCell,
      badge,
      tag,
      cloth,
      capBand: capBandGeometry(),
      body: bodyGeometry(tier.quality),
      quill: quillGeometry(quillRadius),
      layout,
      leg: legGeometry(),
      legMat: new MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.58,
        sheen: 1,
        sheenRoughness: 0.5,
        sheenColor: new Color("#f3dcff"),
      }),
      dot: softDot(),
      plane: new PlaneGeometry(1, 1),
      ring: new RingGeometry(0.34, 0.39, 64),
      outerRing: new RingGeometry(0.46, 0.49, 64),
      rose: new SphereGeometry(0.038, 12, 8),
    };
  }, [quillCount, quillRadius, tier.quality]);

  const racers = useMemo<Racer[]>(() => Array.from({ length: MAX_FIELD }, () => ({ body: bodyMaterial(), quill: quillMaterial() })), []);

  const mats = useMemo(() => {
    const blob = new MeshBasicMaterial({ map: shared.dot, color: "#000000", transparent: true, opacity: 0.62, depthWrite: false });
    const ring = new MeshBasicMaterial({ color: new Color(1.0, 0.72, 0.3).multiplyScalar(2.3), transparent: true, blending: AdditiveBlending, depthWrite: false });
    const ringGlow = new MeshBasicMaterial({ map: shared.dot, color: new Color(1.0, 0.68, 0.25).multiplyScalar(0.7), transparent: true, blending: AdditiveBlending, depthWrite: false });
    // the other picks: the same ring, softer
    const ringOther = new MeshBasicMaterial({ color: new Color(1.0, 0.8, 0.5).multiplyScalar(1.3), transparent: true, blending: AdditiveBlending, depthWrite: false });
    const ringGlowOther = new MeshBasicMaterial({ map: shared.dot, color: new Color(1.0, 0.7, 0.35).multiplyScalar(0.35), transparent: true, blending: AdditiveBlending, depthWrite: false });
    const rose = new MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.2, sheen: 0.6, sheenColor: new Color("#ffb3c6") });
    return { blob, ring, ringGlow, ringOther, ringGlowOther, rose };
  }, [shared]);

  // the "YOUR PICK" chevrons: one look for the lead pick, a softer one for the others
  const chevrons = useMemo(() => {
    const mk = (lead: boolean) => {
      const l = pickLabel(lead);
      const map = new CanvasTexture(l.canvas);
      map.colorSpace = "srgb";
      map.anisotropy = 4;
      repaintOnFaces(map, l.draw);
      const mat = new MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, color: new Color(1, 1, 1).multiplyScalar(lead ? 1.12 : 1) });
      // the chevron's tip at the origin, so it hangs right over the runner whatever its size
      const geo = new PlaneGeometry(l.aspect, 1).translate(0, 0.5, 0);
      return { map, mat, geo };
    };
    return [mk(true), mk(false)] as const;
  }, []);
  useEffect(
    () => () => {
      chevrons.forEach((c) => {
        c.map.dispose();
        c.mat.dispose();
        c.geo.dispose();
      });
    },
    [chevrons],
  );

  // the SIMPCULT cap band: one texture and one material for the whole field (the silks don't touch it)
  const band = useMemo(() => {
    const map = capBandTexture();
    const mat = new MeshPhysicalMaterial({ map, roughness: 0.62, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new Color("#ffffff"), clearcoat: 0.15, clearcoatRoughness: 0.4 });
    return { map, mat };
  }, []);
  useEffect(
    () => () => {
      band.map.dispose();
      band.mat.dispose();
    },
    [band],
  );

  const places = useMemo(() => placeAtlas(MAX_FIELD), []);
  const badgeMat = useMemo(() => atlasMaterial(places.map, MAX_FIELD, "molandak-badge"), [places]);

  // silks: the saddle cloth and tag atlases follow the lineup's colours
  const silks = useMemo(() => {
    const cloth = clothAtlas(entrants);
    const tags = tagAtlas(entrants);
    const clothMat = new MeshPhysicalMaterial({
      map: cloth.map,
      roughness: 0.42,
      sheen: 1,
      sheenRoughness: 0.32,
      sheenColor: new Color("#ffffff"),
      clearcoat: 0.25,
      clearcoatRoughness: 0.3,
      side: DoubleSide,
    });
    clothMat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aCell;")
        .replace("#include <uv_vertex>", `#include <uv_vertex>\nvMapUv.x = (vMapUv.x + aCell) / ${MAX_FIELD.toFixed(1)};`);
    };
    clothMat.customProgramCacheKey = () => "molandak-cloth";
    const tagMat = atlasMaterial(tags, MAX_FIELD, "molandak-tag");
    return { cloth, tags, clothMat, tagMat };
  }, [entrants]);
  useEffect(
    () => () => {
      silks.cloth.map.dispose();
      silks.tags.dispose();
      silks.clothMat.dispose();
      silks.tagMat.dispose();
    },
    [silks],
  );

  // per-quill brightness jitter (instance colours), set once per mesh
  const quillRefs = useRef<(InstancedMesh | null)[]>([]);
  useLayoutEffect(() => {
    const { mats: ms, shade } = shared.layout;
    const c = new Color();
    quillRefs.current.forEach((m) => {
      if (!m) return;
      for (let k = 0; k < ms.length; k++) {
        m.setMatrixAt(k, ms[k]);
        m.setColorAt(k, c.setScalar(shade[k]));
      }
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    });
  }, [shared]);

  // tints follow the lineup
  const legColors = useRef<Color[]>(Array.from({ length: MAX_FIELD }, () => new Color()));
  useLayoutEffect(() => {
    entrants.forEach((e, i) => {
      const r = racers[i];
      const look = racerLook(e.body, e.accent);
      r.body.uniforms.uSkin.value.copy(look.skin);
      r.body.uniforms.uFur.value.copy(look.fur);
      r.body.uniforms.uEar.value.copy(look.ear);
      r.body.uniforms.uAccent.value.copy(look.accent);
      r.quill.material.color.copy(look.quill);
      legColors.current[i].copy(look.leg);
    });
  }, [entrants, racers]);

  useEffect(
    () => () => {
      [shared.body, shared.quill, shared.leg, shared.legMat, shared.dot, shared.plane, shared.badge, shared.tag, shared.cloth, shared.capBand, shared.ring, shared.outerRing, shared.rose].forEach((v) => v.dispose());
      racers.forEach((r) => {
        r.body.material.dispose();
        r.quill.material.dispose();
      });
      Object.values(mats).forEach((m) => m.dispose());
      badgeMat.dispose();
      places.stop();
      places.map.dispose();
    },
    [shared, racers, mats, badgeMat, places],
  );

  const roots = useRef<(Group | null)[]>([]);
  const bodies = useRef<(Group | null)[]>([]);
  const legs = useRef<InstancedMesh>(null);
  const cloths = useRef<InstancedMesh>(null);
  const bands = useRef<InstancedMesh>(null);
  const blobs = useRef<InstancedMesh>(null);
  const rings = useRef<(Group | null)[]>([]);
  const labels = useRef<(Mesh | null)[]>([]);
  const badges = useRef<InstancedMesh>(null);
  const tags = useRef<InstancedMesh>(null);
  const roses = useRef<InstancedMesh>(null);
  const cellAttr = shared.badgeCell;

  // per-lane personality: phases for the fidgets; the stride phase runs on the frame clock
  const seeds = useMemo(() => {
    const r = rng(99);
    return Array.from({ length: MAX_FIELD }, () => ({
      a: r() * 6.28,
      b: r() * 6.28,
      c: r() * 6.28,
      period: 4.5 + r() * 3,
      blink: 2.6 + r() * 2.2,
    }));
  }, []);
  const stride = useRef(new Array<number>(MAX_FIELD).fill(0));

  // the garland: a ring of roses round the neck, tipped so it drapes low over the chest
  const garland = useMemo(() => {
    const r = rng(4);
    const tilt = 0.6;
    return Array.from({ length: ROSES }, (_, k) => {
      const a = (k / ROSES) * Math.PI * 2;
      const y = 0.2 * Math.sin(a);
      return {
        p: new Vector3(0.13 - y * Math.sin(tilt), -0.03 + y * Math.cos(tilt), 0.235 * Math.cos(a)),
        s: 0.85 + r() * 0.5,
        c: k % 3 === 2 ? new Color("#ff7aa8") : new Color("#d3123d"),
      };
    });
  }, []);

  const tmp = useMemo(
    () => ({
      m: new Matrix4(),
      m2: new Matrix4(),
      q: new Quaternion(),
      q2: new Quaternion(),
      p: new Vector3(),
      s: new Vector3(),
      e: new Vector3(),
      /** the camera's heading this frame, and scratch for a point relative to the camera (never reused for anything else) */
      dir: new Vector3(),
      rel: new Vector3(),
      up: new Vector3(0, 1, 0),
      one: new Vector3(1, 1, 1),
      c: new Color(),
      zero: new Matrix4().makeScale(0, 0, 0),
      flat: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2),
    }),
    [],
  );

  useLayoutEffect(() => {
    const m = roses.current;
    if (!m) return;
    garland.forEach((g, k) => {
      m.setColorAt(k, g.c);
      m.setMatrixAt(k, tmp.zero);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [garland, tmp]);

  useFrame((state) => {
    const f = frame.current;
    // fidgets, blinks and quills run on the animation clock (held while the photo is frozen)
    const t = f.at;
    const calm = reduced ? 0.4 : 1;
    const camQ = state.camera.quaternion;
    const n = f.n;
    // the camera's lens and heading, for keeping billboards a sane size on screen (depth along the view)
    const view = state.camera as PerspectiveCamera;
    const tanHalf = Math.tan(((view.fov ?? 30) * Math.PI) / 360);
    view.getWorldDirection(tmp.dir);
    const depthOf = (p: Vector3) => tmp.rel.copy(p).sub(view.position).dot(tmp.dir);
    for (let i = 0; i < MAX_FIELD; i++) {
      const root = roots.current[i];
      const body = bodies.current[i];
      const r = racers[i];
      if (!root || !body) continue;
      root.visible = i < n;
      if (i >= n) continue;
      const sd = seeds[i];

      // idle rocking in the stall (fades out as the intro begins)
      const idleW = f.round ? 1 - smooth(0, 450, f.ms) : 1;
      const rock = 0.03 * calm * Math.sin(t * 1.15 + sd.a) * idleW;
      const v = f.round ? Math.max(0, f.v[i]) : 0;
      const speedK = clamp01(v / 2.2);

      root.position.set(f.px[i], 0, f.pz[i]);
      root.rotation.set(0, f.yaw[i], 0);
      root.scale.setScalar(RACER_SCALE);

      // the stride: a bounding gait locked to the distance covered (so the cadence is the speed,
      // and a pinned or frozen clock shows the same pose); reduced motion runs a slower cadence
      let ph: number;
      if (reduced) {
        const hz = Math.min(3.2, v / STRIDE_M);
        stride.current[i] = (stride.current[i] + f.dt * hz * Math.PI * 2) % (Math.PI * 200);
        ph = stride.current[i];
      } else ph = ((f.s[i] - S_START) / STRIDE_M) * Math.PI * 2 + sd.a;
      // intent: driving (head down, longer, harder strides) or tiring (head up, short and ragged)
      const e = f.round ? f.effort[i] : 0;
      const drive = Math.max(0, e) * speedK;
      const tire = Math.max(0, -e) * speedK;
      const reach = 1 + 0.28 * drive - 0.3 * tire;

      let by = BODY_Y + 0.006 * Math.sin(t * 2.3 + sd.b);
      let pitch = -rock * 1.6;
      let yaw = 0.26 * calm * Math.sin(t * 0.41 + sd.c) * Math.max(0, Math.sin(t * 0.23 + sd.a)) * idleW;
      let roll = 0;
      let sq = 1;
      let puff = 0;
      let ruffle = 0.22;
      let lean = 0;
      const pt = (t + sd.a) % sd.period;
      const pulse = pt < 0.55 ? Math.sin((pt / 0.55) * Math.PI) : 0;
      puff += 0.14 * pulse * idleW * calm;
      ruffle += 1.2 * pulse * idleW;
      let legSwing = 0.12 * Math.sin(t * 2.6 + sd.b) * idleW * calm;
      let frontLift = 0;
      let garlandT = -1;

      if (f.round) {
        // crouch into the stall, then spring
        const rs = f.runStart;
        const crouch = smooth(rs - 750, rs - 180, f.ms) * (1 - smooth(rs - 180, rs + 60, f.ms));
        by -= 0.035 * crouch;
        pitch += 0.12 * crouch;
        puff += 0.18 * crouch;
        ruffle += 0.6 * crouch;
        // the break: a lunge out of the stall, low and stretched, then up into the stride
        const brk = (f.vms - rs) / 1000;
        const lunge = reduced ? 0 : brk > 0 && brk < 1.1 ? Math.sin((brk / 1.1) * Math.PI) * (1 - brk / 1.6) : 0;
        pitch -= 0.3 * lunge;
        by += 0.05 * lunge;
        frontLift -= 0.6 * lunge;
        // bounding: up off the hind legs, a pitch rocking with the stride
        by += Math.max(0, Math.sin(ph)) * 0.05 * speedK * calm * (1 + 0.35 * drive - 0.4 * tire);
        pitch += (-0.1 + 0.13 * Math.sin(ph + Math.PI / 2) * calm * reach) * speedK;
        // head down and stretched when driving; head up, rolling and labouring when tiring
        pitch -= 0.16 * drive * calm;
        pitch += 0.13 * tire;
        by -= 0.018 * drive;
        roll += 0.09 * tire * Math.sin(ph * 0.5 + sd.b) * calm;
        // lean into the bends (rail on the left) and into a lane change; a flinch when bumped
        roll -= 0.26 * f.bend[i] * speedK;
        roll += 0.2 * Math.max(-1, Math.min(1, f.vd[i] / 1.3)) * speedK;
        roll += 0.07 * f.push[i] * Math.sin(f.vms * 0.04 + i) * calm;
        yaw += 0.06 * drive * Math.sin(ph) * calm;
        lean = speedK * (1 + 0.5 * drive - 0.35 * tire);
        ruffle += 0.9 * speedK + 0.8 * tire;
        legSwing = legSwing * (1 - speedK);
        // after the line: a little pant, a look round
        if (f.place[i] >= 0 && i !== f.winner) {
          const after = (f.vms - f.cross[i]) / 1000;
          by += 0.008 * Math.sin(after * 15) * smooth(0.6, 1.2, after);
          yaw += -0.45 * smooth(1.0, 2.2, after);
        }
        // the winner: turns to the stands, hops, spins, puffs; roses drop over its shoulders (a
        // photo: not until the judge's call, so its quills don't give it away on the line)
        if (i === f.winner && f.vcelebrate >= 0 && f.called) {
          const c = f.vcelebrate;
          const turn = smooth(0.6, 1.6, c);
          yaw += -1.05 * turn;
          puff += 0.26 * smooth(0, 0.4, c);
          ruffle += 0.8;
          garlandT = c - 0.9;
          const hopT = c - 1.0;
          if (hopT > 0) {
            const period = hopT < 3.2 ? 0.6 : 0.9;
            const amp = (hopT < 3.2 ? 0.17 : 0.08) * calm;
            const h = Math.sin(((hopT % period) / period) * Math.PI);
            by += amp * h;
            sq = 1 + 0.12 * (h - 0.35) * (reduced ? 0.4 : 1);
            frontLift = h;
            if (!reduced) yaw += Math.PI * 2 * smooth(0, 0.6, hopT);
            roll += 0.08 * Math.sin(hopT * 5) * calm;
          }
        }
      }

      body.position.set(rock, by, 0);
      body.rotation.set(roll, yaw, pitch, "YXZ");
      body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));

      // blink, and the gold rim on your runners (the lead pick brightest)
      const bt = (t + sd.c) % sd.blink;
      const blink = bt < 0.14 ? Math.abs(bt / 0.07 - 1) : 1;
      setValue(r.body.uniforms.uBlink, Math.max(0.08, blink));
      const rim = f.pick === i ? 0.5 + 0.18 * Math.sin(t * 3.2) : f.picks.includes(i) ? 0.3 + 0.1 * Math.sin(t * 3.2 + 1) : 0;
      setValue(r.body.uniforms.uRim, rim * 0.6);
      const qu = r.quill.uniforms;
      setValue(qu.uTime, t);
      setValue(qu.uRuffle, ruffle * calm);
      setValue(qu.uPuff, puff);
      setValue(qu.uLean, lean);
      setValue(qu.uRim, rim);

      root.updateMatrixWorld();
      // legs: front pair together, hind pair together half a stride later (a bound)
      if (legs.current) {
        for (let k = 0; k < 4; k++) {
          const front = k < 2;
          const side = k % 2 === 0 ? 1 : -1;
          const h = HIPS[k];
          // a gallop: each pair slightly out of step (lead leg first), the reach growing with effort
          const run = Math.sin(ph + (front ? 0 : Math.PI * 0.85) + (side > 0 ? 0 : 0.35)) * 0.95 * speedK * reach;
          const idle = legSwing * (side > 0 ? 1 : -1);
          let ang = (front ? 0.22 : -0.2) * (1 - speedK * 0.5) + run + idle;
          if (front && frontLift > 0) ang += 1.4 * frontLift;
          // the lunge: forelegs reaching out ahead, hind legs driving out behind
          else if (frontLift < 0) ang += front ? -1.1 * frontLift : 0.9 * frontLift;
          tmp.p.set(h[0], h[1], h[2]);
          tmp.q.setFromAxisAngle(tmp.e.set(0, 0, 1), ang);
          tmp.m2.makeRotationX(side * 0.1);
          tmp.m.compose(tmp.p, tmp.q, tmp.one).multiply(tmp.m2);
          tmp.m.premultiply(body.matrixWorld);
          legs.current.setMatrixAt(i * 4 + k, tmp.m);
        }
      }
      if (cloths.current) cloths.current.setMatrixAt(i, body.matrixWorld);
      if (bands.current) bands.current.setMatrixAt(i, body.matrixWorld);
      // the garland
      if (roses.current && i === f.winner) {
        const m = roses.current;
        if (garlandT < 0) for (let k = 0; k < ROSES; k++) m.setMatrixAt(k, tmp.zero);
        else {
          const drop = 1 - easeOutBack(clamp01(garlandT / 0.45), 1.4);
          for (let k = 0; k < ROSES; k++) {
            const g = garland[k];
            tmp.p.copy(g.p).setY(g.p.y + 0.5 * drop);
            tmp.s.setScalar(g.s * clamp01(garlandT / 0.15));
            tmp.m.compose(tmp.p, tmp.q.identity(), tmp.s).premultiply(body.matrixWorld);
            m.setMatrixAt(k, tmp.m);
          }
        }
        m.instanceMatrix.needsUpdate = true;
      }
      // contact shadow on the track, long along the heading
      if (blobs.current) {
        tmp.p.set(f.px[i], 0.012, f.pz[i]);
        tmp.q.setFromAxisAngle(tmp.up, f.yaw[i]).multiply(tmp.flat);
        const lift = 1 - 0.35 * clamp01((by - BODY_Y) / 0.17);
        tmp.s.set(0.78 * RACER_SCALE * lift, 0.5 * RACER_SCALE * lift, 1);
        blobs.current.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s));
      }
      // the place medallion over a racer that has crossed (in a photo, not until the judge's
      // call); before that, its number tag
      const pl = f.place[i];
      const done = f.round && pl >= 0;
      const held = !!f.photoNow && !f.photoNow.resolved;
      // ms since it crossed (in a photo, since the call for those home by then)
      const since = f.photo && f.photoNow ? Math.min(f.ms - f.photo.resolve, f.vms - f.cross[i]) : f.vms - f.cross[i];
      if (badges.current) {
        if (done && !held) {
          const a = clamp01(since / 420);
          // the winner's medallion bows out once the winner's card is up (the HUD says it)
          const bow = pl === 0 ? 1 - smooth(1.2, 1.5, f.photo && f.photoNow ? (f.ms - f.photo.resolve) / 1000 + 0.2 : f.celebrate) : 1;
          tmp.p.set(f.px[i], (BODY_Y + 0.55 + (pl === 0 ? 0.1 : 0)) * RACER_SCALE + 0.02 * Math.sin(t * 2 + i), f.pz[i]);
          // a runner passing close to the camera (the winner's close-up) keeps a modest disc on screen
          const s = capOnScreen(0.4 * easeOutBack(a) * (pl === 0 ? 1.3 : 1) * bow, depthOf(tmp.p), tanHalf, pl === 0 ? BADGE_SCREEN.winner : BADGE_SCREEN.share);
          if (s <= 0.001) badges.current.setMatrixAt(i, tmp.zero);
          else {
            tmp.s.set(s, s, s);
            badges.current.setMatrixAt(i, tmp.m.compose(tmp.p, camQ, tmp.s));
          }
          cellAttr.setX(i, pl);
        } else badges.current.setMatrixAt(i, tmp.zero);
      }
      if (tags.current) {
        const out = done && !held ? clamp01(since / 200) : 0;
        tmp.p.set(f.px[i], (BODY_Y + 0.5) * RACER_SCALE + Math.max(0, by - BODY_Y), f.pz[i]);
        const s = capOnScreen(0.25 * (1 - out), depthOf(tmp.p), tanHalf, BADGE_SCREEN.share);
        if (s <= 0.001) tags.current.setMatrixAt(i, tmp.zero);
        else {
          tmp.s.set(s, s, s);
          tags.current.setMatrixAt(i, tmp.m.compose(tmp.p, camQ, tmp.s));
        }
      }
    }
    // the shared instanced parts draw only the field
    if (legs.current) {
      legs.current.count = n * 4;
      legs.current.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) legs.current.setColorAt(i * 4 + k, legColors.current[i]);
      if (legs.current.instanceColor) legs.current.instanceColor.needsUpdate = true;
    }
    if (cloths.current) {
      cloths.current.count = n;
      cloths.current.instanceMatrix.needsUpdate = true;
    }
    if (bands.current) {
      bands.current.count = n;
      bands.current.instanceMatrix.needsUpdate = true;
    }
    if (blobs.current) {
      blobs.current.count = n;
      blobs.current.instanceMatrix.needsUpdate = true;
    }
    if (tags.current) {
      tags.current.count = n;
      tags.current.instanceMatrix.needsUpdate = true;
    }
    if (badges.current) {
      badges.current.count = n;
      badges.current.instanceMatrix.needsUpdate = true;
      markDirty(cellAttr);
    }
    if (roses.current && (f.winner < 0 || !f.round)) {
      for (let k = 0; k < ROSES; k++) roses.current.setMatrixAt(k, tmp.zero);
      roses.current.instanceMatrix.needsUpdate = true;
    }
    // your runners: a ring on the track and a "YOUR PICK" chevron overhead, kept a readable size
    // on screen (the lead pick bigger), over everything
    const cam = view;
    const viewH = state.size.height;
    const px = Math.min(CHEVRON.maxPx, Math.max(CHEVRON.minPx, viewH * CHEVRON.share));
    cam.getWorldDirection(tmp.e);
    for (let k = 0; k < PICKS; k++) {
      const p = f.picks[k] ?? -1;
      const on = p >= 0 && p < n;
      const g = rings.current[k];
      const lb = labels.current[k];
      if (g) {
        g.visible = on;
        if (on) {
          g.position.set(f.px[p], 0.014 + k * 0.001, f.pz[p]);
          const s = (1 + (k === 0 ? 0.07 : 0.04) * Math.sin(t * 3.2 + k) * calm) * RACER_SCALE * (k === 0 ? 1.12 : 1);
          g.scale.set(s, s, s);
        }
      }
      if (lb) {
        lb.visible = on;
        if (on) {
          const pl = f.place[p];
          const hop = Math.max(0, (bodies.current[p]?.position.y ?? BODY_Y) - BODY_Y) * RACER_SCALE;
          // above the number tag; above the medallion once it's out
          const medal = f.round && pl >= 0 && !(f.photoNow && !f.photoNow.resolved) ? 1 : 0;
          const y = (BODY_Y + 0.72 + 0.26 * medal) * RACER_SCALE + hop + 0.05 * Math.sin(t * 2.6 + k) * calm;
          lb.position.set(f.px[p], y, f.pz[p]);
          lb.quaternion.copy(camQ);
          // world height for `px` on screen at this depth
          tmp.p.set(f.px[p], y, f.pz[p]).sub(cam.position);
          const depth = Math.max(0.5, tmp.p.dot(tmp.e));
          const h = Math.min(CHEVRON.maxWorld, ((px * (k === 0 ? 1 : CHEVRON.other)) / viewH) * 2 * depth * tanHalf);
          lb.scale.set(h, h, h);
          lb.renderOrder = 30 - k;
        }
      }
    }
  }, 0);

  const castShadow = tier.quality === "high";
  return (
    <group>
      {racers.map((r, i) => (
        <group
          key={i}
          ref={(el) => {
            roots.current[i] = el;
          }}
        >
          <group
            ref={(el) => {
              bodies.current[i] = el;
            }}
          >
            <mesh geometry={shared.body} material={r.body.material} castShadow={castShadow} />
            <instancedMesh
              ref={(el) => {
                quillRefs.current[i] = el;
              }}
              args={[shared.quill, r.quill.material, shared.layout.mats.length]}
              frustumCulled={false}
            />
          </group>
        </group>
      ))}
      <instancedMesh ref={legs} args={[shared.leg, shared.legMat, MAX_FIELD * 4]} frustumCulled={false} castShadow={castShadow} />
      <instancedMesh ref={cloths} args={[shared.cloth, silks.clothMat, MAX_FIELD]} frustumCulled={false} />
      <instancedMesh ref={bands} args={[shared.capBand, band.mat, MAX_FIELD]} frustumCulled={false} />
      <instancedMesh ref={roses} args={[shared.rose, mats.rose, ROSES]} frustumCulled={false} />
      <instancedMesh ref={blobs} args={[shared.plane, mats.blob, MAX_FIELD]} frustumCulled={false} renderOrder={1} />
      <instancedMesh ref={tags} args={[shared.tag, silks.tagMat, MAX_FIELD]} frustumCulled={false} renderOrder={3} />
      <instancedMesh ref={badges} args={[shared.badge, badgeMat, MAX_FIELD]} frustumCulled={false} renderOrder={3} />
      {Array.from({ length: PICKS }, (_, k) => (
        <group
          key={`ring${k}`}
          ref={(el) => {
            rings.current[k] = el;
          }}
          visible={false}
        >
          <mesh geometry={shared.ring} material={k === 0 ? mats.ring : mats.ringOther} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2} />
          {k === 0 && <mesh geometry={shared.outerRing} material={mats.ringOther} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2} />}
          <mesh geometry={shared.plane} material={k === 0 ? mats.ringGlow : mats.ringGlowOther} rotation={[-Math.PI / 2, 0, 0]} scale={[1.05, 1.05, 1]} renderOrder={2} />
        </group>
      ))}
      {Array.from({ length: PICKS }, (_, k) => (
        <mesh
          key={`label${k}`}
          ref={(el) => {
            labels.current[k] = el;
          }}
          geometry={chevrons[k === 0 ? 0 : 1].geo}
          material={chevrons[k === 0 ? 0 : 1].mat}
          visible={false}
          frustumCulled={false}
          renderOrder={30 - k}
        />
      ))}
    </group>
  );
}
