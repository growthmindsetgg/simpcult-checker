/**
 * The home page's 3D room as a way round the casino: which places there are, and how to move between
 * them without a jolt. Plain numbers and words, no three.js and no DOM, so the page's own parts can
 * use it too. The drag itself is in orbit.ts. Tested in glide.test.ts.
 */
import { slot } from "./orbit";

export type SightId = "slots" | "floor" | "roulette" | "table21" | "arena" | "screen" | "atm" | "office" | "board" | "monanimals" | "window" | "gallery" | "museum";

export type Sight = {
  id: SightId;
  /** its short name in the row under the picture */
  name: string;
  /** what it is called on the plate that says where you are */
  title: string;
  /** what a click does, and where it goes */
  action: string;
  href: string;
};

/**
 * In the order they come by when the view turns to the right, once round and back to the machines:
 * the row of names reads the same way the room does.
 */
export const SIGHTS: readonly Sight[] = [
  { id: "slots", name: "Slots", title: "Slot machines", action: "Play the slot", href: "/games/slot" },
  { id: "roulette", name: "Roulette", title: "Roulette", action: "Play roulette", href: "/games/roulette" },
  { id: "museum", name: "Museum", title: "Monad Museum", action: "See the first cards", href: "/tour?at=museum" },
  { id: "gallery", name: "NFT wall", title: "The NFT wall", action: "See the collections", href: "/tour?at=gallery" },
  { id: "table21", name: "21", title: "The 21 table", action: "Play 21", href: "/games/blackjack" },
  { id: "window", name: "Window", title: "The front window", action: "See who is across the way", href: "/tour?at=window" },
  { id: "monanimals", name: "Monanimals", title: "Monanimals", action: "Go and meet them", href: "/tour?at=monanimals" },
  { id: "board", name: "Apps", title: "Built on Monad", action: "See the projects", href: "/tour?at=board" },
  { id: "office", name: "Office", title: "The office", action: "Look in on the crew", href: "/tour?at=office" },
  { id: "atm", name: "ATM and sPoints", title: "The Dirol ATM", action: "Open the ATM", href: "/atm" },
  { id: "arena", name: "Arena", title: "The live arena", action: "Go to the arena", href: "/games/live" },
  { id: "screen", name: "News", title: "The big screen", action: "See today on Monad", href: "/tour?at=screen" },
  { id: "floor", name: "Floor", title: "The casino floor", action: "Walk the casino", href: "/tour" },
];
/** where it starts: at the machines, as the page itself does */
export const HOME: SightId = "slots";
export const sight = (id: SightId) => SIGHTS.find((s) => s.id === id)!;
/** its number on the ring, and the place at a number */
export const placeOf = (id: SightId) => SIGHTS.findIndex((s) => s.id === id);
export const sightOn = (u: number) => SIGHTS[slot(Math.round(u))];

/* ── how to move ─────────────────────────────────────────────────────────────────────── */

/**
 * A critically damped spring: from x at speed v toward `to`, never past it, about `time` seconds
 * behind and never faster than `max`. The speed carries over when `to` changes, so a change of mind
 * halfway bends the trip instead of breaking it. `loose`: a `to` that turns round and comes back is
 * met softly, a hair too far, instead of at a dead stop.
 */
export function damp(x: number, v: number, to: number, time: number, max: number, dt: number, loose = false): [x: number, v: number] {
  if (!(dt > 0)) return [x, v];
  const w = 2 / Math.max(1e-4, time);
  const k = w * dt;
  const e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const far = max * time;
  const d = Math.min(far, Math.max(-far, x - to));
  const goal = x - d;
  const c = (v + w * d) * dt;
  let out = goal + (d + c) * e;
  let speed = (v - w * c) * e;
  if (!loose && to - x > 0 === out > to) {
    out = to;
    speed = 0;
  }
  return [out, speed];
}
