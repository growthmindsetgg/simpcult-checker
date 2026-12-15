"use client";

import { useSyncExternalStore } from "react";
import type { Quality } from "./contract";

/**
 * Render tier, picked once per page load from cheap signals (pickTier, a pure function so it can
 * be table-tested), then steered by the visitor's "3D on/off" choice (persisted). The live room is
 * the site: every device that has real WebGL gets it, and the stage adapts at runtime by lowering
 * its resolution, then its post chain, then freezing shadows (Stage.tsx). It never swaps itself
 * for the flat machine; only the visitor's own switch does that.
 *
 * Rules, first match wins:
 *   ?quality=high|mid|low                 → that tier (lab / screenshots; never adapted)
 *   no WebGL                              → low (the poster and the DOM machine)
 *   software renderer (SwiftShader, ...)  → low, unless the visitor switched 3D on
 *   3D switched off                       → low
 *   phone / tablet                        → mid: no shadows, satin floor, bloom + Neutral + SMAA,
 *                                           DPR 1.5 to start (adapts between 1 and 2), uncapped
 *   desktop with ≤ 4 cores or ≤ 4 GB      → mid
 *   desktop on an Intel integrated GPU    → mid (measured on an Iris Xe at 1440x900: high held 23-29
 *                                           fps even after its runtime steps, mid 30-36)
 *   anything else                         → high
 * Save-Data keeps the room and starts it at a lower resolution ("lean"). Reduced motion keeps the
 * room too: the director skips the intro and the big moves (Director.tsx).
 */

export type DeviceEnv = {
  forced: Quality | null;
  /** the visitor's own choice from the 3D toggle, if any */
  pref: "on" | "off" | null;
  webgl: boolean;
  /** UNMASKED_RENDERER_WEBGL, or "" when the browser hides it */
  renderer: string;
  mobile: boolean;
  saveData: boolean;
  reducedMotion: boolean;
  cores: number;
  /** navigator.deviceMemory in GB; undefined where the browser doesn't expose it (Safari, Firefox) */
  memory: number | undefined;
};

/**
 * mobile: a phone or tablet (the stage picks its DPR range from this).
 * lean: Save-Data is on: same room, a lower starting resolution.
 * constrained: a phone on mid, for the other games' stages that keep a phone flavour of their own
 * (the casino stage reads mobile and lean instead).
 */
export type Tier = { quality: Quality; mobile: boolean; lean: boolean; constrained: boolean; reason: string };

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;
/** Intel's integrated graphics (UHD, Iris, HD); Arc is a discrete card */
const INTEL_IGPU = /\bintel\b(?!.*\barc\b)/i;

export function pickTier(env: DeviceEnv): Tier {
  const t = (quality: Quality, reason: string): Tier => ({
    quality,
    mobile: env.mobile,
    lean: env.saveData,
    constrained: env.mobile && quality === "mid",
    reason,
  });
  if (env.forced) return t(env.forced, "forced");
  if (!env.webgl) return t("low", "no-webgl");
  if (SOFTWARE.test(env.renderer) && env.pref !== "on") return t("low", "software-gl");
  if (env.pref === "off") return t("low", "pref-off");
  if (env.mobile) return t("mid", "mobile");
  if (env.cores <= 4 || (env.memory ?? 8) <= 4) return t("mid", "desktop-modest");
  if (INTEL_IGPU.test(env.renderer)) return t("mid", "desktop-igpu");
  return t("high", "desktop");
}

// ── reading the environment ─────────────────────────────────────────────────

/**
 * v2: the first switch ("simp.3d") shipped while phones defaulted to the flat machine, so many
 * stored "off" values were never a real choice. A new key starts everyone on the room again.
 */
export const PREF_KEY = "simp.3d.v2";
const OLD_PREF_KEY = "simp.3d";

