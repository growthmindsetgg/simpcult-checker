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
  /**
   * Derby v4 only: how the runner likes to race. It shapes how the race is RUN (who goes to the
   * front, who comes from the back), never who wins or the odds. Fixed once shipped: a v4 race
   * re-derives from it, so add new runners rather than editing these.
   */
  style?: RunStyle;
};

/** a Derby runner's way of going: makes the running from the front, sits handy, or comes late */
export type RunStyle = "front" | "stalker" | "closer";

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

/* ── Molandak Derby v4 (live Derby rounds from LIVE.derbyV4.at) ────────────────────────────── */

const runner = (id: string, name: string, rating: number, body: string, accent: string, style: RunStyle): Contestant => ({
  id,
  name,
  rating,
  colors: { body, accent },
  style,
});

/**
 * Tunables for Derby v4. Everything here is part of how a v4 round is derived (lineup, odds, race),
 * so a change re-derives past v4 rounds differently: ship a v5 with a new cutover instead.
 */
export const DERBY_V4 = {
  /** runners per race, and how often each size is drawn (out of 100): sometimes a match race, sometimes a cavalry charge */
  fieldOdds: { 2: 7, 3: 10, 4: 8, 5: 11, 6: 13, 7: 13, 8: 13, 9: 13, 10: 12 } as Readonly<Record<number, number>>,
  maxField: 10,
  /**
   * The pre-race favourite (the strongest runner on rating × condition) wins with a chance drawn
   * in this range each race, so it wins about 2–3 races in 5; the rest share what's left in
   * proportion to their own rating × condition. In a match race (2 runners) the favourite is drawn
   * from `favMatch` instead (above evens).
   */
  fav: [0.4, 0.6] as const,
  favMatch: [0.52, 0.62] as const,
  /** the least chance any runner is given (its price at most about ×64): no hopeless 1,000-to-1 shots */
  minChance: 0.015,
  /**
   * how steeply chance follows rating × condition (chance ∝ power^k, k found per race to put the
   * favourite on its drawn chance), at most: even a field of near-equals gets a clear favourite
   */
  kMax: 60,
  /** total weight per lineup (integers; chances are weight / total) */
  total: 10_000,
  /** a race's run (the winner's three laps) on the v4 track, in ms: 1.5 × the v3 race's 33 s */
  runMs: 49_500,
  /** the last runner home is at most this far behind the winner (in units of runMs), so a 10-runner race still fits its slot */
  maxSpread: 0.085,
  /** chance the race is decided by a nose or a short head (a photo) */
  photo: 0.16,
} as const;

/**
 * The v4 Derby stable: the nine v3 runners (same ids, names and ratings, so their form carries on)
 * plus eleven newcomers, each with a running style. A v4 race draws 2–10 of them.
 */
export const DERBY_V4_ROSTER: readonly Contestant[] = [
  runner("dak-bolt", "Bolt", 74, "#7c3aed", "#facc15", "front"),
  runner("dak-moss", "Moss", 55, "#6d28d9", "#86efac", "stalker"),
  runner("dak-comet", "Comet", 81, "#5b21b6", "#93c5fd", "stalker"),
  runner("dak-pudding", "Pudding", 46, "#a78bfa", "#fda4af", "closer"),
  runner("dak-rocket", "Rocket", 69, "#8b5cf6", "#f87171", "front"),
  runner("dak-drift", "Drift", 61, "#9333ea", "#e9d5ff", "closer"),
  runner("dak-quill", "Quill", 58, "#7e22ce", "#fde68a", "closer"),
  runner("dak-tumble", "Tumble", 50, "#c084fc", "#a5f3fc", "stalker"),
  runner("dak-nova", "Nova", 77, "#4c1d95", "#f0abfc", "front"),
  runner("dak-sable", "Sable", 72, "#3b0764", "#d4d4d8", "stalker"),
  runner("dak-ember", "Ember", 66, "#7e22ce", "#fb923c", "front"),
  runner("dak-juniper", "Juniper", 59, "#6b21a8", "#bef264", "closer"),
  runner("dak-thistle", "Thistle", 53, "#a855f7", "#f5d0fe", "stalker"),
  runner("dak-cinder", "Cinder", 79, "#581c87", "#fca5a5", "closer"),
  runner("dak-marlow", "Marlow", 64, "#8b5cf6", "#7dd3fc", "stalker"),
  runner("dak-talon", "Talon", 70, "#4c1d95", "#fde047", "front"),
  runner("dak-wren", "Wren", 48, "#c084fc", "#fbcfe8", "closer"),
  runner("dak-dusk", "Dusk", 62, "#5b21b6", "#c4b5fd", "front"),
  runner("dak-saffron", "Saffron", 57, "#9333ea", "#fcd34d", "stalker"),
  runner("dak-brindle", "Brindle", 68, "#6d28d9", "#d6b38a", "closer"),
];
