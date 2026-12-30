/**
 * The spectators' tees. Every crowd is dressed from a TeeSet, and no two designs in a set share a
 * layout: each has its own shirt colour, sleeves, collar trim and graphic (a big mark, stripes, a
 * number, an all-over print, a slogan, a split shirt ...), so the stands read as people who each
 * chose a shirt and not as one shirt with the word changed.
 *
 *   HOUSE_TEES  the Moncock pit: ten designs, two each for MONAD, CHOG, SIMP CULT, CRASHMARKET
 *               and NAD.FUN (a 20% share per brand)
 *   CHOG_TEES   the Chog arena: mostly SIMP CULT's own take on the crash chart shirt (six cuts of
 *               a line that climbs and falls off a cliff, 13% each), with one design each of MONAD,
 *               CHOG, CRASHMARKET and NAD.FUN from the house set between them
 *   DERBY_TEES  the Molandak Derby: ten designs, all Molandak, in the hedgehog's purples; the same
 *               atlas carries the props its fans hold (two flags, three signs)
 *
 * Each set paints one small atlas (5 columns of 192 × 256 cells), shared by every crowd that wears
 * the set and refcounted (crowd.ts). A cell is the whole torso of a shirt, collar to hem, so a
 * stripe or a pattern runs the full shirt, front and back; the sleeves and trim are flat colours
 * the shader paints (crowd.ts), which is what separates the designs when a chest is 15 px wide.
 * The house marks come from src/lib/brand/marks.ts; partner names are text prints.
 *
 * The seat → tee draw is a pure function of the crowd's seed (its own PRNG stream, so the seats'
 * species, flags, phones and reaction thresholds never depend on it).
 */
import { BRAND, HEART_PATH, drawMonadGlyph, drawMonadMark } from "@/lib/brand/marks";
import { DAK, drawDak, drawDakFace, printText, spinePattern, type Ctx2D } from "./dakArt";

export type TeeBrand = "monad" | "chog" | "simp" | "crashmarket" | "nadfun" | "molandak";

/** one design: whose it is, its name, the shirt, the sleeves, the collar and cuffs, its share of the crowd */
export type TeeCell = { brand: TeeBrand; design: string; tee: string; sleeve: string; trim: string; weight: number; paint: (p: Pen) => void };

/** what a design draws with: the cell is `w` × `h` with (0, 0) at its top left; the visible chest is about x 0.12-0.88 */
type Pen = { ctx: Ctx2D; w: number; h: number };

export type TeeSet = {
  id: "house" | "derby" | "chog";
  cells: readonly TeeCell[];
  /** the props after the tees, in atlas order (flags leave their ground clear: it shows the runner's colour) */
  props: readonly ((p: Pen) => void)[];
  atlas: { cols: number; rows: number; w: number; h: number };
};

const CELL = { cols: 5, w: 192, h: 256 } as const;
/** the per-seat shade on the shirt colour (lighting variety; the print is shaded the same) */
export const TEE_SHADE: readonly [number, number] = [0.82, 1.08];
/** the share of a crowd in a printed tee (the rest keep their own dark clothes); 1 = everyone */
export const TEE_SHARE = 1;
/**
 * The print's box on the figure's torso, in the figure's rest-pose space (crowd.ts: hem 0.44 to
 * shoulder 0.785, ±0.125 wide): x0, width, y0, height.
 */
export const TEE_BOX = { x0: -0.125, w: 0.25, y0: 0.44, h: 0.345 } as const;
/** a salt for the tee PRNG stream (kept apart from the seat stream) */
const TEE_SALT = 0x7e3a11;

/* ── brushes ───────────────────────────────────────────────────────────────────────────── */

const ground = ({ ctx, w, h }: Pen, c: string) => {
  ctx.fillStyle = c;
  ctx.fillRect(0, 0, w, h);
};
const bar = ({ ctx, w, h }: Pen, y0: number, y1: number, c: string) => {
  ctx.fillStyle = c;
  ctx.fillRect(0, y0 * h, w, (y1 - y0) * h);
};
const text = ({ ctx, w, h }: Pen, t: string, y: number, width: number, color: string, o: { stroke?: string; strokeW?: number; italic?: boolean; maxH?: number } = {}) =>
  printText(ctx, t, w / 2, y * h, width * w, { color, ...o, maxH: o.maxH ? o.maxH * h : undefined });
