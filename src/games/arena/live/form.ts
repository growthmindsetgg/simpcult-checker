/**
 * The form guide: what a bettor can know about a live round's contestants before the bell.
 * Pure and isomorphic (server, the sim), no I/O.
 *
 * Two kinds of numbers, kept apart on purpose:
 *  - what sets the odds: each contestant's rating and its condition this round (the lineup's
 *    weight over the rating alone; a Derby v4 entrant carries its condition as `form`). Exact,
 *    and fixed by the round's public commitment.
 *  - history: records, recent results, rest, knockdowns, pace and head-to-head, read from the
 *    game's earlier rounds (every one of them revealed). History never moves the odds.
 *
 * Chog Fight and the Derby also get key rates (win rate, consistency, record as favourite and as
 * outsider, knockdowns or early speed and late kick), and notes in words: Chog a matchup (styles,
 * output, power, timing, chin, form) and "what decides it"; the Derby a race preview (field size,
 * pace from today's running styles, the draw, the favourite's grip). Profiles (../profiles.ts) are
 * character, not odds. Moncock Fight's guide is exactly what it was: none of the new keys.
 *
 * Chog Fight v6 (rounds from LIVE.chogV6.at): every entry also carries its specialty (what it is
 * good at, so what it goes for in the show and how its wins tend to come: config.CHOG_V6), and the
 * matchup opens with the two specialties side by side. Like a profile, a specialty shapes how the
 * fight LOOKS, never who wins it: only rating × condition sets a chance.
 *
 * A guide for round `slot` only ever reads its lineup (the public commitment) and rounds before
 * it, so it can't hint at the result of the round it is for.
 */
import { ARENA_GAMES, CHOG_V6, DERBY_V4, DERBY_V4_ROSTER, SPECIALTY_INFO, specialtyOf, type ChogSpecialty, type RunStyle } from "../config";
import { RACE_FORMAT, type BlowKind, type FightStory, type Lineup, type Script } from "../engine";
import { runnerProfile, styleClash } from "../profiles";
import { isChogV6, type LiveGame } from "./schedule";

/** how far back the guide looks, in the game's own rounds (four to five hours of them) */
export const FORM_WINDOW = 48;

/** one past round, boiled down to what the guide reads */
export type PastRound = {
  slot: number;
  /** when its show started */
  at: number;
  /** contestant ids in lineup order */
  ids: string[];
  winner: number;
  /** each contestant's win chance going in */
  chance: number[];
  /** races: finishing position per contestant (1 = won); fights: [1, 2] by winner */
  place: number[];
  /** races: position per contestant at the end of the first lap */
  early?: number[];
  /** races (v4): decided by a nose or a short head */
  photo?: boolean;
  /** fights: per contestant (`rounds`: damage dealt and knockdowns scored in each round) */
  fight?: {
    landed: number[];
    thrown: number[];
    dmg: number[];
    downs: number[];
    finish: BlowKind | null;
    story: string;
    rounds?: { dmg: number[]; downs: number[] }[];
  };
};

export function summarize(game: LiveGame, slot: number, at: number, lineup: Lineup, winner: number, script: Script): PastRound {
  const ids = lineup.entrants.map((e) => e.id);
  const chance = lineup.entrants.map((e) => e.weight / lineup.total);
  if (script.kind === "race") {
    const place = ids.map(() => 0);
    script.order.forEach((lane, i) => (place[lane] = i + 1));
    const per = Math.max(1, Math.floor(script.splits[0]?.length / (script.laps ?? RACE_FORMAT.laps)) || RACE_FORMAT.splitsPerLap);
    const lap1 = script.splits.map((s, lane) => ({ lane, t: s[Math.min(s.length - 1, per - 1)] ?? 0 })).sort((a, b) => a.t - b.t || a.lane - b.lane);
    const early = ids.map(() => 0);
    lap1.forEach((x, i) => (early[x.lane] = i + 1));
    const out: PastRound = { slot, at, ids, winner, chance, place, early };
    if (script.photo) out.photo = true;
    return out;
  }
  const landed = [0, 0];
  const thrown = [0, 0];
  const dmg = [0, 0];
  const downs = [0, 0];
  const rounds: { dmg: number[]; downs: number[] }[] = [];
  let finish: BlowKind | null = null;
  for (const r of script.rounds) {
    const rd = { dmg: [0, 0], downs: [0, 0] };
    for (const e of r.events) {
      if (e.k !== "strike") continue;
      thrown[e.by]++;
      if (e.out === "hit") {
        landed[e.by]++;
        dmg[e.by] += e.dmg;
        rd.dmg[e.by] += e.dmg;
        if (e.down) {
          downs[e.by]++;
          rd.downs[e.by]++;
        }
        if (e.ko) finish = e.kind;
      }
    }
    rounds.push(rd);
  }
  void game;
  return { slot, at, ids, winner, chance, place: ids.map((_, i) => (i === winner ? 1 : 2)), fight: { landed, thrown, dmg, downs, finish, story: script.story, rounds } };
}

export type RestState = "fresh" | "rested" | "back-to-back";

export type FormResult = {
  slot: number;
  /** ms before this round's bell */
  ago: number;
  /** 1 = won */
  place: number;
  of: number;
  /** its win chance going in (an upset when it won from below the field's average) */
  chance: number;
  /** fights: who it met and how it ended */
  vs?: string;
  how?: string;
  /** Chog: how the fight went (domination, comeback, seesaw, slugfest) */
  story?: string;
  /** the Derby: its position after lap 1, and whether the finish was a photo it was in (1st or 2nd) */
  early?: number;
  photo?: true;
};

