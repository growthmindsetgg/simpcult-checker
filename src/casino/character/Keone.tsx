"use client";
/**
 * Keone: an original vinyl-toy caricature built entirely in code (see README).
 * Mount him directly under the scene root: ANCHORS are scene coordinates.
 *
 * He wears the look the visitor picked on the home hero (look.ts: tee and mask, persisted in
 * localStorage). The outfit layer is built hidden with the rig, so the stage's precompile covers it;
 * a change applies live and he glances round to show it off.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from "react";
import type { CharacterHandle, Quality } from "../contract";
import { buildKeone } from "./build";
import { KeoneController } from "./controller";
import { DEFAULT_LOOK, keoneLook } from "./look";
import { buildOutfit } from "./outfit";

export type KeoneProps = {
  ref?: Ref<CharacterHandle>;
  quality: Quality;
  /** dev only: receives the controller (lab time-scale and numeric checks) */
  onController?: (c: KeoneController | null) => void;
};

export function Keone({ ref, quality, onController }: KeoneProps) {
  const [ctl] = useState(() => new KeoneController());
  const rig = useMemo(() => {
    const r = buildKeone(quality);
    const outfit = buildOutfit(r, quality);
    const cast = quality === "high";
    for (const m of r.shadowCasters) m.castShadow = cast;
    return { ...r, outfit };
  }, [quality]);

  useEffect(() => {
    ctl.attach(rig);
    return () => ctl.attach(null);
  }, [ctl, rig]);

  // the visitor's look: applied at once, then live; a change (not the first apply) gets a glance
  useEffect(() => {
    const { outfit } = rig;
    outfit.apply(keoneLook.get());
    const off = keoneLook.subscribe(() => {
      outfit.apply(keoneLook.get());
      if (ctl.state === "seated") ctl.glance(1.4);
    });
    // back to the plain tee on the way out (the tee materials are shared singletons); the outfit stays
    // attached, so StrictMode's rehearsal unmount and remount finds it intact
    return () => {
      off();
      outfit.apply(DEFAULT_LOOK);
    };
  }, [ctl, rig]);

  // dev: the lab and screenshot scripts change the look by hand
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as { __keoneLook?: typeof keoneLook }).__keoneLook = keoneLook;
  }, []);

  // unmount (and StrictMode's rehearsal unmount): settle promises, kill tweens; the controller stays reusable
  useEffect(() => () => ctl.dispose(), [ctl]);

  useEffect(() => {
    onController?.(ctl);
    return () => onController?.(null);
  }, [ctl, onController]);

  useImperativeHandle(
    ref,
    () => ({
      get root() {
        return ctl.rig?.root ?? null;
      },
      walk: (path, opts) => ctl.walk(path, opts),
      sit: () => ctl.sit(),
      pullLever: () => ctl.pullLever(),
      react: (kind) => ctl.react(kind),
      snap: (state) => ctl.snap(state),
      glance: (hold) => ctl.glance(hold),
    }),
    [ctl],
  );

  useFrame((state, dt) => {
    ctl.camPos.copy(state.camera.position);
    ctl.update(dt);
  });

  return <primitive object={rig.root} />;
}
