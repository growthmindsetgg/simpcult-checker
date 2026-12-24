/**
 * What the parts of the home page's first screen tell each other about the 3D room behind it. The
 * page opens with Keone's own scene (casino/CasinoLazy.tsx), as it always has; a drag on the picture
 * or the "Simp" switch brings the room in, and going back to the start puts his scene back.
 *
 * `room` is a plain external store, for what the page has to redraw for. `hand` is what changes on
 * every move of a drag: read by the camera once a frame, and it redraws nothing.
 */
import { useSyncExternalStore } from "react";
import type { Tier } from "@/casino/quality";
import { nearest } from "@/tour/orbit";

/**
 * old: Keone's own scene (or the picture, in 2D). coming: the room is wanted, its code is on the way
 * and the old scene still up. making: the old scene stopped, its last picture held, the room being
 * built behind it. live: the room. closing: it fades out over the held picture. cleared: it is gone,
 * and the old scene may start again in a moment.
 */
export type Phase = "old" | "coming" | "making" | "live" | "closing" | "cleared";
type Room = {
  phase: Phase;
  /** the place the view is at, or on its way to (its number, see glide.ts) */
  at: number;
  /** the graphics chip gave up on the room: it isn't offered again on this visit */
  lost: boolean;
  /** its code did not arrive: said once, and it may be asked for again */
  failed: boolean;
};

const initial: Room = { phase: "old", at: 0, lost: false, failed: false };
let state = initial;
const subs = new Set<() => void>();

/** the room's code: three.js, the tour's rooms and what lies over them */
export const loadRoom = () => import("./HeroRoom");

/** something in front of the page takes the keys and the drags: a dialog, or the open menu */
export const busy = () => document.documentElement.dataset.menu === "open" || !!document.querySelector('[aria-modal="true"]:not([inert])');

export const hand = {
  /** where on the ring the view is wanted (orbit.ts), and where it is */
  u: 0,
  now: 0,
  held: false,
  /** the present wish is a name or a key: straight there, not along the ring */
  straight: false,
  /** the camera is on such a trip */
  trip: false,
  /** how far a drag pulls the picture aside and up or down, -1 to 1 */
  x: 0,
  y: 0,
  /** reduced motion: the last picture is held over the canvas, so the camera may jump */
  covered: false,
};

/** asked for while the last visit was still being tidied up */
let again = false;

export const room = {
  get: () => state,
  set(next: Partial<Room>) {
    const s = { ...state, ...next };
    if (s.phase === "old" && again) {
      again = false;
      s.phase = "coming";
    }
    if ((Object.keys(s) as (keyof Room)[]).every((k) => s[k] === state[k])) return;
    state = s;
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
  /** bring the room in; the view goes on to wherever `hand` wants it */
  open() {
    if (state.lost) hand.u = 0;
    else if (state.phase === "old") room.set({ phase: "coming", failed: false });
    else if (state.phase === "closing" || state.phase === "cleared") again = true;
  },
  /** the same, and straight to a place: `u` on the ring */
  enter(u: number) {
    hand.u = u;
    hand.straight = true;
    room.open();
  },
  /** back to the old scene, from wherever the view is */
  leave() {
    again = false;
    // the next drag starts from his machine again
    hand.u = 0;
    hand.straight = hand.held = false;
    if (state.phase === "coming" || state.phase === "making") room.set({ phase: state.phase === "making" ? "cleared" : "old", at: 0 });
    else if (state.phase === "live") room.set({ phase: "closing", at: 0 });
  },
  /** straight to place `n` */
  travel(n: number) {
    hand.u = nearest(n, Math.round(hand.trip ? hand.u : hand.now));
    hand.straight = true;
  },
};

export function useRoom<T>(pick: (s: Room) => T): T {
  return useSyncExternalStore(
    room.subscribe,
    () => pick(state),
    () => pick(initial),
  );
}

/** the devices that keep to Keone's scene and the still picture: the room is a big download and a lot to draw */
export function tooWeak(tier: Tier): boolean {
  if (tier.reason === "forced") return false;
  // it draws without a graphics chip, or was already too slow for the smaller scene
  if (tier.reason === "software-gl" || tier.reason === "runtime") return true;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return tier.lean || (memory !== undefined && memory <= 2) || (navigator.hardwareConcurrency || 8) <= 2;
}