/** starts and wins in some kind of race or fight */
export type Split = { starts: number; wins: number };

/** Chog and the Derby: the key rates, over the window */
export type Rates = {
  /** wins ÷ starts (null: no starts) */
  win: number | null;
  /**
   * 0–1 (null: fewer than 3 starts). Derby: how tight its finishing positions are (1 − the spread
   * of where it finished in the field, each race scaled to its size). Chog: the share of its fights
   * in which it landed at least 85% of its own average output.
   */
  consistency: number | null;
  /** went in as the shortest price in the field */
  asFav: Split;
  /** went in below an even share (an outsider); its wins there are its upsets */
  asDog: Split;
  /** beaten when it went in as the favourite */
  upsetsSuffered: number;
};

/** Chog: how it fights, from its fights in the window (null: no fights) */
export type FighterRates = {
  /** per fight: blows landed and thrown */
  landed: number | null;
  thrown: number | null;
  /** damage per landed blow */
  power: number | null;
  kdPerFight: number | null;
  /** share of its fights in which it put the other one down, and in which it was put down */
  dropRate: number | null;
  droppedRate: number | null;
  /** the round (1–3) of its first knockdown, on average, in the fights it scored one */
  firstKdRound: number | null;
  /** the share of its damage dealt in each round */
  byRound: number[] | null;
  /** its wins and losses by how the fight went */
  won: Partial<Record<FightStory, number>>;
  lost: Partial<Record<FightStory, number>>;
  /** wins after being knocked down */
  offTheCanvas: number;
};

/** the Derby: how it races, from its races in the window */
export type RunnerRates = {
  /** this round's running style (v4 lineups; null before v4) */
  style: RunStyle | null;
  /** in races of 4+ runners: how many, and how often it finished in the first three */
  top3: { starts: number; placed: number };
  /** the share of its rivals it beat, per race on average (0–1) */
  beat: number | null;
  /** early speed: the share of its rivals it was ahead of after lap 1, on average (0–1) */
  early: number | null;
  /** late kick: places gained from lap 1 to the line, per race on average (negative: lost) */
  gained: number | null;
  /** wins from the back half of the field after lap 1 */
  fromBehind: number;
  /** its record by field size: 2–4 runners, 5–7, 8–10 */
  bySize: { small: Split; mid: Split; big: Split };
  /** photo finishes: won, lost */
  photos: { won: number; lost: number };
};

export type FormEntry = {
  id: string;
  name: string;
  /** what sets the odds */
  chance: number;
  multiplier: number;
  rating: number;
  /** this round's condition: weight ÷ (rating × 10) (a v4 Derby entrant's `form`), e.g. 1.18 = 18% sharper than its rating */
  condition: number;
  /** history (the window) */
  starts: number;
  wins: number;
  /** races: finished in the first three */
  placed: number;
  /** newest first, up to 6 */
  last: FormResult[];
  /** current run: wins in a row (> 0) or runs without a win (< 0) */
  streak: number;
  /** wins from below an even chance */
  upsets: number;
  rest: { state: RestState; roundsOff: number | null; lastAgo: number | null };
  fight?: { kdFor: number; kdAgainst: number; accuracy: number | null; dmgPerFight: number | null; finishes: Partial<Record<BlowKind, number>> };
  race?: { avgFinish: number | null; best: number | null; earlyAvg: number | null; ledEarly: number; earlyRuns: number };
  /** Chog and the Derby only */
  rates?: Rates;
  /** Chog v6 rounds only: its specialty (config.CHOG_SPECIALTY), in words, and how its wins end in a v6 fight */
  specialty?: SpecialtyNote;
  fighter?: FighterRates;
  runner?: RunnerRates;
};

/**
 * Chog v6: a fighter's specialty, as the guide shows it: the key, its label ("Wrestler"), a few
 * words ("takedowns and pins"), one line on what it means, and how its wins end in a v6 fight (out
 * of 100: config.CHOG_V6.style[k].ending). How a win comes, never how often: that is the odds.
 */
export type SpecialtyNote = { k: ChogSpecialty; label: string; short: string; line: string; wins: { ko: number; pin: number; decision: number } };

/** the guide's specialty note for a Chog fighter (by id) */
export function specialtyNote(id: string): SpecialtyNote {
  const k = specialtyOf(id);
  const { ending } = CHOG_V6.style[k];
  return { k, ...SPECIALTY_INFO[k], wins: { ko: ending.ko, pin: ending.pin, decision: ending.decision } };
}

/** a talking point: a short heading and a sentence or two */
export type Note = { k: string; title: string; text: string };

/** Chog: the matchup in words */
export type Matchup = { notes: Note[]; decides: string };

export type Grip = "odds-on" | "favourite" | "vulnerable" | "open";
export type PaceScenario = "no-pace" | "lone" | "duel" | "contested";

