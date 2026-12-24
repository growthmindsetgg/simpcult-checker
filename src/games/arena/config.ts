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
 *             decision with two 8 s breaks, fits LIVE.showMaxMs["chog-fight"] (110.2 s; the longer
 *             breaks of FIGHT_RESTS have their own limit, LIVE.rests):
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

/* ── Chog Fight v6 (script version 6: live Chog rounds from LIVE.chogV6.at) ─────────────────── */

/**
 * A Chog fighter's specialty: what it is good at, so what it goes for and how it tends to win.
 *   striker     KO artist: heavy hands and kicks, combinations in bunches; most of its wins by KO
 *   brawler     slams, clotheslines and ground-and-pound; wins by KO or by pin
 *   wrestler    takedowns, suplexes and covers; most of its wins by the three-count
 *   high-flyer  climbs the corner and dives off the top rope; flying KOs and pins off the top
 *   technician  jab, defence and control: out-lands people and stuffs their shots; most of its wins on the cards
 * In a v6 fight (engine.fightScriptV6) the specialties shape the SHOW only: which moves each fighter
 * goes for and lands, and how the winner wins. Who wins is still fair.winnerFor from the lineup's
 * weights (rating × condition), exactly as before: a specialty never moves a chance or a payout.
 */
export type ChogSpecialty = "striker" | "brawler" | "wrestler" | "high-flyer" | "technician";
export const CHOG_SPECIALTY_KEYS = ["striker", "brawler", "wrestler", "high-flyer", "technician"] as const satisfies readonly ChogSpecialty[];

/**
 * Every Chog fighter's specialty, picked to fit its profile (profiles.ts): the two brawlers stay
 * brawlers, Iron Paw the technician stays one, Zen's patience makes a second; Brick's counter slam
 * and Sugar Rush's ninety-second storm make strikers; Velvet smothers and grapples; Spike, the Live
 * Wire, flies. A derivation input of every v6 round (fightScriptV6 reads it by the entrant's id):
 * once v6 rounds have aired, add fighters, never change one of these.
 */
export const CHOG_SPECIALTY: Readonly<Record<string, ChogSpecialty>> = {
  "chog-blush": "brawler",
  "chog-iron": "technician",
  "chog-velvet": "wrestler",
  "chog-spike": "high-flyer",
  "chog-midnight": "brawler",
  "chog-sugar": "striker",
  "chog-brick": "striker",
  "chog-zen": "technician",
};
/** a fighter with no entry above (a staked entrant, one day) fights as a technician */
export const CHOG_SPECIALTY_DEFAULT: ChogSpecialty = "technician";
export const specialtyOf = (id: string): ChogSpecialty => CHOG_SPECIALTY[id] ?? CHOG_SPECIALTY_DEFAULT;

/** what to call each specialty before the bet (the form guide, the fighter cards): a label, a few words, one line */
export const SPECIALTY_INFO: Readonly<Record<ChogSpecialty, { label: string; short: string; line: string }>> = {
  striker: { label: "Striker", short: "KO artist", line: "Knockout artist: heavy hands and kicks, thrown in bunches. Most of its wins come by KO." },
  brawler: { label: "Brawler", short: "slams and ground-and-pound", line: "Slams, clotheslines and ground-and-pound: drags you down and hammers you there. Wins by KO or by pin." },
  wrestler: { label: "Wrestler", short: "takedowns and pins", line: "Takedowns, suplexes and covers: puts you on your back and keeps you there. Most of its wins come by the three-count." },
  "high-flyer": { label: "High-flyer", short: "top-rope and flying moves", line: "Climbs the corner and dives off the top rope: spectacular when it lands, a wipeout when it misses. Wins by flying KO or a pin off the top." },
  technician: { label: "Technician", short: "out-points people", line: "Jab, defence and control: out-lands you round after round and stuffs your shots. Most of its wins go to the judges." },
};

type TakedownKindV6 = "double-leg" | "suplex" | "slam" | "clothesline" | "spear";
type BlowKindV6 = "jab" | "hook" | "kick" | "slam";

