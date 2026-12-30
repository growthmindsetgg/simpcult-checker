"use client";
/**
 * The roulette stage: its own <Canvas> (not the casino's Stage, which is wired to the slot
 * cabinet and the room), lit and graded like the casino so it reads as the same back room.
 *
 * No long freeze when it mounts (the pattern from src/casino/scene/Stage.tsx): the scene goes up
 * a step at a time, one task each after a painted frame: the canvas, then the env and the canvas
 * textures (one job per task), the table and lights, the bowl, the rotor, the ball, the post chain,
 * and last every shader program, compiled object by object under the composer's own render target
 * and linked in the background (KHR_parallel_shader_compile). The frame loop stays off until then,
 * and the canvas fades in over the flat poster only once it has drawn.
 *
 * Frames: on demand. Every display frame while something moves (a spin, the camera, the win
 * light), 30 fps while the rotor just idles, none at all offscreen or in a hidden tab. Resolution
 * adapts during spins: two slow seconds in a row step the DPR down by 0.25 (never under 1). It
 * never steps back up (each change re-allocates the post chain's targets). A DPR change never
 * rebuilds a program.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, startTransition, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { HalfFloatType, Object3D, WebGLRenderTarget, type FogExp2, type Group, type Camera, type Material, type PerspectiveCamera, type Scene } from "three";
import type { EffectComposer as Composer } from "postprocessing";
import { wheel, type WheelDriver } from "../wheelBridge";
import { devCount } from "../devCount";
import { Croupier } from "@/casino/character/croupier/Croupier";
import { ROULETTE_LOOK, croupierGeometry, croupierMaterials } from "@/casino/character/croupier/build";
import type { CroupierController } from "@/casino/character/croupier/controller";
import { assets, prepareJobs } from "./assets";
import { CROUPIER, HAND_START, croupierAt, handRest, makeCues, makeMoveOut, type Cues } from "./croupierMoves";
import { Post } from "./Post";
import { Table, Wheel3D, wheelPrepJobs, type WheelHandle } from "./Wheel3D";
import { DrawWatch } from "../../../blackjack/ui/three/DrawWatch";

export type WheelStageProps = {
  quality: "high" | "mid";
  constrained: boolean;
  software: boolean;
  reducedMotion: boolean;
  className?: string;
};

const PLUM = "#2c0e6b";
const FOG = "#2a1340";
const EXPOSURE = { high: 1.2, mid: 1.15 } as const;

// ── slots: one piece of work per task, after a painted frame, never mid-scroll ──
let lastScroll = -Infinity;
const onAnyScroll = () => {
  lastScroll = performance.now();
};
function nextSlot(fn: () => void): () => void {
  let raf = 0;
  let timer = 0;
  let done = false;
  const attempt = () => {
    raf = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (done) return;
        const quiet = performance.now() - lastScroll;
        if (quiet < 250) {
          timer = window.setTimeout(attempt, 250 - quiet);
          return;
        }
        done = true;
        fn();
      }, 0);
    });
  };
  attempt();
  return () => {
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  };
}
const slot = () => new Promise<void>((r) => nextSlot(r));

const PHASE = { canvas: 0, prepare: 1, table: 2, stator: 3, rotor: 4, ball: 5, post: 6, compile: 7 } as const;

/** dev: when each mount step ran, to line up against long tasks in the perf runs */
function mark(label: string) {
  if (process.env.NODE_ENV === "production") return;
  const w = window as unknown as { __roulette?: { marks?: [string, number][] } };
  ((w.__roulette ??= {}).marks ??= []).push([label, Math.round(performance.now())]);
}

function PhaseStep({ phase, advance, quality }: { phase: number; advance(from: number): void; quality: "high" | "mid" }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (phase >= PHASE.compile) return;
    if (phase !== PHASE.prepare) return nextSlot(() => advance(phase));
    // the env and the painted textures: one job per task
    const jobs = [...prepareJobs(gl), ...wheelPrepJobs(), ...croupierPrepJobs(quality)];
    let live = true;
    (async () => {
      for (const [i, job] of jobs.entries()) {
        await slot();
        if (!live) return;
        mark(`job${i}`);
        await job();
        mark(`job${i}-done`);
      }
      if (live) advance(phase);
    })().catch((e) => console.error("[roulette] prepare failed", e));
    return () => {
      live = false;
    };
  }, [phase, advance, gl, quality]);
  return null;
}