/** the Derby: the race in words */
export type RacePreview = {
  field: number;
  fieldNote: string;
  /** today's running styles (lineup indices) and what they make of the early pace; null when the lineup has no styles (before v4) */
  pace: { front: number[]; stalker: number[]; closer: number[]; scenario: PaceScenario; text: string } | null;
  draw: string;
  favourite: { i: number; chance: number; next: number | null; grip: Grip; text: string };
  /**
   * v4: chances are proportional to (rating × condition)^k, one k per race (engine.lineupForDerbyV4),
   * estimated back from the lineup's weights (runners held up at the DERBY_V4.minChance floor are
   * left out of the fit: their chance isn't power^k); 1.1^k is what a 10% edge in power is worth in
   * chance. null when chances are plain rating × condition (before v4).
   */
  k: number | null;
  notes: Note[];
};

export type FormGuide = {
  game: LiveGame;
  slot: number;
  /** the rounds read: how many, and the bell of the oldest and newest */
  window: { rounds: number; from: number | null; to: number | null };
  entries: FormEntry[];
  /** fights: the two contestants' meetings in the window, newest first */
  h2h?: { meetings: number; wins: [number, number]; last: { ago: number; winner: number; how: string | null }[] };
  /** Chog only */
  matchup?: Matchup;
  /** the Derby only */
  preview?: RacePreview;
};

const HOW: Record<BlowKind, string> = { jab: "jab KO", hook: "hook KO", kick: "kick KO", slam: "slam KO" };

/** the games with the full guide (key rates and notes); Moncock keeps its original tale of the tape */
const RICH: ReadonlySet<LiveGame> = new Set<LiveGame>(["chog-fight", "molandak-race"]);

/**
 * The guide for round `slot` (its lineup, its bell) from `past`: the game's earlier rounds, any
 * order. Rounds at or after `slot` are ignored.
 */
export function formGuide(game: LiveGame, slot: number, bell: number, lineup: Lineup, past: PastRound[]): FormGuide {
  const roster = ARENA_GAMES[game].roster;
  const rows = past.filter((p) => p.slot < slot && p.slot >= slot - FORM_WINDOW).sort((a, b) => b.slot - a.slot);
  const nameOf = (id: string) => roster.find((c) => c.id === id)?.name ?? id;
  const fightGame = ARENA_GAMES[game].kind === "fight";
  const rich = RICH.has(game);
  // a Chog v6 round: specialties shape its show (Chog only; Moncock never)
  const v6 = isChogV6(game, slot);
  // the Derby's v4 stable holds the v3 runners too (same ids and ratings)
  const ratingOf = (id: string) => (fightGame ? roster : DERBY_V4_ROSTER).find((c) => c.id === id)?.rating ?? roster.find((c) => c.id === id)?.rating ?? 50;

  const entries: FormEntry[] = lineup.entrants.map((e) => {
    const rating = ratingOf(e.id);
    const mine = rows.map((p) => ({ p, i: p.ids.indexOf(e.id) })).filter((x) => x.i >= 0);
    const wins = mine.filter((x) => x.p.place[x.i] === 1).length;
    let streak = 0;
    for (const x of mine) {
      const won = x.p.place[x.i] === 1;
      if (streak === 0) streak = won ? 1 : -1;
      else if (won && streak > 0) streak++;
      else if (!won && streak < 0) streak--;
      else break;
    }
    const lastStart = mine[0]?.p ?? null;
    const roundsOff = lastStart ? slot - lastStart.slot - 1 : null;
    const rest: FormEntry["rest"] = {
      state: roundsOff === null || roundsOff >= 3 ? "fresh" : roundsOff === 0 ? "back-to-back" : "rested",
      roundsOff,
      lastAgo: lastStart ? bell - lastStart.at : null,
    };
    const last: FormResult[] = mine.slice(0, 6).map(({ p, i }) => {
      const r: FormResult = { slot: p.slot, ago: bell - p.at, place: p.place[i], of: p.ids.length, chance: p.chance[i] };
      if (p.fight) {
        r.vs = nameOf(p.ids[1 - i]);
        if (p.fight.finish) r.how = HOW[p.fight.finish];
        if (rich && p.fight.story) r.story = p.fight.story;
      } else if (rich) {
        if (p.early?.[i]) r.early = p.early[i];
        if (p.photo && p.place[i] <= 2) r.photo = true;
      }
      return r;
    });
    const upsets = mine.filter((x) => x.p.place[x.i] === 1 && x.p.chance[x.i] < 1 / x.p.ids.length).length;
    const out: FormEntry = {
      id: e.id,
      name: e.name,
      chance: e.weight / lineup.total,
      multiplier: e.multiplier,
      rating,
      condition: typeof e.form === "number" ? e.form : Math.round((e.weight / (rating * 10)) * 1000) / 1000,
      starts: mine.length,
      wins,
      placed: mine.filter((x) => x.p.place[x.i] <= 3).length,
      last,
      streak: mine.length ? streak : 0,
      upsets,
      rest,
    };
    if (fightGame) {
      let kdFor = 0;
      let kdAgainst = 0;
      let landed = 0;
      let thrown = 0;
      let dmg = 0;
      const finishes: Partial<Record<BlowKind, number>> = {};
      for (const { p, i } of mine) {
        const f = p.fight;
        if (!f) continue;
        kdFor += f.downs[i];
        kdAgainst += f.downs[1 - i];
        landed += f.landed[i];
        thrown += f.thrown[i];
        dmg += f.dmg[i];
        if (p.winner === i && f.finish) finishes[f.finish] = (finishes[f.finish] ?? 0) + 1;
      }
      out.fight = { kdFor, kdAgainst, accuracy: thrown ? landed / thrown : null, dmgPerFight: mine.length ? dmg / mine.length : null, finishes };
    } else {
      const fin = mine.map((x) => x.p.place[x.i]);
      const early = mine.map((x) => x.p.early?.[x.i]).filter((v): v is number => typeof v === "number");
      out.race = {
        avgFinish: fin.length ? fin.reduce((a, b) => a + b, 0) / fin.length : null,
        best: fin.length ? Math.min(...fin) : null,
        earlyAvg: early.length ? early.reduce((a, b) => a + b, 0) / early.length : null,
        ledEarly: early.filter((v) => v === 1).length,
        earlyRuns: early.length,
      };
    }
    if (rich) {
      out.rates = ratesOf(mine, fightGame);
      if (fightGame) out.fighter = fighterOf(mine);
      else out.runner = runnerOf(mine, e.style ?? null);
    }
    if (v6) out.specialty = specialtyNote(e.id);
    return out;
  });

  const guide: FormGuide = {
    game,
    slot,
    window: { rounds: rows.length, from: rows.length ? rows[rows.length - 1].at : null, to: rows.length ? rows[0].at : null },
    entries,
  };
  if (fightGame && lineup.entrants.length === 2) {
    const [a, b] = lineup.entrants.map((e) => e.id);
    const met = rows.filter((p) => p.ids.includes(a) && p.ids.includes(b));
    const wins: [number, number] = [0, 0];
    for (const p of met) wins[p.ids[p.winner] === a ? 0 : 1]++;
    guide.h2h = {
      meetings: met.length,
      wins,
      last: met.slice(0, 3).map((p) => ({ ago: bell - p.at, winner: p.ids[p.winner] === a ? 0 : 1, how: p.fight?.finish ? HOW[p.fight.finish] : null })),
    };
  }
  if (rich && fightGame && entries.length === 2) guide.matchup = matchupOf(entries[0], entries[1]);
  if (v6 && guide.matchup) guide.matchup.notes.unshift(specialtiesNote(entries[0], entries[1]));
  if (rich && !fightGame) guide.preview = previewOf(lineup, entries);
  return guide;
}

