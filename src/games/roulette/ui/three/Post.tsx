"use client";
/**
 * The room's post chain (same settings as src/casino/scene/Post.tsx, kept here so the casino can
 * change without moving the wheel): bloom on the linear HDR frame with its threshold just above
 * the brightest non-emitter, so only the neon and the win light bloom; Khronos PBR Neutral after it.
 *
 * high: bloom + Neutral + light vignette + fine grain; 4x MSAA below DPR 2 (SMAA at 2)
 * mid:  bloom + Neutral + SMAA
 * mid, constrained (phones): bloom over fewer mips + Neutral
 */
import { useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Noise, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode, type EffectComposer as Composer } from "postprocessing";
import { useState, type Ref } from "react";

/**
 * Higher than the casino's 1.1: looking down into the wheel, every brass rim mirrors the pool
 * light's card (linear 2–2.5 after F0), and at 1.1 the whole rim haloed. The rims stay bright and
 * tone-map to a gleam; only the neon (core ≈ 6) and the win light (≈ 5) cross this.
 */
export const BLOOM_THRESHOLD = 2.8;

export function Post({ quality, constrained, composerRef }: { quality: "high" | "mid"; constrained: boolean; composerRef?: Ref<Composer> }) {
  const dpr = useThree((s) => s.viewport.dpr);
  // fixed at mount: the adaptive DPR steps must never swap the chain (that rebuilds its programs)
  const [msaa] = useState(() => dpr < 2);
  if (quality === "mid" && constrained) {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.85} radius={0.6} levels={4} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      </EffectComposer>
    );
  }
  if (quality === "mid") {
    return (
      <EffectComposer ref={composerRef} multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.85} radius={0.62} levels={6} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <SMAA />
      </EffectComposer>
    );
  }
  return (
    <EffectComposer ref={composerRef} multisampling={msaa ? 4 : 0}>
      <Bloom mipmapBlur luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={0.15} intensity={0.9} radius={0.62} levels={7} />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <Vignette offset={0.32} darkness={0.5} />
      <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.1} />
      {msaa ? <></> : <SMAA />}
    </EffectComposer>
  );
}
