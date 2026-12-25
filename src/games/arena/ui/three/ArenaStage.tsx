"use client";
/**
 * The arena stage: one <Canvas> shared by the three games, lit and graded like the rest of the
 * back room (roulette's post chain and tiers). Each game's scene is its own chunk
 * (./scenes/<game>.tsx), with its set, characters, lights and camera, and reads the show from
 * `arenaShow` inside its frame loop.
 *
 * Frames run only while the stage is on screen and the tab is visible, and only once the scene's
 * shaders are ready (WarmUp). The canvas fades in over the flat poster once it has drawn a few
 * frames (arenaStage.setReady).
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import type { EffectComposer as Composer } from "postprocessing";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { ACESFilmicToneMapping, NoToneMapping, PMREMGenerator, SRGBColorSpace } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Post } from "@/games/roulette/ui/three/Post";
import type { ArenaGameId } from "../../config";
import { arenaStage } from "../showStore";
import { WarmUp } from "./WarmUp";

const SCENES = {
  "chog-fight": lazy(() => import("./scenes/chog-fight")),
  "moncock-fight": lazy(() => import("./scenes/moncock-fight")),
  "molandak-race": lazy(() => import("./scenes/molandak-race")),
} as const;

export type ArenaStageProps = {
  game: ArenaGameId;
  quality: "high" | "mid";
  constrained: boolean;
  reducedMotion: boolean;
  className?: string;
};

/** a soft studio for reflections (metal, lacquer, eyes), prefiltered once */
function Env() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const { gl, scene } = get();
    const pm = new PMREMGenerator(gl);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.9;
    return () => {
      scene.environment = null;
      env.dispose();
      pm.dispose();
    };
  }, [get]);
  return null;
}

/** flips the stage ready after a few drawn frames */
function ReadyAfterFrames({ n = 4 }: { n?: number }) {
  const count = useRef(0);
  useFrame(() => {
    if (count.current < 0) return;
    if (++count.current >= n) {
      count.current = -1;
      arenaStage.setReady(true);
    }
  });
  return null;
}

export default function ArenaStage({ game, quality, constrained, reducedMotion, className }: ArenaStageProps) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  /** the scene is built, then its shaders and the post chain's are made ready, then frames run */
  const [phase, setPhase] = useState<"build" | "compile" | "live">("build");
  const composerRef = useRef<Composer>(null);
  const onStaged = useCallback(() => setPhase("compile"), []);
  const onDone = useCallback(() => setPhase("live"), []);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting && document.visibilityState === "visible"));
    io.observe(el);
    const onVis = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      arenaStage.setReady(false);
    };
  }, []);
  const Scene = SCENES[game];
  return (
    <div ref={host} className={className}>
      <Canvas
        frameloop={visible && phase === "live" ? "always" : "never"}
        dpr={quality === "high" ? [1, 2] : constrained ? [1, 1.5] : [1, 1.5]}
        shadows={quality === "high" ? "percentage" : false}
        camera={{ fov: 32, near: 0.1, far: 80, position: [0, 2.2, 9] }}
        gl={{ antialias: false, powerPreference: "high-performance", alpha: false, stencil: false }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = SRGBColorSpace;
          gl.toneMapping = NoToneMapping; // the post chain tone-maps
          void ACESFilmicToneMapping;
        }}
      >
        <color attach="background" args={["#170638"]} />
        <fog attach="fog" args={["#1d0e2c", 14, 36]} />
        <Env />
        <Suspense fallback={null}>
          <Scene quality={quality} constrained={constrained} reducedMotion={reducedMotion} />
          {phase === "live" ? <ReadyAfterFrames /> : <WarmUp composerRef={composerRef} onStaged={onStaged} onDone={onDone} />}
        </Suspense>
        {phase !== "build" && <Post quality={quality} constrained={constrained} composerRef={composerRef} />}
      </Canvas>
    </div>
  );
}
