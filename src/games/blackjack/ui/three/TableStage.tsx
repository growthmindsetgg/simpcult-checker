"use client";
/**
 * The 3D table: its own Canvas (the casino stage hardcodes the slot cabinet), lit and post-processed
 * with the casino's values so it reads as the same room.
 *
 * Tiers (the casino's, from src/casino/quality.ts):
 *   high  one shadowed spot (the pool lamp), bloom + PBR Neutral + vignette + grain, 4x MSAA below
 *         DPR 2 (SMAA at 2), DPR ≤ 2
 *   mid   no shadows (contact-shadow blobs instead), bloom + Neutral + SMAA, CSS vignette, DPR ≤ 1.5
 *   mid, constrained (phones): DPR ≤ 1.6 on a canvas trimmed to the table, bloom + Neutral only, 30 fps cap
 * A runtime high that can't hold 40 fps steps to mid (frame size and post only); a mid that can't
 * hold 20 fps hands the table back to the DOM.
 *
 * No long freeze when it mounts (same recipe as the casino stage): the GPU resources are built a
 * step at a time (kit.ts: the reflection studio, each canvas, the card atlas a few faces per task),
 * then the scene mounts in steps, then every program the scene and the post chain need is compiled
 * object by object under the composer's own render-target state and linked in parallel
 * (KHR_parallel_shader_compile), all with the frame loop off. The canvas fades in over the DOM
 * table only after it has drawn two frames.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import type { EffectComposer as Composer } from "postprocessing";
import { C, FOG_DENSITY } from "@/casino/scene/palette";
import { isQualityForced, setQuality } from "@/casino/quality";
import { FX_EVENT, setStage, type TableFx } from "../scene";
import { buildKit, type Kit } from "./kit";
import { LAMP_Y, Table } from "./Table";
import { Play } from "./Play";
import { Dealer, prepareDealer } from "./Dealer";
import { Rig } from "./Rig";
import { Post } from "./Post";
import { DrawWatch } from "./DrawWatch";
import styles from "../blackjack.module.css";

export type TableStageProps = {
  quality: "high" | "mid";
  constrained: boolean;
  reducedMotion: boolean;
  className?: string;
};

const EXPOSURE = { high: 1.2, mid: 1.15 } as const;
const CONSTRAINED_FPS = 30;
const PHASE = { canvas: 0, kit: 1, room: 2, play: 3, post: 4, compile: 5 } as const;

// ── slices: each piece of work in a task of its own, after a painted frame ───

function nextSlot(fn: () => void): () => void {
  let raf = 0;
  let timer = 0;
  let done = false;
  raf = requestAnimationFrame(() => {
    timer = window.setTimeout(() => {
      if (!done) {
        done = true;
        fn();
      }
    }, 0);
  });
  return () => {
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  };
}
const slot = () => new Promise<void>((r) => nextSlot(r));

/** builds the kit one step per task; an async step (fonts) is awaited without blocking */
function KitBuilder({ quality, constrained, onKit }: { quality: "high" | "mid"; constrained: boolean; onKit(k: Kit): void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    let live = true;
    const out: { kit: Kit | null } = { kit: null };
    const steps = buildKit(gl, { quality, constrained }, out);
    const run = async () => {
      for (;;) {
        await slot();
        if (!live) return;
        const r = steps.next();
        if (r.done) break;
        if (r.value instanceof Promise) await r.value;
      }
      if (live && out.kit) onKit(out.kit);
    };
    void run();
    return () => {
      live = false;
    };
    // built once per canvas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);
  return null;
}

/** asks for the next phase in a later task, after the R3F tree committed this one */
function PhaseStep({ phase, advance }: { phase: number; advance(from: number): void }) {
  useEffect(() => {
    if (phase >= PHASE.compile || phase === PHASE.kit) return;
    return nextSlot(() => advance(phase));
  }, [phase, advance]);
  return null;
}

function holdsLight(o: THREE.Object3D): boolean {
  let found = false;
  o.traverse((c) => {
    if ((c as THREE.Object3D & { isLight?: boolean }).isLight) found = true;
  });
  return found;
}

type PassLike = { scene: THREE.Scene | null; camera: THREE.Camera | null; fullscreenMaterial: THREE.Material | null; renderToScreen?: boolean };
const isPassLike = (v: object): v is PassLike => "fullscreenMaterial" in v && "scene" in v && "camera" in v;

function postPrograms(composer: Composer): { pass: PassLike; material: THREE.Material; toScreen: boolean }[] {
  const out: { pass: PassLike; material: THREE.Material; toScreen: boolean }[] = [];
  const seen = new Set<object>();
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== "object" || seen.has(o) || depth > 4) return;
    seen.add(o);
    if (Array.isArray(o)) return o.forEach((x) => visit(x, depth + 1));
    const values = Object.values(o as Record<string, unknown>);
    if (isPassLike(o) && o.scene && o.camera) {
      const own = o.fullscreenMaterial;
      for (const v of [own, ...values]) {
        const m = v as (THREE.Material & { isShaderMaterial?: boolean }) | null;
        if (m && m.isShaderMaterial && !out.some((x) => x.material === m)) out.push({ pass: o, material: m, toScreen: !!o.renderToScreen && m === own });
      }
    }
    for (const v of values) if (v && typeof v === "object" && (Array.isArray(v) || "fullscreenMaterial" in v || "blendMode" in v)) visit(v, depth + 1);
  };
  composer.passes.forEach((p) => visit(p, 0));
  return out;
}