/** the croupier's geometry and her painted textures, a task each (after the env exists) */
const croupierPrepJobs = (q: "high" | "mid"): (() => void)[] => [() => void croupierGeometry(q), () => void croupierMaterials(ROULETTE_LOOK, assets().env)];

function holdsLight(o: Object3D): boolean {
  let found = false;
  o.traverse((c) => {
    if ((c as Object3D & { isLight?: boolean }).isLight) found = true;
  });
  return found;
}
type PassLike = { scene: Scene | null; camera: Camera | null; fullscreenMaterial: Material | null; renderToScreen?: boolean };
const isPassLike = (v: object): v is PassLike => "fullscreenMaterial" in v && "scene" in v && "camera" in v;
function postPrograms(composer: Composer): { pass: PassLike; material: Material; toScreen: boolean }[] {
  const out: { pass: PassLike; material: Material; toScreen: boolean }[] = [];
  const seen = new Set<object>();
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== "object" || seen.has(o) || depth > 4) return;
    seen.add(o);
    if (Array.isArray(o)) return o.forEach((x) => visit(x, depth + 1));
    const values = Object.values(o as Record<string, unknown>);
    if (isPassLike(o) && o.scene && o.camera) {
      const own = o.fullscreenMaterial;
      for (const v of [own, ...values]) {
        const m = v as (Material & { isShaderMaterial?: boolean }) | null;
        if (m && m.isShaderMaterial && !out.some((x) => x.material === m)) out.push({ pass: o, material: m, toScreen: !!o.renderToScreen && m === own });
      }
    }
    for (const v of values) if (v && typeof v === "object" && (Array.isArray(v) || "fullscreenMaterial" in v || "blendMode" in v)) visit(v, depth + 1);
  };
  composer.passes.forEach((p) => visit(p, 0));
  return out;
}

/** every program the first frame needs, built a few ms per task under the composer's target type */
function Precompile({ onDone, composerRef }: { onDone(): void; composerRef: RefObject<Composer | null> }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    let live = true;
    const deadline = performance.now() + 20000;
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    const run = async () => {
      const objects: Object3D[] = [];
      scene.traverse((o) => {
        const m = o as Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
        if ((m.isMesh || m.isPoints || m.isLine || m.isSprite) && !holdsLight(o)) objects.push(o);
      });
      const materials = new Set<Material>();
      let i = 0;
      while (i < objects.length) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        const prev = gl.getRenderTarget();
        try {
          gl.setRenderTarget(target);
          while (i < objects.length && performance.now() - t0 < 6) {
            const o = objects[i++];
            const vis = o.visible;
            o.visible = true; // the ball starts hidden; its program is needed all the same
            gl.compile(o, camera, scene).forEach((m) => materials.add(m));
            o.visible = vis;
          }
        } catch {
          i = objects.length;
        } finally {
          gl.setRenderTarget(prev);
        }
      }
      const composer = composerRef.current;
      for (const { pass, material, toScreen } of composer ? postPrograms(composer) : []) {
        await slot();
        if (!live) return;
        const prev = gl.getRenderTarget();
        const prevMaterial = pass.fullscreenMaterial;
        try {
          pass.fullscreenMaterial = material;
          gl.setRenderTarget(toScreen ? null : target);
          gl.compile(pass.scene!, pass.camera!).forEach((m) => materials.add(m));
        } catch {
        } finally {
          pass.fullscreenMaterial = prevMaterial;
          gl.setRenderTarget(prev);
        }
      }
      if (!gl.extensions.has("KHR_parallel_shader_compile")) return;
      await new Promise<void>((resolve) => {
        const check = () => {
          if (!live || performance.now() > deadline) return resolve();
          for (const m of materials) {
            const program = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram;
            if (!program || program.isReady()) materials.delete(m);
          }
          if (materials.size === 0) resolve();
          else window.setTimeout(check, 16);
        };
        check();
      });
    };
    run()
      .catch(() => {})
      .finally(() => {
        target.dispose();
        if (live) onDone();
      });
    return () => {
      live = false;
    };
  }, [gl, scene, camera, onDone, composerRef]);
  return null;
}

