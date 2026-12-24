/**
 * Getting the rooms ready without a freeze: the work is cut into slices, each a task of its own
 * after a painted frame and never in the middle of a scroll, so the page keeps answering meanwhile.
 */
import { type Camera, HalfFloatType, type Material, type Mesh, type Object3D, type Scene, type Texture, type WebGLRenderer, WebGLRenderTarget } from "three";

const QUIET = 250;
let scrolled = -Infinity;

/** the next good moment: after a frame, with the page at rest */
export function moment(): Promise<void> {
  return new Promise((done) => {
    const look = () =>
      requestAnimationFrame(() => {
        setTimeout(() => {
          const still = performance.now() - scrolled;
          if (still < QUIET) setTimeout(look, QUIET - still);
          else done();
        }, 0);
      });
    look();
  });
}
/** keeps an eye on the scrolling while something is being made ready; returns the way to stop */
export function watchScroll() {
  const on = () => {
    scrolled = performance.now();
  };
  window.addEventListener("scroll", on, { passive: true });
  return () => window.removeEventListener("scroll", on);
}

/** one drawable for every program the scene will ask for */
function kinds(scene: Scene): Mesh[] {
  const seen = new Set<string>();
  const out: Mesh[] = [];
  scene.traverse((o) => {
    const m = o as Mesh & { isInstancedMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
    if (!(m.isMesh || m.isPoints || m.isLine || m.isSprite) || !m.material) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const geo = m.geometry ? `${Object.keys(m.geometry.attributes).sort().join()}/${Object.keys(m.geometry.morphAttributes).join()}` : "";
    const key = `${mats.map((x) => x.id).join()}|${o.type}|${geo}|${o.matrixWorld.determinant() < 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(m);
  });
  return out;
}

/**
 * Builds the programs and sends the pictures to the graphics chip, a few milliseconds at a time.
 * `post`: an effects chain will draw the scene (into a half-float target, which is part of a
 * program's identity). Stops as soon as `dead()` says so.
 */
export async function warmUp(gl: WebGLRenderer, scene: Scene, camera: Camera, post: boolean, dead: () => boolean) {
  scene.updateMatrixWorld();
  const target = post ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null;
  const made = new Set<Material>();
  const list = kinds(scene);
  try {
    for (let i = 0; i < list.length; ) {
      await moment();
      if (dead()) return;
      const t = performance.now();
      const was = gl.getRenderTarget();
      gl.setRenderTarget(target);
      try {
        while (i < list.length && performance.now() - t < 6) {
          const one = list[i++];
          // a stand-in that lists just this thing: compile() would walk its children too
          const only = { traverse: (fn: (o: Object3D) => void) => fn(one), traverseVisible: () => {} } as unknown as Object3D;
          gl.compile(only, camera, scene).forEach((m) => made.add(m));
        }
      } finally {
        gl.setRenderTarget(was);
      }
    }
    // the driver links them on its own threads, where it can
    const by = performance.now() + 8000;
    const linking = () => {
      for (const m of made) {
        const p = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram;
        if (p && !p.isReady()) return true;
      }
      return false;
    };
    while (performance.now() < by && linking()) {
      await moment();
      if (dead()) return;
    }
    const pictures = new Set<Texture>();
    for (const m of made)
      for (const v of Object.values(m)) {
        const t = v as (Texture & { isRenderTargetTexture?: boolean }) | null;
        if (t && typeof t === "object" && t.isTexture && !t.isRenderTargetTexture && t.image) pictures.add(t);
      }
    for (const t of pictures) {
      await moment();
      if (dead()) return;
      gl.initTexture(t);
    }
  } finally {
    target?.dispose();
  }
}