function heart(ctx: Ctx2D, cx: number, cy: number, w: number, fill: string, tilt = 0) {
  const s = w / 16;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.scale(s, s);
  ctx.translate(-8, -7);
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(HEART_PATH));
  ctx.restore();
}
function poly(ctx: Ctx2D, pts: readonly (readonly [number, number])[], fill: string) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/* ── the house set (Chog arena, Moncock pit) ───────────────────────────────────────────── */

/**
 * In atlas order (cell k: column k % 5, row k / 5 from the top), the brands together. Shirt colours
 * for Crashmarket and Nad.fun are house placeholders (no brand colours in the repo).
 */
export const TEE_CELLS: readonly TeeCell[] = [
  {
    // a white ringer: Monad's logomark as big as the chest, the word under it
    brand: "monad", design: "big logomark ringer", tee: "#efeaf8", sleeve: BRAND.monadPurple, trim: BRAND.monadPurple, weight: 0.1,
    paint: (p) => {
      drawMonadGlyph(p.ctx, 0.14 * p.w, 0.16 * p.h, 0.72 * p.w, 0.5 * p.h);
      text(p, "MONAD", 0.79, 0.68, BRAND.monadInk);
    },
  },
  {
    // a purple team jersey: a number front and back, white side panels
    brand: "monad", design: "number jersey", tee: "#5b41e8", sleeve: "#ffffff", trim: BRAND.monadInk, weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 0.12 * w, h);
      ctx.fillRect(0.88 * w, 0, 0.12 * w, h);
      drawMonadMark(ctx, 0.17 * w, 0.14 * h, 0.66 * w, 0.13 * h, { color: "#ffffff", glyph: "#ffffff", weight: 900 });
      text(p, "10", 0.6, 0.62, "#ffffff", { stroke: BRAND.monadInk, strokeW: 14 });
    },
  },
  {
    // a football shirt in violet and cream stripes, the name on a band
    brand: "chog", design: "striped jersey", tee: "#6a45c4", sleeve: "#6a45c4", trim: "#f4ecd8", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      ctx.fillStyle = "#f4ecd8";
      for (let i = 0; i < 4; i++) ctx.fillRect((0.03 + i * 0.265) * w, 0, 0.133 * w, h);
      bar(p, 0.36, 0.64, "#2a1650");
      text(p, "CHOG", 0.5, 0.74, "#ffffff", { maxH: 0.17 });
    },
  },
  {
    // a black tee: the spiky violet hair in a burst, and nothing but the name in the eyes' place
    brand: "chog", design: "spike burst", tee: "#15101f", sleeve: "#15101f", trim: "#9a78ff", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      const cx = w / 2;
      const cy = 0.63 * h;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 14; i++) {
        const a = Math.PI + (Math.PI * i) / 14;
        const r = (i % 2 ? 0.5 : 0.3) * w;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * 1.3]);
      }
      poly(ctx, pts, "#8d63ff");
      ctx.fillStyle = "#f6e3c0";
      ctx.beginPath();
      ctx.ellipse(cx, cy, 0.38 * w, 0.19 * h, 0, 0, Math.PI * 2);
      ctx.fill();
      text(p, "CHOG", 0.63, 0.62, "#2a1650");
    },
  },
  {
    // a black tee, one huge heart, the name inside it
    brand: "simp", design: "big heart", tee: "#17101c", sleeve: "#17101c", trim: BRAND.simpPink, weight: 0.1,
    paint: (p) => {
      heart(p.ctx, p.w / 2, 0.5 * p.h, 0.96 * p.w, BRAND.simpPink);
      text(p, "SIMP", 0.41, 0.62, "#ffffff");
      text(p, "CULT", 0.57, 0.46, "#ffffff");
    },
  },
  {
    // an all-over print: rows of little hearts on pink, a white slash of the name
    brand: "simp", design: "all-over hearts", tee: "#f0559f", sleeve: "#ffd6ea", trim: "#7a1550", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) heart(ctx, (c + (r % 2) * 0.5) * 0.235 * w + 4, (r + 0.35) * 0.155 * h, 0.15 * w, (r + c) % 3 ? "#ffd6ea" : "#a11c68", (c % 2 ? 1 : -1) * 0.22);
      ctx.save();
      ctx.translate(w / 2, 0.5 * h);
      ctx.rotate(-0.24);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-w, -0.09 * h, 2 * w, 0.18 * h);
      printText(ctx, "SIMP CULT", 0, 0, 0.82 * w, { color: "#7a1550" });
      ctx.restore();
    },
  },
  {
    // a red tee: a white line that climbs, then falls off a cliff
    brand: "crashmarket", design: "crash chart", tee: "#c02a2f", sleeve: "#c02a2f", trim: "#ffffff", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.lineWidth = 3;
      for (let i = 1; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (0.12 + i * 0.12) * h);
        ctx.lineTo(w, (0.12 + i * 0.12) * h);
        ctx.stroke();
      }
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 0.085 * w;
      ctx.lineJoin = "miter";
      ctx.beginPath();
      ctx.moveTo(0.1 * w, 0.5 * h);
      ctx.lineTo(0.27 * w, 0.33 * h);
      ctx.lineTo(0.39 * w, 0.42 * h);
      ctx.lineTo(0.55 * w, 0.19 * h);
      ctx.lineTo(0.77 * w, 0.58 * h);
      ctx.stroke();
      poly(ctx, [[0.9 * w, 0.7 * h], [0.63 * w, 0.62 * h], [0.87 * w, 0.49 * h]], "#ffffff");
      text(p, "CRASH", 0.79, 0.6, "#ffffff");
      text(p, "MARKET", 0.9, 0.6, "#ffffff");
    },
  },
  {
    // split down the middle, black and amber, with a hazard-tape hem
    brand: "crashmarket", design: "split hazard", tee: "#1b1a1e", sleeve: "#f0a52a", trim: "#f0a52a", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      ctx.fillStyle = "#f0a52a";
      ctx.fillRect(w / 2, 0, w / 2, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0.78 * h, w, 0.13 * h);
      ctx.clip();
      ctx.fillStyle = "#f0a52a";
      ctx.fillRect(0, 0.78 * h, w, 0.13 * h);
      for (let i = -1; i < 8; i++) poly(ctx, [[i * 0.17 * w, 0.91 * h], [(i + 0.5) * 0.17 * w, 0.91 * h], [(i + 1.2) * 0.17 * w, 0.78 * h], [(i + 0.7) * 0.17 * w, 0.78 * h]], "#1b1a1e");
      ctx.restore();
      // the name, each half in the other half's colour
      for (const [x, c] of [[0, "#f0a52a"], [w / 2, "#1b1a1e"]] as const) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, 0, w / 2, h);
        ctx.clip();
        text(p, "CRASH", 0.35, 0.76, c);
        text(p, "MARKET", 0.54, 0.76, c);
        ctx.restore();
      }
    },
  },
  {
    // rugby hoops, green and cream, the name big across the middle one
    brand: "nadfun", design: "hooped rugby", tee: "#148a70", sleeve: "#148a70", trim: "#eef7e6", weight: 0.1,
    paint: (p) => {
      for (const y of [0.1, 0.72, 0.92]) bar(p, y, y + 0.1, "#eef7e6");
      bar(p, 0.3, 0.6, "#eef7e6");
      text(p, "NAD.FUN", 0.45, 0.84, "#0c4c3f");
    },
  },
  {
    // a cream party tee: two fat words, coloured dots thrown everywhere
    brand: "nadfun", design: "party slogan", tee: "#f3ead4", sleeve: "#ff7a59", trim: "#ff7a59", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      const cols = ["#ff7a59", "#1f8f7a", "#f2b632", "#6e54ff"];
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = cols[i % 4];
        ctx.beginPath();
        ctx.arc((((i * 73) % 100) / 100) * w, (((i * 37 + 11) % 100) / 100) * h, (0.022 + (i % 3) * 0.011) * w, 0, Math.PI * 2);
        ctx.fill();
      }
      text(p, "NAD.", 0.36, 0.74, "#1f8f7a", { stroke: "#f3ead4", strokeW: 12 });
      text(p, "FUN", 0.62, 0.66, "#ff5b3a", { stroke: "#f3ead4", strokeW: 12 });
    },
  },
];