// ── camera ──────────────────────────────────────────────────────────────────

const ELEV = (52 * Math.PI) / 180;
const FOV = 28;
const PHONE = "(max-width: 639px)";

/**
 * Frames the wheel into the part of the canvas that is actually visible. The stylesheet decides what
 * that is: two unseen boxes in the stage, [data-band="bet"] and [data-band="spin"] (.band in
 * roulette.module.css), one per moment, and the picture eases from one to the other. Upright phones
 * frame the betting box their own way: her and the wheel close up at its right end (her crown at the
 * top, the front of the wheel running on under the last numbers) and the voice line at its left.
 * Lens shift (setViewOffset), never a tilt, so the wheel keeps its angle as the frame changes.
 */
type Band = { top: number; height: number };
/** the layout facts the camera needs, kept current by observers: never queried inside the frame loop
 * (matchMedia and innerHeight there forced a style recalc every frame: 15 ms a frame at 4x CPU).
 * `rev` counts the changes: a resized room is reframed at once, only a spin is eased */
const view: { phone: boolean; bet: Band | null; spin: Band | null; rev: number } = { phone: false, bet: null, spin: null, rev: 0 };
function useViewFacts() {
  const canvas = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let stage: HTMLElement | null = canvas.parentElement;
    while (stage && !stage.querySelector("[data-band]")) stage = stage.parentElement;
    const boxes = (["bet", "spin"] as const).map((k) => ({ k, el: stage?.querySelector<HTMLElement>(`[data-band="${k}"]`) }));
    const mq = window.matchMedia(PHONE);
    const update = () => {
      view.phone = mq.matches;
      // offsets, not a bounding box: the big-win punch scales the stage while it plays
      for (const { k, el } of boxes) view[k] = el ? { top: el.offsetTop, height: el.offsetHeight } : null;
      view.rev++;
      invalidate();
    };
    update();
    const ro = new ResizeObserver(update);
    for (const { el } of boxes) if (el) ro.observe(el);
    mq.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      mq.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, [canvas, invalidate]);
}

/**
 * The croupier's silhouette for the framing (world points): crown, head sides, shoulders, elbows.
 * She is framed with the wheel when that costs the wheel little: it never gets bigger than without
 * her, and if including her would shrink it under HER_MIN of its own size, the frame is the
 * wheel's alone and she stands partly out of shot. The switch between the two framings eases over a quarter second.
 */
