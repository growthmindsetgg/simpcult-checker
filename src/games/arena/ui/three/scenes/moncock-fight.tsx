"use client";
/**
 * Moncock Fight: two purple fighting roosters in gloves, in a brass-railed sand pit in the
 * velvet back room. Everything is built in code (./../moncock/*); this component only mounts the
 * world, binds the pit's reflection studio and runs one update per frame.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { arenaShow } from "../../showStore";
import { createMoncockWorld } from "../moncock/world";
import type { SceneProps } from "./types";

export default function Scene({ quality, constrained, reducedMotion }: SceneProps) {
  const gl = useThree((s) => s.gl);
  const world = useMemo(() => createMoncockWorld({ quality, constrained }), [quality, constrained]);
  useEffect(() => {
    world.bindEnv(gl);
    return () => world.dispose();
  }, [world, gl]);
  useFrame((state, delta) => {
    world.update(state.camera, state.size, state.clock.elapsedTime, delta, reducedMotion);
    // dev only: the round on stage, for stills pinned at exact beats (window.__arenaT)
    if (process.env.NODE_ENV !== "production") (window as Window & { __arenaRound?: unknown }).__arenaRound = arenaShow.get().round;
  });
  return <primitive object={world.group} />;
}