/** how one specialty fights in a v6 fight (every chance 0–1, every table a set of weights) */
export type ChogStyleV6 = {
  /** how its wins end (out of 100): drawn first, from the winner's specialty */
  ending: { readonly ko: number; readonly pin: number; readonly decision: number };
  /** the round (1 / 2 / 3) a KO or a pin of its comes in */
  koRound: readonly [number, number, number];
  pinRound: readonly [number, number, number];
  /** a wrestling chain in a round: the first (with ≥ chainMin HP to deal that round; v5 12), a second (≥ 28), a third (≥ 50). v5: 0.65 / 0.35 / 0.5 */
  chains: readonly [number, number, number];
  chainMin: number;
  /** the takedowns and throws it goes for, and the move a pin of its comes off */
  takedowns: Readonly<Record<TakedownKindV6, number>>;
  pinMove: Readonly<Record<TakedownKindV6, number>>;
  /** ground-and-pound after a landed takedown (v5 0.55); a cover after a big move (v5 0.35, +0.1 in a round it pins in) */
  gnp: number;
  cover: number;
  /** a flying move in a round, with the upper hand / without it (v5 0.22 / 0.12); then a second one; and how often one lands (v5 0.75) */
  fly: readonly [number, number];
  fly2: number;
  flyLand: number;
  /** the share of its flying moves that come off the TOP rope (the climb up the corner and the leap) */
  top: number;
  /** a KO, a pin and a knockdown of its off a flying move (v5 0.2 / 0.25 / 0.2) */
  koFly: number;
  pinFly: number;
  kdFly: number;
  /** it sprawls on the other one's shot and makes it pay (v5 0.22) */
  sprawl: number;
  /** its strikes: HP per landed blow when the rest of its damage is split into blows (v5 7.5: more, lighter blows below), a combination (v5 0.42), the mix (cumulative jab / hook / kick, the rest slams; v5 0.36 / 0.66 / 0.86) */
  perBlow: number;
  combo: number;
  blows: readonly [number, number, number];
  /** the blow that ends it, a KO or a knockdown of its */
  koBlow: Readonly<Record<BlowKindV6, number>>;
  /** what it throws that lands nothing, when it is the one pressing (weights): blocked, slipped, whiffed, a clinch, a stuffed shot, a flying wipeout, footwork. v5: 27 / 18 / 13 / 9 / 1.5 / 3 / 28.5 */
  filler: { readonly block: number; readonly dodge: number; readonly miss: number; readonly clinch: number; readonly shot: number; readonly fly: number; readonly circle: number };
  /** × the weight of "slipped" in what the other one throws at it */
  evade: number;
};

