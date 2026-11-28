"use client";
/**
 * Client-only entry for the 3D stage. Picks the quality tier, and renders
 * `fallback` (the DOM experience) on the "low" tier or before mount.
 *
 * The stage's chunk (three, fiber, postprocessing: the biggest JS on the site) never competes
 * with the first paint: the hero waits for the page's load event and then an idle moment, the
 * slot page only for a short idle slot (its spin-unlock grace starts when it mounts, see SlotGame).
 */
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { useReducedMotion, useTier } from "./quality";
import type { StageMode } from "./scene/Stage";

const loadStage = () => import("./scene/Stage");
const Stage = dynamic(loadStage, { ssr: false });

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/** resolves after the load event (hero only) and then the next idle slot, or `timeout` ms at most */
function useIdleGate(enabled: boolean, waitForLoad: boolean, timeout: number): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    const w = window as IdleWindow;
    let idleId = 0;
    let timer = 0;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      // start fetching the chunk at once; the component mounts on the next render
      void loadStage();
      setOpen(true);
    };
    const schedule = () => {
      if (w.requestIdleCallback) idleId = w.requestIdleCallback(go, { timeout });
      else timer = window.setTimeout(go, Math.min(timeout, 300));
    };
    if (!waitForLoad || document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      done = true;
      window.removeEventListener("load", schedule);
      if (idleId) w.cancelIdleCallback?.(idleId);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, open, waitForLoad, timeout]);
  return open;
}

export function CasinoLazy({ mode, fallback, className }: { mode: StageMode; fallback: ReactNode; className?: string }) {
  const tier = useTier();
  const reduced = useReducedMotion();
  const wants3D = tier !== null && tier.quality !== "low";
  const open = useIdleGate(wants3D, mode === "hero", mode === "hero" ? 2500 : 600);
  if (tier === null || tier.quality === "low") return <>{fallback}</>;
  if (!open) return null;
  return (
    <Stage
      mode={mode}
      quality={tier.quality}
      constrained={tier.constrained}
      reducedMotion={reduced}
      className={className}
    />
  );
}
