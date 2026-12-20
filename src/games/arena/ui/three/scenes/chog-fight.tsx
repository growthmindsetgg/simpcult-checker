"use client";
/**
 * Chog Fight: two chogs in a velvet-room ring. The world (set, fighters, effects) is a plain
 * three.js graph built once per tier in ../chog/world.ts and advanced from `arenaShow` inside one
 * frame callback; React mounts it and nothing re-renders per frame. The power boost (v0.6,
 * ../boost/BoostFx) mounts beside it and reads the fighters' positions from the world.
 *
 * Dev only: `?t=<ms>` (or `window.__arenaT` / `window.__chogT`) freezes the show clock at that point of a round
 * (stills of exact hits/KOs), `?ccam=face0|face1` frames a chog's face, and `window.__chogCalls` reports the draw
 * calls of the last frame (scene + post passes).
 */
import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useState } from "react";
import { Vector2, type PerspectiveCamera, type Vector3 } from "three";
import { arenaShow } from "../../showStore";
import { BoostFx } from "../boost/BoostFx";
import { BOOST_BODY, ChogWorld } from "../chog/world";
import type { SceneProps } from "./types";

const DEV = process.env.NODE_ENV !== "production";
const buf = new Vector2();

function devClock(): number | null {
  if (!DEV || typeof window === "undefined") return null;
  const v = new URLSearchParams(window.location.search).get("t");
  return v !== null && /^\d+$/.test(v) ? Number(v) : null;
}

export default function Scene({ quality, constrained, reducedMotion }: SceneProps) {
  const [world] = useState(() => new ChogWorld({ quality, constrained, reducedMotion }));
  const [devT] = useState(devClock);
  useEffect(() => () => world.dispose(), [world]);
  useEffect(() => world.setReducedMotion(reducedMotion), [world, reducedMotion]);

  useFrame((state, dt) => {
    const { camera, size, clock } = state;
    const h = state.gl.getDrawingBufferSize(buf).y;
    world.bindEnv(state.scene.environment);
    const ww = DEV ? (window as Window & { __chogT?: number; __arenaT?: number }) : null;
    const wt = ww ? (ww.__arenaT ?? ww.__chogT) : undefined;
    world.update(camera as PerspectiveCamera, size.width / Math.max(1, size.height), clock.elapsedTime, dt, h, typeof wt === "number" ? wt : devT);
    if (DEV) {
      const w = window as Window & { __chogCalls?: number; __chogRound?: unknown; __arenaRound?: unknown; __chogCam?: unknown };
      w.__chogCam = camera;
      (w as unknown as { __chogWorld?: unknown }).__chogWorld = world;
      w.__chogCalls = world.drawCalls(state.gl);
      w.__chogRound = w.__arenaRound = arenaShow.get().round;
    }
  });

  // v0.6: the power boost's aura, embers and plate on a boosted fighter (drawn only while one plays)
  const fighterPos = useCallback((i: 0 | 1, out: Vector3) => world.fighterWorld(i, out), [world]);

  return (
    <>
      <primitive object={world.group} />
      <BoostFx
        game="chog-fight"
        fighterPos={fighterPos}
        quality={quality}
        constrained={constrained}
        reducedMotion={reducedMotion}
        height={BOOST_BODY.height}
        radius={BOOST_BODY.radius}
        crowdRadius={BOOST_BODY.crowdRadius}
      />
    </>
  );
}