const HER_MIN = 0.6;
const herPoints: [number, number, number][] = (() => {
  const { phi, R, floorY, scale: k } = CROUPIER;
  const px = R * Math.sin(phi);
  const pz = R * Math.cos(phi);
  const tx = Math.cos(phi);
  const tz = -Math.sin(phi);
  const at = (lat: number, y: number, back = 0): [number, number, number] => [px + (tx * lat + Math.sin(phi) * back) * k, floorY + y * k, pz + (tz * lat + Math.cos(phi) * back) * k];
  // crown, the hair's widest (with room for a turn of the head), shoulders, the ponytail, elbows
  return [at(0, 1.47), at(0.27, 1.25), at(-0.27, 1.25), at(0.26, 0.92), at(-0.26, 0.92), at(0, 1.2, 0.24), at(0.22, 0.74), at(-0.22, 0.74)];
})();
const wheelPoints: [number, number, number][] = (() => {
  const out: [number, number, number][] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    out.push([0.53 * Math.sin(a), 0.11, 0.53 * Math.cos(a)], [0.53 * Math.sin(a), 0, 0.53 * Math.cos(a)]);
  }
  out.push([0, 0.2, 0]);
  return out;
})();
const allPoints = [...wheelPoints, ...herPoints];
const SIN_E = Math.sin(ELEV);
const COS_E = Math.cos(ELEV);
/** the tangent extents [up0, up1, right0, right1] of a point set seen from distance d at the fixed elevation */
function extents(d: number, pts: [number, number, number][], out: number[]) {
  const cy = 0.05 + d * SIN_E;
  const cz = d * COS_E;
  let u0 = Infinity;
  let u1 = -Infinity;
  let r0 = Infinity;
  let r1 = -Infinity;
  for (const [x, y, z] of pts) {
    const vy = y - cy;
    const vz = z - cz;
    const fz = -vy * SIN_E - vz * COS_E;
    const tu = (vy * COS_E - vz * SIN_E) / fz;
    const tr = x / fz;
    if (tu < u0) u0 = tu;
    if (tu > u1) u1 = tu;
    if (tr < r0) r0 = tr;
    if (tr > r1) r1 = tr;
  }
  out[0] = u0;
  out[1] = u1;
  out[2] = r0;
  out[3] = r1;
  return out;
}
const ext = [0, 0, 0, 0];

