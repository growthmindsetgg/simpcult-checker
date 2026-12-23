/**
 * The rules and guidelines every game shows before the first bet (components/RulesGate.tsx), one set
 * per game: the three solo tables (the machine, roulette, 21) and the three live games (Chog Fight,
 * Moncock Fight, the Molandak Derby). The solo arena pages (/games/chog-fight …) redirect to the
 * live room, so they get the live set.
 *
 * Every number here is read from the code that enforces it, never typed in: stakes and limits from
 * each game's config, the live betting rules from live/schedule.ts (LIVE, LIVE_BETS), the returns
 * from each game's TARGET_RTP, the guest trial from GUEST_TRIAL, who earns real points from
 * src/lib/eligible.ts and POINTS_CONFIG. Change a rule in its config and this text follows;
 * src/lib/rules/__tests__/rules.test.ts checks the figures and that nothing stale is promised.
 *
 * Pure and isomorphic (no React, no CSS, no I/O), so the tests run it under node --test.
 *
 * RULES_VERSION: bump it when the rules change in a way a returning player should read again. A
 * player's "I've read these" is stored per game against this version (rulesStorageKey), so a bump
 * shows every game's popup once more.
 */
import { MAX_BET as BJ_MAX, BET_STEPS as BJ_STEPS, BLACKJACK_PAYS, DEALER_HITS_SOFT_17, DECKS, DOUBLE_AFTER_SPLIT, MAX_HANDS, TARGET_RTP as BJ_RTP } from "@/games/blackjack/config";
import { CHIPS, MAX_TOTAL as RL_MAX, MIN_BET as RL_MIN_SPOT, MIN_TOTAL as RL_MIN, POCKETS, TARGET_RTP as RL_RTP } from "@/games/roulette/config";
import { PAYOUT } from "@/games/roulette/bets";
import { BET_STEPS as SLOT_STEPS, HOUSE_EDGE as SLOT_EDGE, LINES, LINE_RULES, SCATTER_PAYS, TARGET_RTP as SLOT_RTP } from "@/games/slot/config";
import { ARENA_GAMES, BET_STEPS as LIVE_STEPS, CHOG_SPECIALTY_KEYS, CHOG_V3, DERBY_V4, MIN_MULTIPLIER, SPECIALTY_INFO, TARGET_RTP as ARENA_RTP } from "@/games/arena/config";
import { FIGHT_FORMAT, RACE_FORMAT } from "@/games/arena/engine";
import { LIVE, LIVE_BETS, LIVE_GAMES, liveScriptVersion, slotAt, slotInfo, type LiveGame } from "@/games/arena/live/schedule";
import { BOOST, BOOST_BACK, boostBackOn, boostChance, isBoostGame } from "@/games/arena/live/boost";
import { GUEST_GAMES, GUEST_TRIAL } from "@/games/shared/guest";
import { eligibleShort } from "@/lib/eligible";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { FIGHT_CORNERS } from "./corners";

export { FIGHT_CORNERS, cornerName, cornerOf, type FightCorner } from "./corners";

/** bump to show every game's rules again once (see the header) */
export const RULES_VERSION = 1;

export const SOLO_RULES_GAMES = ["slot", "roulette", "blackjack"] as const;
export type SoloRulesGame = (typeof SOLO_RULES_GAMES)[number];
export type RulesGame = SoloRulesGame | LiveGame;
export const RULES_GAMES: readonly RulesGame[] = [...SOLO_RULES_GAMES, ...LIVE_GAMES];
export const isRulesGame = (g: unknown): g is RulesGame => typeof g === "string" && (RULES_GAMES as readonly string[]).includes(g);

/** one page of the popup: a short heading and a few plain statements, each one line of bold text */
export type RuleStep = { title: string; lines: readonly string[] };
export type GameRules = { game: RulesGame; name: string; steps: readonly RuleStep[] };

/** the localStorage key that remembers a game's popup was dismissed (its value: the RULES_VERSION read) */
export const rulesStorageKey = (game: RulesGame) => `simp:rules:${game}`;

