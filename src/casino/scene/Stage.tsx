"use client";
/**
 * CasinoStage: the velvet room, the lit Simp Machine, Keone, and the intro.
 *
 * Tiers (see contract Quality):
 *   high  shadows (one spot), reflector floor, bloom + PBR Neutral + vignette + grain,
 *         4x MSAA below DPR 2 (SMAA at 2), DPR ≤ 2
 *   mid   no shadows, satin clearcoat floor, bloom + PBR Neutral + SMAA, CSS vignette, DPR ≤ 1.5
 *         on desktops; phones start at DPR 1.5 and may climb to 2 (Save-Data starts at 1.25)
 * Runtime adaptation (never when ?quality= is forced) only ever lowers the frame's cost, and never
 * swaps the room for the flat machine: first the resolution (DPR rungs down to 1), then the post
 * chain (high → mid), then the shadow map freezes, then the lite post chain. A device with headroom
 * climbs back up the DPR rungs (never onto one it fell from). Each step needs two 2.5 s windows
 * in a row under the bound; phones never go below DPR 1.25. A DPR step that buys under 15% (a
 * CPU-bound device) is undone, and that stage then renders on demand at 30 fps so taps and
 * scrolling get the main thread between frames. The scene's materials, lights and shadows keep the tier the stage
 * mounted with: changing them rebuilds every lit program one by one on the main thread (measured:
 * a 10-12 s freeze on an Iris Xe). Steps wait while the slot is mid-spin (setDowngradeHold).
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
import { HalfFloatType, WebGLRenderTarget, type BufferGeometry, type Camera, type Material, type Object3D, type Scene, type Texture } from "three";
import type { EffectComposer as Composer } from "postprocessing";
import { Keone } from "../character/Keone";
import { Cabinet3D, warmCabinetGeometry } from "@/games/slot/ui/three/Cabinet3D";
import { cabinetEnv } from "@/games/slot/ui/three/materials";
import { casino, type CabinetHandle, type CharacterHandle, type Quality } from "../contract";
import { isDowngradeHeld, isQualityForced } from "../quality";
import { Director, type DirectorApi } from "./Director";
import { createFx } from "./fx";
import { Lights } from "./Lights";
import { C, FOG_DENSITY } from "./palette";
import { Post, type PostLevel } from "./Post";
import { Room } from "./Room";
import { Sign } from "./Sign";
import { Stool } from "./Stool";
import { LabHooks } from "./LabHooks";
import styles from "./Stage.module.css";

export type StageMode = "hero" | "play";
export type StageProps = {
  mode: StageMode;
  quality: Exclude<Quality, "low">;
  /** a phone or tablet: starts at DPR 1.5 and adapts between 1 and 2 */
  mobile?: boolean;
  /** Save-Data: the same room, starting a resolution rung lower */
  lean?: boolean;
  reducedMotion: boolean;
  className?: string;
};

/**
 * Exposure per post chain (PBR Neutral tone mapping). The mid and lite chains have no grain and a
 * CSS vignette in place of the post one, so they read brighter at the same exposure.
 */
const EXPOSURE: Record<PostLevel, number> = { high: 1.2, mid: 1.15, lite: 1.15 };

/** the resolutions the stage can run at; it starts on one and only moves along these */
const RUNGS = [2, 1.75, 1.5, 1.25, 1];

/** the DPR rungs for this device, highest first, and the one to start on */
function dprLadder(quality: Exclude<Quality, "low">, mobile: boolean, lean: boolean): { rungs: number[]; start: number } {
  const native = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const cap = Math.max(1, Math.min(native, quality === "high" || mobile ? 2 : 1.5));
  // phones stop at 1.25: below that the room goes soft on a 2.6x screen, and a phone that slow is
  // usually CPU-bound, where fewer pixels buy nothing
  const floor = mobile ? 1.25 : 1;
  const rungs = [cap, ...RUNGS.filter((r) => r < cap && r >= floor)];
  // phones start where the room always ran on them (1.5) and climb if they have the headroom
  const want = lean ? 1.25 : mobile ? 1.5 : cap;
  const start = Math.max(0, rungs.findIndex((r) => r <= want + 1e-3));
  return { rungs, start };
}

/** ignore the first seconds of drawing: texture uploads and the post chain's first frames always dip */
const WARMUP_MS = 5000;
/** below this a resolution step is worth taking (phones are judged a little more leniently) */
const DPR_FLOOR_FPS = { mobile: 40, desktop: 45 };
/**
 * below this, once the resolution is at its floor, the post chain and then the shadows step down.
 * Well under 30: a device locked to 30 by vsync reads 29-30 in drei's rounded samples, and mid with
 * SMAA at 30 fps is the look to keep, not something to step away from.
 */
const POST_FLOOR_FPS = 24;
/** a resolution step is kept only if it bought this much (else the device is CPU-bound) */
const DPR_STEP_GAIN = 1.15;
/** a CPU-bound stage renders on demand at this rate, so taps and scrolling get the gaps */
const CPU_BOUND_FPS = 30;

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