function CameraRig({ focusRef, withCroupier }: { focusRef: RefObject<"bet" | "spin">; withCroupier: boolean }) {
  const band = useRef<{ top: number; bottom: number } | null>(null);
  const last = useRef(0);
  const herW = useRef<number | null>(null);
  const betW = useRef<number | null>(null);
  const rev = useRef(-1);
  useViewFacts();
  useFrame((state) => {
    const camera = state.camera as PerspectiveCamera;
    const { width: W, height: H } = state.size;
    if (!W || !H) return;
    const t = performance.now();
    const dt = last.current ? Math.min(0.1, (t - last.current) / 1000) : 0.016;
    last.current = t;
    // the band of the canvas the wheel must sit in (CSS px from the canvas top). The phone's betting
    // picture is framed on its own, below, so there the band is always the spin's
    const phone = view.phone;
    const spin = focusRef.current === "spin";
    const box = spin || phone ? view.spin : view.bet;
    const top = (box?.top ?? 0) + 6;
    const bottom = (box ? box.top + box.height : H) - 8;
    if (rev.current !== view.rev) {
      rev.current = view.rev;
      band.current = herW.current = betW.current = null;
    }
    if (!band.current) band.current = { top, bottom };
    const e = 1 - Math.exp(-dt / 0.14);
    band.current.top += (top - band.current.top) * e;
    band.current.bottom += (bottom - band.current.bottom) * e;
    const c = (band.current.top + band.current.bottom) / 2;
    const bh = band.current.bottom - band.current.top;
    const tanH = Math.tan((FOV * Math.PI) / 360);
    const vExt = 2 * 0.53 * Math.sin(ELEV) + 0.2 * Math.cos(ELEV);
    const hExt = 1.1;
    // the wheel's own framing: its axis at the band's centre, centred across
    const dWheel = Math.max((vExt * H) / (1.8 * bh * tanH), (hExt * H) / (1.86 * W * tanH));
    let d = dWheel;
    let ay = c;
    let ax = W / 2;
    if (withCroupier) {
      // the wheel and her together: the nearest distance at which both fit the band (never nearer
      // than the wheel's own framing), then a lens shift both ways that centres the pair
      const kpx = H / (2 * tanH);
      const fits = (dd: number) => {
        extents(dd, allPoints, ext);
        return (ext[1] - ext[0]) * kpx <= bh * 0.97 && (ext[3] - ext[2]) * kpx <= W * 0.95;
      };
      let dBoth = dWheel;
      let ok = true;
      if (!fits(dWheel)) {
        let lo = dWheel;
        let hi = dWheel / HER_MIN;
        ok = fits(hi);
        if (ok) {
          for (let i = 0; i < 22; i++) {
            const m = (lo + hi) / 2;
            if (fits(m)) hi = m;
            else lo = m;
          }
          dBoth = hi;
        }
      }
      const want = ok ? 1 : 0;
      if (herW.current === null) herW.current = want;
      herW.current += (want - herW.current) * (1 - Math.exp(-dt / 0.25));
      const w = herW.current;
      if (w > 1e-3 && ok) {
        extents(dBoth, allPoints, ext);
        const ayBoth = c + ((ext[0] + ext[1]) / 2) * kpx;
        const axBoth = W / 2 - ((ext[2] + ext[3]) / 2) * kpx;
        d = dWheel + (dBoth - dWheel) * w;
        ay = c + (ayBoth - c) * w;
        ax = W / 2 + (axBoth - W / 2) * w;
      }
    }
    // the phone's betting picture: as big as she (or the bare wheel) fits it, from the top right corner
    const bet = phone && !spin ? 1 : 0;
    if (betW.current === null) betW.current = bet;
    betW.current += (bet - betW.current) * (1 - Math.exp(-dt / 0.16));
    if (betW.current > 1e-3) {
      const kpx = H / (2 * tanH);
      const pts = withCroupier ? allPoints : wheelPoints;
      const at = view.bet ?? { top: 0, height: H };
      const tall = at.height * (withCroupier ? 1.2 : 1.02);
      let lo = 1;
      let hi = 30;
      for (let i = 0; i < 24; i++) {
        const m = (lo + hi) / 2;
        extents(m, pts, ext);
        if ((ext[1] - ext[0]) * kpx <= tall && (ext[3] - ext[2]) * kpx <= W * 0.62) hi = m;
        else lo = m;
      }
      extents(hi, pts, ext);
      const w = betW.current;
      d += (hi - d) * w;
      ay += (at.top + 4 + ext[1] * kpx - ay) * w;
      ax += (W - 16 - ext[3] * kpx - ax) * w;
    }
    // lens shift: a virtual image (fullW × fullH) whose centre (the camera axis, on the wheel) lands
    // at (ax, ay) in the W × H window we draw; the fov widens to that virtual height and the aspect
    // follows, so pixels stay square and one pixel covers the same angle as without the shift
    const fullH = 2 * Math.max(ay, H - ay);
    const y0 = fullH / 2 - ay;
    const fullW = 2 * Math.max(ax, W - ax);
    const x0 = fullW / 2 - ax;
    camera.fov = (Math.atan((tanH * fullH) / H) * 360) / Math.PI;
    camera.aspect = fullW / fullH;
    camera.position.set(0, 0.05 + d * Math.sin(ELEV), d * Math.cos(ELEV));
    camera.lookAt(0, 0.05, 0);
    camera.setViewOffset(fullW, fullH, x0, y0, W, H);
    camera.near = Math.max(0.05, d - 1.9);
    camera.far = d + 8;
    // the haze is the room's, not the lens's: a far camera mustn't fog the wheel
    const fog = state.scene.fog as FogExp2 | null;
    if (fog) fog.density = 0.07 * Math.min(1, 2.6 / d);
    camera.updateProjectionMatrix();
  });
  return null;
}

/**
 * The croupier behind the wheel. Her moves come from croupierMoves.ts, read each frame off the
 * wheel's own events (cues: push, the planned flight, the result); she never drives the wheel.
 */