const fmt = (n: number) => n.toLocaleString("en-US");
const listOf = (xs: readonly string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** 0.961 → "96.1%"; `d` decimals */
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const seconds = (ms: number) => `${ms / 1000} second${ms === 1000 ? "" : "s"}`;
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const num = (n: number) => words[n] ?? String(n);

/* ── shared steps ───────────────────────────────────────────────────────────────────────────── */

/** who plays for real points, and the guest trial (when it's on) */
function pointsStep(live: boolean): RuleStep {
  const lines = [
    "Bets use SIMP Points: play points, never money.",
    `${eligibleShort()} ${MONAD_CARD_ENABLED ? "A Monad Card or " : ""}${POINTS_CONFIG.tx.activeUser}+ Monad transactions count too. Earn points on the portal.`,
  ];
  if (GUEST_TRIAL.enabled) {
    const games = Object.keys(GUEST_GAMES).length;
    const tries = GUEST_TRIAL.rounds === 1 ? "one round of one game" : `${GUEST_TRIAL.rounds} rounds`;
    lines.push(
      `Not signed in? Try ${tries} with ${fmt(GUEST_TRIAL.startPoints)} pretend points: one try across all ${num(games)} games. Pick a guest name to start.`,
      `Guest wins are pretend: shown, never kept. Nothing is stored on our server; the try lives in this browser only.${live ? " Cancel every stake of your round and you get the try back." : ""}`,
    );
  }
  return { title: "Your points", lines };
}

/** commit-reveal for a solo table, where your own browser seed goes into every round */
function soloFairStep(round: "spin" | "hand"): RuleStep {
  const what = round === "spin" ? "re-runs the spin" : "re-shuffles and re-plays the hand";
  return {
    title: "Fair play: check every " + round,
    lines: [
      `Before every ${round} the server locks in a secret seed and shows you its fingerprint (a SHA-256 hash).`,
      `Your browser adds its own seed, picked after the lock. Under Fairness you can type your own.`,
      `After the ${round} the secret seed is revealed and your browser ${what} to confirm nothing changed.`,
      `Every ${round} is decided and paid on the server, never in your browser.`,
    ],
  };
}

/* ── the solo tables ────────────────────────────────────────────────────────────────────────── */

function slotRules(): GameRules {
  const scatter = SCATTER_PAYS.map((p, n) => (p > 0 ? `${num(n)} pay ${p}× your spin` : "")).filter(Boolean);
  const top = LINE_RULES.slice(0, 2).map((r) => `${r.label} pays ${r.pays}×`);
  return {
    game: "slot",
    name: "The machine",
    steps: [
      {
        title: "How it plays",
        lines: [
          `Three reels, ${num(LINES)} lines: the three rows and both diagonals.`,
          `Your spin is split evenly across the ${num(LINES)} lines. Each line pays its single best match.`,
          "SIMP is wild: it stands in for every symbol except the love letter.",
          `Love letters pay anywhere on the reels, on top of line wins: ${listOf(scatter)}.`,
          "Tap Spin (or pull the lever) or press Space.",
        ],
      },
      {
        title: "Stakes and payouts",
        lines: [
          `${fmt(SLOT_STEPS[0])} to ${fmt(SLOT_STEPS[SLOT_STEPS.length - 1])} points a spin: ${listOf(SLOT_STEPS.map(fmt))}.`,
          `Line wins are paid in multiples of the line bet (your spin ÷ ${LINES}): ${listOf(top)}. Pay card has the full table.`,
          "Every payout is a whole number of points. Nothing is rounded.",
          `Over many spins the machine pays back ${pct(SLOT_RTP)} of the points played and keeps ${pct(SLOT_EDGE)}.`,
        ],
      },
      soloFairStep("spin"),
      pointsStep(false),
    ],
  };
}

const ROULETTE_PAYS: [string, number][] = [
  ["straight (one number)", PAYOUT.straight],
  ["split", PAYOUT.split],
  ["street", PAYOUT.street],
  ["corner", PAYOUT.corner],
  ["six line", PAYOUT.line],
  ["dozen or column", PAYOUT.dozen],
  ["red or black, odd or even, 1–18 or 19–36", PAYOUT.red],
];

function rouletteRules(): GameRules {
  return {
    game: "roulette",
    name: "Roulette",
    steps: [
      {
        title: "How it plays",
        lines: [
          `A single-zero wheel: ${POCKETS} numbers, 0 to ${POCKETS - 1}.`,
          "Tap the felt to put chips down: a number, the line between two, a corner where four meet, or the outside bets.",
          "Zero loses every outside bet (red/black, odd/even, dozens, columns, 1–18/19–36).",
          "Spin when ready, or press Space. Undo (Ctrl+Z), Clear, Rebet and Double sit by the felt.",
        ],
      },
      {
        title: "Stakes and payouts",
        lines: [
          `At least ${fmt(RL_MIN_SPOT)} points on a spot, ${fmt(RL_MIN)} to ${fmt(RL_MAX)} points a spin in all. Chips: ${listOf(CHIPS.map(fmt))}.`,
          `A win gives your chips back plus the odds. ${ROULETTE_PAYS.map(([k, p]) => `${k.replace(/^./, (c) => c.toUpperCase())}: ${p} to 1`).join(". ")}.`,
          `Every bet pays back ${pct(RL_RTP, 2)} over time. The house keeps ${pct(1 - RL_RTP, 2)}, the zero's share.`,
        ],
      },
      soloFairStep("spin"),
      pointsStep(false),
    ],
  };
}

function blackjackRules(): GameRules {
  const [a, b] = BLACKJACK_PAYS;
  return {
    game: "blackjack",
    name: "21",
    steps: [
      {
        title: "How it plays",
        lines: [
          `${num(DECKS).replace(/^./, (c) => c.toUpperCase())} decks, shuffled fresh for every hand: nothing to count.`,
          "Get closer to 21 than the dealer without going over. Aces count 1 or 11, faces 10.",
          `The dealer draws to 16 and stands on every 17${DEALER_HITS_SOFT_17 ? ", but hits a soft 17" : ", soft 17 included"}.`,
          "With an ace or a ten showing, the dealer checks for blackjack first. If it's there you lose only your bet, or push with your own blackjack.",
          `Double on any first two cards${DOUBLE_AFTER_SPLIT ? ", after a split too (not on split aces)" : ""}. Split two cards of the same value ${MAX_HANDS === 2 ? "once" : `into up to ${MAX_HANDS} hands`}; split aces get one card each. No insurance, no surrender.`,
          "Keys: Space or Enter deals, H hits, S stands, D doubles, P splits.",
        ],
      },
      {
        title: "Stakes and payouts",
        lines: [
          `${fmt(BJ_STEPS[0])} to ${fmt(BJ_MAX)} points a hand: ${listOf(BJ_STEPS.map(fmt))}.`,
          `Blackjack pays ${a} to ${b}. Any other win pays 1 to 1. A tie (a push) gives your bet back.`,
          `Every bet is an even number, so ${a} to ${b} is always whole points. Nothing is rounded.`,
          `Played well (basic strategy), the table pays back about ${pct(BJ_RTP)} of every opening bet over time.`,
        ],
      },
      soloFairStep("hand"),
      pointsStep(false),
    ],
  };
}

/* ── the live games ─────────────────────────────────────────────────────────────────────────── */

/** how a Chog v3 fight can end, in words (every CHOG_V3.ending key needs one: the test checks) */
export const CHOG_ENDINGS: Readonly<Record<keyof typeof CHOG_V3.ending, string>> = {
  ko: "a knockout",
  pin: "a pin",
  decision: "the judges' decision",
};

/** Chog Fight's current round has specialties (script version 6 or later), going by the clock */
export const chogV6Live = (now: number): boolean => liveScriptVersion("chog-fight", slotAt("chog-fight", now)) >= 6;

function liveGameStep(game: LiveGame, now: number): RuleStep {
  const [red, blue] = FIGHT_CORNERS;
  const corners = `${red.name} (left) against ${blue.name} (right). Every card and every bet names the corner, so you always know whose side you're on.`;
  if (game === "chog-fight") {
    const endings = Object.keys(CHOG_V3.ending).map((k) => CHOG_ENDINGS[k as keyof typeof CHOG_V3.ending]);
    // from Chog v6 (config.CHOG_SPECIALTY) every fighter has a specialty that shapes the show only:
    // "a specialty never moves a chance or a payout" (config.ts). Said only once v6 rounds are on
    const v6 = chogV6Live(now);
    const kinds = listOf(CHOG_SPECIALTY_KEYS.map((k) => SPECIALTY_INFO[k].label.toLowerCase()));
    return {
      title: "Chog Fight: how it works",
      lines: [
        `Two chogs, one ring: ${corners}`,
        `${num(FIGHT_FORMAT.rounds).replace(/^./, (c) => c.toUpperCase())} rounds. It ends by ${listOf(endings).replace(/ and ([^,]*)$/, " or $1")}. Never a draw.`,
        ...(v6 ? [`Every fighter has a specialty (${kinds.replace(/ and ([^,]*)$/, " or $1")}). It shapes how it fights and how it tends to win, never its chance or its price.`] : []),
        v6 ? "Each fighter's specialty, record and recent fights are on its card and in the form guide." : "Each fighter's style, record and recent fights are on its card and in the form guide.",
      ],
    };
  }
  if (game === "moncock-fight") {
    return {
      title: "Moncock Fight: how it works",
      lines: [
        `Two roosters box: ${corners}`,
        `${num(FIGHT_FORMAT.rounds).replace(/^./, (c) => c.toUpperCase())} rounds, settled by a knockout in the last one. One rooster is left standing.`,
        "Each fighter's rating, condition and record are on its card and in the tale of the tape.",
      ],
    };
  }
  return {
    title: "Molandak Derby: how it works",
    lines: [
      `Up to ${DERBY_V4.maxField} molandaks race ${num(RACE_FORMAT.laps)} laps of the oval. Back a runner to win: only first place pays.`,
      "The lane number on each card is the number on that runner's saddle cloth.",
      "Each runner's style, rating, condition and recent form are on its card and in the form guide.",
    ],
  };
}

/** the power boost (v0.6, live/boost.ts): the two fights only. Its numbers come from BOOST, so the rules can't drift from it */
function boostStep(game: LiveGame, now: number): RuleStep {
  const unit = ARENA_GAMES[game].playUnit;
  return {
    title: "Power boost",
    lines: [
      `Once the ${unit} starts, you can power up a fighter you've bet on. It glows, the crowd goes up and the booth calls it, for everyone watching.`,
      `A boost costs the bigger of ${pct(BOOST.potShare, 0)} of everything staked on the ${unit} and ${num(BOOST.stakeMultiple)} times your own stake on that fighter. Up to ${num(BOOST.maxPerRound)} a ${unit}, until ${seconds(BOOST.closeBeforeEndMs)} before the end.`,
      ...(boostBackOn(game, slotInfo(game, slotAt(game, now)).lockAt)
        ? [
            "Your boosted fighter wins: you get every boost back in full.",
            `Your boosted fighter loses: a random second chance, ${pct(boostChance(1), 0)} with one boost and never more than ${pct(BOOST_BACK.maxChance, 0)}, pays your bet as if they had won and returns your boosts. Otherwise the boosts are gone.`,
            "A boost never changes who wins the fight or what anyone else is paid.",
          ]
        : ["A boost is for the show. It never changes who wins or what any bet pays: the result was fixed by the fairness seed before the start."]),
    ],
  };
}

function liveRules(game: LiveGame, now: number): GameRules {
  const cfg = ARENA_GAMES[game];
  const fight = cfg.kind === "fight";
  const picks = Math.min(LIVE_BETS.maxPicks, cfg.field === 2 ? 2 : LIVE_BETS.maxPicks);
  const cancelClose = LIVE_BETS.cancelCutoffMs - LIVE.clientGraceMs;
  const example = 2.4;
  return {
    game,
    name: cfg.name,
    steps: [
      liveGameStep(game, now),
      {
        title: "Betting",
        lines: [
          `A new ${cfg.playUnit} every ${LIVE.cycleMs / 60_000} minutes. Everyone bets on the same one and watches it together.`,
          `Bets close ${seconds(LIVE.clientGraceMs)} before the start: watch the clock above the stage.`,
          `Stakes: ${listOf(LIVE_STEPS.map(fmt))} points.`,
          fight
            ? `Back one corner or both. Add to a pick as often as you like until bets close: up to ${fmt(LIVE_BETS.maxPerPick)} points on one fighter, ${LIVE_BETS.maxStakes} stakes a round in all.`
            : `Back up to ${num(picks)} different runners. Add to a pick as often as you like until bets close: up to ${fmt(LIVE_BETS.maxPerPick)} points on one runner, ${LIVE_BETS.maxStakes} stakes a round in all.`,
          `Changed your mind? Cancel any stake within ${seconds(LIVE_BETS.cancelMs)} of placing it and get it all back, except in the last ${seconds(cancelClose)} before bets close.`,
        ],
      },
      {
        title: "Odds and payouts",
        lines: [
          "The odds are fixed when the round opens, before the first bet, and never move.",
          `×${example.toFixed(2)} means a 100-point stake returns ${Math.floor(100 * example)} if it wins, your stake included. Each stake is paid on its own, rounded down to a whole point.`,
          `The % on each card is its real chance of winning. Every pick is priced to pay back at most ${pct(ARENA_RTP)} over time. A winning pick always pays at least ×${MIN_MULTIPLIER.toFixed(2)}.`,
          "Some names in the room are the house's regulars, betting house points. Your points only move with your own bets.",
        ],
      },
      ...(isBoostGame(game) ? [boostStep(game, now)] : []),
      {
        title: "Fair play: check every round",
        lines: [
          "When a round opens, its server seed's fingerprint (a SHA-256 hash) is published. That hash fixes the lineup and the odds.",
          `The seed is revealed when betting closes. With the public client seed (live-${game}-<round>) and the round number, it decides the winner and the show you watch.`,
          "This page re-checks the lineup, the winner and the show in your browser. Open Fairness under the bets to see it.",
        ],
      },
      pointsStep(true),
    ],
  };
}

/** the rules for one game (`now`: which version of a live game is on, for the lines that depend on it) */
export function rulesFor(game: RulesGame, now: number = Date.now()): GameRules {
  switch (game) {
    case "slot":
      return slotRules();
    case "roulette":
      return rouletteRules();
    case "blackjack":
      return blackjackRules();
    default:
      return liveRules(game, now);
  }
}
