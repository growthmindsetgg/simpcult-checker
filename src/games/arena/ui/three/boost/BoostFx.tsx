"use client";
/**
 * BoostFx (v0.6): the power boost on stage in a 3D fight scene. While a boost plays on a fighter
 * (ui/three/boost/store.ts, written by the room) the fighter stands in a corner-coloured aura with
 * embers rising off it and a pulsing ring under its feet, a "POWER BOOST" plate floats above it,
 * every blow it lands throws a bigger burst of sparks off the other fighter, and the crowd's
 * phones flash around the ring as the boost lands. The graph itself is ./world.ts.
 *
 * Purely additive decoration: it reads the show clock (`arenaShow`) and the round's script only to
 * know when the boosted fighter's blows land, and never moves, retimes or restyles anything the
 * fight draws. Everything is hidden (no draw calls) while no boost plays.
 *
 * Prop contract (mount it at the scene root, next to the scene's world, in world space):
 *  - `game`: the fight this scene shows ("chog-fight" | "moncock-fight"); other games' boosts are ignored
 *  - `fighterPos(i, out)`: write fighter i's torso centre this frame (world space; 0 = red corner,
 *    1 = blue) into `out` and return it, or return null when unknown (nothing is drawn for it).
 *    Called inside the frame loop: keep it allocation-free.
 *  - optional: `quality` / `constrained` / `reducedMotion` (the stage's tier), the fighter's size
 *    (`height`, `radius`, m), `floorY` (the canvas the fighters stand on; default: torso − height/2),
 *    `crowdRadius` (m from `center` where the crowd's flashes go; 0: none), `center`
 *
 * Cost while it plays: about 4 draw calls per powered-up fighter (aura, ring, embers, plate), up to
 * 4 for live spark bursts, 1 for the crowd; a few hundred points at most, animated on the GPU from
 * a handful of uniforms. "mid" / constrained halve the points and drop the crowd's flashes.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector2, type PerspectiveCamera, type Vector3 } from "three";
import { arenaShow } from "../../showStore";
import type { BoostGame } from "../../../live/boost";
import { BoostWorld } from "./world";

export type BoostFxProps = {
  game: BoostGame;
  fighterPos: (i: 0 | 1, out: Vector3) => Vector3 | null;
  quality?: "high" | "mid";
  constrained?: boolean;
  reducedMotion?: boolean;
  /** the fighter's height (m): the aura's */
  height?: number;
  /** the fighter's half-width (m): the aura's radius */
  radius?: number;
  /** world y of the floor the fighters stand on (default: the torso less half the height) */
  floorY?: number;
  /** where the crowd sits, m from `center` (0: no flashes) */
  crowdRadius?: number;
  center?: readonly [number, number, number];
};

const buf = new Vector2();
const ORIGIN = [0, 0, 0] as const;

export function BoostFx({ game, fighterPos, quality = "high", constrained = false, reducedMotion = false, height = 1.6, radius = 0.6, floorY, crowdRadius = 6.5, center = ORIGIN }: BoostFxProps) {
  const lean = quality !== "high" || constrained;
  const [cx, cy, cz] = center;
  const world = useMemo(() => new BoostWorld({ lean, crowdRadius, center: [cx, cy, cz] }), [lean, crowdRadius, cx, cy, cz]);
  // frees the GPU copies only: React's dev double-run (StrictMode) cleans up and runs again with the
  // same world, and three.js re-uploads whatever it draws next, so the world must stay in the scene
  // (r3f takes the primitive out of the scene itself when this unmounts)
  useEffect(() => () => world.dispose(), [world]);
  // the latest getter, read inside the frame loop (a new function each render is fine)
  const pos = useRef(fighterPos);
  useEffect(() => {
    pos.current = fighterPos;
  }, [fighterPos]);

  useFrame((state, dt) => {
    const show = arenaShow.get();
    const now = performance.now();
    const here = show.game === game && !!show.round;
    world.update({
      game,
      now,
      dt,
      elapsed: here ? arenaShow.elapsed(now) : -1,
      script: here ? show.round!.script : null,
      fighterPos: pos.current,
      height,
      radius,
      floorY,
      reducedMotion,
      camera: state.camera as PerspectiveCamera,
      // gl_PointSize for a point uSize metres across: half the buffer's height × the focal term, over the distance
      pointScale: state.gl.getDrawingBufferSize(buf).y * 0.5 * state.camera.projectionMatrix.elements[5],
    });
  });

  return <primitive object={world.root} />;
}
