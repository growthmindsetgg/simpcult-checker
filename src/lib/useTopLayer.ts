"use client";
import { useSyncExternalStore } from "react";

type FsDoc = Document & { webkitFullscreenElement?: Element | null };

const EVENTS = ["fullscreenchange", "webkitfullscreenchange"] as const;

function subscribe(cb: () => void) {
  for (const e of EVENTS) document.addEventListener(e, cb);
  return () => {
    for (const e of EVENTS) document.removeEventListener(e, cb);
  };
}
const here = (): Element => document.fullscreenElement ?? (document as FsDoc).webkitFullscreenElement ?? document.body;
const nowhere = () => null;

/**
 * Where a pop-up has to hang. While the browser shows one element full screen (a game's room) it
 * draws nothing outside it, so a dialog, a note or a win's fireworks go inside that element, and
 * otherwise in the page's body. null during SSR and hydration.
 */
export function useTopLayer(): Element | null {
  return useSyncExternalStore(subscribe, here, nowhere);
}