/* ── key rates ──────────────────────────────────────────────────────────────────────────── */

type Start = { p: PastRound; i: number };

const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** 3 decimals: enough for a bar or a percent, and a smaller payload */
const r3 = (x: number | null): number | null => (x === null ? null : Math.round(x * 1000) / 1000);
const won = (s: Start) => s.p.place[s.i] === 1;
/** the shortest price in its field (strictly) */
const wasFav = ({ p, i }: Start) => p.chance.every((c, k) => k === i || c < p.chance[i]);
const wasDog = ({ p, i }: Start) => p.chance[i] < 1 / p.ids.length;

function ratesOf(mine: Start[], fight: boolean): Rates {
  const fav = mine.filter(wasFav);
  const dog = mine.filter(wasDog);
  let consistency: number | null = null;
  if (mine.length >= 3) {
    if (fight) {
      const out = mine.map((s) => s.p.fight?.landed[s.i]).filter((v): v is number => typeof v === "number");
      const mean = avg(out);
      if (out.length >= 3 && mean) consistency = out.filter((v) => v >= 0.85 * mean).length / out.length;
    } else {
      // where it finished, scaled to the field (0 = won, 1 = last); its spread against a coin's (0.5)
      const at = mine.map(({ p, i }) => (p.place[i] - 1) / Math.max(1, p.ids.length - 1));
      const m = avg(at)!;
      const sd = Math.sqrt(at.reduce((a, x) => a + (x - m) ** 2, 0) / at.length);
      consistency = Math.max(0, Math.min(1, 1 - sd / 0.5));
    }
  }
  return {
    win: r3(mine.length ? mine.filter(won).length / mine.length : null),
    consistency: r3(consistency),
    asFav: { starts: fav.length, wins: fav.filter(won).length },
    asDog: { starts: dog.length, wins: dog.filter(won).length },
    upsetsSuffered: fav.filter((s) => !won(s)).length,
  };
}

function fighterOf(mine: Start[]): FighterRates {
  const fights = mine.filter((s) => s.p.fight);
  const n = fights.length;
  let landed = 0;
  let thrown = 0;
  let dmg = 0;
  let kd = 0;
  let dropped = 0;
  let dropping = 0;
  let offTheCanvas = 0;
  const firsts: number[] = [];
  const byRound: number[] = [];
  const wonBy: Partial<Record<FightStory, number>> = {};
  const lostBy: Partial<Record<FightStory, number>> = {};
  for (const { p, i } of fights) {
    const f = p.fight!;
    landed += f.landed[i];
    thrown += f.thrown[i];
    dmg += f.dmg[i];
    kd += f.downs[i];
    if (f.downs[i] > 0) dropping++;
    if (f.downs[1 - i] > 0) dropped++;
    const story = f.story as FightStory;
    if (p.winner === i) {
      if (story) wonBy[story] = (wonBy[story] ?? 0) + 1;
      if (f.downs[1 - i] > 0) offTheCanvas++;
    } else if (story) lostBy[story] = (lostBy[story] ?? 0) + 1;
    if (f.rounds) {
      const first = f.rounds.findIndex((r) => r.downs[i] > 0);
      if (first >= 0) firsts.push(first + 1);
      f.rounds.forEach((r, k) => (byRound[k] = (byRound[k] ?? 0) + r.dmg[i]));
    }
  }
  const dealt = byRound.reduce((a, b) => a + b, 0);
  return {
    landed: n ? r3(landed / n) : null,
    thrown: n ? r3(thrown / n) : null,
    power: landed ? r3(dmg / landed) : null,
    kdPerFight: n ? r3(kd / n) : null,
    dropRate: n ? r3(dropping / n) : null,
    droppedRate: n ? r3(dropped / n) : null,
    firstKdRound: r3(avg(firsts)),
    byRound: dealt > 0 ? byRound.map((x) => r3(x / dealt)!) : null,
    won: wonBy,
    lost: lostBy,
    offTheCanvas,
  };
}

