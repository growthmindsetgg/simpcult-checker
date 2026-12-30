/**
 * The casino's floor plan, in metres: +x right, +z toward the street, y up, the floor at y 0. One
 * file, plain numbers and no three.js, because four things have to agree on it: the builder
 * (world/), the walk and its collisions (walk.ts), the little map, and the tests.
 *
 *            z -8  ┌─────────┬──── screen ────┬────────┐
 *                  │ office  │ ATM      slots │ museum │
 *                  │ ▢ ▢     ╎   arena  wheel ╎  cards │
 *                  │ ▢ ▢     ╎                ╎        │
 *            z +1  └─────────┤ board  21   NFT├────────┘
 *            z +8            └─── window ─ door┘
 *                              the drop, and the offices in the towers across
 */

export type Rect = { x0: number; x1: number; z0: number; z1: number };
export type RoomId = "hall" | "office" | "museum";

export const HALL = { x0: -11, x1: 11, z0: -8, z1: 8, h: 5.2 } as const;
export const OFFICE = { x0: -21, x1: -11.3, z0: -8, z1: 1, h: 3.7 } as const;
export const MUSEUM = { x0: 11.3, x1: 19.2, z0: -8, z1: 0.6, h: 4.3 } as const;

/** the big front window, floor to ceiling nearly, in the wall at z = HALL.z1 */
export const WINDOW = { x0: -6.8, x1: 6.8, y0: 0.14, y1: 4.35 } as const;
/** the lift door beside it (it stays shut: the way out is the Leave button) */
export const STREET_DOOR = { x0: 8.1, x1: 10.1, h: 2.9 } as const;
/** the office's glass front with its closed gate, and the museum's doorway */
export const OFFICE_WAY = { z0: -6.4, z1: -1.4, h: 3.1 } as const;
export const MUSEUM_WAY = { z0: -5.2, z1: -2.2, h: 3.1 } as const;

/** the two offices in the towers across the way: how far off, how wide, and how high they reach above our floor */
export const STREET = {
  z: 18.5,
  monad: { x: -6.6, w: 9.4, h: 13 },
  category: { x: 6.6, w: 9.4, h: 11 },
} as const;

/* ── where one can stand ─────────────────────────────────────────────────────────────── */

/** `open` marks a doorway: its rectangle reaches into both rooms, so its two short ends aren't walls */
export type Area = Rect & { room: RoomId; open?: true };
/** the office has no way in for anyone in the hall: it is glass and a closed gate */
export const AREAS: readonly Area[] = [
  { room: "hall", x0: HALL.x0, x1: HALL.x1, z0: HALL.z0, z1: HALL.z1 },
  { room: "office", x0: OFFICE.x0, x1: OFFICE.x1, z0: OFFICE.z0, z1: OFFICE.z1 },
  { room: "museum", x0: MUSEUM.x0, x1: MUSEUM.x1, z0: MUSEUM.z0, z1: MUSEUM.z1 },
  { room: "museum", open: true, x0: HALL.x1 - 0.8, x1: MUSEUM.x0 + 0.8, z0: MUSEUM_WAY.z0, z1: MUSEUM_WAY.z1 },
];

export type Obstacle = ({ x: number; z: number; r: number } | Rect) & { id: string };

/** the props' places on the floor */
export const AT = {
  arena: { x: -4.1, z: -2.7, r: 1.75 },
  roulette: { x: 4.1, z: -2.6, r: 1.45 },
  table21: { x: 3.5, z: 2.7, r: 1.2 },
  /** the Monanimals' play rug: nothing solid on it */
  rug: { x: -3.6, z: 2.9, r: 2 },
  slots: { x: 7.9, z: -7.35, n: 4, gap: 1.12 },
  atm: { x: -8.4, z: -7.45 },
  screen: { x: 0, y: 2.85, z: -7.9, w: 6.4, h: 3.6 },
  board: { x: -10.93, y: 2.55, z: 3.85, w: 6.6, h: 3.3 },
  gallery: { x: 10.93, y: 2.4, z: 3.2, w: 8.4 },
} as const;

/** the office's desks: whoever sits there faces -x, so a visitor in the doorway sees every screen */
export const DESKS: readonly { x: number; z: number }[] = [
  { x: -14.9, z: -6.3 },
  { x: -14.9, z: -3.6 },
  { x: -14.9, z: -0.9 },
  { x: -18.4, z: -6.3 },
  { x: -18.4, z: -3.6 },
  { x: -18.4, z: -0.9 },
];
/** a free patch of the office floor to dance on */
export const DANCE = { x: -12.6, z: -3.9 } as const;

/** the museum's plinths: an arc open to the doorway */
export const ARC = { x: 13.6, z: -3.7, r: 3.9, from: -1.22, to: 1.22 } as const;
export function plinth(i: number, n: number) {
  const a = n < 2 ? 0 : ARC.from + ((ARC.to - ARC.from) * i) / (n - 1);
  return { x: ARC.x + Math.cos(a) * ARC.r, z: ARC.z + Math.sin(a) * ARC.r, a };
}
export const PLINTHS = 8;
/** the brass posts of the museum's rope: inside the arc, between one plinth and the next */
export function ropePosts(): { x: number; z: number }[] {
  return Array.from({ length: PLINTHS - 1 }, (_, i) => {
    const a = ARC.from + ((ARC.to - ARC.from) * (i + 0.5)) / (PLINTHS - 1);
    return { x: ARC.x + Math.cos(a) * (ARC.r - 0.75), z: ARC.z + Math.sin(a) * (ARC.r - 0.75) };
  });
}

