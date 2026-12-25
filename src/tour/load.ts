/**
 * The rooms' code (three.js and all of src/tour/world), asked for only by /tour itself or when
 * somebody reaches for a link to it. A failed download may be asked for again.
 */
let scene: Promise<typeof import("./world/Scene")> | null = null;
export function loadScene() {
  scene ??= import("./world/Scene").catch((e: unknown) => {
    scene = null;
    throw e;
  });
  return scene;
}
