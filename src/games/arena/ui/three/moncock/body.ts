/**
 * The two birds are solid: each is a handful of spheres (belly, chest, head, comb, tail) hung
 * on its rig, measured in world space after the poses are written. `separate()` pushes the roots
 * apart along the line between the fighters by exactly the deepest overlap, so bodies press
 * against each other in a clinch or on a big blow but never pass through; contact happens with
 * what reaches out (gloves, beak, wings, spurs), which carry no volume here.
 *
 * Pure per frame (a function of the two poses), so the show stays deterministic.
 */
import { Vector3, type Object3D } from "three";
import type { Rooster } from "./rooster";

/** [which bone, local x, y, z, radius] in the rig's model units (before the root's scale) */
type VolDef = ["torso" | "head" | "tail", number, number, number, number, /** scales with the comb */ boolean?];
const VOLS: VolDef[] = [
  // the body is lean (x 0.8, breast 1.1 forward in rooster.ts)
  ["torso", 0, 0.34, 0.08, 0.47],
  ["torso", 0, 0.7, 0.06, 0.38],
  // the face is drawn at FACE_SCALE (0.84) about the head pivot, lifted 0.05 (rooster.ts)
  ["head", 0, 0.05, 0.045, 0.25],
  ["head", 0, 0.28, 0.0, 0.11, true],
  ["tail", 0, 0.08, -0.14, 0.2],
];
export const VOL_N = VOLS.length;

export type Volumes = { at: Vector3[]; r: number[] };

export function newVolumes(): Volumes {
  return { at: VOLS.map(() => new Vector3()), r: VOLS.map(() => 0) };
}

const tmp = new Vector3();

/** measure a bird's volumes in world space (its matrices must be current) */
export function measure(b: Rooster, out: Volumes, comb = 1) {
  const s = b.root.scale.x;
  const bulk = Math.max(b.bulk.scale.x, b.bulk.scale.z);
  for (let i = 0; i < VOLS.length; i++) {
    const [bone, x, y, z, r, isComb] = VOLS[i];
    const o: Object3D = bone === "torso" ? b.torso : bone === "head" ? b.head : b.tail;
    out.at[i].set(x, y, z);
    o.localToWorld(out.at[i]);
    out.r[i] = r * s * (bone === "torso" ? bulk : 1) * (isComb ? Math.max(0.8, comb) : 1);
  }
}

/**
 * How far (m, ≥ 0) bird 1 must move along +x relative to bird 0 so no volume of one overlaps a
 * volume of the other, plus `skin` of clearance.
 */
export function pushNeeded(a: Volumes, b: Volumes, skin = 0.01): number {
  let need = 0;
  for (let i = 0; i < a.at.length; i++) {
    for (let j = 0; j < b.at.length; j++) {
      const R = a.r[i] + b.r[j] + skin;
      tmp.subVectors(b.at[j], a.at[i]);
      const lat = tmp.y * tmp.y + tmp.z * tmp.z;
      if (lat >= R * R) continue;
      // the x gap these two spheres need to just touch
      const s = Math.sqrt(R * R - lat) - tmp.x;
      if (s > need) need = s;
    }
  }
  return need;
}

/** the smallest surface gap between the two birds' volumes (m; negative = interpenetrating) */
export function minGap(a: Volumes, b: Volumes): number {
  let g = Infinity;
  for (let i = 0; i < a.at.length; i++) for (let j = 0; j < b.at.length; j++) g = Math.min(g, a.at[i].distanceTo(b.at[j]) - a.r[i] - b.r[j]);
  return g;
}