export const OBSTACLES: readonly Obstacle[] = [
  { id: "arena", ...AT.arena },
  { id: "roulette", ...AT.roulette },
  { id: "table21", ...AT.table21 },
  { id: "slots", x0: AT.slots.x - 2.35, x1: AT.slots.x + 2.35, z0: -8, z1: -6.05 },
  { id: "atm", x0: AT.atm.x - 0.85, x1: AT.atm.x + 0.85, z0: -8, z1: -6.85 },
  { id: "dais", x0: -3.7, x1: 3.7, z0: -8, z1: -7.05 },
  { id: "plant-a", x: -10.35, z: 7.35, r: 0.42 },
  { id: "plant-b", x: 7.35, z: 7.4, r: 0.42 },
  { id: "plant-c", x: 10.4, z: -1.5, r: 0.38 },
  { id: "plant-d", x: -10.4, z: -0.55, r: 0.38 },
  ...DESKS.map((d, i) => ({ id: `desk-${i}`, x0: d.x - 0.42, x1: d.x + 1.12, z0: d.z - 0.82, z1: d.z + 0.82 })),
  { id: "sofa", x0: -21, x1: -20.05, z0: -5.2, z1: -2.4 },
  ...Array.from({ length: PLINTHS }, (_, i) => ({ id: `plinth-${i}`, x: plinth(i, PLINTHS).x, z: plinth(i, PLINTHS).z, r: 0.44 })),
  ...ropePosts().map((p, i) => ({ id: `rope-${i}`, ...p, r: 0.2 })),
];

/* ── the guided tour ─────────────────────────────────────────────────────────────────── */

export type StopId = "floor" | "window" | "monanimals" | "tables" | "arena" | "slots" | "screen" | "atm" | "office" | "board" | "gallery" | "museum";

export type Stop = {
  id: StopId;
  title: string;
  /** one plain sentence for the card under the picture */
  text: string;
  /** where the visitor stands, and what they look at */
  x: number;
  z: number;
  look: readonly [number, number, number];
  /** metres across that must stay in the picture at the thing looked at (narrow screens zoom out to it) */
  fit: number;
};

export const STOPS: readonly Stop[] = [
  { id: "floor", title: "The casino floor", text: "Tables on the right, the arena on the left, the big screen at the back.", x: 0, z: 6.9, look: [0, 1.75, -4], fit: 9 },
  { id: "window", title: "The front window", text: "High up in our tower: the Monad and Category Labs offices across the way.", x: 0, z: 1.7, look: [0, 2.2, 18], fit: 20.5 },
  { id: "monanimals", title: "Monanimals", text: "Molandak, Chog and Moyaki have the rug and the ball.", x: -0.2, z: 5.7, look: [-3.6, 0.35, 2.6], fit: 4.2 },
  { id: "tables", title: "Roulette and 21", text: "Both tables run on points, never on money.", x: -1.5, z: 0.5, look: [3.6, 0.75, 0.1], fit: 7.6 },
  { id: "arena", title: "The live arena", text: "Chog Fight, Moncock Fight and the Molandak Derby, on every hour.", x: -0.7, z: 0.4, look: [-4.2, 0.95, -2.9], fit: 4.2 },
  { id: "slots", title: "Slot machines", text: "The Simp Machine, four in a row, under our own wall art.", x: 7.2, z: -1.2, look: [8.05, 2.1, -7.6], fit: 5.2 },
  { id: "screen", title: "The big screen", text: "This site’s newest build, today on Monad, and who leads on points.", x: 0, z: -1.1, look: [0, 2.6, -8], fit: 6.6 },
  { id: "atm", title: "The Dirol ATM", text: "Swap USDC or AUSD to MON right here, or buy sPoints.", x: -7.6, z: -4, look: [-8.4, 1.45, -7.4], fit: 2.3 },
  { id: "office", title: "The office", text: "Where the crew keeps the site running. Look in through the glass.", x: -8.2, z: -3.9, look: [-14.5, 1.3, -3.9], fit: 5.4 },
  { id: "board", title: "Built on Monad", text: "Projects on Monad. Pick a name to see where it leads.", x: -6, z: 3.85, look: [-11, 2.45, 3.85], fit: 6.9 },
  { id: "gallery", title: "The NFT wall", text: "Collections that live on Monad.", x: 5.9, z: 3.5, look: [11, 2.35, 3.3], fit: 7.6 },
  { id: "museum", title: "Monad Museum", text: "The first Monad Cards on the chain. Tap one to bring it up close.", x: 12.1, z: -3.7, look: [17.4, 1.55, -3.7], fit: 5.2 },
];
export const stopIndex = (id: StopId) => STOPS.findIndex((s) => s.id === id);

export function roomAt(x: number): RoomId {
  return x < HALL.x0 - 0.15 ? "office" : x > HALL.x1 + 0.15 ? "museum" : "hall";
}

/* ── the little map ──────────────────────────────────────────────────────────────────── */

/** css pixels to a metre, and the metres at the map's top left corner */
export const MAP = { k: 5.7, x0: -21.6, z0: -8.6, w: 41.4, d: 17.2 } as const;
/** where a stop's dot goes: at the thing itself, since several stops are looked at from the same spot */
export const PIN: Readonly<Record<StopId, readonly [number, number]>> = {
  floor: [0.6, 3.6],
  window: [0, 7.6],
  monanimals: [-3.9, 2.9],
  tables: [4.6, 0.6],
  arena: [-3.6, -2.6],
  slots: [7.9, -6.4],
  screen: [0.4, -7.2],
  atm: [-7.9, -6.9],
  office: [-16.3, -3.6],
  board: [-9.6, 3.9],
  gallery: [9.6, 3.4],
  museum: [15.3, -3.7],
};