function RouletteCroupier({
  quality,
  shadows,
  reducedMotion,
  cues,
}: {
  quality: "high" | "mid";
  shadows: boolean;
  reducedMotion: boolean;
  /** the wheel's events (push, flight, result), written by the stage's driver; read here only */
  cues: RefObject<Cues>;
}) {
  const [env] = useState(() => assets().env);
  const out = useRef(makeMoveOut());
  const stand = useRef<Group>(null);
  // each frame, before her controller: her goal from the wheel's cues (a plain function: the cues
  // ref is read at call time, never captured)
  const drive = (ctl: CroupierController) => {
    const o = croupierAt(cues.current, performance.now() / 1000, out.current);
    // which way she faces is set on her own root, not on the group round it: the controller throws
    // her elbows out, back and down in her root's own turn, and with the yaw on the parent they
    // swung 40 degrees off, one of them into the rail
    const root = stand.current?.children[0];
    if (root) root.rotation.y = CROUPIER.phi + Math.PI;
    // her hands lie palm down on the padded rail, either side of her
    handRest("l", ctl.rest.l);
    handRest("r", ctl.rest.r);
    const g = ctl.goal;
    for (const side of ["l", "r"] as const) {
      const h = o[side];
      g.hands[side].pos.set(h.x, h.y, h.z);
      g.hands[side].w = h.w;
      g.hands[side].grip = h.grip;
      g.hands[side].palm = h.palm;
    }
    g.look.set(o.look.x, o.look.y, o.look.z);
    g.lookW = o.lookW;
    g.glance = o.glance;
    g.lean = o.lean;
    g.mouth = o.mouth;
    g.happy = o.happy;
    g.browUp = o.browUp;
  };
  // dev: the lab checks read her palm against the ball (window.__roulette.croupier)
  const onController = useCallback((c: CroupierController | null) => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __roulette?: Record<string, unknown> };
    (w.__roulette ??= {}).croupier = c;
  }, []);
  const { phi, R, floorY, scale } = CROUPIER;
  return (
    <group ref={stand} position={[R * Math.sin(phi), floorY, R * Math.cos(phi)]} scale={scale}>
      <Croupier quality={quality} look={ROULETTE_LOOK} env={env} reducedMotion={reducedMotion} castShadow={shadows} drive={drive} onController={onController} />
    </group>
  );
}

// ── frames ──────────────────────────────────────────────────────────────────

/**
 * frameloop "demand": invalidate every display frame while busy, every other one while idle.
 * Adaptive DPR during busy stretches: one-second windows under the floor step it down.
 */
function FrameDriver({ busy, maxDpr, floorFps }: { busy: () => boolean; maxDpr: number; floorFps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const setDpr = useThree((s) => s.setDpr);
  const dprRef = useRef(maxDpr);
  useEffect(() => {
    let raf = 0;
    let n = 0;
    let winStart = performance.now();
    let winFrames = 0;
    let bad = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const b = busy();
      if (b || n++ % 2 === 0) invalidate();
      if (!b) {
        winStart = t;
        winFrames = 0;
        return;
      }
      winFrames++;
      if (t - winStart >= 1000) {
        const fps = (winFrames * 1000) / (t - winStart);
        // down only, and only after two slow windows in a row: the window a spin starts in also
        // holds React's commit, and stepping back up re-allocates every target (a stall of its own)
        bad = fps < floorFps ? bad + 1 : 0;
        if (bad >= 2 && dprRef.current > 1) {
          dprRef.current = Math.max(1, dprRef.current - 0.25);
          setDpr(dprRef.current);
          bad = 0;
        }
        if (process.env.NODE_ENV !== "production") {
          const w = window as unknown as { __roulette?: { fps?: number[] } };
          (w.__roulette ??= {}).fps = [...(w.__roulette.fps ?? []).slice(-30), Math.round(fps)];
        }
        winStart = t;
        winFrames = 0;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [busy, invalidate, setDpr, maxDpr, floorFps]);
  return null;
}

function Ready({ onReady }: { onReady(): void }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 2) onReady();
  });
  return null;
}

function Exposure({ value }: { value: number }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    get().gl.toneMappingExposure = value;
  }, [get, value]);
  return null;
}