/**
 * Every program the scene and the post chain use, compiled before the first frame: object by
 * object (a few ms per task) under a linear half-float target like the composer's (the program
 * cache keys on that state), then the post passes on their own quads, then a non-blocking wait for
 * the driver to finish linking. Capped so an odd driver can't leave the table dark.
 */
function Precompile({ onDone, composerRef }: { onDone(): void; composerRef: RefObject<Composer | null> }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    let live = true;
    const CAP_MS = 20000;
    const SLICE_MS = 6;
    const deadline = performance.now() + CAP_MS;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const run = async () => {
      const objects: THREE.Object3D[] = [];
      scene.traverse((o) => {
        const m = o as THREE.Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
        if ((m.isMesh || m.isPoints || m.isLine || m.isSprite) && !holdsLight(o)) objects.push(o);
      });
      const materials = new Set<THREE.Material>();
      let i = 0;
      while (i < objects.length) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        const prev = gl.getRenderTarget();
        try {
          gl.setRenderTarget(target);
          while (i < objects.length && performance.now() - t0 < SLICE_MS) gl.compile(objects[i++], camera, scene).forEach((m) => materials.add(m));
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
          // the first frame builds it instead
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

function Ready({ onReady }: { onReady(): void }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 2) onReady();
  });
  return null;
}