function runnerOf(mine: Start[], style: RunStyle | null): RunnerRates {
  const big4 = mine.filter((s) => s.p.ids.length >= 4);
  const withEarly = mine.filter(({ p, i }) => typeof p.early?.[i] === "number" && p.early[i] > 0);
  const size = (lo: number, hi: number): Split => {
    const xs = mine.filter((s) => s.p.ids.length >= lo && s.p.ids.length <= hi);
    return { starts: xs.length, wins: xs.filter(won).length };
  };
  const photos = mine.filter(({ p, i }) => p.photo && p.place[i] <= 2);
  return {
    style,
    top3: { starts: big4.length, placed: big4.filter(({ p, i }) => p.place[i] <= 3).length },
    beat: r3(avg(mine.map(({ p, i }) => (p.ids.length - p.place[i]) / Math.max(1, p.ids.length - 1)))),
    early: r3(avg(withEarly.map(({ p, i }) => (p.ids.length - p.early![i]) / Math.max(1, p.ids.length - 1)))),
    gained: r3(avg(withEarly.map(({ p, i }) => p.early![i] - p.place[i]))),
    fromBehind: withEarly.filter((s) => won(s) && s.p.early![s.i] > Math.ceil(s.p.ids.length / 2)).length,
    bySize: { small: size(2, 4), mid: size(5, 7), big: size(8, 99) },
    photos: { won: photos.filter(won).length, lost: photos.filter((s) => !won(s)).length },
  };
}

/* ── notes in words ─────────────────────────────────────────────────────────────────────── */

