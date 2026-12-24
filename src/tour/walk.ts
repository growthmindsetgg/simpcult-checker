/**
 * Walking: who may stand where, sliding along whatever is in the way, and finding a way round it.
 * Plain maths on the floor plan (plan.ts), shared by the visitor and by everyone who walks the
 * floor, so nobody ever goes through a table or a wall. Tested in walk.test.ts.
 */
import { AREAS, OBSTACLES, type Area, type Obstacle } from "./plan";

export type P = { x: number; z: number };

/** the visitor's shoulders, and a Monanimal's */
export const BODY_R = 0.36;

const isRound = (o: Obstacle): o is { id: string; x: number; z: number; r: number } => "r" in o;

function inArea(a: Area, x: number, z: number, r: number): boolean {
  const rx = a.open ? 0 : r;
  return x >= a.x0 + rx && x <= a.x1 - rx && z >= a.z0 + r && z <= a.z1 - r;
}

/** can someone of radius r stand here? */
export function free(x: number, z: number, r = BODY_R): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (!AREAS.some((a) => inArea(a, x, z, r))) return false;
  for (const o of OBSTACLES) {
    if (isRound(o)) {
      if ((x - o.x) ** 2 + (z - o.z) ** 2 < (o.r + r) ** 2 - 1e-6) return false;
    } else if (x > o.x0 - r + 1e-6 && x < o.x1 + r - 1e-6 && z > o.z0 - r + 1e-6 && z < o.z1 + r - 1e-6) return false;
  }
  return true;
}

/** pushes a point out of whatever it is in and back between the walls (one pass) */
function push(p: P, r: number): P {
  let { x, z } = p;
  for (const o of OBSTACLES) {
    if (isRound(o)) {
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + r;
      if (d < min) {
        // dead centre has no way out of its own: pick one
        const k = d > 1e-6 ? min / d : 0;
        x = k ? o.x + dx * k : o.x + min;
        z = k ? o.z + dz * k : o.z;
      }
    } else {
      const l = x - (o.x0 - r);
      const rr = o.x1 + r - x;
      const t = z - (o.z0 - r);
      const b = o.z1 + r - z;
      if (l > 0 && rr > 0 && t > 0 && b > 0) {
        const m = Math.min(l, rr, t, b);
        if (m === l) x = o.x0 - r;
        else if (m === rr) x = o.x1 + r;
        else if (m === t) z = o.z0 - r;
        else z = o.z1 + r;
      }
    }
  }
  if (AREAS.some((a) => inArea(a, x, z, r))) return { x, z };
  let best: P = { x, z };
  let bestD = Infinity;
  for (const a of AREAS) {
    const rx = a.open ? 0 : r;
    const cx = Math.min(a.x1 - rx, Math.max(a.x0 + rx, x));
    const cz = Math.min(a.z1 - r, Math.max(a.z0 + r, z));
    const d = (cx - x) ** 2 + (cz - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = { x: cx, z: cz };
    }
  }
  return best;
}

/** the nearest place to stand to a point anywhere (a tap on a wall, a far-off click) */
export function nearestFree(p: P, r = BODY_R): P | null {
  let q = p;
  for (let i = 0; i < 6; i++) {
    if (free(q.x, q.z, r)) return q;
    q = push(q, r);
  }
  // boxed in between two things: look round in widening rings
  for (let ring = 0.2; ring < 4; ring += 0.2)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = q.x + Math.cos(a) * ring;
      const z = q.z + Math.sin(a) * ring;
      if (free(x, z, r)) return { x, z };
    }
  return null;
}

/**
 * One step from `from` by (dx, dz): the whole step when it's clear, else as much of it as slides
 * along the wall or round the table. Always returns a free point when `from` is one. A long step
 * (a slow frame) is taken in short ones, so nobody jumps through a wall.
 */
export function step(from: P, dx: number, dz: number, r = BODY_R): P {
  const len = Math.hypot(dx, dz);
  if (!(len > 0) || !Number.isFinite(len)) return from;
  const n = Math.min(40, Math.ceil(len / 0.12));
  let p = from;
  for (let i = 0; i < n; i++) {
    const want = { x: p.x + dx / n, z: p.z + dz / n };
    if (free(want.x, want.z, r)) {
      p = want;
      continue;
    }
    const slid = push(push(want, r), r);
    // a push may land on the far side of a thin thing: only accept a nearby one
    if (free(slid.x, slid.z, r) && Math.hypot(slid.x - p.x, slid.z - p.z) < 0.3) p = slid;
    else if (free(want.x, p.z, r)) p = { x: want.x, z: p.z };
    else if (free(p.x, want.z, r)) p = { x: p.x, z: want.z };
    else break;
  }
  return p;
}

/** a straight walk from a to b with nothing in the way */
export function clear(a: P, b: P, r = BODY_R): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / 0.12));
  for (let i = 0; i <= n; i++) if (!free(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n, r)) return false;
  return true;
}