function forcedFromUrl(): Quality | null {
  if (typeof window === "undefined") return null;
  try {
    const forced = new URLSearchParams(window.location.search).get("quality");
    // a shared link can't pin the heaviest tier (and switch off adaptation) on someone's phone
    if (forced === "high" && process.env.NODE_ENV !== "production") return forced;
    if (forced === "mid" || forced === "low") return forced;
  } catch {}
  return null;
}

/** true when `?quality=` pins the tier: the runtime PerformanceMonitor must not step it down */
export function isQualityForced(): boolean {
  return forcedFromUrl() !== null;
}

function readPref(): "on" | "off" | null {
  try {
    window.localStorage.removeItem(OLD_PREF_KEY);
    const v = window.localStorage.getItem(PREF_KEY);
    return v === "on" || v === "off" ? v : null;
  } catch {
    return null;
  }
}

function isMobileDevice(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  const ua = nav.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  // iPadOS asks for the desktop site: a "Macintosh" with a touchscreen
  if (/Macintosh/.test(ua) && nav.maxTouchPoints > 1) return true;
  // a touch-first device with no precise pointer at all
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

let gpu: { webgl: boolean; renderer: string } | null = null;
function probeGpu() {
  if (gpu) return gpu;
  gpu = { webgl: false, renderer: "" };
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      gpu.webgl = true;
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      gpu.renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || "";
      // give the probe context back right away (phones cap live contexts)
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {}
  return gpu;
}

function readEnv(): DeviceEnv {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  const g = probeGpu();
  return {
    forced: forcedFromUrl(),
    pref: readPref(),
    webgl: g.webgl,
    renderer: g.renderer,
    mobile: isMobileDevice(),
    saveData: !!nav.connection?.saveData,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    cores: nav.hardwareConcurrency || 4,
    memory: nav.deviceMemory,
  };
}

// ── the store ───────────────────────────────────────────────────────────────

let tier: Tier | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

function current(): Tier {
  if (tier === null) {
    tier = pickTier(readEnv());
    if (process.env.NODE_ENV !== "production") console.info(`[casino] tier ${tier.quality}${tier.mobile ? " (mobile)" : ""}${tier.lean ? " (lean)" : ""}: ${tier.reason}`);
  }
  return tier;
}

export function setQuality(q: Quality) {
  const t = current();
  if (q === t.quality) return;
  tier = { ...t, quality: q, reason: "runtime" };
  emit();
}

/**
 * Something on the page (the slot game) can hold a runtime step while it can't afford one, e.g.
 * mid-spin: the stage's resolution and post steps wait until the reels have landed.
 */
let holdDowngrade: (() => boolean) | null = null;
export function setDowngradeHold(fn: (() => boolean) | null) {
  holdDowngrade = fn;
}
export function isDowngradeHeld(): boolean {
  return !!holdDowngrade?.();
}

/**
 * Swap the stage for the poster / DOM machine once it's safe. Nothing calls this automatically any
 * more (the stage only ever lowers its own cost); kept for labs and as an explicit escape hatch.
 */
export function requestLow() {
  if (isQualityForced()) return;
  const attempt = () => {
    if (isDowngradeHeld()) {
      setTimeout(attempt, 1000);
      return;
    }
    setQuality("low");
  };
  attempt();
}

/** the visitor's 3D switch: persisted, and applied at once */
export function set3D(on: boolean) {
  try {
    window.localStorage.setItem(PREF_KEY, on ? "on" : "off");
  } catch {}
  tier = pickTier({ ...readEnv(), pref: on ? "on" : "off" });
  emit();
}

export function useTier(): Tier | null {
  return useSyncExternalStore(subscribe, current, () => null);
}

export function useQuality(): Quality | null {
  return useSyncExternalStore(
    subscribe,
    () => current().quality,
    () => null, // server: unknown until mounted
  );
}

/** true when the device can run WebGL at all (the 3D toggle is pointless otherwise) */
export function canRun3D(): boolean {
  return typeof window !== "undefined" && probeGpu().webgl;
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}
