/**
 * The spectators' tees (v0.6): everyone in the three crowds (Chog arena, Moncock pit, Derby
 * stands; crowd.ts is shared) wears a tee printed MONAD, CHOG, SIMP CULT, CRASHMARKET or NAD.FUN.
 *
 * One small print atlas (TEE_ATLAS: 4 × 2 cells of 128 px, 512 × 256, shared by every crowd and
 * refcounted) holds the eight tees: each cell is the whole chest of one tee, its background the
 * tee's colour, so the shader can drop the cell straight onto the torso front and the rest of the
 * shirt (the same colour, via the instance's cloth colour) meets it without a seam. Prints come
 * from src/lib/brand/marks.ts (the MONAD badge is the placeholder mark until the official logo is
 * added there; partner names are text prints), so a new official mark flows through here.
 *
 * Long names are stacked on two lines (CRASH / MARKET, NAD. / FUN) and every print fills the chest:
 * at stand distance a chest is 20-40 px on screen, so the colour and the shape carry it and the
 * words read in the closer shots.
 *
 * The seat → tee draw is a pure function of the crowd's seed (its own PRNG stream, so the seats'
 * species, flags, phones and reaction thresholds are exactly what they were before v0.6).
 */
import { BRAND, HEART_PATH, drawMonadMark, drawTextPrint } from "@/lib/brand/marks";

export type TeeBrand = "monad" | "chog" | "simp" | "crashmarket" | "nadfun";

/** one tee in the atlas: what it says, its colour (the shirt) and its share of the crowd */
export type TeeCell = { brand: TeeBrand; tee: string; weight: number };

/**
 * The eight tees, in atlas order (cell k: column k % 4, row k / 4 from the top). Each brand has
 * a 20% share; MONAD, CHOG and SIMP CULT come on a dark and a light shirt so the stands are not a
 * uniform. Shirt colours for Crashmarket and Nad.fun are house placeholders (no brand colours in
 * the repo yet).
 */
export const TEE_CELLS: readonly TeeCell[] = [
  { brand: "monad", tee: "#1c1238", weight: 0.11 },
  { brand: "monad", tee: "#e9e5f0", weight: 0.09 },
  { brand: "chog", tee: "#5b3ea6", weight: 0.12 },
  { brand: "chog", tee: "#17131c", weight: 0.08 },
  { brand: "simp", tee: "#18101c", weight: 0.12 },
  { brand: "simp", tee: "#e0418e", weight: 0.08 },
  { brand: "crashmarket", tee: "#b8282d", weight: 0.2 },
  { brand: "nadfun", tee: "#1f8f7a", weight: 0.2 },
];

/** the share of a crowd in a printed tee (the rest keep their own dark clothes); 1 = everyone */
export const TEE_SHARE = 1;
/** the per-seat shade on the shirt colour (lighting variety; the print is shaded the same) */
export const TEE_SHADE: readonly [number, number] = [0.82, 1.08];
/** the atlas: columns, rows and the cell size (px) */
export const TEE_ATLAS = { cols: 4, rows: 2, cell: 128 } as const;
/**
 * The print's box on the figure's chest, in the figure's rest-pose space (crowd.ts: torso
 * 0.44-0.76 high, ±0.122 wide at the shoulders, arms hanging at x ±0.14): x0, width, y0, height.
 */
export const TEE_BOX = { x0: -0.105, w: 0.21, y0: 0.53, h: 0.2 } as const;
/** a salt for the tee PRNG stream (kept apart from the seat stream) */
const TEE_SALT = 0x7e3a11;

/** mulberry32 (the same generator as crowd.ts's prng) */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** a cell from a uniform draw u ∈ [0, 1), by weight */
export function pickTee(u: number): number {
  const total = TEE_CELLS.reduce((s, c) => s + c.weight, 0);
  let x = u * total;
  for (let k = 0; k < TEE_CELLS.length; k++) {
    x -= TEE_CELLS[k].weight;
    if (x < 0) return k;
  }
  return TEE_CELLS.length - 1;
}

/**
 * Who wears what: for each of `n` seats, the atlas cell (−1: own clothes) and the shirt's shade.
 * Pure in (seed, n, share).
 */
export function teeSeats(seed: number, n: number, share = TEE_SHARE): { cell: Int8Array; shade: Float32Array } {
  const rnd = seeded((seed ^ TEE_SALT) >>> 0);
  const cell = new Int8Array(n);
  const shade = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const wear = rnd() < share;
    const k = pickTee(rnd());
    const s = TEE_SHADE[0] + rnd() * (TEE_SHADE[1] - TEE_SHADE[0]);
    cell[i] = wear ? k : -1;
    shade[i] = s;
  }
  return { cell, shade };
}

/* ── the atlas (client only: painted on a canvas the first time a crowd is built) ─────────── */

type Ctx = CanvasRenderingContext2D;

function heart(ctx: Ctx, cx: number, cy: number, w: number, fill: string) {
  const s = w / 16;
  ctx.save();
  ctx.translate(cx - w / 2, cy - (14 * s) / 2);
  ctx.scale(s, s);
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(HEART_PATH));
  ctx.restore();
}

/** paint one tee's chest into the cell at (x, y), size c */
function paintCell(ctx: Ctx, k: number, x: number, y: number, c: number) {
  const { brand, tee } = TEE_CELLS[k];
  ctx.fillStyle = tee;
  ctx.fillRect(x, y, c, c);
  const u = c / 128;
  switch (brand) {
    case "monad":
      // the placeholder badge (official logo later, in marks.ts), as big as the chest takes
      drawMonadMark(ctx, x + 8 * u, y + 36 * u, 112 * u, 56 * u);
      break;
    case "chog":
      drawTextPrint(ctx, "CHOG", x + 4 * u, y + 22 * u, 120 * u, 84 * u, k === 3 ? "#a68bff" : "#ffffff", 900);
      break;
    case "simp": {
      // the house heart, big, over the name
      const pink = k === 5;
      heart(ctx, x + c / 2, y + 48 * u, 64 * u, pink ? "#ffffff" : BRAND.simpPink);
      drawTextPrint(ctx, "SIMP CULT", x + 4 * u, y + 86 * u, 120 * u, 34 * u, pink ? BRAND.simpInk : "#ffffff", 900);
      break;
    }
    case "crashmarket":
      drawTextPrint(ctx, "CRASH", x + 4 * u, y + 16 * u, 120 * u, 48 * u, "#ffffff", 900);
      drawTextPrint(ctx, "MARKET", x + 4 * u, y + 64 * u, 120 * u, 48 * u, "#ffffff", 900);
      break;
    case "nadfun":
      // the dot rides on NAD: a leading ".FUN" reads as "JUN" at stand distance
      drawTextPrint(ctx, "NAD.", x + 4 * u, y + 14 * u, 120 * u, 54 * u, "#ffffff", 900);
      drawTextPrint(ctx, "FUN", x + 4 * u, y + 66 * u, 120 * u, 54 * u, "#ffffff", 900);
      break;
  }
}

/** paint the whole atlas onto a fresh canvas (512 × 256 at the default cell) */
export function paintTeeAtlas(): HTMLCanvasElement {
  const { cols, rows, cell } = TEE_ATLAS;
  const c = document.createElement("canvas");
  c.width = cols * cell;
  c.height = rows * cell;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("crowd: no 2d canvas for the tees");
  for (let k = 0; k < TEE_CELLS.length; k++) paintCell(ctx, k, (k % cols) * cell, Math.floor(k / cols) * cell, cell);
  return c;
}