/* ── the Chog arena's set (SIMP CULT's crash chart) ────────────────────────────────────── */

/**
 * The shape all six share, in the cell's 0..1: up in steps to a peak, then straight off the edge.
 * x runs inside the chest the camera sees (0.12-0.88).
 */
const CLIFF: readonly (readonly [number, number])[] = [[0.13, 0.5], [0.27, 0.34], [0.36, 0.4], [0.49, 0.22], [0.56, 0.27], [0.69, 0.1], [0.73, 0.5]];

/** the climb and the fall in one heavy stroke, an arrow head at the bottom of the drop */
function cliff({ ctx, w, h }: Pen, color: string, width = 0.095, halo?: string) {
  const path = () => {
    ctx.beginPath();
    CLIFF.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
    ctx.stroke();
  };
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
  const head = (grow: number, fill: string) => poly(ctx, [[0.755 * w, (0.625 + grow) * h], [(0.6 - grow) * w, 0.47 * h], [(0.87 + grow) * w, 0.45 * h]], fill);
  if (halo) {
    ctx.strokeStyle = halo;
    ctx.lineWidth = (width + 0.07) * w;
    path();
    head(0.035, halo);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width * w;
  path();
  head(0, color);
}

/** faint rules behind a chart */
function rules({ ctx, w, h }: Pen, color: string) {
  ctx.fillStyle = color;
  for (let i = 0; i < 4; i++) ctx.fillRect(0, (0.14 + i * 0.13) * h, w, 3);
}

/** SIMP over CULT, across the foot of the shirt */
const simpCult = (p: Pen, color: string, stroke?: string) => {
  const o = { maxH: 0.165, ...(stroke ? { stroke, strokeW: 10 } : {}) };
  text(p, "SIMP", 0.73, 0.72, color, o);
  text(p, "CULT", 0.89, 0.72, color, o);
};

const simpCrash = (design: string, tee: string, sleeve: string, trim: string, paint: (p: Pen) => void): TeeCell => ({ brand: "simp", design, tee, sleeve, trim, weight: 0.13, paint });
/** a partner's house design, at its share in this crowd */
const guest = (design: string): TeeCell => ({ ...TEE_CELLS.find((c) => c.design === design)!, weight: 0.055 });

/** in atlas order (cells 0-9) */
export const CHOG_CELLS: readonly TeeCell[] = [
  // the plain one: white line on red
  simpCrash("cliff, red", "#c8202c", "#c8202c", "#ffffff", (p) => {
    rules(p, "rgba(0,0,0,0.2)");
    cliff(p, "#ffffff");
    simpCult(p, "#ffffff");
  }),
  // black, the line in red
  simpCrash("cliff, black", "#17111a", "#17111a", "#ff3344", (p) => {
    rules(p, "rgba(255,255,255,0.09)");
    cliff(p, "#ff3344", 0.11);
    simpCult(p, "#ffffff");
  }),
  // white ringer: a red line with the ground under it filled in
  simpCrash("cliff, white ringer", "#f4ece6", "#b81b28", "#b81b28", (p) => {
    const { ctx, w, h } = p;
    poly(ctx, [...CLIFF.map(([x, y]) => [x * w, y * h] as const), [0.73 * w, 0.62 * h], [0.13 * w, 0.62 * h]], "rgba(215, 30, 45, 0.28)");
    cliff(p, "#d11d2b", 0.1);
    simpCult(p, "#8c0f1c");
  }),
  // candles: green steps up, one long red one straight down
  simpCrash("candles, off the cliff", "#8f1420", "#17111a", "#17111a", (p) => {
    const { ctx, w, h } = p;
    const candle = (x: number, top: number, bottom: number, color: string, wide = 0.1) => {
      ctx.fillStyle = color;
      ctx.fillRect((x + wide / 2 - 0.012) * w, (top - 0.04) * h, 0.024 * w, (bottom - top + 0.08) * h);
      ctx.fillRect(x * w, top * h, wide * w, (bottom - top) * h);
    };
    candle(0.14, 0.4, 0.52, "#ffffff");
    candle(0.29, 0.29, 0.43, "#ffffff");
    candle(0.44, 0.18, 0.33, "#ffffff");
    candle(0.59, 0.09, 0.23, "#ffffff");
    candle(0.73, 0.11, 0.57, "#ff5560", 0.14);
    simpCult(p, "#ffffff");
  }),
  // a split shirt: red over black, the fall carrying on into the dark
  simpCrash("cliff, two-tone", "#d52431", "#17111a", "#ffd9dd", (p) => {
    bar(p, 0.62, 1, "#17111a");
    cliff(p, "#ffffff", 0.085, "#17111a");
    simpCult(p, "#ff4b57");
  }),
  // a heart at the top, the moment before
  simpCrash("cliff, heart at the top", "#e0334b", "#ffd9dd", "#7a0f22", (p) => {
    rules(p, "rgba(255,255,255,0.16)");
    cliff(p, "#ffffff", 0.085, "#7a0f22");
    heart(p.ctx, 0.42 * p.w, 0.15 * p.h, 0.3 * p.w, "#ffd9dd", -0.2);
    simpCult(p, "#ffffff", "#7a0f22");
  }),
  guest("big logomark ringer"),
  guest("striped jersey"),
  guest("crash chart"),
  guest("party slogan"),
];

/* ── the Derby set (all Molandak) ──────────────────────────────────────────────────────── */

/** in atlas order (cells 0-9); equal shares */
export const DERBY_CELLS: readonly TeeCell[] = [
  {
    // the face is the shirt: two half-shut eyes and the lip, collar to hem
    brand: "molandak", design: "all face", tee: "#a583cf", sleeve: "#4a2a63", trim: "#4a2a63", weight: 0.1,
    paint: (p) => {
      drawDakFace(p.ctx, -0.13 * p.w, 0.0 * p.h, 1.26 * p.w, 0.96 * p.h, { body: "#a583cf", spines: false, spine: "#5d3580" });
    },
  },
  {
    // hoops, white and violet, MOLANDAK on a dark band
    brand: "molandak", design: "hooped jersey", tee: "#efe7fb", sleeve: "#7a48c9", trim: "#7a48c9", weight: 0.1,
    paint: (p) => {
      for (const y of [0.0, 0.2, 0.68, 0.88]) bar(p, y, y + 0.1, "#7a48c9");
      bar(p, 0.38, 0.6, "#2c1247");
      text(p, "MOLANDAK", 0.49, 0.84, "#ffffff");
    },
  },
  {
    // a cream ringer with the mascot, side on, over the name
    brand: "molandak", design: "mascot ringer", tee: "#f7efdf", sleeve: "#f7efdf", trim: "#6c3f97", weight: 0.1,
    paint: (p) => {
      drawDak(p.ctx, 0.09 * p.w, 0.16 * p.h, 0.82 * p.w, 0.5 * p.h);
      text(p, "MOLANDAK", 0.78, 0.74, "#4a2a63");
    },
  },
  {
    // an all-over print of spines, like wearing the hedgehog
    brand: "molandak", design: "all-over quills", tee: "#4b2874", sleeve: "#b48fe6", trim: "#2c1247", weight: 0.1,
    paint: (p) => {
      spinePattern(p.ctx, 0, 0, p.w, p.h, 0.135 * p.w, "#c9a6f2", 0.66, 0.24);
    },
  },
  {
    // a black slogan tee, gold lettering stacked to the hem
    brand: "molandak", design: "QUILLS UP slogan", tee: "#17101f", sleeve: "#17101f", trim: DAK.gold, weight: 0.1,
    paint: (p) => {
      text(p, "QUILLS", 0.27, 0.84, DAK.gold);
      text(p, "UP!", 0.6, 0.84, DAK.gold, { maxH: 0.34 });
    },
  },
  {
    // a team jersey: a big outlined number front and back, gold down the sides
    brand: "molandak", design: "number 1 jersey", tee: "#5a34b8", sleeve: "#5a34b8", trim: DAK.gold, weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      ctx.fillStyle = DAK.gold;
      ctx.fillRect(0, 0, 0.11 * w, h);
      ctx.fillRect(0.89 * w, 0, 0.11 * w, h);
      text(p, "DAK", 0.2, 0.42, "#ffffff");
      text(p, "1", 0.6, 0.5, "#ffffff", { stroke: "#22104a", strokeW: 16, maxH: 0.5 });
    },
  },
  {
    // white with a purple sash and the face as the badge on it
    brand: "molandak", design: "sash and badge", tee: "#f3f0fa", sleeve: "#f3f0fa", trim: "#8a3fd1", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      poly(ctx, [[0, 0.02 * h], [0.34 * w, 0], [w, 0.72 * h], [w, h], [0.92 * w, h], [0, 0.32 * h]], "#8a3fd1");
      ctx.fillStyle = "#f3f0fa";
      ctx.beginPath();
      ctx.arc(w / 2, 0.5 * h, 0.35 * w, 0, Math.PI * 2);
      ctx.fill();
      drawDakFace(ctx, 0.2 * w, 0.27 * h, 0.6 * w, 0.45 * h);
    },
  },
  {
    // jockey silks: big harlequin diamonds in violet and gold
    brand: "molandak", design: "harlequin silks", tee: "#6b2fa8", sleeve: DAK.gold, trim: "#ffffff", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      const dw = w / 3;
      const dh = h / 4;
      for (let r = -1; r < 9; r++)
        for (let c = -1; c < 4; c++) {
          const x = (c + 0.5 + (r % 2 ? 0.5 : 0)) * dw;
          const y = (r * dh) / 2 + dh / 2;
          poly(ctx, [[x, y - dh / 2], [x + dw / 2, y], [x, y + dh / 2], [x - dw / 2, y]], r % 2 ? "#6b2fa8" : c % 2 ? "#ffd366" : "#e3c4ff");
        }
    },
  },
  {
    // a split shirt, orchid and plum, the squad's name turned on its side
    brand: "molandak", design: "split SPIKE SQUAD", tee: "#d04fb4", sleeve: "#3a1859", trim: "#ffffff", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      // the seam is a saw edge of spikes
      const pts: [number, number][] = [[w, 0]];
      for (let i = 0; i <= 12; i++) pts.push([(i % 2 ? 0.36 : 0.56) * w, (i / 12) * h]);
      pts.push([w, h]);
      poly(ctx, pts, "#3a1859");
      text(p, "SPIKE", 0.34, 0.76, "#ffffff", { stroke: "#1d0a30", strokeW: 12 });
      text(p, "SQUAD", 0.57, 0.76, "#ffffff", { stroke: "#1d0a30", strokeW: 12 });
    },
  },
  {
    // the souvenir tee: I, a heart, and the mascot
    brand: "molandak", design: "I heart Molandak", tee: "#dcc7f7", sleeve: "#dcc7f7", trim: "#ff4f8f", weight: 0.1,
    paint: (p) => {
      const { ctx, w, h } = p;
      printText(ctx, "I", 0.29 * w, 0.29 * h, 0.2 * w, { color: "#2c1247", maxH: 0.24 * h });
      heart(ctx, 0.6 * w, 0.29 * h, 0.4 * w, "#ff3d7f");
      drawDak(ctx, 0.12 * w, 0.46 * h, 0.76 * w, 0.44 * h);
    },
  },
];