/**
 * How a v6 Chog fight is SHOWN (engine.fightScriptV6): v3's format (CHOG_V3: rounds, breaks, the
 * stories and their round patterns, the cards, the finish timing) with each fighter's specialty
 * shaping its own moves and the winner's specialty deciding how the win comes. Derivation inputs
 * once v6 rounds have aired (a past round re-derives its script and its show length): change any
 * of them only behind a new script version and cutover.
 *
 * How it ends, by the winner's specialty (out of 100) · the KO round 1/2/3 · the pin round 1/2/3:
 *   striker     KO 64 · pin  6 · decision 30   KO 30/35/35   pin 15/35/50
 *   brawler     KO 45 · pin 36 · decision 19   KO 20/35/45   pin 15/35/50
 *   wrestler    KO 12 · pin 58 · decision 30   KO 20/35/45   pin 22/35/43
 *   high-flyer  KO 38 · pin 42 · decision 20   KO 20/35/45   pin 15/35/50
 *   technician  KO 22 · pin 10 · decision 68   KO 10/30/60   pin 10/30/60
 * Weighted by how often each specialty wins over real lineups (each fighter's share of wins:
 * Brick 14.4%, Iron Paw 13.8, Spike 13.1, Midnight 12.6, Blush 12.3, Zen 11.8, Velvet 11.4, Sugar
 * Rush 10.5; so strikers 24.9%, brawlers 25.0, technicians 25.7, high-flyers 13.1, wrestlers 11.4),
 * the mix overall stays v5's: KO 39.2 · pin 25.1 · decision 35.7 on paper, measured 38.9 / 25.4 /
 * 35.7 over 100,000 real lineups with real winners (v5: 40 / 25 / 35).
 *
 * How each fights (its own moves, whoever wins):
 *                 chains (from HP)   gnp   cover  fly (up/down, 2nd)  lands  TOP   koFly pinFly kdFly  sprawl  HP/blow combo
 *   striker       .30 .15 .20 (12)   .40   .25    .10/.05, 0          .65    .12   .06   .15    .06    .32     9.5     .55
 *   brawler       .80 .50 .50 (12)   .85   .35    .16/.08, 0          .70    .15   .10   .10    .12    .18     8.5     .40
 *   wrestler      .95 .70 .60  (8)   .45   .60    .08/.04, 0          .65    .10   .05   .05    .05    .15     7.0     .30
 *   high-flyer    .35 .20 .20 (12)   .35   .45    .80/.55, .40        .80    .85   .60   .75    .55    .15     7.5     .45
 *   technician    .40 .20 .20 (12)   .40   .30    .06/.03, 0          .65    .10   .03   .05    .03    .45     4.8     .38
 * Measured per fight, whoever wins (100,000 real lineups): the wrestler lands 1.6 takedowns (the
 * others 0.3–1.1), the brawler 0.76 ground-and-pounds (others 0.1–0.5), the technician 6.3 blows at
 * 40% (others 3.8–5.5 at 32–38%) and the lightest (6.1 HP), the striker the heaviest (8.8 HP); the
 * high-flyer 2.35 flying moves, 2.0 of them off the top rope (84% of its fights have one), everybody
 * else 0.12–0.33 flying moves and 0.01–0.05 off the top.
 * TOP is the share of its flying moves that come off the top rope: high-flyers nearly always climb,
 * everybody else rarely (about 1 flying move in 8). A top-rope move is a longer beat (topMs: the
 * walk to the corner, the climb, a moment on the top rope, the leap; contact still HIT_AT through
 * it, as every flying move); a plain flying move is off the ropes (flyMs, as v5).
 *
 * The show still fits LIVE.showMaxMs["chog-fight"] (110.2 s) by construction: a round to its bell
 * is exactly CHOG_V3.roundMs and a stopped one shorter, so the longest show is v5's 109.2 s. If a
 * round's moves come to more than the round can hold (the long top-rope beats), v5's trim runs
 * first (moves that deal nothing, then folding units into others) and then top-rope moves come
 * down to plain flying ones (`plainFlyMs`) until it fits; the docs (docs/v0.6/chog-v6.md) work out
 * why that always fits.
 */
