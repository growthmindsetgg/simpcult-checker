"use client";
/**
 * Client-only entry for the 3D stage. Picks the quality tier, and renders
 * `fallback` (the DOM experience) on the "low" tier or before mount.
 *
 * The stage's chunk (three, fiber, postprocessing: the biggest JS on the site) never competes
 * with the first paint: it is only requested once the page has painted and hydrated, in the next
 * idle moment (the hero gives that up to a second, the slot page 600 ms: its spin-unlock grace
 * starts when it mounts, see SlotGame). The hero used to wait for the load event as well, which on
 * a mid phone pushed the room 3-5 s further out with the poster already up.
 *
 * Where 3D is certain (a desktop tier that isn't "low"), the chunk is requested as soon as the
 * tier is known, ahead of the idle gate; the gate still decides when the stage mounts. On the home
 * page a mouse or keyboard reaching a link to the slot warms it too. (Evaluating three, fiber and
 * postprocessing in separate import() steps was tried: it split the evaluation task but shipped
 * ~85 KB more brotli, three no longer tree-shaken with the scene. One chunk it stays.)
 */
import dynamic from "next/dynamic";
import { startTransition, useEffect, useState, type ReactNode } from "react";
import { useReducedMotion, useTier } from "./quality";
import type { StageMode } from "./scene/Stage";

let stagePromise: Promise<typeof import("./scene/Stage")> | null = null;
function loadStage() {
  stagePromise ??= import("./scene/Stage").catch((e: unknown) => {
    stagePromise = null; // a failed fetch may be retried by the next caller
    throw e;
  });
  return stagePromise;
}
const Stage = dynamic(loadStage, { ssr: false });

/** links that lead to the slot: hovering or focusing one warms the 3D chunk (never on touch) */
const SLOT_LINK = 'a[href="/games/slot"]';
function useWarmOnIntent(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const warm = (e: Event) => {
      if (e.type === "pointerover" && (e as PointerEvent).pointerType !== "mouse") return;
      if (!(e.target instanceof Element) || !e.target.closest(SLOT_LINK)) return;
      void loadStage().catch(() => {});
      off();
    };
    const off = () => {
      document.removeEventListener("pointerover", warm);
      document.removeEventListener("focusin", warm);
    };
    document.addEventListener("pointerover", warm, { passive: true });
    document.addEventListener("focusin", warm);
    return off;
  }, [enabled]);
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * resolves after the load event (hero only) and then the next idle slot, or `timeout` ms at most,
 * and never mid-scroll: the stage's first commit lands in a quiet moment, as a transition, so the
 * tap that switched 3D on (and any scroll) is answered first. The poster stays up meanwhile.
 */
function useIdleGate(enabled: boolean, waitForLoad: boolean, timeout: number): boolean {
  const [open, setOpen] = useState(false);
  // 3D switched off closes the gate again, so switching it back on waits for a quiet moment too
  // (an open gate would mount the whole stage inside the tap's own task)
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    if (!enabled) setOpen(false);
  }
  useEffect(() => {
    if (!enabled || open) return;
    const w = window as IdleWindow;
    let idleId = 0;
    let timer = 0;
    let done = false;
    let lastScroll = -Infinity;
    const onScroll = () => {
      lastScroll = performance.now();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    const go = () => {
      if (done) return;
      const quietFor = performance.now() - lastScroll;
      if (quietFor < 250) {
        timer = window.setTimeout(go, 250 - quietFor);
        return;
      }
      done = true;
      // start fetching the chunk at once; the component mounts on the next render
      void loadStage().catch(() => {});
      startTransition(() => setOpen(true));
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
      window.removeEventListener("scroll", onScroll);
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
  const open = useIdleGate(wants3D, false, mode === "hero" ? 1000 : 600);
  // a desktop that will show the room: fetch the chunk now, mount it when the gate opens
  const early = tier !== null && tier.quality !== "low" && !tier.mobile && !tier.lean;
  useEffect(() => {
    if (early) void loadStage().catch(() => {});
  }, [early]);
  useWarmOnIntent(mode === "hero");
  if (tier === null || tier.quality === "low") return <>{fallback}</>;
  if (!open) return null;
  return (
    <Stage
      mode={mode}
      quality={tier.quality}
      mobile={tier.mobile}
      lean={tier.lean}
      reducedMotion={reduced}
      className={className}
    />
  );
}