/* ── finding a way: A* on a coarse grid, then the corners cut ─────────────────────────── */

const CELL = 0.35;
const X0 = Math.min(...AREAS.map((a) => a.x0));
const Z0 = Math.min(...AREAS.map((a) => a.z0));
const NX = Math.ceil((Math.max(...AREAS.map((a) => a.x1)) - X0) / CELL) + 1;
const NZ = Math.ceil((Math.max(...AREAS.map((a) => a.z1)) - Z0) / CELL) + 1;
/** one mask per body size, made on first use: the plan never changes */
const masks = new Map<number, Uint8Array>();
function mask(r: number): Uint8Array {
  let m = masks.get(r);
  if (!m) {
    m = new Uint8Array(NX * NZ);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) m[j * NX + i] = free(X0 + i * CELL, Z0 + j * CELL, r) ? 1 : 0;
    masks.set(r, m);
  }
  return m;
}

function nearestCell(m: Uint8Array, p: P, r: number): number {
  const ci = Math.round((p.x - X0) / CELL);
  const cj = Math.round((p.z - Z0) / CELL);
  let best = -1;
  let bestD = Infinity;
  for (let ring = 0; ring < 5 && best < 0; ring++)
    for (let j = cj - ring; j <= cj + ring; j++)
      for (let i = ci - ring; i <= ci + ring; i++) {
        if (i < 0 || j < 0 || i >= NX || j >= NZ || !m[j * NX + i]) continue;
        const q = { x: X0 + i * CELL, z: Z0 + j * CELL };
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        // the first cell must be reachable from where they stand, not just near it
        if (d < bestD && (ring === 0 || clear(p, q, r))) {
          bestD = d;
          best = j * NX + i;
        }
      }
  return best;
}

/** the corners of a walk from a to b (b, or the nearest place to it, last); null when there's no way */
export function route(a: P, b: P, r = BODY_R): P[] | null {
  const to = nearestFree(b, r);
  const from = nearestFree(a, r);
  if (!to || !from) return null;
  if (clear(from, to, r)) return [to];
  const m = mask(r);
  const start = nearestCell(m, from, r);
  const goal = nearestCell(m, to, r);
  if (start < 0 || goal < 0) return null;
  const g = new Float32Array(NX * NZ).fill(Infinity);
  const came = new Int32Array(NX * NZ).fill(-1);
  const closed = new Uint8Array(NX * NZ);
  const gi = goal % NX;
  const gj = (goal / NX) | 0;
  const h = (c: number) => {
    const di = Math.abs((c % NX) - gi);
    const dj = Math.abs(((c / NX) | 0) - gj);
    return Math.max(di, dj) + 0.4142 * Math.min(di, dj);
  };
  // a binary heap of [f, cell]
  const heap: [number, number][] = [[h(start), start]];
  g[start] = 0;
  while (heap.length) {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = last;
    }
    const cur = top[1];
    if (closed[cur]) continue;
    closed[cur] = 1;
    if (cur === goal) break;
    const ci = cur % NX;
    const cj = (cur / NX) | 0;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= NX || j >= NZ) continue;
        const c = j * NX + i;
        if (!m[c] || closed[c]) continue;
        // no squeezing diagonally between two blocked cells
        if (di && dj && (!m[cj * NX + i] || !m[j * NX + ci])) continue;
        const ng = g[cur] + (di && dj ? 1.4142 : 1);
        if (ng >= g[c]) continue;
        g[c] = ng;
        came[c] = cur;
        let k = heap.push([ng + h(c), c]) - 1;
        while (k > 0) {
          const up = (k - 1) >> 1;
          if (heap[up][0] <= heap[k][0]) break;
          [heap[up], heap[k]] = [heap[k], heap[up]];
          k = up;
        }
      }
  }
  if (goal !== start && came[goal] < 0) return null;
  const pts: P[] = [to];
  for (let c = goal; c >= 0; c = came[c]) pts.push({ x: X0 + (c % NX) * CELL, z: Z0 + ((c / NX) | 0) * CELL });
  pts.push(from);
  pts.reverse();
  // cut the corners: from each point go straight to the farthest one in sight
  const out: P[] = [];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clear(pts[i], pts[j], r)) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

/** length of a walk from `a` through `pts` */
export function lengthOf(a: P, pts: readonly P[]): number {
  let l = 0;
  let p = a;
  for (const q of pts) {
    l += Math.hypot(q.x - p.x, q.z - p.z);
    p = q;
  }
  return l;
}

/** the point `d` metres along a walk from `a` through `pts` (its end past the end) */
export function along(a: P, pts: readonly P[], d: number): P {
  let p = a;
  for (const q of pts) {
    const l = Math.hypot(q.x - p.x, q.z - p.z);
    if (d <= l) return l > 0 ? { x: p.x + ((q.x - p.x) * d) / l, z: p.z + ((q.z - p.z) * d) / l } : q;
    d -= l;
    p = q;
  }
  return p;
}

/** the short way round from angle a to b, in (-π, π] */
export function turn(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}