function DevHooks({ handle, driver }: { handle: RefObject<WheelHandle | null>; driver: RefObject<WheelDriver | null> }) {
  const gl = useThree((s) => s.gl);
  const getDpr = useThree((s) => s.viewport.dpr);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __roulette?: Record<string, unknown> };
    w.__roulette = {
      ...(w.__roulette ?? {}),
      pocketUnderBall: () => handle.current?.pocketUnderBall() ?? null,
      flight: () => handle.current?.flight() ?? null,
      /** dev: fly the ball into pocket n with no bet (the in-browser landing check) */
      land: (n: number, short = false) => handle.current?.land(n, { short }),
      /** dev: the game's own driver sequence with no bet (push, a reply after `replyMs`, land, highlight, back to betting) */
      spin: (n: number, { replyMs = 500, short = false, won = true } = {}) => {
        const d = driver.current;
        if (!d) return;
        d.highlight(null, false);
        d.focus("spin");
        d.push();
        window.setTimeout(async () => {
          await d.land(n, { short });
          d.highlight(n, won);
          window.setTimeout(() => d.focus("bet"), short ? 300 : 1400);
        }, replyMs);
      },
      info: () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles, programs: gl.info.programs?.length, textures: gl.info.memory.textures, dpr: gl.getPixelRatio() }),
    };
  }, [gl, handle, getDpr, driver]);
  return null;
}

// ── the stage ───────────────────────────────────────────────────────────────

