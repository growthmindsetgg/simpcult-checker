"use client";
/**
 * CasinoStage: the velvet room, the lit Simp Machine, Keone, and the intro.
 *
 * Tiers (see contract Quality):
 *   high  shadows (one spot), reflector floor, bloom + PBR Neutral + vignette + grain,
 *         4x MSAA below DPR 2 (SMAA at 2), DPR ≤ 2
 *   mid   no shadows, satin clearcoat floor, bloom + PBR Neutral + SMAA, CSS vignette, DPR ≤ 1.5
 *   mid, constrained (phones that opted in or are clearly high-end): DPR ≤ 1.25, bloom + Neutral
 *         only (no SMAA), 30 fps cap (frameloop "demand" driven by FrameCap)
 * drei PerformanceMonitor steps high → mid, and mid → low (the poster / DOM machine) when the
 * frame rate stays under 20, at runtime (never when ?quality= is forced). A runtime high → mid
 * step only changes the frame (DPR, post chain) and freezes the shadow map: the scene's materials,
 * lights and shadows keep the tier the stage mounted with, because changing them rebuilds every lit
 * program one by one on the main thread (measured: a 10-12 s freeze on an Iris Xe).
 * Rendering pauses whenever the stage is offscreen or the tab is hidden.
 *
 * No long freeze when it mounts: the scene goes up a step at a time (PHASE), one task each, never
 * mid-scroll, and the frame loop stays off until every program the scene and the post chain need
 * has been built, object by object, and linked (KHR_parallel_shader_compile where the browser has
 * it), so the page keeps scrolling and taking taps while the GPU compiles, and the canvas only
 * fades in over the poster once it has drawn.
 *
 * Hero mode is transparent until its first frame: the home page paints a poster of the resting
 * frame underneath (HeroPoster), and the canvas fades in over it. Play mode lifts a plum curtain.
 * Only the hero shows a "skip intro" control (the slot HUD has its own), and it goes once the
 * intro ends or the page scrolls past 30% of the viewport.
 */
import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, startTransition, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { HalfFloatType, WebGLRenderTarget, type Camera, type Material, type Object3D, type Scene } from "three";
import type { EffectComposer as Composer } from "postprocessing";
import { Keone } from "../character/Keone";
import { Cabinet3D, warmCabinetGeometry } from "@/games/slot/ui/three/Cabinet3D";
import { cabinetEnv } from "@/games/slot/ui/three/materials";
import { casino, type CabinetHandle, type CharacterHandle, type Quality } from "../contract";
import { isQualityForced, requestLow, setQuality } from "../quality";
import { Director, type DirectorApi } from "./Director";
import { createFx } from "./fx";
import { Lights } from "./Lights";
import { C, FOG_DENSITY } from "./palette";
import { Post } from "./Post";
import { Room } from "./Room";
import { Sign } from "./Sign";
import { Stool } from "./Stool";
import { LabHooks } from "./LabHooks";
import styles from "./Stage.module.css";

export type StageMode = "hero" | "play";
export type StageProps = {
  mode: StageMode;
  quality: Exclude<Quality, "low">;
  /** phone flavour of mid: lower DPR, trimmed post, 30 fps cap */
  constrained?: boolean;
  reducedMotion: boolean;
  className?: string;
};

/** frames per second on the constrained tier */
const CONSTRAINED_FPS = 30;

/**
 * Exposure per tier (PBR Neutral tone mapping). Mid has no shadows, no grain and a CSS vignette in
 * place of the post one, so it reads brighter at the same exposure.
 */
const EXPOSURE: Record<Exclude<Quality, "low">, number> = { high: 1.2, mid: 1.15 };

function Exposure({ value }: { value: number }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    get().gl.toneMappingExposure = value;
  }, [get, value]);
  return null;
}

/** the stage has really drawn: two rendered frames after the programs were ready */
function Ready({ onReady }: { onReady(): void }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 2) onReady();
  });
  return null;
}

/**
 * The stage's work is handed to the browser in slices so that turning 3D on never freezes the
 * page: each slice runs in a task of its own, after a painted frame, and never while the visitor
 * is scrolling (a slice landing mid-fling is the one that shows).
 */
