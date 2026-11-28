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
 * No shader compile on the main thread's critical path: the frame loop stays off until every
 * program the scene needs has been built through compileAsync (KHR_parallel_shader_compile where
 * the browser has it), so the page keeps scrolling and taking taps while the GPU compiles, and the
 * canvas only fades in over the poster once it has drawn.
 *
 * Hero mode is transparent until its first frame: the home page paints a poster of the resting
 * frame underneath (HeroPoster), and the canvas fades in over it. Play mode lifts a plum curtain.
 * Only the hero shows a "skip intro" control (the slot HUD has its own), and it goes once the
 * intro ends or the page scrolls past 30% of the viewport.
 */
import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HalfFloatType, WebGLRenderTarget } from "three";
import { Keone } from "../character/Keone";
import { Cabinet3D } from "@/games/slot/ui/three/Cabinet3D";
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
 * Build every program the scene uses before the first frame, off the critical path. The composer
 * draws the scene into a linear half-float target with tone mapping off, and the program cache is
 * keyed on that state, so the compile runs under the same kind of target: compiled against the
 * canvas, the first composer frame would build every lit program a second time.
 * Resolves after `CAP_MS` at the latest (a driver that never reports completion must not leave
 * the stage dark; the first frame then finishes whatever is left).
 * Not covered: the post chain's handful of full-screen programs. postprocessing re-keys them on its
 * first frame (compiling them here only built them twice), so they still cost ~1 s there on an Iris Xe.
 */
function Precompile({ onDone }: { onDone(): void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    let live = true;
    const CAP_MS = 25000;
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    const prev = gl.getRenderTarget();
    let job: Promise<unknown>;
    try {
      gl.setRenderTarget(target);
      job = gl.compileAsync(scene, camera);
    } catch {
      job = Promise.resolve(); // an odd driver: the first frame compiles what's left
    } finally {
      gl.setRenderTarget(prev);
    }
    let timer = 0;
    const cap = new Promise((r) => (timer = window.setTimeout(r, CAP_MS)));
    Promise.race([job, cap])
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        target.dispose();
        if (live) onDone();
      });
    return () => {
      live = false;
    };
  }, [gl, scene, camera, onDone]);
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
      // with the mobile menu up, Escape belongs to the menu (Nav sets html[data-menu])
      if (e.key === "Escape" && document.documentElement.dataset.menu !== "open") director.current?.skip();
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
          <Lights fxRef={fxRef} shadows={shadowMap} />
          <Room quality={sceneQuality} />
          <Sign fxRef={fxRef} idleFlicker={!reducedMotion} />
          <Stool shadows={shadowMap} />
          <Cabinet3D ref={cabinet} quality={sceneQuality} />
          <Keone ref={keone} quality={sceneQuality} />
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
          {compiled ? <Ready onReady={onReady} /> : <Precompile onDone={onCompiled} />}
        </Suspense>
        <Exposure value={EXPOSURE[quality]} />
        {shadowMap && !high && <FreezeShadows />}
        <Post quality={quality} constrained={constrained} />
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
