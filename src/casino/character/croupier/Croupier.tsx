"use client";
/**
 * Mounts a croupier (build.ts) and runs her controller every frame. The table's choreography is a
 * `drive` callback: called each frame BEFORE the controller, it writes `ctl.goal` (hand targets,
 * look, face) from the game's own clock, so her moves are a function of the same timeline the
 * cards and the ball follow, never the other way round.
 *
 * Place her with a parent group (position = her floor point, rotation.y = which way she faces):
 *   <group position={[x, floorY, z]} rotation={[0, yaw, 0]}><Croupier ... /></group>
 * and set `ctl.rest.l / .r` (world points on the table edge where her hands lie) in `drive`.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import type { Texture } from "three";
import type { Quality } from "../../contract";
import { buildCroupier, type CroupierLook } from "./build";
import { CroupierController } from "./controller";

export type CroupierProps = {
  quality: Quality;
  look: CroupierLook;
  /** an environment map for her reflections when the scene has no scene.environment */
  env?: Texture | null;
  reducedMotion?: boolean;
  /** shadows on (high tier) */
  castShadow?: boolean;
  /** each frame, before the controller: write ctl.goal / ctl.rest from the table's clock */
  drive?: (ctl: CroupierController, dt: number) => void;
  /** receives the controller (stages keep it for their gestures; the lab for checks) */
  onController?: (c: CroupierController | null) => void;
  visible?: boolean;
};

export function Croupier({ quality, look, env = null, reducedMotion = false, castShadow = false, drive, onController, visible = true }: CroupierProps) {
  const [ctl] = useState(() => new CroupierController());
  const rig = useMemo(() => {
    const r = buildCroupier(quality, look, env);
    for (const m of r.shadowCasters) m.castShadow = castShadow;
    return r;
  }, [quality, look, env, castShadow]);

  useEffect(() => {
    ctl.attach(rig);
    return () => ctl.attach(null);
  }, [ctl, rig]);

  useEffect(() => {
    ctl.setReducedMotion(reducedMotion);
  }, [ctl, reducedMotion]);

  useEffect(() => {
    ctl.setActive(visible);
  }, [ctl, visible]);

  useEffect(() => {
    onController?.(ctl);
    return () => onController?.(null);
  }, [ctl, onController]);

  useFrame((state, dt) => {
    if (!visible) return;
    ctl.camPos.copy(state.camera.position);
    drive?.(ctl, dt);
    ctl.update(dt);
  });

  return <primitive object={rig.root} visible={visible} />;
}