/** a share as a whole percent, or to a tenth */
const pc = (x: number) => `${Math.round(x * 100)}%`;
const pc1 = (x: number) => `${Math.round(x * 1000) / 10}%`;
/** a change as a whole percent (the UI's rounding: no "−0%") */
const signed = (x: number) => {
  const n = Math.round(Math.abs(x) * 100);
  return n === 0 ? "0%" : `${x > 0 ? "+" : "−"}${n}%`;
};
/** the same words as the UI's conditionWord */
const condWord = (c: number) => (c >= 1.15 ? "sharp" : c >= 1.05 ? "good" : c > 0.95 ? "steady" : c > 0.85 ? "flat" : "off colour");
/** e.g. "+18% sharp": the UI's conditionText */
const cond = (c: number) => `${signed(c - 1)} ${condWord(c)}`;
const one = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const listOf = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const power = (e: FormEntry) => e.rating * e.condition;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Chog: what decides it (the odds, in words) and the matchup notes (history and styles) */
function matchupOf(a: FormEntry, b: FormEntry): Matchup {
  const [fav, dog] = a.chance >= b.chance ? [a, b] : [b, a];
  const pf = Math.round(power(fav));
  const pd = Math.round(power(dog));
  const dogIn100 = Math.round(dog.chance * 100);
  let decides: string;
  if (fav.chance - dog.chance < 0.04) {
    decides = `Too close to split: power today (rating × condition) is ${pf} to ${pd}, so ${fav.name} ${pc1(fav.chance)}, ${dog.name} ${pc1(dog.chance)}. A genuine coin flip.`;
  } else {
    const r = fav.rating - dog.rating;
    const c = fav.condition - dog.condition;
    const ca = cond(fav.condition);
    const cd = cond(dog.condition);
    const edge =
      r === 0
        ? `Level on rating (${fav.rating} each), so condition decides it: ${fav.name} comes in ${ca}, ${dog.name} ${cd}.`
        : r > 0 && c >= 0
          ? `${fav.name} holds both edges: the higher rating (${fav.rating} to ${dog.rating}) and the better condition (${ca} against ${cd}).`
          : r > 0 && c > -0.05
            ? `Class does it: ${fav.name}'s rating edge (${fav.rating} to ${dog.rating}) does the work, with condition close to level (${ca} against ${cd}).`
            : r > 0
              ? `Class against condition: ${fav.name}'s rating edge (${fav.rating} to ${dog.rating}) outweighs ${dog.name}'s sharper condition today (${cd} against ${ca}).`
              : `Condition flips it: ${dog.name} is the higher-rated fighter (${dog.rating} to ${fav.rating}), but ${fav.name} comes in ${ca} against ${cd}.`;
    decides = `${edge} Power today (rating × condition) is ${pf} to ${pd}: ${fav.name} ${pc(fav.chance)}, and ${dog.name} still wins this about ${dogIn100} times in 100.`;
  }

  const notes: Note[] = [];
  const clash = styleClash(a.id, b.id);
  if (clash) notes.push({ k: "styles", title: "Styles", text: clash });
  const fa = a.fighter;
  const fb = b.fighter;
  const both = (k: keyof FighterRates) => fa?.[k] != null && fb?.[k] != null;
  if (fa && fb && both("landed")) {
    const la = fa.landed!;
    const lb = fb.landed!;
    const acc = (e: FormEntry) => (e.fight?.accuracy == null ? "" : ` (${pc(e.fight.accuracy)} of what it throws)`);
    const edge = Math.abs(la - lb) < 0.5 ? "Level on output." : `The output edge is ${la > lb ? a.name : b.name}'s.`;
    notes.push({ k: "output", title: "Output", text: `${a.name} lands ${one(la)} a fight${acc(a)}; ${b.name} lands ${one(lb)}${acc(b)}. ${edge}` });
  }
  if (fa && fb && both("dropRate")) {
    const drops = (e: FormEntry, f: FighterRates) => Math.round(f.dropRate! * e.starts);
    // knockdowns first, then how hard the landed blows are
    const score = (f: FighterRates) => (f.kdPerFight ?? 0) * 10 + (f.power ?? 0);
    const sa = score(fa);
    const sb = score(fb);
    const edge = Math.abs(sa - sb) < 0.6 ? "Nothing between them on power." : `The power edge is ${sa > sb ? a.name : b.name}'s.`;
    const per = fa.power != null && fb.power != null ? ` Damage per landed blow: ${one(fa.power)} to ${one(fb.power)}.` : "";
    notes.push({
      k: "power",
      title: "Power",
      text: `${a.name} has put its opponent down in ${drops(a, fa)} of ${plural(a.starts, "fight")}, ${b.name} in ${drops(b, fb)} of ${b.starts}.${per} ${edge}`,
    });
  }
  if (fa?.byRound && fb?.byRound && a.starts >= 2 && b.starts >= 2) {
    const early = (f: FighterRates) => f.byRound![0];
    const late = (f: FighterRates) => f.byRound![f.byRound!.length - 1];
    const [fast, slow] = early(fa) >= early(fb) ? [a, b] : [b, a];
    const ff = fast === a ? fa : fb;
    const sf = slow === a ? fa : fb;
    if (early(ff) - early(sf) >= 0.05)
      notes.push({
        k: "timing",
        title: "Timing",
        text: `${fast.name} is the quicker starter: ${pc(early(ff))} of its damage comes in round 1. ${slow.name} does ${pc(late(sf))} of its work in the third.`,
      });
  }
  const chin = [a, b].filter((e) => e.fighter && e.fighter.droppedRate != null && e.fighter.droppedRate > 0);
  if (chin.length) {
    const line = (e: FormEntry) => {
      const f = e.fighter!;
      const got = Math.round(f.droppedRate! * e.starts);
      return `${e.name} has been down in ${got} of ${plural(e.starts, "fight")}${f.offTheCanvas ? ` and got up to win ${f.offTheCanvas}` : ""}`;
    };
    const clean = [a, b].filter((e) => !chin.includes(e) && e.starts > 0);
    notes.push({ k: "chin", title: "Chin", text: `${chin.map(line).join("; ")}.${clean.length ? ` ${clean[0].name} hasn't been off its feet in ${plural(clean[0].starts, "fight")}.` : ""}` });
  }
  // form, one sentence per fighter: its run, and its record in the role it has today
  const formBits: string[] = [];
  for (const e of [a, b]) {
    const bits: string[] = [];
    if (e.streak >= 2) bits.push(`won ${e.streak} straight`);
    else if (e.streak <= -2) bits.push(`lost ${-e.streak} in a row`);
    const r = e.rates;
    if (r && e === dog && r.asDog.starts >= 2) bits.push(`${plural(r.asDog.wins, "upset")} from ${r.asDog.starts} as the outsider`);
    if (r && e === fav && r.asFav.starts >= 2) bits.push(`${r.asFav.wins}–${r.asFav.starts - r.asFav.wins} as favourite`);
    if (bits.length) formBits.push(`${e.name}: ${bits.join(", ")}.`);
  }
  if (formBits.length) notes.push({ k: "form", title: "Form", text: formBits.join(" ") });
  const b2b = [a, b].filter((e) => e.rest.state === "back-to-back");
  if (b2b.length) notes.push({ k: "rest", title: "Rest", text: `${listOf(b2b.map((e) => e.name))} fought the last round: straight back in, ${b2b.length === 2 ? "both of them" : "no time off"}.` });
  const fresh = [a, b].filter((e) => !e.starts);
  if (fresh.length)
    notes.push({
      k: "new",
      title: "No recent fights",
      text: `${listOf(fresh.map((e) => e.name))} ${fresh.length === 1 ? "hasn't" : "haven't"} fought in the last 4 hours: judge ${fresh.length === 1 ? "it" : "them"} on rating and condition.`,
    });
  return { notes, decides };
}

/**
 * Chog v6: how two specialties meet, a fight-week talking point (how it is likely to LOOK; never who
 * wins it). Keyed by the two specialties sorted alphabetically and joined with "|".
 */
const SPECIALTY_CLASH: Readonly<Record<string, string>> = {
  "striker|striker": "Two strikers: whoever lands clean first may end it. Expect it to stay on the feet.",
  "brawler|striker": "The striker wants it standing and at range; the brawler wants to drag it down and pound.",
  "striker|wrestler": "The classic: can the wrestler get it to the mat before the striker's hands land?",
  "high-flyer|striker": "Every trip to the corner is a chance for the striker to meet the high-flyer on the way down.",
  "striker|technician": "Power against precision: the striker needs one clean shot, the technician wants to out-land it round after round.",
  "brawler|brawler": "Two brawlers: slams and ground-and-pound from both sides. Somebody is going through the canvas.",
  "brawler|wrestler": "Both want it on the mat, one to pound and one to pin: whoever lands the first big throw takes control.",
  "brawler|high-flyer": "The brawler wants it in the middle and on the mat; the high-flyer wants the ropes and the air.",
  "brawler|technician": "Can the brawler close the distance and get its hands on the technician, or will the jab keep it away?",
  "wrestler|wrestler": "A grappling match: takedowns, scrambles and covers. Expect a pin attempt or three.",
  "high-flyer|wrestler": "The wrestler wants to ground the high-flyer; the high-flyer wants to stay off the mat and come off the top.",
  "technician|wrestler": "The technician's sprawl against the wrestler's shot: stuff the takedowns and this goes to the cards.",
  "high-flyer|high-flyer": "Two high-flyers: both will be up on the turnbuckles. Expect dives, crossbodies and the odd wipeout.",
  "high-flyer|technician": "Risk against control: the technician waits for the wipeout, the high-flyer needs one dive to land.",
  "technician|technician": "Two technicians: a chess match of jabs and footwork, likely to go the distance and be close on the cards.",
};
export const specialtyClash = (a: ChogSpecialty, b: ChogSpecialty): string => SPECIALTY_CLASH[[a, b].sort().join("|")] ?? "";

/** Chog v6: the two specialties, what each means and how each tends to win (a fight-week note, never the odds) */
function specialtiesNote(a: FormEntry, b: FormEntry): Note {
  const one = (e: FormEntry) => {
    const s = e.specialty!;
    return `${e.name} is a ${s.label.toLowerCase()} (${s.short}): when it wins, it is by KO ${s.wins.ko} times in 100, by pin ${s.wins.pin}, on the cards ${s.wins.decision}.`;
  };
  const clash = specialtyClash(a.specialty!.k, b.specialty!.k);
  return { k: "specialties", title: "Specialties", text: `${one(a)} ${one(b)}${clash ? ` ${clash}` : ""}` };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function fieldNote(n: number) {
  if (n <= 2) return "A match race: two runners, no traffic, no excuses. Whoever controls the pace shapes the race.";
  if (n === 3) return "Three runners: a tactical race with nowhere to hide and nobody to hide behind.";
  if (n <= 5) return `A small field of ${n}: room for everyone, and the pace is whatever the leader wants it to be.`;
  if (n <= 7) return `A field of ${n}: an honest gallop, room to manoeuvre and the odd tight spot on the turn.`;
  return `A big field of ${n}: traffic. Closers need luck in running to find a gap, and front-runners want to be away cleanly.`;
}

/** the Derby: the race in words, from the lineup (styles, chances) and the entries' history */
function previewOf(lineup: Lineup, entries: FormEntry[]): RacePreview {
  const n = entries.length;
  const name = (i: number) => entries[i].name;
  const styles = lineup.entrants.map((e) => e.style ?? null);
  const styled = styles.every((s) => s !== null);

  // the pace, from today's running styles
  let pace: RacePreview["pace"] = null;
  if (styled) {
    const by = (s: RunStyle) => styles.flatMap((x, i) => (x === s ? [i] : []));
    const front = by("front");
    const stalker = by("stalker");
    const closer = by("closer");
    const names = (xs: number[]) => listOf(xs.map(name));
    let scenario: PaceScenario;
    let text: string;
    if (!front.length) {
      scenario = "no-pace";
      text = stalker.length
        ? `No natural front-runner. Somebody has to lead, so expect a steady early pace with ${names(stalker)} ${stalker.length === 1 ? "likely to find itself" : "handy"} up front.`
        : "Nobody here wants to lead: expect a crawl early and a sprint home.";
    } else if (front.length === 1) {
      scenario = "lone";
      text = `Lone speed: ${name(front[0])} is the only front-runner and should have the lead to itself${n > 2 ? ", with everyone else chasing" : ""}.${closer.length ? ` ${names(closer)} will come late.` : ""}`;
    } else if (front.length === 2) {
      scenario = "duel";
      text = `Two front-runners, ${names(front)}: expect them to take each other on early, which should make for a true gallop${closer.length ? ` with ${names(closer)} waiting behind` : ""}.`;
    } else {
      scenario = "contested";
      text = `A contested pace: ${front.length} front-runners (${names(front)}) will dispute the lead from the off. Expect a strong early gallop${closer.length ? `, with ${names(closer)} sitting last and plenty to aim at` : ""}.`;
    }
    pace = { front, stalker, closer, scenario, text };
  }

  // the draw: lane = lineup index + 1, lane 1 on the rail
  const drawBits: string[] = [];
  if (styled && n >= 6) {
    styles.forEach((s, i) => {
      if (s === "front" && i + 1 > Math.ceil(n / 2) + 1) drawBits.push(`${name(i)} (front-runner) is drawn wide in ${i + 1} and will have to cross over to lead`);
      if (s === "closer" && i < 2 && n >= 8) drawBits.push(`${name(i)} (closer) is drawn ${i + 1}, on the inside of a big field, and will need a gap`);
    });
  }
  const draw = `Lane 1 is the rail.${drawBits.length ? ` ${cap(drawBits.slice(0, 3).join("; "))}.` : ""} Every lane is measured round the rail, so the draw changes the picture, not the distance.`;

  // the favourite's grip
  const order = entries.map((e, i) => ({ c: e.chance, i })).sort((x, y) => y.c - x.c || x.i - y.i);
  const f = order[0];
  const s = order[1] ?? null;
  const beaten = Math.round((1 - f.c) * 100);
  const grip: Grip = f.c >= 0.5 ? "odds-on" : f.c >= 0.4 ? "favourite" : f.c >= 0.25 ? "vulnerable" : "open";
  const next = s ? ` (next best ${name(s.i)}, ${pc(s.c)})` : "";
  const text =
    grip === "odds-on"
      ? `${name(f.i)} is odds-on at ${pc(f.c)}${next}: it wins this more often than not, and still gets beaten about ${beaten} times in 100.`
      : grip === "favourite"
        ? `${name(f.i)} is a ${pc(f.c)} favourite${next}: the likeliest winner${s && f.c >= 1.5 * s.c ? " by a distance" : ""}, but the field beats it about ${beaten} times in 100.`
        : grip === "vulnerable"
          ? `A vulnerable favourite: ${name(f.i)} at ${pc(f.c)}${next}. Something else wins this about ${beaten} times in 100.`
          : `Wide open: the favourite, ${name(f.i)}, is only ${pc(f.c)}${next}.`;

  // v4: how steeply power turns into chance today (chance ∝ power^k), read back from the weights.
  // Runners at the minChance floor are left out (the floor, not power^k, set theirs); if every
  // other runner is on the floor, they give a lower bound, which still reads true ("at least").
  let k: number | null = null;
  if (lineup.entrants.every((e) => typeof e.form === "number")) {
    const pw = entries.map(power);
    const floored = (i: number) => entries[i].chance <= DERBY_V4.minChance * 1.03;
    const fit = (use: (i: number) => boolean) => {
      let num = 0;
      let den = 0;
      entries.forEach((_, i) => {
        if (i === f.i || !use(i)) return;
        const x = Math.log(pw[i] / pw[f.i]);
        const y = Math.log(lineup.entrants[i].weight / lineup.entrants[f.i].weight);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x === 0) return;
        num += x * y;
        den += x * x;
      });
      return den > 0 ? num / den : null;
    };
    const est = fit((i) => !floored(i)) ?? fit(() => true);
    if (est !== null) k = Math.round(est * 100) / 100;
  }

  // what history says (it never moves the odds)
  const notes: Note[] = [];
  const pick = (score: (e: FormEntry) => number | null, min: number, enough: (e: FormEntry) => boolean) => {
    let best: number | null = null;
    entries.forEach((e, i) => {
      const v = score(e);
      if (v === null || v < min || !enough(e)) return;
      if (best === null || v > score(entries[best])!) best = i;
    });
    return best as number | null;
  };
  const fast = pick((e) => e.runner?.early ?? null, 0.6, (e) => (e.race?.earlyRuns ?? 0) >= 2);
  if (fast !== null) {
    const e = entries[fast];
    notes.push({ k: "early", title: "Early speed", text: `${e.name} has been ahead of ${pc(e.runner!.early!)} of its rivals after lap 1 in recent races (${plural(e.race!.earlyRuns, "run")}).` });
  }
  const kick = pick((e) => e.runner?.gained ?? null, 0.8, (e) => (e.race?.earlyRuns ?? 0) >= 2);
  if (kick !== null) {
    const e = entries[kick];
    notes.push({ k: "kick", title: "Late kick", text: `${e.name} has made up ${one(e.runner!.gained!)} places a race from lap 1 to the line.` });
  }
  const hot = entries.filter((e) => e.streak >= 2);
  if (hot.length) notes.push({ k: "form", title: "In form", text: `${listOf(hot.map((e) => `${e.name} (won ${e.streak} straight)`))}.` });
  const b2b = entries.filter((e) => e.rest.state === "back-to-back");
  if (b2b.length)
    notes.push({
      k: "rest",
      title: "Back-to-back",
      text: b2b.length <= 3 ? `${listOf(b2b.map((e) => e.name))} ran in the last race.` : `${b2b.length} of these ${n} ran in the last race.`,
    });
  if (styled && (n <= 4 || n >= 8)) {
    const want = n <= 4 ? "small" : "big";
    const fans = entries.filter((e) => runnerProfile(e.id)?.trip === want).map((e) => e.name);
    if (fans.length) notes.push({ k: "trip", title: "The trip", text: `On their profiles, ${listOf(fans)} ${fans.length === 1 ? "likes" : "like"} a ${want} field like this one.` });
  }
  const fresh = entries.filter((e) => !e.starts);
  if (fresh.length)
    notes.push({ k: "new", title: "No recent form", text: `${listOf(fresh.map((e) => e.name))} ${fresh.length === 1 ? "hasn't" : "haven't"} raced in the last 4 hours: judge ${fresh.length === 1 ? "it" : "them"} on rating and condition.` });

  return { field: n, fieldNote: fieldNote(n), pace, draw, favourite: { i: f.i, chance: f.c, next: s ? s.c : null, grip, text }, k, notes };
}