export default function WheelStage({ quality, constrained, software, reducedMotion, className }: WheelStageProps) {
  devCount("WheelStage");
  const wrap = useRef<HTMLDivElement>(null);
  const handle = useRef<WheelHandle>(null);
  const composerRef = useRef<Composer>(null);
  const focusRef = useRef<"bet" | "spin">("bet");
  const focusAt = useRef(0);
  const cues = useRef<Cues>(makeCues());
  const driverRef = useRef<WheelDriver | null>(null);
  useEffect(() => {
    cues.current.reducedMotion = reducedMotion;
  }, [reducedMotion]);
  const [phase, setPhase] = useState<number>(PHASE.canvas);
  const [compiled, setCompiled] = useState(false);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(true);
  const [sceneQuality] = useState(quality);
  const shadows = sceneQuality === "high";
  const maxDpr = software ? 1 : quality === "high" ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
  const floorFps = constrained ? 28 : 45;

  useEffect(() => {
    window.addEventListener("scroll", onAnyScroll, { passive: true });
    return () => window.removeEventListener("scroll", onAnyScroll);
  }, []);
  const advance = useCallback((from: number) => {
    mark(`phase${from + 1}`);
    startTransition(() => setPhase((p) => (p === from ? p + 1 : p)));
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let onScreen = true;
    const update = () => setVisible(onScreen && document.visibilityState === "visible");
    const io = new IntersectionObserver(
      ([e]) => {
        onScreen = e.isIntersecting;
        update();
      },
      { threshold: 0.01 },
    );
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  // the bridge: a stable driver that delegates to the live wheel; it only counts once the stage has drawn
  useEffect(() => {
    const d: WheelDriver = {
      push: () => {
        // a ball already on the wheel (so her ready hand waits open, not holding one)
        cues.current.ballOnWheel = handle.current?.hasBall() ?? false;
        handle.current?.push();
        cues.current.pushAt = performance.now() / 1000;
      },
      land: (pocket, opts) => {
        const p = handle.current?.land(pocket, opts) ?? Promise.resolve();
        // the flight the wheel just planned, read-only, for her launch
        cues.current.flight = handle.current?.flight() ?? null;
        return p;
      },
      rest: (pocket) => handle.current?.rest(pocket),
      highlight: (pocket, won) => {
        handle.current?.highlight(pocket, won);
        if (pocket !== null) {
          cues.current.highlightAt = performance.now() / 1000;
          cues.current.won = won;
        }
      },
      focus: (mode) => {
        focusRef.current = mode;
        focusAt.current = performance.now();
        if (mode === "bet") cues.current.betAt = performance.now() / 1000;
      },
    };
    driverRef.current = d;
    wheel.register(d);
    return () => wheel.register(null);
  }, []);

  const onCompiled = useCallback(() => {
    mark("compiled");
    setCompiled(true);
  }, []);
  const onReady = useCallback(() => {
    setReady(true);
    wheel.setReady(true);
    if (process.env.NODE_ENV !== "production") (window as unknown as { __rouletteReadyAt?: number }).__rouletteReadyAt = performance.now();
  }, []);
  /** the canvas stopped drawing: the round goes to the flat wheel, as when the context is lost */
  const onStall = useCallback(() => {
    setReady(false);
    wheel.setReady(false);
  }, []);
  const busy = useCallback(() => (handle.current?.busy() ?? false) || performance.now() - focusAt.current < 900, []);

  const running = visible && compiled;
  const parts = [
    ...(phase >= PHASE.stator ? (["stator"] as const) : []),
    ...(phase >= PHASE.rotor ? (["rotor"] as const) : []),
    ...(phase >= PHASE.ball ? (["ball"] as const) : []),
  ];

  return (
    <div ref={wrap} className={className} data-ready={ready || undefined}>
      <Canvas
        shadows={shadows ? "percentage" : false}
        dpr={maxDpr}
        frameloop={running ? "demand" : "never"}
        gl={{ antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = EXPOSURE[quality];
          gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
          // the GPU dropped the context (a phone backgrounding the tab, a driver reset): hand the
          // round back to the flat wheel instead of leaving a black canvas over it
          gl.domElement.addEventListener(
            "webglcontextlost",
            () => {
              setReady(false);
              wheel.setReady(false);
            },
            { once: true },
          );
        }}
        camera={{ fov: FOV, near: 0.05, far: 12, position: [0, 1.6, 1.3] }}
        aria-hidden
      >
        <color attach="background" args={[PLUM]} />
        <fogExp2 attach="fog" args={[FOG, 0.07]} />
        <CameraRig focusRef={focusRef} withCroupier />
        {running && <FrameDriver busy={busy} maxDpr={maxDpr} floorFps={floorFps} />}
        {running && ready && <DrawWatch onStall={onStall} />}
        <Exposure value={EXPOSURE[quality]} />
        <Suspense fallback={null}>
          <PhaseStep phase={phase} advance={advance} quality={sceneQuality} />
          {phase >= PHASE.table && <Lights shadows={shadows} />}
          {phase >= PHASE.table && <Table shadows={shadows} croupier />}
          {/* the croupier: mounted with the table, before the precompile (her lights count from the first program) */}
          {phase >= PHASE.table && <RouletteCroupier quality={sceneQuality} shadows={shadows} reducedMotion={reducedMotion} cues={cues} />}
          {phase >= PHASE.stator && <Wheel3D ref={handle} parts={parts} shadows={shadows} reducedMotion={reducedMotion} handStart={HAND_START} />}
          {compiled ? <Ready onReady={onReady} /> : phase >= PHASE.compile && <Precompile onDone={onCompiled} composerRef={composerRef} />}
        </Suspense>
        {phase >= PHASE.post && <Post quality={quality} constrained={constrained} composerRef={composerRef} />}
        {process.env.NODE_ENV !== "production" && <DevHooks handle={handle} driver={driverRef} />}
      </Canvas>
    </div>
  );
}

/**
 * The pool light over the wheel (warm, soft-edged, the one shadow on high), a violet-over-velvet
 * ambient like the room's, and a Monad-purple rim from behind so the bowl's edge separates from
 * the plum. Reflections come from the wheel's own card studio (assets.ts).
 */
function Lights({ shadows }: { shadows: boolean }) {
  const [target] = useState(() => {
    const o = new Object3D();
    o.position.set(0, 0, 0.05);
    return o;
  });
  return (
    <>
      <primitive object={target} />
      <spotLight
        position={[0.15, 2.3, 0.35]}
        target={target}
        color="#ffe0c4"
        intensity={44}
        angle={0.38}
        penumbra={0.9}
        decay={2}
        distance={6}
        castShadow={shadows}
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.012}
        shadow-camera-near={1.4}
        shadow-camera-far={3.2}
      />
      <spotLight position={[-1.6, 1.0, -1.7]} target={target} color="#6e54ff" intensity={9} angle={0.7} penumbra={1} decay={2} distance={6} />
      <hemisphereLight args={["#5a3f9e", "#3a1f2a", 0.32]} />
    </>
  );
}
