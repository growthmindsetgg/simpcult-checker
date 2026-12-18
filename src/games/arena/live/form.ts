/**
 * The form guide: what a bettor can know about a live round's contestants before the bell.
 * Pure and isomorphic (server, the sim), no I/O.
 *
 * Two kinds of numbers, kept apart on purpose:
 *  - what sets the odds: each contestant's rating and its condition this round (the lineup's
 *    weight over the rating alone). Exact, and fixed by the round's public commitment.
 *  - history: records, recent results, rest, knockdowns, pace and head-to-head, read from the
 *    game's earlier rounds (every one of them revealed). History never moves the odds.
 *
 * A guide for round `slot` only ever reads rounds before it, so it can't hint at the result of
 * the round it is for.
 */
import { ARENA_GAMES } from "../config";
import { RACE_FORMAT, type BlowKind, type Lineup, type Script } from "../engine";
import type { LiveGame } from "./schedule";

/** how far back the guide looks, in the game's own rounds (5 minutes each: 4 hours) */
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
  /** fights: per contestant */
  fight?: { landed: number[]; thrown: number[]; dmg: number[]; downs: number[]; finish: BlowKind | null; story: string };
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
    return { slot, at, ids, winner, chance, place, early };
  }
  const landed = [0, 0];
  const thrown = [0, 0];
  const dmg = [0, 0];
  const downs = [0, 0];
  let finish: BlowKind | null = null;
  for (const r of script.rounds)
    for (const e of r.events) {
      if (e.k !== "strike") continue;
      thrown[e.by]++;
      if (e.out === "hit") {
        landed[e.by]++;
        dmg[e.by] += e.dmg;
        if (e.down) downs[e.by]++;
        if (e.ko) finish = e.kind;
      }
    }
  void game;
  return { slot, at, ids, winner, chance, place: ids.map((_, i) => (i === winner ? 1 : 2)), fight: { landed, thrown, dmg, downs, finish, story: script.story } };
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
};

export type FormEntry = {
  id: string;
  name: string;
  /** what sets the odds */
  chance: number;
  multiplier: number;
  rating: number;
  /** this round's condition: weight ÷ (rating × 10), e.g. 1.18 = 18% sharper than its rating */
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
};

export type FormGuide = {
  game: LiveGame;
  slot: number;
  /** the rounds read: how many, and the bell of the oldest and newest */
  window: { rounds: number; from: number | null; to: number | null };
  entries: FormEntry[];
  /** fights: the two contestants' meetings in the window, newest first */
  h2h?: { meetings: number; wins: [number, number]; last: { ago: number; winner: number; how: string | null }[] };
};

const HOW: Record<BlowKind, string> = { jab: "jab KO", hook: "hook KO", kick: "kick KO", slam: "slam KO" };

/**
 * The guide for round `slot` (its lineup, its bell) from `past`: the game's earlier rounds, any
 * order. Rounds at or after `slot` are ignored.
 */
export function formGuide(game: LiveGame, slot: number, bell: number, lineup: Lineup, past: PastRound[]): FormGuide {
  const roster = ARENA_GAMES[game].roster;
  const rows = past.filter((p) => p.slot < slot && p.slot >= slot - FORM_WINDOW).sort((a, b) => b.slot - a.slot);
  const nameOf = (id: string) => roster.find((c) => c.id === id)?.name ?? id;
  const fightGame = ARENA_GAMES[game].kind === "fight";

  const entries: FormEntry[] = lineup.entrants.map((e) => {
    const rating = roster.find((c) => c.id === e.id)?.rating ?? 50;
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
      condition: Math.round((e.weight / (rating * 10)) * 1000) / 1000,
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
  return guide;
}
