/**
 * What can be clicked in the rooms, and how a click finds it: plain boxes tested against the
 * pointer's ray, nearest first, with the walls in the way. Cheaper than testing the meshes (which
 * are poured together per room anyway), and easier to hit with a thumb.
 */
import { Vector3, type Ray } from "three";
import { AT, DESKS, HALL, MUSEUM_WAY, OFFICE_WAY, PLINTHS, STREET, STREET_DOOR, WINDOW, plinth, type StopId } from "../plan";
import { BOARD_COLS, BOARD_PAGE, BOARD_ROWS, ECOSYSTEM, FOUNDERS, GALLERY, MUSEUM_CARDS, OFFICES, PLACES } from "../data";
import type { Open } from "../store";
import { FRAME, frameAt } from "./build";
import { BOARD_HEAD, BOARD_PAD, GALLERY_ASPECT, boardCell } from "./textures";

/** what lights up: a frame on a wall (`ry` is the way it faces) or a ring on the floor */
export type Mark = { kind: "rect"; x: number; y: number; z: number; ry: number; w: number; h: number } | { kind: "ring"; x: number; z: number; r: number };
export type Spot = {
  id: string;
  label: string;
  /** what a click does, in two or three words */
  hint: string;
  act: { open: Open } | { go: StopId } | { turn: true } | { poke: number; who: "crew" | "mon" } | { leave: true };
  /** x0 y0 z0 x1 y1 z1 */
  box: number[];
  mark: Mark;
};

const HP = Math.PI / 2;
const thing = (id: string): Spot["act"] => ({ open: { kind: "thing", id } });
const around = (x: number, y: number, z: number, w: number, h: number, d: number) => [x - w / 2, y - h / 2, z - d / 2, x + w / 2, y + h / 2, z + d / 2];
const place = (id: string) => PLACES.find((p) => p.id === id)!;

/** the ones that never move */
export function stillSpots(): Spot[] {
  const list: Spot[] = [];
  const add = (s: Spot) => list.push(s);

  OFFICES.forEach((o, i) => {
    const b = i ? STREET.category : STREET.monad;
    add({
      id: o.id,
      label: o.name,
      hint: "Website and X",
      act: thing(o.id),
      box: [b.x - b.w / 2, -2, STREET.z - 1.2, b.x + b.w / 2, b.h, STREET.z + 1],
      mark: { kind: "rect", x: b.x, y: 2.25, z: STREET.z - 0.62, ry: Math.PI, w: b.w - 0.1, h: 3.4 },
    });
  });

  const g = AT.gallery;
  GALLERY.forEach((t, i) => {
    const { y, z } = frameAt(i);
    const h = FRAME * GALLERY_ASPECT;
    add({ id: t.id, label: t.name, hint: "See the collection", act: thing(t.id), box: around(g.x, y, z, 0.3, h + 0.1, FRAME + 0.1), mark: { kind: "rect", x: g.x - 0.09, y, z, ry: -HP, w: FRAME + 0.16, h: h + 0.16 } });
  });

  MUSEUM_CARDS.forEach((t, i) => {
    const p = plinth(i, PLINTHS);
    add({ id: t.id, label: t.name, hint: "About this card", act: thing(t.id), box: around(p.x, 1.05, p.z, 0.72, 2.25, 0.72), mark: { kind: "ring", x: p.x, z: p.z, r: 0.52 } });
  });

  const prop = (id: string, hint: string, box: number[], r: number, x: number, z: number) =>
    add({ id, label: place(id).name, hint, act: { open: { kind: "place", id } }, box, mark: { kind: "ring", x, z, r } });
  prop("arena", "Watch or play", around(AT.arena.x, 0.95, AT.arena.z, AT.arena.r * 1.9, 1.9, AT.arena.r * 1.9), AT.arena.r + 0.1, AT.arena.x, AT.arena.z);
  prop("roulette", "Play", around(AT.roulette.x, 0.65, AT.roulette.z, 2.7, 1.3, 1.9), AT.roulette.r + 0.08, AT.roulette.x, AT.roulette.z);
  prop("table21", "Play", around(AT.table21.x, 0.6, AT.table21.z, 2.3, 1.2, 1.9), AT.table21.r + 0.12, AT.table21.x, AT.table21.z);
  const s = AT.slots;
  const sw = s.n * s.gap;
  add({
    id: "slots",
    label: place("slots").name,
    hint: "Play",
    act: { open: { kind: "place", id: "slots" } },
    box: around(s.x, 1.1, s.z, sw, 2.3, 1),
    mark: { kind: "rect", x: s.x, y: 1.2, z: s.z + 0.5, ry: 0, w: sw + 0.1, h: 2.46 },
  });

  add({ id: "atm", label: "Dirol ATM", hint: "Swap to MON, or buy sPoints", act: { open: { kind: "atm" } }, box: around(AT.atm.x, 1.15, AT.atm.z, 1.2, 2.3, 0.9), mark: { kind: "rect", x: AT.atm.x, y: 1.2, z: AT.atm.z + 0.46, ry: 0, w: 1.3, h: 2.46 } });
  const c = AT.screen;
  add({ id: "screen", label: "The big screen", hint: "Read what's on it", act: { open: { kind: "screen" } }, box: around(c.x, c.y, c.z, c.w, c.h, 0.3), mark: { kind: "rect", x: c.x, y: c.y, z: c.z + 0.2, ry: 0, w: c.w + 0.34, h: c.h + 0.34 } });

  const way = (id: StopId, label: string, hint: string, x: number, w: { z0: number; z1: number; h: number }, ry: number) =>
    add({ id: `way-${id}`, label, hint, act: { go: id }, box: around(x, w.h + 0.45, (w.z0 + w.z1) / 2, 0.4, 0.8, w.z1 - w.z0), mark: { kind: "rect", x: x + Math.sin(ry) * 0.12, y: w.h + 0.42, z: (w.z0 + w.z1) / 2, ry, w: w.z1 - w.z0 + 0.2, h: 0.86 } });
  way("office", "The office", "Look in", HALL.x0, OFFICE_WAY, HP);
  way("museum", "Monad Museum", "Go in", HALL.x1, MUSEUM_WAY, -HP);

  const dx = (STREET_DOOR.x0 + STREET_DOOR.x1) / 2;
  const dw = STREET_DOOR.x1 - STREET_DOOR.x0;
  add({ id: "door", label: "The lift", hint: "Leave the casino", act: { leave: true }, box: around(dx, STREET_DOOR.h / 2, HALL.z1, dw, STREET_DOOR.h, 0.4), mark: { kind: "rect", x: dx, y: STREET_DOOR.h / 2 + 0.04, z: HALL.z1 - 0.16, ry: Math.PI, w: dw + 0.16, h: STREET_DOOR.h + 0.08 } });
  return list;
}

