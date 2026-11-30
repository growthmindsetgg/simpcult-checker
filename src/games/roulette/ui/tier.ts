"use client";

import { useSyncExternalStore } from "react";

/**
 * Roulette's render tier. Unlike the casino stage, every device with WebGL gets the 3D wheel (the
 * flat SVG wheel is only for browsers without it); the tier only picks resolution, post and
 * shadows. Reduced motion keeps the 3D wheel and shortens the spin instead.
 *
 *   ?quality=high|mid|low     forced (lab / screenshots); low = the flat wheel
 *   no WebGL                  flat
 *   phone / tablet            mid, constrained: DPR ≤ 1.5 (adaptive down to 1), bloom + tone map only, no shadows
 *   software renderer         mid, constrained, DPR 1
 *   desktop ≤ 4 cores / 4 GB  mid: DPR ≤ 1.5, bloom + tone map + SMAA, no shadows
 *   desktop, Intel iGPU       mid
 *   anything else             high: DPR ≤ 2, one soft shadow, MSAA, vignette and grain
 */
export type RouletteTier = { quality: "high" | "mid"; constrained: boolean; software: boolean; reason: string } | null;

const INTEL_IGPU = /\bintel\b(?!.*\barc\b)/i;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;

function probe(): { webgl: boolean; renderer: string } {
  const out = { webgl: false, renderer: "" };
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      out.webgl = true;
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      out.renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || "";
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {}
  return out;
}

function isMobile(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(nav.userAgent)) return true;
  if (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1) return true;
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

let cached: RouletteTier | undefined;
let renderer = "";
/** the GPU string the tier was picked from (reported by the perf runs) */
export const gpuRenderer = () => renderer;

export function pickRouletteTier(): RouletteTier {
  if (cached !== undefined) return cached;
  let forced: string | null = null;
  try {
    forced = new URLSearchParams(window.location.search).get("quality");
  } catch {}
  const g = probe();
  renderer = g.renderer;
  const mobile = isMobile();
  const software = SOFTWARE.test(g.renderer);
  if (forced === "low" || !g.webgl) cached = null;
  else if (forced === "high") cached = { quality: "high", constrained: false, software, reason: "forced" };
  else if (forced === "mid") cached = { quality: "mid", constrained: mobile, software, reason: "forced" };
  else if (mobile) cached = { quality: "mid", constrained: true, software, reason: "mobile" };
  else if (software) cached = { quality: "mid", constrained: true, software, reason: "software-gl" };
  else {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const modest = (nav.hardwareConcurrency || 4) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    cached =
      modest || INTEL_IGPU.test(g.renderer)
        ? { quality: "mid", constrained: false, software, reason: modest ? "desktop-modest" : "desktop-igpu" }
        : { quality: "high", constrained: false, software, reason: "desktop" };
  }
  if (process.env.NODE_ENV !== "production") console.info(`[roulette] tier ${cached ? `${cached.quality}${cached.constrained ? " (constrained)" : ""}` : "flat"}: ${cached?.reason ?? "no-webgl"} · ${g.renderer}`);
  return cached;
}

const noop = () => () => {};
/** undefined on the server and before hydration; null = flat wheel */
export function useRouletteTier(): RouletteTier | undefined {
  return useSyncExternalStore(noop, pickRouletteTier, () => undefined);
}