export const CHOG_V6 = {
  style: {
    striker: {
      ending: { ko: 64, pin: 6, decision: 30 },
      koRound: [30, 35, 35],
      pinRound: [15, 35, 50],
      chains: [0.3, 0.15, 0.2],
      chainMin: 12,
      takedowns: { "double-leg": 30, suplex: 10, slam: 20, clothesline: 25, spear: 15 },
      pinMove: { "double-leg": 10, suplex: 15, slam: 30, clothesline: 30, spear: 15 },
      gnp: 0.4,
      cover: 0.25,
      fly: [0.1, 0.05],
      fly2: 0,
      flyLand: 0.65,
      top: 0.12,
      koFly: 0.06,
      pinFly: 0.15,
      kdFly: 0.06,
      sprawl: 0.32,
      perBlow: 9.5,
      combo: 0.55,
      blows: [0.24, 0.6, 0.85],
      koBlow: { jab: 0, hook: 45, kick: 30, slam: 25 },
      filler: { block: 30, dodge: 18, miss: 16, clinch: 5, shot: 1, fly: 1.5, circle: 28.5 },
      evade: 1.2,
    },
    brawler: {
      ending: { ko: 45, pin: 36, decision: 19 },
      koRound: [20, 35, 45],
      pinRound: [15, 35, 50],
      chains: [0.8, 0.5, 0.5],
      chainMin: 12,
      takedowns: { "double-leg": 5, suplex: 15, slam: 35, clothesline: 25, spear: 20 },
      pinMove: { "double-leg": 0, suplex: 15, slam: 40, clothesline: 20, spear: 25 },
      gnp: 0.85,
      cover: 0.35,
      fly: [0.16, 0.08],
      fly2: 0,
      flyLand: 0.7,
      top: 0.15,
      koFly: 0.1,
      pinFly: 0.1,
      kdFly: 0.12,
      sprawl: 0.18,
      perBlow: 8.5,
      combo: 0.4,
      blows: [0.25, 0.6, 0.75],
      koBlow: { jab: 0, hook: 30, kick: 10, slam: 60 },
      filler: { block: 24, dodge: 14, miss: 18, clinch: 14, shot: 3, fly: 1.5, circle: 25.5 },
      evade: 0.8,
    },
    wrestler: {
      ending: { ko: 12, pin: 58, decision: 30 },
      koRound: [20, 35, 45],
      pinRound: [22, 35, 43],
      chains: [0.95, 0.7, 0.6],
      chainMin: 8,
      takedowns: { "double-leg": 35, suplex: 30, slam: 15, clothesline: 5, spear: 15 },
      pinMove: { "double-leg": 20, suplex: 40, slam: 20, clothesline: 5, spear: 15 },
      gnp: 0.45,
      cover: 0.6,
      fly: [0.08, 0.04],
      fly2: 0,
      flyLand: 0.65,
      top: 0.1,
      koFly: 0.05,
      pinFly: 0.05,
      kdFly: 0.05,
      sprawl: 0.15,
      perBlow: 7,
      combo: 0.3,
      blows: [0.45, 0.75, 0.9],
      koBlow: { jab: 0, hook: 40, kick: 15, slam: 45 },
      filler: { block: 18, dodge: 12, miss: 8, clinch: 22, shot: 8, fly: 0.5, circle: 31.5 },
      evade: 0.9,
    },
    "high-flyer": {
      ending: { ko: 38, pin: 42, decision: 20 },
      koRound: [20, 35, 45],
      pinRound: [15, 35, 50],
      chains: [0.35, 0.2, 0.2],
      chainMin: 12,
      takedowns: { "double-leg": 30, suplex: 20, slam: 20, clothesline: 15, spear: 15 },
      pinMove: { "double-leg": 5, suplex: 25, slam: 20, clothesline: 20, spear: 30 },
      gnp: 0.35,
      cover: 0.45,
      fly: [0.8, 0.55],
      fly2: 0.4,
      flyLand: 0.8,
      top: 0.85,
      koFly: 0.6,
      pinFly: 0.75,
      kdFly: 0.55,
      sprawl: 0.15,
      perBlow: 7.5,
      combo: 0.45,
      blows: [0.3, 0.6, 0.88],
      koBlow: { jab: 0, hook: 25, kick: 50, slam: 25 },
      filler: { block: 22, dodge: 16, miss: 12, clinch: 5, shot: 1.5, fly: 9, circle: 34.5 },
      evade: 1.1,
    },
    technician: {
      ending: { ko: 22, pin: 10, decision: 68 },
      koRound: [10, 30, 60],
      pinRound: [10, 30, 60],
      chains: [0.4, 0.2, 0.2],
      chainMin: 12,
      takedowns: { "double-leg": 45, suplex: 20, slam: 10, clothesline: 5, spear: 20 },
      pinMove: { "double-leg": 30, suplex: 30, slam: 15, clothesline: 5, spear: 20 },
      gnp: 0.4,
      cover: 0.3,
      fly: [0.06, 0.03],
      fly2: 0,
      flyLand: 0.65,
      top: 0.1,
      koFly: 0.03,
      pinFly: 0.05,
      kdFly: 0.03,
      sprawl: 0.45,
      perBlow: 4.8,
      combo: 0.38,
      blows: [0.55, 0.82, 0.95],
      koBlow: { jab: 0, hook: 50, kick: 35, slam: 15 },
      filler: { block: 26, dodge: 12, miss: 4, clinch: 8, shot: 1, fly: 0.5, circle: 48.5 },
      evade: 2.2,
    },
  } satisfies Record<ChogSpecialty, ChogStyleV6>,
  /** a top-rope move's beat (ms, inclusive): to the corner, up the ropes, a moment on top, the leap; the contact HIT_AT through it */
  topMs: [3_400, 4_200] as const,
  /** a flying move off the ropes (v5's) */
  flyMs: [2_200, 2_600] as const,
  /** a top-rope move brought down to a plain flying one to fit its round (rare; see above) */
  plainFlyMs: 2_400,
} as const;