type Drawable = Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean; material?: Material | Material[]; geometry?: BufferGeometry };

/**
 * The scene's drawables, one per distinct program they will ask for: the program key depends on
 * the material and on a few things about the object (its type, receiveShadow, which attributes and
 * morph targets its geometry has). Objects sharing all of that share a program, so compiling one of
 * them is enough (the scene has ~180 drawables and ~55 materials).
 */
function distinctDrawables(scene: Scene): Drawable[] {
  const out: Drawable[] = [];
  const seen = new Set<string>();
  scene.traverse((o) => {
    const d = o as Drawable;
    if (!(d.isMesh || d.isPoints || d.isLine || d.isSprite) || !d.material) return;
    const g = d.geometry;
    const geo = g ? `${Object.keys(g.attributes).sort().join()}/${Object.keys(g.morphAttributes).join()}` : "";
    const mats = (Array.isArray(d.material) ? d.material : [d.material]).map((m) => m.id).join();
    const key = `${mats}|${d.type}|${d.receiveShadow}|${geo}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  });
  return out;
}

/**
 * compile() takes an object to compile and the scene whose lights key the programs, and collects
 * lights from both. A stand-in that lists a batch of drawables (and no lights of its own) compiles
 * them all under one pass over the scene's lights, where a call per object paid for that pass, and
 * for the light setup, every time.
 */
function batchOf(list: Drawable[]): Object3D {
  return {
    traverse: (fn: (o: Object3D) => void) => list.forEach(fn),
    traverseVisible: () => {},
  } as unknown as Object3D;
}

/** the textures a material samples (render-target textures excepted: those draw themselves) */
function texturesOf(m: Material): Texture[] {
  const out: Texture[] = [];
  for (const v of Object.values(m)) {
    const t = v as (Texture & { isRenderTargetTexture?: boolean }) | null;
    if (t && typeof t === "object" && t.isTexture && !t.isRenderTargetTexture) out.push(t);
  }
  return out;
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
 * It compiles one drawable per distinct program, a batch at a time, a few milliseconds per task
 * (see batchOf), and then waits for the driver to finish linking (KHR_parallel_shader_compile;
 * without it the first frame finishes the job). compileAsync did the same in one synchronous pass:
 * ~1.8 s of program building in a single task at full CPU speed. Once linked, each program's
 * uniform and attribute tables are read and every texture is uploaded, a slice at a time, so the
 * first frame doesn't do all of that in one long task (~0.6 s of uniform reads alone at 4x CPU).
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
      const objects = distinctDrawables(scene);
      const materials = new Set<Material>();
      const BATCH = 4;
      let i = 0;
      while (i < objects.length) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        const prev = gl.getRenderTarget();
        try {
          gl.setRenderTarget(target);
          while (i < objects.length && performance.now() - t0 < SLICE_MS) {
            gl.compile(batchOf(objects.slice(i, i + BATCH)), camera, scene).forEach((m) => materials.add(m));
            i += BATCH;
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
      type Program = { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown };
      const programs = new Set<Program>();
      for (const m of materials) {
        const props = gl.properties.get(m) as { programs?: Map<string, Program> };
        props.programs?.forEach((p) => programs.add(p));
      }
      // wait for the links without blocking: the same check compileAsync makes
      if (gl.extensions.has("KHR_parallel_shader_compile")) {
        const pending = new Set(programs);
        await new Promise<void>((resolve) => {
          const check = () => {
            if (!live || performance.now() > deadline) return resolve();
            for (const p of pending) if (p.isReady()) pending.delete(p);
            if (pending.size === 0) resolve();
            else window.setTimeout(check, 16);
          };
          check();
        });
      }
      // the first draw's own chores, sliced: uniform / attribute tables, then texture uploads
      const chores: (() => void)[] = [];
      programs.forEach((p) => chores.push(() => void (p.getUniforms(), p.getAttributes())));
      const textures = new Set<Texture>();
      materials.forEach((m) => texturesOf(m).forEach((t) => textures.add(t)));
      textures.forEach((t) => chores.push(() => gl.initTexture(t)));
      let c = 0;
      while (c < chores.length) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        try {
          while (c < chores.length && performance.now() - t0 < SLICE_MS) chores[c++]();
        } catch {
          c = chores.length; // the first frame does the rest
        }
      }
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

export default function CasinoStage({ mode, quality, mobile = false, lean = false, reducedMotion, className }: StageProps) {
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

  // runtime adaptation (see the header): DPR rung, post chain, shadow map
  const [ladder] = useState(() => dprLadder(quality, mobile, lean));
  const [rung, setRung] = useState(ladder.start);
  /** the highest rung a climb may reach: below any rung the stage fell from */
  const top = useRef(0);
  const [post, setPost] = useState<PostLevel>(quality === "high" ? "high" : "mid");
  const [shadowsFrozen, setShadowsFrozen] = useState(false);
  // the high chain's AA mode, pinned at mount (see Post)
  const [msaa] = useState(() => ladder.rungs[ladder.start] < 2);
  const lastStep = useRef<{ from: number; fps: number } | null>(null);
  const [cpuBound, setCpuBound] = useState(false);
  /** consecutive 2.5 s windows under the bound: a step needs two in a row */
  const streak = useRef(0);
  const atDprFloor = rung >= ladder.rungs.length - 1 || cpuBound;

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

  /** the monitor saw the frame rate under its lower bound for most of 2.5 s */
  const onDecline = useCallback(
    (api: { averages: number[] }) => {
      if (performance.now() - liveAt.current < WARMUP_MS || isDowngradeHeld()) return;
      const fps = api.averages.reduce((a, b) => a + b, 0) / Math.max(1, api.averages.length);
      const last = lastStep.current;
      lastStep.current = null;
      // the last resolution step bought nothing: the frame is CPU-bound, so take it back and stop
      if (last && fps < last.fps * DPR_STEP_GAIN) {
        setCpuBound(true);
        setRung(last.from);
        streak.current = 0;
        return;
      }
      streak.current += 1;
      if (streak.current < 2) return;
      streak.current = 0;
      if (!cpuBound && rung < ladder.rungs.length - 1 && fps < (mobile ? DPR_FLOOR_FPS.mobile : DPR_FLOOR_FPS.desktop)) {
        top.current = Math.max(top.current, rung + 1);
        lastStep.current = { from: rung, fps };
        setRung(rung + 1);
        return;
      }
      if (fps >= POST_FLOOR_FPS) return;
      if (post === "high") setPost("mid");
      else if (sceneQuality === "high" && !shadowsFrozen) setShadowsFrozen(true);
      else if (post === "mid") setPost("lite");
      // at the floor: the room stays as it is
    },
    [rung, ladder, mobile, cpuBound, post, sceneQuality, shadowsFrozen],
  );
  /** most of 2.5 s at the refresh rate: climb a rung, if there is one this stage hasn't fallen from */
  const onIncline = useCallback(() => {
    if (performance.now() - liveAt.current < WARMUP_MS || isDowngradeHeld()) return;
    lastStep.current = null;
    streak.current = 0;
    if (rung > top.current) setRung(rung - 1);
  }, [rung]);
  const bounds = useCallback(
    (refresh: number): [number, number] => [atDprFloor ? POST_FLOOR_FPS : mobile ? DPR_FLOOR_FPS.mobile : DPR_FLOOR_FPS.desktop, refresh > 100 ? 100 : 57],
    [atDprFloor, mobile],
  );

  const [forced] = useState(isQualityForced);
  const running = visible && !frozen && compiled;

  return (
    <div
      ref={wrap}
      className={`${styles.stage} ${className ?? ""}`}
      data-mode={mode}
      data-ready={ready || undefined}
      data-quality={sceneQuality}
      data-dpr={ladder.rungs[rung]}
      data-post={post}
      data-shadows={shadowMap ? (shadowsFrozen ? "frozen" : "live") : "off"}
    >
      <Canvas
        className={styles.canvas}
        shadows={shadowMap ? "percentage" : false}
        dpr={ladder.rungs[rung]}
        frameloop={!running ? "never" : cpuBound ? "demand" : "always"}
        gl={{ antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.toneMappingExposure = EXPOSURE[post];
          // production: no shader error readback. With it on, each program's first draw asks the GPU
          // process for its info logs and link status, a round trip that waits behind every queued
          // command (0.6 s in the first frame on an Iris Xe at full speed); the lab and dev keep it
          gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
          // the GPU dropped the context: tell the page (the slot falls back to its DOM reels)
          gl.domElement.addEventListener("webglcontextlost", () => window.dispatchEvent(new Event("simp:stage-lost")), { once: true });
        }}
        camera={{ fov: 30, near: 0.1, far: 40, position: [1.85, 1.05, 12.45] }}
        aria-hidden
      >
        <color attach="background" args={[C.plum]} />
        <fogExp2 attach="fog" args={[C.fog, FOG_DENSITY]} />
        {!forced && ready && <PerformanceMonitor bounds={bounds} onDecline={onDecline} onIncline={onIncline} />}
        {running && cpuBound && <FrameCap fps={CPU_BOUND_FPS} />}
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
        <Exposure value={EXPOSURE[post]} />
        {shadowMap && shadowsFrozen && <FreezeShadows />}
        {phase >= PHASE.post && <Post level={post} msaa={msaa} composerRef={composerRef} />}
        {process.env.NODE_ENV !== "production" && <LabHooks freeze={onFreeze} skip={skip} keoneRef={keone} />}
      </Canvas>
      {post !== "high" && <div className={styles.vignette} aria-hidden />}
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
