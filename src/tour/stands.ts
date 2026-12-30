/**
 * Where the home page's camera stands for each place: mostly the tour's own stops, moved a little so
 * that the view turns steadily to the right from one to the next, once round the room (glide.ts has
 * the order). Keone's machine is not here: it is seen the way the home page opens (opening.ts).
 */
import type { SightId } from "./glide";
import { AT, STOPS, type StopId } from "./plan";
import type { Stand } from "./view";

/** the machine Keone sits at (0 to 3, from the left): the one with the most room to its right for the camera */
const KEONES = 0;
export const SEAT_X = AT.slots.x + (KEONES - (AT.slots.n - 1) / 2) * AT.slots.gap;

const stop = (id: StopId): Stand => STOPS.find((s) => s.id === id)!;
const OWN: Partial<Record<SightId, Stand>> = {
  // from the corner by the window: the tables, the arena and the big screen in one look
  floor: { x: 8.6, z: 6.8, look: [-1.5, 1.2, -5], fit: 13.5 },
  roulette: { x: 1.35, z: -0.4, look: [AT.roulette.x, 0.95, AT.roulette.z], fit: 4 },
  table21: { x: 1.2, z: 0.6, look: [AT.table21.x - 0.1, 0.95, AT.table21.z], fit: 3.6 },
  monanimals: { x: 0.3, z: 1.5, look: [-3.6, 0.35, 2.9], fit: 4.2 },
  screen: { x: 5.2, z: 0.2, look: [0, 2.5, -8], fit: 7.6 },
  atm: { x: -6, z: -4.3, look: [-8.4, 1.45, -7.4], fit: 2.5 },
  // a little air round the two walls of pictures
  board: { x: -6, z: 3, look: [-11, 2.45, 3.9], fit: 7.6 },
  gallery: { ...stop("gallery"), fit: 8.4 },
  // back and wide enough for the whole of the words on the gate
  office: { ...stop("office"), x: -6.6, fit: 7.2 },
};

export function standOf(id: SightId): Stand {
  return OWN[id] ?? stop(id as StopId);
}
