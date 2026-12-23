/**
 * The site's faces, for text painted on a canvas (the Derby's boards and lane numbers, the crowd's
 * prints): "callout" is Saira Condensed 800 (numbers and shouted boards), "ui" is Saira (clocks,
 * names, small labels and the tees). next/font names them through the --font-* variables on <html>.
 *
 * A canvas never waits for a web font: paint at once with whatever is in, and hand `repaintOnFaces`
 * the repaint for when ours arrive (they are preloaded with the page, so usually there is nothing to do).
 */
import type { Texture } from "three";
import { onCalloutFont } from "@/lib/brand/marks";

type Face = "callout" | "ui";
const FALLBACK: Record<Face, string> = {
  callout: `"Arial Black", "Helvetica Neue", Arial, sans-serif`,
  ui: `"Helvetica Neue", Arial, sans-serif`,
};
const lists: Partial<Record<Face, string>> = {};

/** the CSS family list for a face */
export function family(face: Face): string {
  let list = lists[face];
  if (!list) {
    const v = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(`--font-${face}`).trim();
    list = `${v ? `${v}, ` : ""}${FALLBACK[face]}`;
    // (don't settle for the fallback if the variables just aren't there yet)
    if (v) lists[face] = list;
  }
  return list;
}

/** `ctx.font` for lane numbers and shouted boards, and for labels, at `px` */
export const calloutFont = (px: number) => `800 ${px}px ${family("callout")}`;
export const uiFont = (px: number, weight = 600) => `${weight} ${px}px ${family("ui")}`;

let ready = false;
/**
 * Run `repaint` as the faces come in (nothing to do if they were in when the caller painted).
 * Returns the way to take it back.
 */
export function onFaces(repaint: () => void): () => void {
  let live = true;
  const go = () => {
    if (live) repaint();
  };
  const stop = () => {
    live = false;
  };
  if (ready || typeof document === "undefined" || !document.fonts) return stop;
  // each face by its own name: next/font lists a local("Arial") stand-in after it, and on a device
  // without one (an Android phone) loading the whole list is refused, ours included
  const own = (["callout", "ui"] as const).map((f) => `800 40px ${family(f).split(",")[0]}`);
  if (own.every((f) => document.fonts.check(f))) {
    ready = true;
    return stop;
  }
  onCalloutFont(go);
  for (const f of own) if (!document.fonts.check(f)) document.fonts.load(f).then(go, () => {});
  return stop;
}

/** the same for a texture's canvas: `draw` it again when the faces come in, until it is disposed */
export function repaintOnFaces(t: Texture, draw: () => void) {
  const stop = onFaces(() => {
    draw();
    t.needsUpdate = true;
  });
  t.addEventListener("dispose", stop);
}
