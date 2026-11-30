"use client";
/**
 * The table's post chain, with the casino stage's own values (src/casino/scene/Post.tsx), so the
 * back room reads as the same room: bloom on the linear HDR frame with the threshold just over the
 * brightest non-emitter (only the neon, the lamp's diffuser and a winning hand's glow pass it),
 * then Khronos PBR Neutral tone mapping.
 *
 * high: bloom + Neutral + a light vignette + fine grain; 4x MSAA below DPR 2, SMAA at DPR 2
 * mid:  bloom + Neutral + SMAA (the stage paints a CSS vignette instead)
 * mid, constrained (phones): bloom over fewer mip levels + Neutral, no SMAA
 */
import { useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Noise, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode, type EffectComposer as Composer } from "postprocessing";
import type { Ref } from "react";

export const BLOOM_THRESHOLD = 1.1;

export function Post({ quality, constrained, composerRef }: { quality: "high" | "mid"; constrained: boolean; composerRef: Ref<Composer> }) {
  const msaa = useThree((s) => s.viewport.dpr) < 2;
  if (quality === "mid" && constrained) {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.75} radius={0.62} levels={4} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      </EffectComposer>
    );
  }
  if (quality === "mid") {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.75} radius={0.62} levels={6} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <SMAA />
      </EffectComposer>
    );
  }
  return (
    <EffectComposer ref={composerRef} multisampling={msaa ? 4 : 0}>
      <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.8} radius={0.62} levels={7} />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette offset={0.3} darkness={0.45} />
      <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.12} />
      {msaa ? <></> : <SMAA />}
    </EffectComposer>
  );
}
