"use client";
/**
 * Post chain. Bloom reads the linear HDR frame before tone mapping, so its
 * threshold is in scene units and exposure never moves it: it sits just above
 * the brightest non-emitter (measured with __casinoLab.hdr()), and only the
 * neon tube cores, the bulbs and the paylines (all drawn 2-3x over it) bloom.
 * Then Khronos PBR Neutral. AgX and Neutral were compared side by side on
 * the neon and the brass (?tm=agx in the lab): AgX greyed the hot pink and
 * flattened the brass toward olive; Neutral keeps authored colours (the
 * pink stays pink, the brass stays gold) and only rolls off the very top.
 *
 * Three chains, picked by the stage (it starts at its tier's chain and only ever steps down):
 * high: bloom + Neutral + a light vignette + fine grain; 4x MSAA below DPR 2, SMAA at DPR 2
 *       (MSAA measured free against SMAA at 1440x900: 28.1/29.5 vs 29.0/28.6 fps). The AA mode is
 *       pinned when the stage mounts: an adaptive DPR step must not flip it (a new composer target
 *       and, below DPR 2, four times the samples).
 * mid:  bloom + Neutral + SMAA (the stage paints a CSS vignette instead)
 * lite: bloom over fewer mip levels + Neutral, no SMAA: the last post step of a struggling device
 *
 * Tried on high and left out because they cost frames at 1440x900 on an integrated GPU (base
 * 29.0/28.6 fps): tinted N8AO (18.9/20.5) and a volumetric key-light cone (26.2/26.4).
 */
import { Bloom, EffectComposer, Noise, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode, type EffectComposer as Composer } from "postprocessing";
import type { Ref } from "react";

/**
 * Linear luminance, measured with __casinoLab.hdr() at the rest frames (1440x900, high):
 * non-emitters p99.9 = 0.70 (hero) / 0.87 (play); only a few key-lit edge pixels (<0.05% of the
 * frame) reach 1.0-1.8. Emitters: the sign's tube cores 2.9, the topper neon ~2.4, lit arch
 * bulbs 1.3-2.4, paylines ~1.8.
 */
export const BLOOM_THRESHOLD = 1.1;

/** dev-only: ?tm=agx|aces compares tone mappers by eye in the lab */
function toneMapper(): ToneMappingMode {
  if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    const tm = new URLSearchParams(window.location.search).get("tm");
    if (tm === "agx") return ToneMappingMode.AGX;
    if (tm === "aces") return ToneMappingMode.ACES_FILMIC;
  }
  return ToneMappingMode.NEUTRAL;
}

export type PostLevel = "high" | "mid" | "lite";

/** `composerRef`: the stage compiles the chain's programs ahead of its first frame (see Stage) */
export function Post({ level, msaa = false, composerRef }: { level: PostLevel; msaa?: boolean; composerRef?: Ref<Composer> }) {
  const mode = toneMapper();
  if (level === "lite") {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.75} radius={0.62} levels={4} />
        <ToneMapping mode={mode} />
      </EffectComposer>
    );
  }
  if (level === "mid") {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.75} radius={0.62} levels={6} />
        <ToneMapping mode={mode} />
        <SMAA />
      </EffectComposer>
    );
  }
  // MSAA resolves geometry edges (brass rims, the cabinet's silhouette) better than SMAA; at DPR 2
  // the edges are already fine and 4x samples would cost four times the pixels, so SMAA there
  return (
    <EffectComposer ref={composerRef} multisampling={msaa ? 4 : 0}>
      <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.8} radius={0.62} levels={7} />
      <ToneMapping mode={mode} />
      <Vignette offset={0.3} darkness={0.45} />
      <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.12} />
      {msaa ? <></> : <SMAA />}
    </EffectComposer>
  );
}
