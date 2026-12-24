/**
 * The last picture of a live canvas, kept after the canvas itself is gone: the first screen changes
 * from one WebGL scene to the other under it, so there is never a black frame and never two of them.
 */

/** a 2D copy of what `live` shows right now, or null if there is nothing on it */
export function copyOf(live: HTMLCanvasElement): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  c.width = live.width;
  c.height = live.height;
  const draw = c.getContext("2d");
  if (!draw || !c.width || !c.height) return null;
  draw.drawImage(live, 0, 0);
  // a WebGL canvas is only readable in the frame it was drawn in: is there anything at all?
  const probe = document.createElement("canvas");
  probe.width = probe.height = 8;
  const look = probe.getContext("2d", { willReadFrequently: true });
  if (!look) return null;
  look.drawImage(c, 0, 0, 8, 8);
  const px = look.getImageData(0, 0, 8, 8).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i + 3] ? px[i] + px[i + 1] + px[i + 2] : 0;
  return sum > 64 ? c : null;
}

/**
 * Right after the next frame of `live`. Not to be called from inside an animation frame: asked for
 * from anywhere else it comes after the scene's own callback, with the picture still in the buffer.
 */
export function nextCopy(live: HTMLCanvasElement, tries = 3): Promise<HTMLCanvasElement | null> {
  return new Promise((done) => {
    const look = (left: number) =>
      setTimeout(() =>
        requestAnimationFrame(() => {
          const c = copyOf(live);
          if (c || left <= 1) done(c);
          else look(left - 1);
        }),
      );
    look(tries);
  });
}

/** a whole layer of the page (the canvas and what lies over it) with its canvas as a still picture */
export async function still(layer: HTMLElement): Promise<HTMLElement | null> {
  const live = layer.querySelector("canvas");
  if (!live) return null;
  const c = await nextCopy(live);
  if (!c || !layer.isConnected) return null;
  const clone = layer.cloneNode(true) as HTMLElement;
  c.style.cssText = live.style.cssText;
  clone.querySelector("canvas")?.replaceWith(c);
  return clone;
}
