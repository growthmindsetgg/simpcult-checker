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
import { TERRACE } from "../moncock/pit";
import { BoostFx } from "../boost/BoostFx";
import type { SceneProps } from "./types";

export default function Scene({ quality, constrained, reducedMotion }: SceneProps) {
  const gl = useThree((s) => s.gl);
  const world = useMemo(() => createMoncockWorld({ quality, constrained }), [quality, constrained]);
  useEffect(() => {
    world.bindEnv(gl);
    return () => world.dispose();
  }, [world, gl]);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    // dev only: stage a fight on demand (any time the Moncock scene is up), for probes and stills
    (window as Window & { __moncockLab?: unknown }).__moncockLab = {
      async demo(hash = "6d6f6e636f636b2d6c61622d30303030303030303030303030303030303030303030", winner = 0) {
        const [{ scriptFor }, { lineupFor }] = await Promise.all([import("../../../fair"), import("../../../engine")]);
        const lineup = lineupFor("moncock-fight", hash);
        const script = await scriptFor("moncock-fight", lineup, winner, hash, "lab", 1);
        const staged = { lineup, pick: winner, round: { script, winner, startedAt: performance.now(), speed: 1, won: true } };
        arenaShow.set(staged);
        // hold it on stage while the live shell polls (until the page reloads)
        unhold?.();
        unhold = arenaShow.subscribe(() => {
          if (arenaShow.get().round !== staged.round) arenaShow.set(staged);
        });
        return lineup.entrants.map((e) => e.name);
      },
    };
    let unhold: (() => void) | undefined;
    return () => unhold?.();
  }, []);
  useFrame((state, delta) => {
    world.update(state.camera, state.size, state.clock.elapsedTime, delta, reducedMotion);
    // dev only: the round on stage, for stills pinned at exact beats (window.__arenaT)
    if (process.env.NODE_ENV !== "production") {
      const w = window as Window & { __arenaRound?: unknown; __moncock?: unknown };
      w.__arenaRound = arenaShow.get().round;
      // dev only: the world and camera, so a probe can sweep the show clock (see world.metrics)
      w.__moncock = { world, camera: state.camera, size: state.size };
    }
  });
  return (
    <>
      <primitive object={world.group} />
      {/* v0.6 power boost: the boosted rooster powers up for everyone watching (visual only, never the result) */}
      <BoostFx
        game="moncock-fight"
        fighterPos={(i, out) => world.fighterWorld(i, out)}
        quality={quality}
        constrained={constrained}
        reducedMotion={reducedMotion}
        height={1.2}
        radius={0.55}
        floorY={0}
        crowdRadius={TERRACE.r0 + 2.5 * TERRACE.dr}
      />
    </>
  );
}