/** a founder, wherever they have got to */
export const founderSpot = (i: number): Spot => ({ id: FOUNDERS[i].id, label: FOUNDERS[i].name, hint: FOUNDERS[i].role, act: thing(FOUNDERS[i].id), box: [0, 0, 0, 0, 0, 0], mark: { kind: "ring", x: 0, z: 0, r: 0.42 } });
export const crewSpot = (i: number, label: string): Spot => ({ id: `crew-${i}`, label, hint: "Say hello", act: { poke: i, who: "crew" }, box: around(DESKS[i % DESKS.length].x, 0.8, DESKS[i % DESKS.length].z, 0.6, 1.6, 0.6), mark: { kind: "ring", x: 0, z: 0, r: 0.42 } });
export const monSpot = (i: number, label: string): Spot => ({ id: `mon-${i}`, label, hint: "Pet", act: { poke: i, who: "mon" }, box: [0, 0, 0, 0, 0, 0], mark: { kind: "ring", x: 0, z: 0, r: 0.5 } });
export function moveSpot(s: Spot, x: number, z: number, r: number, h: number, y = 0) {
  s.box[0] = x - r;
  s.box[1] = y;
  s.box[2] = z - r;
  s.box[3] = x + r;
  s.box[4] = y + h;
  s.box[5] = z + r;
  if (s.mark.kind === "ring") {
    s.mark.x = x;
    s.mark.z = z;
  }
}

/* ── the board: one picture, thirty cells ─────────────────────────────────────────────── */

