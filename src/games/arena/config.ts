/**
 * Arena games: fights and races where you back one contestant with SIMP Points.
 * Pure and isomorphic (no `@/` imports, no three), so the server, the browser verifier, the
 * registry and the RTP sim all read the same numbers.
 *
 * Every round has a public LINEUP (who is in it and each one's integer weight), fixed by the
 * round's seed commitment before you bet. A contestant with weight w out of a total D wins with
 * probability exactly w / D, and backing it pays floor(stake × multiplier) (see EXACT_PAYOUT_AT), where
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

/**
 * Exact payouts. A winning stake pays floor(stake × multiplier) points. A round decided at or after
 * this moment (a live round: its lockAt; a solo round: when it was played, its run's `at`) works
 * that out in whole numbers, the multiplier in hundredths, so 100 × 1.15 pays 115 and 100 × 2.01
 * pays 201. A round decided earlier keeps the expression it was paid with,
 * Math.floor(stake * multiplier) in floating point, which came out 1 point short on about 1.8% of
 * stake × multiplier pairs (100 × 1.15 = 114.99999999999999 → 114), so every past result still
 * re-verifies against what it paid (engine.winOf, fair.verifyRound). Set to 13:15 UTC on
 * 2026-12-20 (v0.5.0), about an hour after the deploy that shipped it: that deploy must land before it. Move
 * it later if a deploy slips; never earlier than a deploy (it would re-price rounds already paid).
 */
export const EXACT_PAYOUT_AT = Date.UTC(2026, 11, 20, 13, 15, 0);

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

/* ── Chog Fight v3 (script version 5: live Chog rounds from LIVE.chogV3.at) ─────────────────── */

/**
 * How a v3 Chog fight is SHOWN (engine.fightScriptV3). Who wins is decided first, by the seeds
 * (fair.winnerFor); these only decide how the win is dramatised, drawn from the round's own
 * script bytes (a separate HMAC message), so none of them can move a result or a payout.
 *
 * Once v5 rounds have been played these are derivation inputs: a past round re-derives its
 * script, and its show length is its settlement time (the live core settles at lockAt + showMs).
 * So changing any of them later means a new script version and a new cutover, never an edit in
 * place. The show clock's own timings (the outros) are ui/timeline.ts FIGHT_V3, under the same rule.
 *
 *   ending    KO 40% · pin 25% · decision 35% (each fight draws one)
 *   koRound   a KO comes in round 1 / 2 / 3: 20% / 35% / 45%
 *   pinRound  a pin comes in round 1 / 2 / 3: 15% / 35% / 50%
 *   split     the share of decisions that are split, by story (one judge scores one close round
 *             for the loser); domination never is (the winner takes every round): about 1 in 3
 *             overall (0 + 0.45 + 0.5 + 0.4) / 4 = 0.3375. Never a draw, on any card
 *   roundMs   a round's nominal length (24 s of action); a round stopped by a KO or a pin is
 *             shorter (it ends with the finish). Shorter than v2's 30 s so the longest show, a
 *             decision with two 8 s breaks, fits LIVE.showMaxMs["chog-fight"] (110.2 s):
 *             3.2 + 3 × 24 + 2 × 8 + 18 (the decision's outro: the bell, the judges, three cards,
 *             the suspense, the hand raise, the verdict) = 109.2 s
 *   breakMs   each corner rest is drawn in 5,000–8,000 ms (inclusive, 1 ms steps)
 *   finishAt  where in its round the finish lands, as a share of roundMs (uniform in the range):
 *             round 1 later (there's a whole fight to happen first), rounds 2–3 any time
 */
export const CHOG_V3 = {
  ending: { ko: 40, pin: 25, decision: 35 } as const,
  koRound: [20, 35, 45] as const,
  pinRound: [15, 35, 50] as const,
  split: { domination: 0, comeback: 0.45, seesaw: 0.5, slugfest: 0.4 } as const,
  roundMs: 24_000,
  breakMs: [5_000, 8_000] as const,
  finishAt: { first: [0.62, 0.96] as const, later: [0.4, 0.96] as const },
  /** a round is close (a judge may see it either way) when neither side scored a knockdown and the damage is within this (HP) */
  closeDmg: 4,
} as const;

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
  /**
   * the floor on a runner's chance, set relative to the favourite: a runner gets at least
   * minChance / target of the favourite's weight, which is this chance (a price of about ×64) when
   * the favourite sits on its drawn target. When kMax stops the favourite short of its target (the
   * top two nearly level) the same relative floor comes to less: in about 1.8% of lineups the
   * longest shot is below 1.5%, down to about 0.65% (a price of up to about ×150). Still no
   * hopeless 1,000-to-1 shots
   */
  minChance: 0.015,
  /**
   * how steeply chance follows rating × condition (chance ∝ power^k, k found per race to put the
   * favourite on its drawn chance), at most: even a field of near-equals gets a clear favourite.
   * k goes past 12 in about one lineup in five and sits on this cap in about one in forty (then the
   * favourite gets what k = 60 gives, short of its target)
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
 * The Derby field from LIVE.derbyField5.at: never fewer than five runners, so every race has a pack
 * to call (no more two- and three-runner races). Everything else (the stable, the condition draw,
 * the favourite's band, the chance floor, the track and the race) stays DERBY_V4, and earlier v4
 * rounds keep the 2–10 field they were shown with. Part of how a round is derived: change it only
 * behind a new cutover.
 */
export const DERBY_FIELD5 = {
  /** runners per race and how often each size is drawn (out of 100): v4's odds for 5–10, scaled up to 100 (about 7.5 runners a race) */
  fieldOdds: { 5: 15, 6: 17, 7: 17, 8: 17, 9: 18, 10: 16 } as Readonly<Record<number, number>>,
  /** the smallest field */
  minField: 5,
} as const;

/**
 * The v4 Derby stable: the nine v3 runners (same ids, names and ratings, so their form carries on)
 * plus eleven newcomers, each with a running style. A v4 race draws 2–10 of them (5–10 from
 * LIVE.derbyField5.at: DERBY_FIELD5).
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