let lastScroll = -Infinity;
const SCROLL_QUIET_MS = 250;
function onAnyScroll() {
  lastScroll = performance.now();
}
/** run `fn` in a fresh task after the next frame, once scrolling has been quiet for a moment */
function nextSlot(fn: () => void): () => void {
  let raf = 0;
  let timer = 0;
  let done = false;
  const attempt = () => {
    raf = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (done) return;
        const quietFor = performance.now() - lastScroll;
        if (quietFor < SCROLL_QUIET_MS) {
          timer = window.setTimeout(attempt, SCROLL_QUIET_MS - quietFor);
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

/**
 * The scene mounts in steps, one React commit each, instead of all at once (which held the main
 * thread for 2 s on a laptop at full speed, 7 s on a phone-speed CPU): the bare canvas, the room and
 * its lights, the sign and stool, the cabinet's reflection studio, its geometry (one box per task),
 * the cabinet, Keone and the director, the post chain, and last the compile.
 */
const PHASE = { canvas: 0, room: 1, props: 2, env: 3, geometry: 4, cabinet: 5, cast: 6, post: 7, compile: 8 } as const;

/**
 * Lives inside the Canvas, so its effect runs after the R3F tree has committed the current step
 * (the R3F root renders on its own schedule: stepped from outside, two steps could land in one
 * commit). Asks for the next step in a later task.
 */
function PhaseStep({ phase, advance }: { phase: number; advance(from: number): void }) {
  useEffect(() => {
    if (phase >= PHASE.compile) return;
    if (phase !== PHASE.geometry) return nextSlot(() => advance(phase));
    // the cabinet's geometry: one rounded box per task, then the cabinet itself
    const steps = warmCabinetGeometry();
    let cancel = () => {};
    const step = () => {
      cancel = nextSlot(() => {
        if (steps.next().done) advance(phase);
        else step();
      });
    };
    step();
    return () => cancel();
  }, [phase, advance]);
  return null;
}

/** builds the cabinet's PMREM studio in a step of its own (it renders and links synchronously) */
function WarmCabinetEnv() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    cabinetEnv(gl);
  }, [gl]);
  return null;
}

/** an object whose subtree holds a light can't be compiled on its own: compile() would count the light twice */
function holdsLight(o: Object3D): boolean {
  let found = false;
  o.traverse((c) => {
    if ((c as Object3D & { isLight?: boolean }).isLight) found = true;
  });
  return found;
}

/** a postprocessing pass, as far as compiling its full-screen programs goes */
type PassLike = { scene: Scene | null; camera: Camera | null; fullscreenMaterial: Material | null; renderToScreen?: boolean };
const isPassLike = (v: object): v is PassLike => "fullscreenMaterial" in v && "scene" in v && "camera" in v;

/**
 * Every full-screen program the post chain will draw with: each pass's material and the extra
 * shader materials its effects keep for their own passes (bloom's luminance and mip-blur passes),
 * with whether it draws to the canvas (the program key depends on the render target).
 */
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

/**
 * Build every program the scene uses before the first frame, off the critical path. The composer
 * draws the scene into a linear half-float target with tone mapping off, and the program cache is
 * keyed on that state, so the compile runs under the same kind of target: compiled against the
 * canvas, the first composer frame would build every lit program a second time.
 * It goes object by object, a few milliseconds per task (renderer.compile(object, camera, scene)
 * keys each program on the whole scene's lights), and then waits for the driver to finish linking
 * (KHR_parallel_shader_compile; without it the first frame finishes the job). compileAsync did the
 * same in one synchronous pass: ~1.8 s of program building in a single task at full CPU speed.
 * Resolves after `CAP_MS` at the latest (a driver that never reports completion must not leave
 * the stage dark; the first frame then finishes whatever is left).
 * The post chain's full-screen programs go the same way, each compiled on its own pass's screen
 * quad under the render target it will draw into (the canvas for the last one): compiled against
 * another target their keys differ and the first frame built them again (~1 s on an Iris Xe).
 */