/** the props' cells, after the tees: two flags (clear ground), three signs */
export const DERBY_PROPS = { flags: [10, 11], signs: [12, 13, 14] } as const;

const PROP_PAINT: readonly ((p: Pen) => void)[] = [
  // the mascot on the runner's colour, a dark hem of spines
  ({ ctx, w, h }) => {
    drawDak(ctx, 0.05 * w, 0.06 * h, 0.9 * w, 0.6 * h, { outline: "#ffffff" });
    ctx.fillStyle = "#2c1247";
    ctx.fillRect(0, 0.8 * h, w, 0.2 * h);
    for (let i = 0; i < 6; i++) poly(ctx, [[(i * w) / 6, 0.81 * h], [((i + 1) * w) / 6, 0.81 * h], [((i + 0.5) * w) / 6, 0.69 * h]], "#2c1247");
  },
  // purple and the runner's colour in halves, the face between
  ({ ctx, w, h }) => {
    poly(ctx, [[0, 0], [w, 0], [0, h]], "#5a2a8c");
    drawDakFace(ctx, 0.1 * w, 0.16 * h, 0.8 * w, 0.68 * h, { spine: "#24122f" });
  },
  (p) => {
    ground(p, "#fff6e0");
    text(p, "GO", 0.18, 0.62, "#8a3fd1", { maxH: 0.17 });
    drawDakFace(p.ctx, 0.12 * p.w, 0.28 * p.h, 0.76 * p.w, 0.46 * p.h);
    text(p, "DAK", 0.83, 0.7, "#2c1247", { maxH: 0.16 });
    frameOf(p, "#8a3fd1");
  },
  (p) => {
    ground(p, "#ffd84f");
    text(p, "TAP", 0.23, 0.76, "#2c1247", { maxH: 0.21 });
    text(p, "US!", 0.51, 0.76, "#2c1247", { maxH: 0.23 });
    text(p, "WE CHEER", 0.8, 0.76, "#c0246e", { maxH: 0.12 });
    frameOf(p, "#2c1247");
  },
  (p) => {
    ground(p, "#3a1859");
    text(p, "RUN", 0.24, 0.74, "#ffffff", { maxH: 0.2 });
    text(p, "SPIKY", 0.51, 0.78, DAK.gold, { maxH: 0.2 });
    text(p, "RUN", 0.77, 0.74, "#ffffff", { maxH: 0.2 });
    frameOf(p, DAK.gold);
  },
];
function frameOf({ ctx, w, h }: Pen, c: string) {
  ctx.strokeStyle = c;
  ctx.lineWidth = 0.07 * w;
  ctx.strokeRect(0.035 * w, 0.035 * w, w - 0.07 * w, h - 0.07 * w);
}