const boardAt = AT.board;
const cellSpots: Spot[] = ECOSYSTEM.map((a, i) => {
  const cw = (1 - BOARD_PAD * 2) / BOARD_COLS;
  const ch = (1 - BOARD_HEAD - BOARD_PAD * 2) / BOARD_ROWS;
  const u = BOARD_PAD + cw * ((i % BOARD_COLS) + 0.5);
  const v = BOARD_HEAD + ch * (Math.floor((i % BOARD_PAGE) / BOARD_COLS) + 0.5);
  // the board hangs on the wall at -x: its left edge is toward +z
  const z = boardAt.z + boardAt.w / 2 - u * boardAt.w;
  const y = boardAt.y + boardAt.h / 2 - v * boardAt.h;
  return { id: a.id, label: a.name, hint: a.what, act: thing(a.id), box: around(boardAt.x, y, z, 0.2, ch * boardAt.h, cw * boardAt.w), mark: { kind: "rect", x: boardAt.x + 0.06, y, z, ry: HP, w: cw * boardAt.w, h: ch * boardAt.h } };
});
export const boardIndex = (id: string) => ECOSYSTEM.findIndex((a) => a.id === id);
/** the board's header turns it to the other slide */
const turnSpot: Spot = (() => {
  const h = BOARD_HEAD * boardAt.h;
  const y = boardAt.y + boardAt.h / 2 - h / 2;
  return { id: "board-turn", label: "Next slide", hint: "The other fifteen apps", act: { turn: true }, box: around(boardAt.x, y, boardAt.z, 0.2, h, boardAt.w), mark: { kind: "rect", x: boardAt.x + 0.06, y, z: boardAt.z, ry: HP, w: boardAt.w, h } };
})();

function boardHit(o: Vector3, d: Vector3): { t: number; spot: Spot } | null {
  if (d.x >= 0) return null;
  const t = (boardAt.x + 0.03 - o.x) / d.x;
  if (t <= 0) return null;
  const u = (boardAt.z + boardAt.w / 2 - (o.z + d.z * t)) / boardAt.w;
  const v = (boardAt.y + boardAt.h / 2 - (o.y + d.y * t)) / boardAt.h;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  if (v < BOARD_HEAD) return { t, spot: turnSpot };
  const i = boardCell(u, v);
  return i < 0 || !cellSpots[i] ? null : { t, spot: cellSpots[i] };
}

/* ── the ray ──────────────────────────────────────────────────────────────────────────── */

/** distance to a box along a ray, or -1 */
export function hitBox(o: Vector3, d: Vector3, b: readonly number[]): number {
  let near = 0;
  let far = Infinity;
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ds[k]) < 1e-8) {
      if (os[k] < b[k] || os[k] > b[k + 3]) return -1;
      continue;
    }
    const a = (b[k] - os[k]) / ds[k];
    const c = (b[k + 3] - os[k]) / ds[k];
    near = Math.max(near, Math.min(a, c));
    far = Math.min(far, Math.max(a, c));
    if (near > far) return -1;
  }
  return near;
}

/** how far one sees along a ray before a wall: the doorways and the window are open */
export function sight(o: Vector3, d: Vector3): number {
  let best = Infinity;
  const cross = (axis: "x" | "z", at: number, open: (a: number, y: number) => boolean) => {
    const t = (at - o[axis]) / d[axis];
    if (!(t > 0.01) || t >= best) return;
    const y = o.y + d.y * t;
    const a = axis === "x" ? o.z + d.z * t : o.x + d.x * t;
    if (!open(a, y)) best = t;
  };
  cross("x", HALL.x0 - 0.15, (z, y) => z > OFFICE_WAY.z0 && z < OFFICE_WAY.z1 && y < OFFICE_WAY.h);
  cross("x", HALL.x1 + 0.15, (z, y) => z > MUSEUM_WAY.z0 && z < MUSEUM_WAY.z1 && y < MUSEUM_WAY.h);
  // from the hall only the window looks out; the side rooms have a plain wall there
  cross("z", HALL.z1 + 0.05, (x, y) => x > WINDOW.x0 && x < WINDOW.x1 && y > WINDOW.y0 && y < WINDOW.y1);
  return best;
}

export type Hit = { spot: Spot } | { floor: { x: number; z: number } } | null;
/** what the pointer is on: the nearest thing in sight, else the floor */
export function pick(ray: Ray, spots: readonly Spot[]): Hit {
  const o = ray.origin;
  const d = ray.direction;
  // a hair past the wall: what hangs on it counts
  const max = sight(o, d) + 0.35;
  let best: { t: number; spot: Spot } | null = boardHit(o, d);
  if (best && best.t > max) best = null;
  for (const s of spots) {
    const t = hitBox(o, d, s.box);
    if (t >= 0 && t < max && (!best || t < best.t)) best = { t, spot: s };
  }
  if (best) return { spot: best.spot };
  if (d.y < -0.02) {
    const t = -o.y / d.y;
    if (t < max && t < 24) return { floor: { x: o.x + d.x * t, z: o.z + d.z * t } };
  }
  return null;
}
/** a spot by id, for a button on the page that points at it */
export const findSpot = (id: string, spots: readonly Spot[]): Spot | null => spots.find((s) => s.id === id) ?? cellSpots.find((s) => s.id === id) ?? (id === turnSpot.id ? turnSpot : null);