function Precompile({ onDone, composerRef }: { onDone(): void; composerRef: RefObject<Composer | null> }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    let live = true;
    const CAP_MS = 25000;
    const SLICE_MS = 6;
    const deadline = performance.now() + CAP_MS;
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
          while (i < objects.length && performance.now() - t0 < SLICE_MS) {
            gl.compile(objects[i++], camera, scene).forEach((m) => materials.add(m));
          }
        } catch {
          i = objects.length; // an odd driver: the first frame compiles what's left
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
      // wait for the links without blocking: the same check compileAsync makes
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

/** after a runtime step-down: draw the spot's shadow map once more, then keep it */
function FreezeShadows() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const { shadowMap } = get().gl;
    shadowMap.autoUpdate = false;
    shadowMap.needsUpdate = true;
    return () => {
      shadowMap.autoUpdate = true;
    };
  }, [get]);
  return null;
}

/** frameloop "demand" at a fixed rate: one invalidate per 1/fps s of display frames */
function FrameCap({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const step = 1000 / fps - 4; // a little slack so 60/90/120 Hz displays land on every 2nd/3rd/4th frame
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

export default function CasinoStage({ mode, quality, constrained = false, reducedMotion, className }: StageProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const keone = useRef<CharacterHandle>(null);
  const cabinet = useRef<CabinetHandle>(null);
  const director = useRef<DirectorApi>(null);
  const fxRef = useRef(createFx());
  // the scene (materials, lights, shadows) keeps the tier it mounted with; see the header
  const [sceneQuality] = useState(quality);
  const shadowMap = sceneQuality === "high";
  const [visible, setVisible] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [compiled, setCompiled] = useState(false);
  const [ready, setReady] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [scrolledPast, setScrolledPast] = useState(false);
  const liveAt = useRef(Infinity);
  const [phase, setPhase] = useState<number>(PHASE.canvas);
  const composerRef = useRef<Composer>(null);

  // mount the scene a step at a time (see PHASE), each step in a task of its own
  useEffect(() => {
    window.addEventListener("scroll", onAnyScroll, { passive: true });
    return () => window.removeEventListener("scroll", onAnyScroll);
  }, []);
  const advance = useCallback((from: number) => startTransition(() => setPhase((p) => (p === from ? p + 1 : p))), []);

  // pause rendering offscreen / hidden tab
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

  // the stage ↔ game bridge: a stable object that always delegates to the live handles
  useEffect(() => {
    const cab: CabinetHandle = {
      startSpin: () => cabinet.current?.startSpin(),
      stop: (grid, opts) => cabinet.current?.stop(grid, opts) ?? Promise.resolve(),
      show: (grid) => cabinet.current?.show(grid),
      highlight: (cells, tier) => cabinet.current?.highlight(cells, tier),
      pullLever: () => cabinet.current?.pullLever() ?? Promise.resolve(),
    };
    casino.register({
      async pullLever() {
        await Promise.all([keone.current?.pullLever(), cabinet.current?.pullLever()]);
      },
      react: (kind) => keone.current?.react(kind),
      cabinet: cab,
      skipIntro: () => director.current?.skip(),
    });
    return () => {
      casino.register(null);
      casino.setIntroDone(false);
    };
  }, []);

  // the hero's skip control goes once the visitor scrolls on past the intro
  useEffect(() => {
    if (mode !== "hero" || introDone) return;
    const onScroll = () => setScrolledPast(window.scrollY > window.innerHeight * 0.3);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [mode, introDone]);

  // Escape skips the intro too
  useEffect(() => {
    if (introDone) return;
    const onKey = (e: KeyboardEvent) => {
      // with the mobile menu up, Escape belongs to the menu (Nav sets html[data-menu]); with a dialog
      // open (a slot drawer, the wallet picker), Escape belongs to the dialog
      if (e.key !== "Escape" || document.documentElement.dataset.menu === "open") return;
      if (document.querySelector('[aria-modal="true"]:not([inert])')) return;
      director.current?.skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [introDone]);

  const onCompiled = useCallback(() => setCompiled(true), []);
  const onReady = useCallback(() => {
    liveAt.current = performance.now();
    setReady(true);
  }, []);
  const skip = useCallback(() => director.current?.skip(), []);
  const onIntroDone = useCallback(() => setIntroDone(true), []);
  const onFreeze = useCallback(() => setFrozen(true), []);
  const stepDown = useCallback(() => {
    // ignore the first seconds of drawing: texture uploads and the post chain's first frames always dip
    if (performance.now() - liveAt.current < 6000) return;
    setQuality("mid");
  }, []);
  // mid that still can't hold 20 fps: hand over to the poster / DOM machine (the slot game holds this mid-spin)
  const giveUp = useCallback(() => {
    if (performance.now() - liveAt.current < 8000) return;
    requestLow();
  }, []);

  const high = quality === "high";
  const [forced] = useState(isQualityForced);
  const running = visible && !frozen && compiled;
  const capped = running && constrained;

  return (
    <div ref={wrap} className={`${styles.stage} ${className ?? ""}`} data-mode={mode} data-ready={ready || undefined}>
      <Canvas
        className={styles.canvas}
        shadows={shadowMap ? "percentage" : false}
        dpr={high ? [1, 2] : constrained ? [1, 1.25] : [1, 1.5]}
        frameloop={!running ? "never" : capped ? "demand" : "always"}
        gl={{ antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = EXPOSURE[quality];
          // production: no shader error readback. With it on, each program's first draw asks the GPU
          // process for its info logs and link status, a round trip that waits behind every queued
          // command (0.6 s in the first frame on an Iris Xe at full speed); the lab and dev keep it
          gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
        }}
        camera={{ fov: 30, near: 0.1, far: 40, position: [1.85, 1.05, 12.45] }}
        aria-hidden
      >
        <color attach="background" args={[C.plum]} />
        <fogExp2 attach="fog" args={[C.fog, FOG_DENSITY]} />
        {high && !forced && <PerformanceMonitor onDecline={stepDown} onFallback={stepDown} flipflops={3} />}
        {!high && !forced && compiled && <PerformanceMonitor bounds={() => [20, 1000]} onDecline={giveUp} />}
        {capped && <FrameCap fps={CONSTRAINED_FPS} />}
        <Suspense fallback={null}>
          {phase >= PHASE.room && <Lights fxRef={fxRef} shadows={shadowMap} />}
          {phase >= PHASE.room && <Room quality={sceneQuality} />}
          {phase >= PHASE.props && <Sign fxRef={fxRef} idleFlicker={!reducedMotion} />}
          {phase >= PHASE.props && <Stool shadows={shadowMap} />}
          <PhaseStep phase={phase} advance={advance} />
          {phase >= PHASE.env && <WarmCabinetEnv />}
          {phase >= PHASE.cabinet && <Cabinet3D ref={cabinet} quality={sceneQuality} />}
          {phase >= PHASE.cast && <Keone ref={keone} quality={sceneQuality} />}
          {phase >= PHASE.cast && (
            <Director
              mode={mode}
              reducedMotion={reducedMotion}
              fxRef={fxRef}
              keoneRef={keone}
              cabinetRef={cabinet}
              apiRef={director}
              onIntroDone={onIntroDone}
              onFreeze={onFreeze}
            />
          )}
          {compiled ? <Ready onReady={onReady} /> : phase >= PHASE.compile && <Precompile onDone={onCompiled} composerRef={composerRef} />}
        </Suspense>
        <Exposure value={EXPOSURE[quality]} />
        {shadowMap && !high && <FreezeShadows />}
        {phase >= PHASE.post && <Post quality={quality} constrained={constrained} composerRef={composerRef} />}
        {process.env.NODE_ENV !== "production" && <LabHooks freeze={onFreeze} skip={skip} keoneRef={keone} />}
      </Canvas>
      {!high && <div className={styles.vignette} aria-hidden />}
      {mode === "play" && <div className={`${styles.curtain} ${ready ? styles.curtainUp : ""}`} aria-hidden />}
      {/* hero only (the slot HUD carries its own skip). Portalled to <body>: the page's copy stacks above the stage */}
      {mode === "hero" &&
        ready &&
        !introDone &&
        !scrolledPast &&
        visible &&
        createPortal(
          <button type="button" className={styles.skip} data-mode={mode} onClick={skip}>
            skip intro<kbd>esc</kbd>
          </button>,
          document.body,
        )}
    </div>
  );
}
