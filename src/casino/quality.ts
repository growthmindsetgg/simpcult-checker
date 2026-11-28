"use client";

import { useSyncExternalStore } from "react";
import type { Quality } from "./contract";

/**
 * Render tier, picked once per page load from cheap signals (pickTier, a pure function so it can
 * be table-tested), then steered by the visitor's "3D on/off" choice (persisted) and, at runtime,
 * by the stage's PerformanceMonitor (setQuality / requestLow).
 *
 * Rules, first match wins:
 *   ?quality=high|mid|low                 → that tier (lab / screenshots; never stepped down)
 *   no WebGL                              → low (nothing to opt into)
 *   3D switched off                       → low
 *   3D switched on                        → phones: mid, constrained; desktops: high or mid as below
 *   Save-Data, prefers-reduced-motion     → low (the poster and the DOM machine; 3D stays one tap away)
 *   software renderer (SwiftShader, ...)  → low
 *   phone / tablet                        → low, unless the GPU is clearly high-end (recent Adreno,
 *                                           Mali-G7xx/G9xx, Immortalis, Xclipse, Apple with 6+ cores)
 *                                           and the CPU has 8 cores and 6 GB+: then mid, constrained
 *   desktop with ≤ 4 cores or ≤ 4 GB      → mid
 *   desktop on an Intel integrated GPU    → mid (it can't hold high: an Iris Xe runs mid at 31-37 fps
 *                                           at 1440, and stepping down at runtime costs a recompile)
 *   anything else                         → high
 *
 * "constrained" is the phone flavour of mid: DPR ≤ 1.25, a trimmed post chain, 30 fps cap.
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

export type Tier = { quality: Quality; constrained: boolean; reason: string };

/** Intel's integrated graphics (UHD, Iris, HD); Arc is a discrete card */
const INTEL_IGPU = /\bintel\b(?!.*\barc\b)/i;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;

/** a phone GPU that can carry the lit scene at a modest resolution */
export function isHighEndMobileGpu(renderer: string, cores: number): boolean {
  const r = renderer.toLowerCase();
  const adreno = /adreno[^\d]*(\d{3})/.exec(r);
  if (adreno) return Number(adreno[1]) >= 660;
  const mali = /mali-g(\d+)/.exec(r);
  if (mali) {
    const n = Number(mali[1]);
    // G710/G715/G720/G925 and the 2020-21 flagship G77/G78; G52/G57/G68/G610 stay on the cheap path
    return n >= 700 || n === 77 || n === 78;
  }
  if (/immortalis|xclipse/.test(r)) return true;
  if (/apple/.test(r)) return cores >= 6;
  return false;
}

export function pickTier(env: DeviceEnv): Tier {
  if (env.forced) return { quality: env.forced, constrained: env.mobile && env.forced !== "high", reason: "forced" };
  if (!env.webgl) return { quality: "low", constrained: false, reason: "no-webgl" };
  if (env.pref === "off") return { quality: "low", constrained: false, reason: "pref-off" };
  const desktop = (): Tier =>
    env.cores <= 4 || (env.memory ?? 8) <= 4
      ? { quality: "mid", constrained: false, reason: "desktop-modest" }
      : INTEL_IGPU.test(env.renderer)
        ? { quality: "mid", constrained: false, reason: "desktop-igpu" }
        : { quality: "high", constrained: false, reason: "desktop" };
  if (env.pref === "on") return env.mobile ? { quality: "mid", constrained: true, reason: "pref-on-mobile" } : desktop();
  if (env.saveData) return { quality: "low", constrained: false, reason: "save-data" };
  if (env.reducedMotion) return { quality: "low", constrained: false, reason: "reduced-motion" };
  if (SOFTWARE.test(env.renderer)) return { quality: "low", constrained: false, reason: "software-gl" };
  if (env.mobile) {
    const strong = isHighEndMobileGpu(env.renderer, env.cores) && env.cores >= 8 && (env.memory ?? 8) >= 6;
    // iOS reports neither memory nor 8 cores on most iPhones: an Apple GPU with 6 cores is enough
    const apple = /apple/i.test(env.renderer) && isHighEndMobileGpu(env.renderer, env.cores);
    return strong || apple
      ? { quality: "mid", constrained: true, reason: "mobile-high-end" }
      : { quality: "low", constrained: false, reason: "mobile" };
  }
  return desktop();
}

// ── reading the environment ─────────────────────────────────────────────────

export const PREF_KEY = "simp.3d";

function forcedFromUrl(): Quality | null {
  if (typeof window === "undefined") return null;
  try {
    const forced = new URLSearchParams(window.location.search).get("quality");
    if (forced === "high" || forced === "mid" || forced === "low") return forced;
  } catch {}
  return null;
}

/** true when `?quality=` pins the tier: the runtime PerformanceMonitor must not step it down */
export function isQualityForced(): boolean {
  return forcedFromUrl() !== null;
}

function readPref(): "on" | "off" | null {
  try {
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
    if (process.env.NODE_ENV !== "production") console.info(`[casino] tier ${tier.quality}${tier.constrained ? " (constrained)" : ""}: ${tier.reason}`);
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
 * Something on the page (the slot game) can hold a runtime downgrade while it can't let the
 * stage go, e.g. mid-spin: the cabinet's stop() promise must settle first.
 */
let holdDowngrade: (() => boolean) | null = null;
export function setDowngradeHold(fn: (() => boolean) | null) {
  holdDowngrade = fn;
}

/** the stage can't keep up even at mid: drop to the poster / DOM machine once it's safe */
export function requestLow() {
  if (isQualityForced()) return;
  const attempt = () => {
    if (holdDowngrade?.()) {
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
