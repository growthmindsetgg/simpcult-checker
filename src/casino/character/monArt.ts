/**
 * The mon animals (Chog, Molandak, Moyaki) for canvases: the slot's own symbol art, loaded once and
 * shared by the roulette and 21 tables' painters. Painting never waits for long: `monArtReady`
 * settles after `ms` whatever happened, and a painter just skips an animal that isn't there.
 */
export type Mon = "chog" | "molandak" | "moyaki";
const SRC: Record<Mon, string> = {
  chog: "/games/slot/symbols/mascot-chog.webp",
  molandak: "/games/slot/symbols/mascot-molandak.webp",
  moyaki: "/games/slot/symbols/mascot-moyaki.webp",
};
const art: Partial<Record<Mon, HTMLImageElement>> = {};
let loading: Promise<unknown> | null = null;

export function monArtReady(ms = 2500): Promise<unknown> {
  loading ??= Promise.all(
    (Object.keys(SRC) as Mon[]).map(async (k) => {
      const img = new Image();
      img.decoding = "async";
      img.src = SRC[k];
      try {
        await img.decode();
        art[k] = img;
      } catch {
        // no picture: the painters leave its place plain
      }
    }),
  );
  return Promise.race([loading, new Promise((r) => setTimeout(r, ms))]);
}

/** draws the animal as big as the square (cx, cy, size) takes; false when its art isn't loaded */
export function drawMon(g: CanvasRenderingContext2D, k: Mon, cx: number, cy: number, size: number, flip = false): boolean {
  const img = art[k];
  if (!img) return false;
  g.save();
  g.translate(cx, cy);
  if (flip) g.scale(-1, 1);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, -size / 2, -size / 2, size, size);
  g.restore();
  return true;
}