export const HOUSE_TEES: TeeSet = { id: "house", cells: TEE_CELLS, props: [], atlas: { ...CELL, rows: 2 } };
export const CHOG_TEES: TeeSet = { id: "chog", cells: CHOG_CELLS, props: [], atlas: { ...CELL, rows: 2 } };
export const DERBY_TEES: TeeSet = { id: "derby", cells: DERBY_CELLS, props: PROP_PAINT, atlas: { ...CELL, rows: 3 } };

/* ── who wears what ────────────────────────────────────────────────────────────────────── */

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
export function pickTee(u: number, cells: readonly TeeCell[] = TEE_CELLS): number {
  const total = cells.reduce((s, c) => s + c.weight, 0);
  let x = u * total;
  for (let k = 0; k < cells.length; k++) {
    x -= cells[k].weight;
    if (x < 0) return k;
  }
  return cells.length - 1;
}

/**
 * Who wears what: for each of `n` seats, the atlas cell (−1: own clothes) and the shirt's shade.
 * Pure in (seed, n, share, cells).
 */
export function teeSeats(seed: number, n: number, share = TEE_SHARE, cells: readonly TeeCell[] = TEE_CELLS): { cell: Int8Array; shade: Float32Array } {
  const rnd = seeded((seed ^ TEE_SALT) >>> 0);
  const cell = new Int8Array(n);
  const shade = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const wear = rnd() < share;
    const k = pickTee(rnd(), cells);
    const s = TEE_SHADE[0] + rnd() * (TEE_SHADE[1] - TEE_SHADE[0]);
    cell[i] = wear ? k : -1;
    shade[i] = s;
  }
  return { cell, shade };
}

/* ── the atlas (client only: painted on a canvas the first time a crowd wears the set) ────── */

/** paint a set's whole atlas onto a fresh canvas: the tees, then the props */
export function paintTeeAtlas(set: TeeSet = HOUSE_TEES): HTMLCanvasElement {
  const { cols, rows, w, h } = set.atlas;
  const c = document.createElement("canvas");
  c.width = cols * w;
  c.height = rows * h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("crowd: no 2d canvas for the tees");
  const cell = (k: number, draw: (p: Pen) => void) => {
    ctx.save();
    ctx.translate((k % cols) * w, Math.floor(k / cols) * h);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    draw({ ctx, w, h });
    ctx.restore();
  };
  set.cells.forEach((t, k) =>
    cell(k, (p) => {
      ground(p, t.tee);
      t.paint(p);
    }),
  );
  set.props.forEach((draw, k) => cell(set.cells.length + k, draw));
  return c;
}
