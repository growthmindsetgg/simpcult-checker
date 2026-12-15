/**
 * Arena games: fights and races where you back one contestant with SIMP Points.
 * Pure and isomorphic (no `@/` imports, no three), so the server, the browser verifier, the
 * registry and the RTP sim all read the same numbers.
 *
 * Every round has a public LINEUP (who is in it and each one's integer weight), fixed by the
 * round's seed commitment before you bet. A contestant with weight w out of a total D wins with
 * probability exactly w / D, and backing it pays stake × multiplier, where
 *
 *     multiplier = floor(TARGET_RTP × D / w × 100) / 100        (never below MIN_MULTIPLIER)
 *
 * so every pick in every lineup returns at most TARGET_RTP. Proof:
 * `node src/games/arena/sim/run.mjs` (exact enumeration over lineups + HMAC rounds).
 *
 * Contestants are abstract ids: today every one is a house contestant; staked entrants (when
 * staking ships) join the same roster type with `owner` set.
 */

export type ArenaKind = "fight" | "race";

export type Contestant = {
  id: string;
  name: string;
  /** base strength, 1–100: the lineup's weights start here */
  rating: number;
  /** look hints for the scene (colours as hex) */
  colors: { body: string; accent: string };
  /** a staked contestant's owner (lowercase address); absent for the house */
  owner?: string;
};

export type ArenaGameConfig = {
  id: ArenaGameId;
  name: string;
  kind: ArenaKind;
  /** contestants in one round: 2 for a fight, 6 for a race */
  field: number;
  /** domain separation for the HMAC message; bump if the outcome mapping ever changes */
  fairnessVersion: string;
  roster: readonly Contestant[];
  /** verbs for the play button and the history */
  playUnit: string;
};

export const ARENA_GAME_IDS = ["chog-fight", "moncock-fight", "molandak-race"] as const;
export type ArenaGameId = (typeof ARENA_GAME_IDS)[number];
export const isArenaGameId = (v: unknown): v is ArenaGameId => typeof v === "string" && (ARENA_GAME_IDS as readonly string[]).includes(v);

/** the house always keeps a little: 96.5% return on every pick, about the slot's */
export const TARGET_RTP = 0.965;
export const HOUSE_EDGE = 1 - TARGET_RTP;
/** a heavy favourite still pays something on a win */
export const MIN_MULTIPLIER = 1.05;

/** form swings a contestant's weight by ±FORM_SPREAD around its rating, per round */
export const FORM_SPREAD = 0.35;

/** stake limits (points per round) and the quick-pick steps */
export const BET_STEPS = [10, 25, 50, 100, 250, 500, 1000, 2500] as const;
export const MIN_BET = BET_STEPS[0];
export const MAX_BET = BET_STEPS[BET_STEPS.length - 1];
export const DEFAULT_BET = 50;

const house = (id: string, name: string, rating: number, body: string, accent: string): Contestant => ({
  id,
  name,
  rating,
  colors: { body, accent },
});

/**
 * House rosters. Names are characters' fight names, never tickers.
 * (Placeholder looks until the character art is decided; ids stay stable.)
 */
export const ARENA_GAMES: Record<ArenaGameId, ArenaGameConfig> = {
  "chog-fight": {
    id: "chog-fight",
    name: "Chog Fight",
    kind: "fight",
    field: 2,
    fairnessVersion: "simp-arena:chog-fight:v1",
    playUnit: "fight",
    roster: [
      house("chog-blush", "Blush", 62, "#8b5cf6", "#f9a8d4"),
      house("chog-iron", "Iron Paw", 78, "#6d28d9", "#e5e7eb"),
      house("chog-velvet", "Velvet", 55, "#a78bfa", "#fbcfe8"),
      house("chog-spike", "Spike", 70, "#7c3aed", "#fde68a"),
      house("chog-midnight", "Midnight", 66, "#4c1d95", "#c4b5fd"),
      house("chog-sugar", "Sugar Rush", 48, "#c084fc", "#fecdd3"),
      house("chog-brick", "Brick", 84, "#5b21b6", "#fca5a5"),
      house("chog-zen", "Zen", 58, "#9333ea", "#a7f3d0"),
    ],
  },
  "moncock-fight": {
    id: "moncock-fight",
    name: "Moncock Fight",
    kind: "fight",
    field: 2,
    fairnessVersion: "simp-arena:moncock-fight:v1",
    playUnit: "fight",
    roster: [
      house("cock-crimson", "Crimson Crest", 72, "#7e22ce", "#ef4444"),
      house("cock-dawn", "Dawn Caller", 60, "#9333ea", "#fbbf24"),
      house("cock-thunder", "Thunder Spur", 80, "#581c87", "#f97316"),
      house("cock-plume", "Plume", 52, "#a855f7", "#fde047"),
      house("cock-saber", "Saber", 68, "#6b21a8", "#e5e7eb"),
      house("cock-ember", "Ember", 57, "#c026d3", "#fb923c"),
      house("cock-gale", "Gale", 64, "#7c3aed", "#67e8f9"),
      house("cock-baron", "The Baron", 86, "#3b0764", "#facc15"),
    ],
  },
  "molandak-race": {
    id: "molandak-race",
    name: "Molandak Derby",
    kind: "race",
    field: 6,
    fairnessVersion: "simp-arena:molandak-race:v1",
    playUnit: "race",
    roster: [
      house("dak-bolt", "Bolt", 74, "#7c3aed", "#facc15"),
      house("dak-moss", "Moss", 55, "#6d28d9", "#86efac"),
      house("dak-comet", "Comet", 81, "#5b21b6", "#93c5fd"),
      house("dak-pudding", "Pudding", 46, "#a78bfa", "#fda4af"),
      house("dak-rocket", "Rocket", 69, "#8b5cf6", "#f87171"),
      house("dak-drift", "Drift", 61, "#9333ea", "#e9d5ff"),
      house("dak-quill", "Quill", 58, "#7e22ce", "#fde68a"),
      house("dak-tumble", "Tumble", 50, "#c084fc", "#a5f3fc"),
      house("dak-nova", "Nova", 77, "#4c1d95", "#f0abfc"),
    ],
  },
};