/**
 * How a v7 decision is scored (engine.cardsOfV7): three judges, each on their own. Derivation
 * inputs once v7 rounds have aired: change any of them only behind a new script version and cutover.
 */
export const CHOG_V7 = {
  judges: {
    /** a close round (CHOG_V3.closeDmg, no knockdown) is scored even, 10-10, this often … */
    even: 0.06,
    /** … and else goes the other way when u is under this (so 0.40 − 0.06 of the time) */
    flipClose: 0.4,
    /** a round decided by at most this much damage goes the other way this often (0 past it, or with a knockdown) */
    narrow: 9,
    flipNarrow: 0.14,
    /** a knockdown round is 10-8, bar this share scored 10-9 */
    kdTen9: 0.24,
    /** a round won by at least this much damage is scored 10-8 this often */
    lopsided: 13,
    lopsidedTen8: 0.22,
    /** draws of a card (and of the set of three) before v6's rule stands in */
    tries: 24,
  },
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
 * The live fights' corner rests from LIVE.rests.at (script versions 9, Chog, and 10, Moncock). The
 * fight itself is v7's (Chog) or v2's (Moncock) to the byte: only the rests differ. They were a few
 * seconds long; now there is time for both corners to work, a look back at the round's best moment
 * in slow motion, and a breath before the next bell. Derivation inputs (a show's length is its
 * settlement time): change them only with a new script version and cutover.
 */
export const FIGHT_RESTS = {
  /** a Chog rest, drawn per rest (v7's 5–8 s draw, stretched to this range) */
  chogMs: [10_000, 15_000] as const,
  /** a Moncock rest (every rest was 4 s) */
  moncockMs: [12_000, 14_000] as const,
  /** the replay: this long after the bell, for this long (the shortest rest leaves 3.6 s after it, the next round's card included) */
  replayAt: 3_600,
  replayMs: 2_800,
} as const;

/**
 * Tunables for Derby v5 (live Derby rounds from LIVE.derbyV5.at): the oval is 1.5 × as long, so the
 * race lasts longer at the same pace. The stable, the field, the odds and the winner's draw stay DERBY_V4 and
 * DERBY_FIELD5; only how the race is run changes. Part of how a round is derived: change it only
 * behind a new cutover.
 */
export const DERBY_V5 = {
  /**
   * a race's run (the winner's three laps) on the v5 oval, in ms: 1.45 × v4's 49.5 s over 1.5 × the
   * ground, so they run at v4's pace (3% quicker, too little to see). This is as long as the
   * five-minute timetable held next to two fights (see LIVE.derbyV5): keep the run and the oval
   * in step, or the runners speed up
   */
  runMs: 72_000,
  /** the last runner home is at most this far behind the winner (in units of runMs): about 2.9 s, or 24 lengths */
  maxSpread: 0.04,
  /**
   * leads and gaps are fractions of the run, and the run is 1.5 × as far, so each is scaled down to
   * stay about as many lengths as before (1 / 1.5 = 0.667 would be exactly as many)
   */
  leads: 0.72,
  gaps: 0.74,
  /** a photo stays the same nose or short head on the line */
  nose: 0.667,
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
