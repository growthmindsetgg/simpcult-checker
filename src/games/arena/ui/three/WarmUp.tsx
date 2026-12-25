"use client";
/**
 * Gets a show ready to draw without holding the page still. Drawn cold, the first frame made the
 * browser link every shader at once: 3 to 6 seconds with nothing moving, right as a show started.
 * Here the scene takes one update without drawing (it binds its reflections, which the shaders
 * depend on), then every program it and the post chain use is asked for in small slices, and the
 * driver links them on its own threads while the flat view stays up. As in blackjack's TableStage.
 */
import { useFrame, useThree } from "@react-three/fiber";
import type { EffectComposer as Composer } from "postprocessing";
import { useEffect, type RefObject } from "react";
import { HalfFloatType, Texture, WebGLRenderTarget, type Camera, type Material, type Object3D, type Scene } from "three";

/** an odd driver can't keep the stage dark: past this the show draws anyway */
const CAP_MS = 20_000;
/** work per task, so the page keeps its frames */
const SLICE_MS = 6;

/** a task of its own, after a painted frame */
const slot = () => new Promise<void>((r) => requestAnimationFrame(() => window.setTimeout(r, 0)));

/** a light would be counted twice if the object that carries it were compiled on its own */
function holdsLight(o: Object3D): boolean {
  let found = false;
  o.traverse((c) => {
    if ((c as Object3D & { isLight?: boolean }).isLight) found = true;
  });
  return found;
}

type PassLike = { scene: Scene | null; camera: Camera | null; fullscreenMaterial: Material | null; renderToScreen?: boolean };
const isPassLike = (v: object): v is PassLike => "fullscreenMaterial" in v && "scene" in v && "camera" in v;

/** every full-screen program of the post chain, with the pass that draws it */
function postPrograms(composer: Composer): { pass: PassLike; material: Material; toScreen: boolean }[] {
  const out: { pass: PassLike; material: Material; toScreen: boolean }[] = [];
  const seen = new Set<object>();
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== "object" || seen.has(o) || depth > 4) return;
    seen.add(o);
    if (Array.isArray(o)) return o.forEach((x) => visit(x, depth + 1));
    const values = Object.values(o as Record<string, unknown>);
    if (isPassLike(o) && o.scene && o.camera) {
      const own = o.fullscreenMaterial;
      for (const v of [own, ...values]) {
        const m = v as (Material & { isShaderMaterial?: boolean }) | null;
        if (m && m.isShaderMaterial && !out.some((x) => x.material === m)) out.push({ pass: o, material: m, toScreen: !!o.renderToScreen && m === own });
      }
    }
    for (const v of values) if (v && typeof v === "object" && (Array.isArray(v) || "fullscreenMaterial" in v || "blendMode" in v)) visit(v, depth + 1);
  };
  composer.passes.forEach((p) => visit(p, 0));
  return out;
}

/** the pictures a material draws with that are ready to go to the graphics card */
function texturesOf(m: Material): Texture[] {
  const uniforms = (m as Material & { uniforms?: Record<string, { value: unknown }> }).uniforms;
  const values = [...Object.values(m), ...(uniforms ? Object.values(uniforms).map((u) => u.value) : [])];
  return values.filter((v): v is Texture => v instanceof Texture && !v.isRenderTargetTexture && !!v.image && v.version > 0);
}

/**
 * Mount it next to the scene with the canvas's frame loop off and no post chain; `onStaged` asks
 * for the post chain once the scene has had its first update, `onDone` for the frame loop.
 */
export function WarmUp({ composerRef, onStaged, onDone }: { composerRef: RefObject<Composer | null>; onStaged(): void; onDone(): void }) {
  const get = useThree((s) => s.get);
  // a subscriber above priority 0 keeps the staging update from drawing
  useFrame(() => {}, 1);
  useEffect(() => {
    const { gl, scene, camera, advance } = get();
    let live = true;
    const deadline = performance.now() + CAP_MS;
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    /** compiles under the composer's kind of target: the programs are keyed on it */
    const under = (to: WebGLRenderTarget | null, fn: () => void) => {
      const prev = gl.getRenderTarget();
      try {
        gl.setRenderTarget(to);
        fn();
      } catch {
        // the first frame builds it instead
      } finally {
        gl.setRenderTarget(prev);
      }
    };
    const run = async () => {
      await slot();
      if (!live) return;
      advance(1 / 60, false);
      onStaged();
      const materials = new Set<Material>();
      const objects: Object3D[] = [];
      scene.traverse((o) => {
        const m = o as Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
        if ((m.isMesh || m.isPoints || m.isLine || m.isSprite) && !holdsLight(o)) objects.push(o);
      });
      for (let i = 0; i < objects.length; ) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        while (i < objects.length && performance.now() - t0 < SLICE_MS) {
          const o = objects[i++];
          under(target, () => gl.compile(o, camera, scene).forEach((m) => materials.add(m)));
        }
      }
      const textures = new Set([...materials].flatMap(texturesOf));
      // the composer arrives a couple of renders after it's asked for
      for (let n = 0; n < 30 && !composerRef.current?.passes.length; n++) await slot();
      for (const { pass, material, toScreen } of composerRef.current ? postPrograms(composerRef.current) : []) {
        await slot();
        if (!live) return;
        const own = pass.fullscreenMaterial;
        pass.fullscreenMaterial = material;
        under(toScreen ? null : target, () => gl.compile(pass.scene!, pass.camera!).forEach((m) => materials.add(m)));
        pass.fullscreenMaterial = own;
      }
      for (const list = [...textures]; list.length; ) {
        await slot();
        if (!live) return;
        const t0 = performance.now();
        while (list.length && performance.now() - t0 < SLICE_MS) gl.initTexture(list.pop()!);
      }
      if (!gl.extensions.has("KHR_parallel_shader_compile")) return;
      while (live && materials.size && performance.now() < deadline) {
        for (const m of materials) {
          const program = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram;
          if (!program || program.isReady()) materials.delete(m);
        }
        if (materials.size) await new Promise((r) => window.setTimeout(r, 16));
      }
    };
    run()
      .catch(() => {})
      .finally(() => {
        target.dispose();
        if (live) onDone();
      });
    return () => {
      live = false;
    };
  }, [get, composerRef, onStaged, onDone]);
  return null;
}
