/**
 * What the page and the 3D rooms tell each other: which stop, what is open, what the pointer is on,
 * the last reaction. A plain external store, so the 3D side can read it every frame without React
 * and the page only redraws when something it shows has changed.
 */
import { useSyncExternalStore } from "react";
import type { Reaction } from "./hours";
import type { StopId } from "./plan";

/** what a click opens: a card, a door to a game, the ATM, what the big screen says */
export type Open = { kind: "thing"; id: string } | { kind: "place"; id: string } | { kind: "atm" } | { kind: "screen" } | { kind: "leave" };

export type TourState = {
  /** a stop of the guided tour, or null while walking about freely */
  stop: StopId | null;
  /** the last stop there was: where "next" and "back to the tour" carry on from after a walk */
  last: StopId;
  open: Open | null;
  /** the thing under the pointer, or under a button that has the focus: the room lights it up */
  hover: string | null;
  ready: boolean;
  /** which slide the ecosystem board shows */
  slide: number;
};

const initial: TourState = { stop: "floor", last: "floor", open: null, hover: null, ready: false, slide: 0 };
let state: TourState = initial;
const subs = new Set<() => void>();

export const tour = {
  get: () => state,
  set(next: Partial<TourState>) {
    let changed = false;
    for (const k of Object.keys(next) as (keyof TourState)[]) if (state[k] !== next[k]) changed = true;
    if (!changed) return;
    state = { ...state, ...next };
    for (const s of subs) s();
  },
  reset: () => {
    state = initial;
    for (const s of subs) s();
  },
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
};
export function useTour<T>(pick: (s: TourState) => T): T {
  return useSyncExternalStore(
    tour.subscribe,
    () => pick(state),
    () => pick(initial),
  );
}

/** the board's other slide */
export const turnBoard = () => tour.set({ slide: (state.slide + 1) % 2 });

/* one-off messages to the room (nothing to keep) */
type Msg = { kind: "go"; stop: StopId } | { kind: "react"; emoji: Reaction } | { kind: "poke"; who: "crew" | "mon"; i: number };
const ears = new Set<(m: Msg) => void>();
export const say = (m: Msg) => ears.forEach((f) => f(m));
export function hear(fn: (m: Msg) => void) {
  ears.add(fn);
  return () => void ears.delete(fn);
}

/** to a stop of the guided tour, from a button, a key or a doorway's sign */
export function goTo(stop: StopId) {
  tour.set({ stop, last: stop });
  say({ kind: "go", stop });
  keepStop(stop);
}
/** the stop in the address (none for the first): Back from a game, a reload and a shared link land there */
function keepStop(stop: StopId) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if ((url.searchParams.get("at") ?? "floor") === stop) return;
  if (stop === "floor") url.searchParams.delete("at");
  else url.searchParams.set("at", stop);
  // null, not the current state: Next then takes the new address over (docs: native history)
  window.history.replaceState(null, "", url);
}