function FrameCap({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const step = 1000 / fps - 4;
    let last = -Infinity;
    let raf = requestAnimationFrame(function loop(t) {
      raf = requestAnimationFrame(loop);
      if (t - last >= step) {
        last = t;
        invalidate();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [invalidate, fps]);
  return null;
}

/** steps down when the frame rate can't hold: high → mid (frame only), mid → the DOM table */
function FpsWatch({ quality, liveAt }: { quality: "high" | "mid"; liveAt: RefObject<number> }) {
  const acc = useRef({ frames: 0, since: 0, bad: 0 });
  useFrame(() => {
    const now = performance.now();
    if (now - liveAt.current < 6000) return;
    const a = acc.current;
    if (!a.since) a.since = now;
    a.frames++;
    if (now - a.since < 3000) return;
    const fps = (a.frames * 1000) / (now - a.since);
    a.frames = 0;
    a.since = now;
    // high steps down after 6 s under 40 fps; mid hands over to the DOM table only after 9 s under 15
    const floor = quality === "high" ? 40 : 15;
    a.bad = fps < floor ? a.bad + 1 : 0;
    if (a.bad >= (quality === "high" ? 2 : 3)) {
      a.bad = 0;
      if (quality === "high") setQuality("mid");
      else setStage({ failed: true });
    }
    if (process.env.NODE_ENV !== "production") (window as unknown as { __bjFps?: number }).__bjFps = Math.round(fps * 10) / 10;
  });
  return null;
}

/**
 * dev only: lets the screenshot script hold the frame still while a slow machine captures it.
 * `__bjAutoFreeze = ms` freezes that long after the next hand's result, measured in the page.
 */
function LabHooks({ onHold }: { onHold(held: boolean): void }) {
  const setFrameloop = useThree((s) => s.setFrameloop);
  useEffect(() => {
    const w = window as unknown as { __bjFreeze?: (on: boolean) => void; __bjAutoFreeze?: number };
    w.__bjFreeze = (on) => {
      onHold(on);
      setFrameloop(on ? "never" : "always");
    };
    let timer = 0;
    const onFx = (e: Event) => {
      const d = (e as CustomEvent<TableFx>).detail;
      if (d.hand !== -1 || typeof w.__bjAutoFreeze !== "number") return;
      const ms = w.__bjAutoFreeze;
      w.__bjAutoFreeze = undefined;
      timer = window.setTimeout(() => {
        onHold(true);
        setFrameloop("never");
      }, ms);
    };
    window.addEventListener(FX_EVENT, onFx);
    return () => {
      delete w.__bjFreeze;
      window.removeEventListener(FX_EVENT, onFx);
      clearTimeout(timer);
    };
  }, [setFrameloop, onHold]);
  return null;
}

function Exposure({ value }: { value: number }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    get().gl.toneMappingExposure = value;
  }, [get, value]);
  return null;
}

function Lights({ shadows }: { shadows: boolean }) {
  const targets = useMemo(() => {
    const k = new THREE.Object3D();
    k.position.set(0, 0, 0.02);
    const w = new THREE.Object3D();
    w.position.set(0, 1.1, -2.7);
    return { k, w };
  }, []);
  return (
    <>
      <primitive object={targets.k} />
      <primitive object={targets.w} />
      {/* the pool lamp: warm, straight down, soft edge falling off past the rail */}
      <spotLight
        position={[0, LAMP_Y - 0.03, 0.02]}
        target={targets.k}
        color="#ffe0c2"
        intensity={5.8}
        angle={0.7}
        penumbra={1}
        decay={2}
        distance={6}
        castShadow={shadows}
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-camera-near={0.4}
        shadow-camera-far={3}
      />
      {/* Monad-purple rim from behind the dealer, left */}
      <spotLight position={[-1.6, 1.5, -1.9]} target={targets.k} color={C.monad} intensity={7} angle={0.6} penumbra={1} decay={2} distance={8} />
      {/* coloured ambient, as in the casino: violet from above, a warm velvet bounce from below */}
      <hemisphereLight args={["#5a3f9e", "#4a2a2a", 0.32]} />
      {/* the hot-pink wash grazing the back wall's velvet */}
      <spotLight position={[0.2, 2.8, -1.3]} target={targets.w} color={C.pinkHot} intensity={9} angle={0.95} penumbra={1} decay={2} distance={7} />
      {/* an amber practical off to the right */}
      <pointLight position={[1.9, 1.0, -1.6]} color={C.amber} intensity={1.6} distance={5} decay={2} />
    </>
  );
}

export default function TableStage({ quality, constrained, reducedMotion, className }: TableStageProps) {
  // the scene keeps the tier it mounted with (materials, lights, shadows); a runtime step only changes the frame
  const [sceneQuality] = useState(quality);
  const shadows = sceneQuality === "high";
  const [phase, setPhase] = useState<number>(PHASE.canvas);
  const [kit, setKit] = useState<Kit | null>(null);
  const [compiled, setCompiled] = useState(false);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(true);
  /** dev: a screenshot script has stopped the frame loop on purpose */
  const [held, setHeld] = useState(false);
  const composerRef = useRef<Composer>(null);
  const liveAt = useRef(Infinity);
  const [forced] = useState(isQualityForced);

  const advance = useCallback((from: number) => startTransition(() => setPhase((p) => (p === from ? p + 1 : p))), []);
  const onKit = useCallback(
    (k: Kit) => {
      setKit(k);
      advance(PHASE.kit);
    },
    [advance],
  );
  useEffect(() => () => kit?.dispose(), [kit]);
  // the dealer's geometry and textures: a task of their own once the kit is in, before she mounts
  useEffect(() => {
    if (!kit) return;
    return nextSlot(() => prepareDealer(sceneQuality, kit));
  }, [kit, sceneQuality]);
  const onCompiled = useCallback(() => setCompiled(true), []);
  const onReady = useCallback(() => {
    liveAt.current = performance.now();
    setReady(true);
    setStage({ ready: true });
    if (process.env.NODE_ENV !== "production") (window as unknown as { __bjReadyAt?: number }).__bjReadyAt = performance.now();
    performance.mark?.("bj:3d-ready");
  }, []);
  useEffect(() => () => setStage({ ready: false }), []);
  const onStall = useCallback(() => setStage({ failed: true }), []);

  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  const high = quality === "high";
  const running = visible && compiled;
  const capped = running && constrained;

  return (
    <div className={className} data-ready={ready || undefined} data-testid="bj-stage">
      <Canvas
        shadows={shadows ? "percentage" : false}
        dpr={high ? [1, 2] : constrained ? [1, 1.6] : [1, 1.5]}
        frameloop={!running ? "never" : capped ? "demand" : "always"}
        gl={{ antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = EXPOSURE[quality];
          gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
          // a canvas taken off the page (3D switched off, or leaving) also loses its context: that is no fault
          gl.domElement.addEventListener("webglcontextlost", () => gl.domElement.isConnected && setStage({ failed: true }), { once: true });
        }}
        camera={{ fov: 32, near: 0.05, far: 30, position: [0, 1.1, 1.3] }}
        aria-hidden
      >
        <color attach="background" args={[C.plum]} />
        <fogExp2 attach="fog" args={[C.fog, FOG_DENSITY * 2.2]} />
        {capped && <FrameCap fps={CONSTRAINED_FPS} />}
        {compiled && !forced && <FpsWatch quality={quality} liveAt={liveAt} />}
        {ready && visible && !held && <DrawWatch onStall={onStall} />}
        <Suspense fallback={null}>
          {phase >= PHASE.kit && !kit && <KitBuilder quality={sceneQuality} constrained={constrained} onKit={onKit} />}
          <PhaseStep phase={phase} advance={advance} />
          {kit && phase >= PHASE.room && <Lights shadows={shadows} />}
          {kit && phase >= PHASE.room && <Table kit={kit} shadows={shadows} />}
          {kit && phase >= PHASE.play && <Play kit={kit} shadows={shadows} reducedMotion={reducedMotion} />}
          {/* the dealer: with the cards, before the precompile (her lights are in every program from the start) */}
          {kit && phase >= PHASE.play && <Dealer kit={kit} quality={sceneQuality} shadows={shadows} reducedMotion={reducedMotion} />}
          {kit && phase >= PHASE.play && <Rig reducedMotion={reducedMotion} />}
          {compiled ? <Ready onReady={onReady} /> : phase >= PHASE.compile && <Precompile onDone={onCompiled} composerRef={composerRef} />}
        </Suspense>
        <Exposure value={EXPOSURE[quality]} />
        {process.env.NODE_ENV !== "production" && compiled && <LabHooks onHold={setHeld} />}
        {phase >= PHASE.post && <Post quality={quality} constrained={constrained} composerRef={composerRef} />}
      </Canvas>
      {!high && <div className={styles.vignette} aria-hidden />}
    </div>
  );
}
